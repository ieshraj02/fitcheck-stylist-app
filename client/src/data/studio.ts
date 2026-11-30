// Photo studio: phone photo in, clean catalogue-style product image out.
//
//   decode (≤1024px, EXIF-rotated) → colour-correct → cut out → recognise
//   → [optional touch-up] → render on a consistent ivory canvas with a soft
//   shadow, centred and scaled the same way for every item.

import type { Pixels } from '../core/vision';
import { autoCorrect, segment } from '../core/vision';
import { classify, type Recognition } from '../core/recognize';
import { putImageBlob } from './images';
import { toLch } from '../core/color';

const lightnessOf = (hex: string) => toLch(hex).L;

export interface StudioState {
  pixels: Pixels;          // colour-corrected
  mask: Uint8Array;        // 1 = garment
  autoMask: Uint8Array;    // for "reset"
  recognition: Recognition;
  corrected: boolean;
  original: Blob;          // untouched photo (kept so it can be re-edited later)
  name: string;
  /** User chose to keep the photo as-is (no cut-out). */
  keepBackground?: boolean;
}

export const STUDIO_SIZE = 1024;

export async function decodeToPixels(file: Blob, max = STUDIO_SIZE): Promise<Pixels> {
  const bmp: ImageBitmap | HTMLImageElement = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions).catch(async () => {
    const url = URL.createObjectURL(file);
    const im = new Image(); im.src = url; await im.decode(); URL.revokeObjectURL(url); return im;
  });
  const w0 = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width, h0 = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height;
  const k = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp as CanvasImageSource, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  return { data: d.data, width: w, height: h };
}

let worker: Worker | null | undefined;
let seq = 0;
const pending = new Map<number, (v: { ok: boolean; pixels?: Uint8ClampedArray; corrected?: boolean; rec?: Recognition; error?: string }) => void>();
function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { const r = pending.get(e.data.id); pending.delete(e.data.id); r?.(e.data); };
    worker.onerror = () => { worker = null; pending.forEach((r) => r({ ok: false })); pending.clear(); };
  } catch { worker = null; }
  return worker;
}

/** Full automatic pipeline for one photo. Runs in a worker when available. */
export async function analysePhoto(file: Blob, name = ''): Promise<StudioState> {
  const px = await decodeToPixels(file);
  let pixels: Pixels, rec: Recognition, corrected: boolean;
  const w = getWorker();
  const res = w ? await new Promise<{ ok: boolean; pixels?: Uint8ClampedArray; corrected?: boolean; rec?: Recognition }>((resolve) => {
    const id = ++seq; pending.set(id, resolve);
    const copy = new Uint8ClampedArray(px.data);
    w.postMessage({ id, data: copy, width: px.width, height: px.height, name }, [copy.buffer]);
  }) : { ok: false };
  if (res.ok && res.pixels && res.rec) {
    pixels = { data: res.pixels, width: px.width, height: px.height }; rec = res.rec; corrected = !!res.corrected;
  } else {
    const c = autoCorrect(px); const seg = segment(c.pixels);
    pixels = c.pixels; corrected = c.corrected; rec = classify(c.pixels, seg.mask, name, seg.confidence);
  }
  return { pixels, mask: rec.mask, autoMask: rec.mask.slice(), recognition: rec, corrected, original: file, name };
}

/** Re-run recognition (colours, category hints) after the mask was edited. */
export function reclassify(s: StudioState): Recognition {
  return classify(s.pixels, s.mask, s.name, s.recognition.segmentationConfidence);
}

function bbox(mask: Uint8Array, w: number, h: number) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? { x: 0, y: 0, w, h } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Soft alpha: a small blur of the binary mask for clean, anti-aliased edges. */
function featherAlpha(mask: Uint8Array, w: number, h: number, r: number): Uint8ClampedArray {
  const tmp = new Float32Array(w * h), out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) { let acc = 0; for (let x = -r; x < w + r; x++) { if (x + r < w && x + r >= 0) acc += mask[y * w + x + r]; if (x - r - 1 >= 0 && x - r - 1 < w) acc -= mask[y * w + x - r - 1]; if (x >= 0 && x < w) tmp[y * w + x] = acc / (2 * r + 1); } }
  for (let x = 0; x < w; x++) { let acc = 0; for (let y = -r; y < h + r; y++) { if (y + r < h && y + r >= 0) acc += tmp[(y + r) * w + x]; if (y - r - 1 >= 0 && y - r - 1 < h) acc -= tmp[(y - r - 1) * w + x]; if (y >= 0 && y < h) out[y * w + x] = Math.round((acc / (2 * r + 1)) * 255); } }
  return out;
}

