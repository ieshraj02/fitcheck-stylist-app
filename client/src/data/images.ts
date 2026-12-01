// Local image store (content-addressed by SHA-256) and the photo pipeline:
// decode → downscale → recognise → remove background → clean product image.

import * as idb from './idb';
import { recognize, type Recognition } from '../core/recognize';
import { compositeClean, dominantColors, sampleCenter, type Pixels } from '../core/vision';

export interface StoredImage { blob: Blob; type: string; uploaded?: boolean; createdAt: number }

export async function sha256(data: ArrayBuffer | Uint8Array): Promise<string> {
  // crypto.subtle only exists in secure contexts; a phone browser on the PC's
  // self-signed address may not count as one, so fall back to a JS version.
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', data as BufferSource);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return sha256js(data instanceof Uint8Array ? data : new Uint8Array(data));
}

const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

/** Plain SHA-256 (FIPS 180-4). Only used when WebCrypto is unavailable. */
export function sha256js(msg: Uint8Array): string {
  const len = msg.length, bitLen = len * 8;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(msg); padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32)); dv.setUint32(padded.length - 4, bitLen >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return [...H].map((x) => x.toString(16).padStart(8, '0')).join('');
}

export async function putImageBlob(blob: Blob, uploaded = false): Promise<string> {
  const id = await sha256(await blob.arrayBuffer());
  const existing = await idb.get<StoredImage>('images', id);
  if (!existing) await idb.put('images', { blob, type: blob.type, uploaded, createdAt: Date.now() } satisfies StoredImage, id);
  return id;
}

export const getImage = (id: string) => idb.get<StoredImage>('images', id);

const urlCache = new Map<string, string>();
const pending = new Map<string, Promise<string | undefined>>();
let remoteFetcher: ((id: string) => Promise<Blob | undefined>) | null = null;
export function setRemoteImageFetcher(fn: (id: string) => Promise<Blob | undefined>) { remoteFetcher = fn; }

/** Object URL for an image id; fetches from the server if it isn't local yet. */
export function imageURL(id: string): Promise<string | undefined> {
  if (urlCache.has(id)) return Promise.resolve(urlCache.get(id));
  if (pending.has(id)) return pending.get(id)!;
  const p = (async () => {
    let img = await getImage(id);
    if (!img && remoteFetcher) {
      const blob = await remoteFetcher(id).catch(() => undefined);
      if (blob) { await idb.put('images', { blob, type: blob.type, uploaded: true, createdAt: Date.now() } satisfies StoredImage, id); img = await getImage(id); }
    }
    if (!img) return undefined;
    const url = URL.createObjectURL(img.blob);
    urlCache.set(id, url);
    return url;
  })();
  pending.set(id, p);
  p.finally(() => pending.delete(id));
  return p;
}

export function cachedImageURL(id?: string) { return id ? urlCache.get(id) : undefined; }

/** Release the in-memory URL for an image that was deleted. */
export function forgetImageURL(id: string) {
  const u = urlCache.get(id);
  if (u) { URL.revokeObjectURL(u); urlCache.delete(id); }
}

/** Decode any image (camera, gallery, HEIC-capable browsers) into pixels, downscaled. */
export async function decode(file: Blob, max = 640): Promise<{ pixels: Pixels; canvas: HTMLCanvasElement }> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions).catch(async () => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.src = url;
    await im.decode();
    URL.revokeObjectURL(url);
    return im;
  });
  const w0 = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width;
  const h0 = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height;
  const scale = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp as CanvasImageSource, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  return { pixels: { data: data.data, width: w, height: h }, canvas };
}

function toBlob(canvas: HTMLCanvasElement, type = 'image/webp', q = 0.88): Promise<Blob> {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : canvas.toBlob((b2) => (b2 ? res(b2) : rej(new Error('encode failed'))), 'image/png')), type, q));
}

export interface ProcessedPhoto {
  recognition: Recognition;
  cleanId: string;
  originalId: string;
  cleanUrl: string;
}

/**
 * Full local pipeline for a new clothing photo. Runs entirely on-device.
 * `removeBg=false` keeps the original framing (for busy backgrounds where
 * segmentation is unreliable).
 */
export async function processPhoto(file: File | Blob, name = '', removeBg = true): Promise<ProcessedPhoto> {
  const { pixels, canvas } = await decode(file, 720);
  const recognition = recognize(pixels, name || (file as File).name || '');
  const original = await toBlob(canvas, 'image/jpeg', 0.86);
  const originalId = await putImageBlob(original);
  let cleanId = originalId;
  if (removeBg && recognition.segmentationConfidence > 0.2) {
    const out = compositeClean(pixels, recognition.mask);
    // Crop to the garment with a margin for a product-shot feel
    const { x, y, w, h } = cropBox(recognition.mask, pixels.width, pixels.height);
    const c2 = document.createElement('canvas');
    const size = Math.max(w, h);
    c2.width = size; c2.height = Math.round(size * 1.2);
    const cx = c2.getContext('2d')!;
    cx.fillStyle = '#F6F2EA';
    cx.fillRect(0, 0, c2.width, c2.height);
    const tmp = document.createElement('canvas');
    tmp.width = pixels.width; tmp.height = pixels.height;
    tmp.getContext('2d')!.putImageData(new ImageData(out as Uint8ClampedArray<ArrayBuffer>, pixels.width, pixels.height), 0, 0);
    cx.drawImage(tmp, x, y, w, h, (size - w) / 2, (c2.height - h) / 2, w, h);
    cleanId = await putImageBlob(await toBlob(c2));
  }
  return { recognition, cleanId, originalId, cleanUrl: (await imageURL(cleanId))! };
}

function cropBox(mask: Uint8Array, w: number, h: number) {
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0) return { x: 0, y: 0, w, h };
  const m = Math.round(Math.max(x1 - x0, y1 - y0) * 0.08);
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Colours of a whole outfit photo (for local feedback) — no background removal. */
export async function photoColors(file: Blob) {
  const { pixels } = await decode(file, 320);
  return dominantColors(pixels, undefined, 6);
}

export async function centerColor(source: CanvasImageSource, w: number, h: number): Promise<string> {
  const c = document.createElement('canvas');
  const scale = Math.min(1, 240 / Math.max(w, h));
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return sampleCenter({ data: d.data, width: c.width, height: c.height }, 0.22);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
