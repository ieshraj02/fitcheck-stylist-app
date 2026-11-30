// Local image store (content-addressed by SHA-256) and the photo pipeline:
// decode → downscale → recognise → remove background → clean product image.

import * as idb from './idb';
import { recognize, type Recognition } from '../core/recognize';
import { compositeClean, dominantColors, sampleCenter, type Pixels } from '../core/vision';

export interface StoredImage { blob: Blob; type: string; uploaded?: boolean; createdAt: number }

export async function sha256(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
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