export const CANVAS_BG = '#F6F2EA';

/** Draw the cut-out garment as RGBA (alpha from the feathered mask). */
export function cutoutCanvas(s: StudioState): HTMLCanvasElement {
  const { width: w, height: h, data } = s.pixels;
  const alpha = s.keepBackground ? null : featherAlpha(s.mask, w, h, Math.max(1, Math.round(Math.max(w, h) / 700)));
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = data[i * 4]; rgba[i * 4 + 1] = data[i * 4 + 1]; rgba[i * 4 + 2] = data[i * 4 + 2];
    rgba[i * 4 + 3] = alpha ? alpha[i] : 255;
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(rgba, w, h), 0, 0);
  return c;
}

/**
 * Render the final product image: 900×1080, garment centred and scaled to a
 * consistent size, with a soft grounding shadow — every item in the wardrobe
 * ends up looking like it belongs to the same catalogue.
 */
export async function renderProduct(s: StudioState): Promise<Blob> {
  const OW = 900, OH = 1080;
  const out = document.createElement('canvas'); out.width = OW; out.height = OH;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = CANVAS_BG; ctx.fillRect(0, 0, OW, OH);
  ctx.imageSmoothingQuality = 'high';
  const src = cutoutCanvas(s);
  const b = s.keepBackground ? { x: 0, y: 0, w: s.pixels.width, h: s.pixels.height } : bbox(s.mask, s.pixels.width, s.pixels.height);
  const fill = s.keepBackground ? 1 : 0.8;
  const k = Math.min((OW * fill) / b.w, (OH * fill) / b.h);
  const dw = b.w * k, dh = b.h * k;
  const dx = (OW - dw) / 2, dy = (OH - dh) / 2;
  if (s.keepBackground) {
    // Cover-crop the original framing
    const kc = Math.max(OW / b.w, OH / b.h);
    ctx.drawImage(src, b.x, b.y, b.w, b.h, (OW - b.w * kc) / 2, (OH - b.h * kc) / 2, b.w * kc, b.h * kc);
  } else {
    // Light garments need a deeper shadow to separate from the ivory canvas
    const L = s.recognition.colors[0] ? lightnessOf(s.recognition.colors[0].hex) : 0.5;
    ctx.save();
    ctx.shadowColor = `rgba(48, 36, 24, ${L > 0.82 ? 0.32 : L > 0.7 ? 0.22 : 0.16})`;
    ctx.shadowBlur = L > 0.82 ? 26 : 34; ctx.shadowOffsetY = L > 0.82 ? 12 : 16;
    ctx.drawImage(src, b.x, b.y, b.w, b.h, dx, dy, dw, dh);
    ctx.restore();
  }
  return new Promise((res, rej) => out.toBlob((bl) => (bl ? res(bl) : out.toBlob((b2) => (b2 ? res(b2) : rej(new Error('encode'))), 'image/png')), 'image/webp', 0.9));
}

/** Persist: clean product image + original photo. Returns image ids. */
export async function saveStudio(s: StudioState): Promise<{ imageId: string; originalImageId: string }> {
  const [clean, orig] = await Promise.all([renderProduct(s), downscaleOriginal(s.original)]);
  const [imageId, originalImageId] = await Promise.all([putImageBlob(clean), putImageBlob(orig)]);
  return { imageId, originalImageId };
}

/** Keep the original (for re-editing) at a sensible size. */
async function downscaleOriginal(file: Blob): Promise<Blob> {
  if (file.type === 'image/svg+xml') return file;
  const px = await decodeToPixels(file, STUDIO_SIZE);
  const c = document.createElement('canvas'); c.width = px.width; c.height = px.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  return new Promise((res) => c.toBlob((b) => res(b ?? file), 'image/jpeg', 0.88));
}
