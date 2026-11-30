// On-device image analysis: background removal, dominant colours, shape and
// texture features. Pure functions over RGBA pixel buffers so they run in the
// browser, in a worker, or in tests without a canvas.

import { rgbToOklab, oklabToRgb, rgbToHex, deltaE } from './color';
import type { ColorSwatch } from './types';

export interface Pixels { data: Uint8ClampedArray | Uint8Array; width: number; height: number }

const idx = (x: number, y: number, w: number) => y * w + x;

function labAt(p: Pixels, i: number): [number, number, number] {
  const o = i * 4;
  return rgbToOklab({ r: p.data[o], g: p.data[o + 1], b: p.data[o + 2] });
}

const dist3 = (a: number[], b: number[]) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

export interface Segmentation {
  /** 1 = garment, 0 = background */
  mask: Uint8Array;
  /** Estimated background colour */
  background: string;
  /** How confident we are the background was separable (0..1). */
  confidence: number;
  bbox: { x: number; y: number; w: number; h: number };
}

/**
 * Removes a roughly uniform background (bed sheet, wall, floor, table) by
 * flood-filling from the image border through pixels similar to the border
 * colour. Anything not reachable from the border is the garment, which keeps
 * interior details (a white logo on a white shirt photographed on grey) intact.
 */
export function segment(p: Pixels): Segmentation {
  const { width: w, height: h } = p;
  const n = w * h;
  // 1. Sample the border to estimate the background.
  const border: number[][] = [];
  const step = Math.max(1, Math.floor((w + h) / 200));
  for (let x = 0; x < w; x += step) { border.push(labAt(p, idx(x, 0, w))); border.push(labAt(p, idx(x, h - 1, w))); }
  for (let y = 0; y < h; y += step) { border.push(labAt(p, idx(0, y, w))); border.push(labAt(p, idx(w - 1, y, w))); }
  const med = [0, 1, 2].map((k) => {
    const s = border.map((v) => v[k]).sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  });
  const spreads = border.map((v) => dist3(v, med)).sort((a, b) => a - b);
  const borderSpread = spreads[Math.floor(spreads.length * 0.8)] ?? 0;
  // Adaptive tolerance: textured backgrounds need more slack.
  const tol = Math.min(0.16, Math.max(0.045, borderSpread * 1.6 + 0.03));

  // 2. Flood fill (BFS) from all border pixels close to the background colour.
  const bg = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const l = labAt(p, i); lab[i * 3] = l[0]; lab[i * 3 + 1] = l[1]; lab[i * 3 + 2] = l[2]; }
  const near = (i: number, ref: number[] | Float32Array, refOff: number, t: number) => {
    const a = lab[i * 3] - ref[refOff], b = lab[i * 3 + 1] - ref[refOff + 1], c = lab[i * 3 + 2] - ref[refOff + 2];
    return a * a + b * b + c * c < t * t;
  };
  const seed = (i: number) => { if (!bg[i] && near(i, med, 0, tol * 1.2)) { bg[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < w; x++) { seed(idx(x, 0, w)); seed(idx(x, h - 1, w)); }
  for (let y = 0; y < h; y++) { seed(idx(0, y, w)); seed(idx(w - 1, y, w)); }
  // Grow through neighbours similar to *either* the global bg colour or the
  // neighbour we came from (handles gentle lighting gradients).
  while (head < tail) {
    const i = queue[head++];
    const x = i % w, y = (i - x) / w;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of nb) {
      if (j < 0 || bg[j]) continue;
      if (near(j, med, 0, tol) || near(j, lab, i * 3, tol * 0.35)) { bg[j] = 1; queue[tail++] = j; }
    }
  }

  const mask = new Uint8Array(n);
  let fg = 0;
  for (let i = 0; i < n; i++) if (!bg[i]) { mask[i] = 1; fg++; }

  // 3. Close short gaps (white stripes on a white background, highlights),
  //    then drop specks, keeping components ≥ 3% of the largest one.
  closeGaps(mask, w, h);
  keepMainComponents(mask, w, h);
  fg = mask.reduce((s, v) => s + v, 0);

  const ratio = fg / n;
  let confidence = 1 - Math.min(1, borderSpread / 0.12);
  if (ratio < 0.04 || ratio > 0.93) confidence *= 0.3;

  // Fallback: if segmentation failed, assume the garment fills a centred ellipse.
  if (ratio < 0.03 || ratio > 0.96) {
    mask.fill(0);
    const cx = w / 2, cy = h / 2, rx = w * 0.42, ry = h * 0.45;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) mask[idx(x, y, w)] = 1;
    }
    confidence = 0.15;
  }

  return { mask, background: rgbToHex(oklabToRgb(med[0], med[1], med[2])), confidence, bbox: bboxOf(mask, w, h) };
}

/** Fill short background runs that sit between garment pixels, by row and column. */
function closeGaps(mask: Uint8Array, w: number, h: number) {
  const fill = (len: number, get: (i: number) => number, set: (i: number) => void, maxGap: number) => {
    let last = -1;
    for (let i = 0; i < len; i++) {
      if (!get(i)) continue;
      if (last >= 0 && i - last > 1 && i - last - 1 <= maxGap) for (let j = last + 1; j < i; j++) set(j);
      last = i;
    }
  };
  const gy = Math.max(2, Math.round(h * 0.07)), gx = Math.max(2, Math.round(w * 0.025));
  for (let x = 0; x < w; x++) fill(h, (y) => mask[y * w + x], (y) => (mask[y * w + x] = 1), gy);
  for (let y = 0; y < h; y++) fill(w, (x) => mask[y * w + x], (x) => (mask[y * w + x] = 1), gx);
}

function keepMainComponents(mask: Uint8Array, w: number, h: number) {
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s] >= 0) continue;
    const id = sizes.length; let size = 0;
    stack.push(s); label[s] = id;
    while (stack.length) {
      const i = stack.pop()!; size++;
      const x = i % w, y = (i - x) / w;
      if (x > 0 && mask[i - 1] && label[i - 1] < 0) { label[i - 1] = id; stack.push(i - 1); }
      if (x < w - 1 && mask[i + 1] && label[i + 1] < 0) { label[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && mask[i - w] && label[i - w] < 0) { label[i - w] = id; stack.push(i - w); }
      if (y < h - 1 && mask[i + w] && label[i + w] < 0) { label[i + w] = id; stack.push(i + w); }
    }
    sizes.push(size);
  }
  if (!sizes.length) return;
  const max = Math.max(...sizes);
  for (let i = 0; i < mask.length; i++) if (mask[i] && sizes[label[i]] < max * 0.03) mask[i] = 0;
}

export function bboxOf(mask: Uint8Array, w: number, h: number) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (mask[idx(x, y, w)]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return { x: 0, y: 0, w, h };
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Dominant colours via k-means++ in OKLab over (sampled) foreground pixels.
 * Near-duplicate clusters are merged so "navy + slightly darker navy shadow"
 * becomes one swatch.
 */
export function dominantColors(p: Pixels, mask?: Uint8Array, k = 5, seed = 7): ColorSwatch[] {
  const n = p.width * p.height;
  const pts: number[][] = [];
  const stride = Math.max(1, Math.floor(n / 6000));
  for (let i = 0; i < n; i += stride) {
    if (mask && !mask[i]) continue;
    if (p.data[i * 4 + 3] < 128) continue;
    pts.push(labAt(p, i));
  }
  if (!pts.length) return [{ hex: '#8E8E8E', share: 1 }];
  let rnd = seed;
  const rand = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
  // k-means++ init
  const centers: number[][] = [pts[Math.floor(rand() * pts.length)]];
  while (centers.length < Math.min(k, pts.length)) {
    const d = pts.map((q) => Math.min(...centers.map((c) => dist3(q, c))) ** 2);
    const total = d.reduce((a, b) => a + b, 0);
    if (total === 0) break;
    let r = rand() * total, j = 0;
    while (r > d[j] && j < d.length - 1) { r -= d[j]; j++; }
    centers.push(pts[j]);
  }
  const assign = new Int32Array(pts.length);
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < pts.length; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) { const d = dist3(pts[i], centers[c]); if (d < bd) { bd = d; best = c; } }
      assign[i] = best;
    }
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pts.length; i++) { const s = sums[assign[i]]; s[0] += pts[i][0]; s[1] += pts[i][1]; s[2] += pts[i][2]; s[3]++; }
    for (let c = 0; c < centers.length; c++) if (sums[c][3]) centers[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]];
  }
  const counts = centers.map(() => 0);
  for (let i = 0; i < pts.length; i++) counts[assign[i]]++;
  let sw: ColorSwatch[] = centers.map((c, i) => ({ hex: rgbToHex(oklabToRgb(c[0], c[1], c[2])), share: counts[i] / pts.length }));
  sw = sw.filter((s) => s.share > 0).sort((a, b) => b.share - a.share);
  // Merge near-identical swatches into the larger one.
  const merged: ColorSwatch[] = [];
  for (const s of sw) {
    const m = merged.find((x) => deltaE(x.hex, s.hex) < 0.06);
    if (m) m.share += s.share; else merged.push({ ...s });
  }
  return merged.filter((s) => s.share >= 0.04).map((s) => ({ hex: s.hex, share: Math.round(s.share * 100) / 100 }));
}

export interface ShapeFeatures {
  aspect: number;      // bbox width / height
  fill: number;        // mask pixels / bbox area
  topWidth: number;    // relative width of the mask at 15% height of bbox
  midWidth: number;    // at 50%
  bottomWidth: number; // at 90%
  legGap: boolean;     // background gap at the bottom centre (trousers)
  shoulderDrop: number; // how much wider the upper third is than the lower third
  coverage: number;    // mask pixels / image
}

function rowWidth(mask: Uint8Array, w: number, y: number, x0: number, x1: number) {
  let first = -1, last = -1;
  for (let x = x0; x <= x1; x++) if (mask[idx(x, y, w)]) { if (first < 0) first = x; last = x; }
  return first < 0 ? 0 : last - first + 1;
}

export function shapeFeatures(mask: Uint8Array, w: number, h: number): ShapeFeatures {
  const b = bboxOf(mask, w, h);
  let count = 0;
  for (let i = 0; i < mask.length; i++) count += mask[i];
  const yAt = (f: number) => Math.min(h - 1, b.y + Math.floor(b.h * f));
  const x1 = b.x + b.w - 1;
  const rw = (f: number) => rowWidth(mask, w, yAt(f), b.x, x1) / b.w;
  // Leg gap: centre column empty across the lower 25% of the bbox
  const cx = b.x + Math.floor(b.w / 2);
  let gapRows = 0, rows = 0;
  for (let y = yAt(0.72); y <= yAt(0.97); y++) {
    rows++;
    let empty = true;
    for (let dx = -1; dx <= 1; dx++) if (mask[idx(Math.min(w - 1, Math.max(0, cx + dx)), y, w)]) empty = false;
    if (empty) gapRows++;
  }
  const upper = (rw(0.2) + rw(0.3)) / 2, lower = (rw(0.7) + rw(0.8)) / 2;
  return {
    aspect: b.w / b.h,
    fill: count / (b.w * b.h),
    topWidth: rw(0.15),
    midWidth: rw(0.5),
    bottomWidth: rw(0.9),
    legGap: rows > 0 && gapRows / rows > 0.6,
    shoulderDrop: upper - lower,
    coverage: count / (w * h),
  };
}

export interface TextureFeatures {
  edgeDensity: number;   // mean gradient magnitude inside the garment (0..~0.3)
  horizontalBias: number; // >0: horizontal stripes dominate, <0: vertical
  gridiness: number;     // both directions strong (checks)
  colorSpread: number;   // OKLab std-dev inside mask
  sheen: number;         // proportion of specular highlights (leather/satin)
}

export function textureFeatures(p: Pixels, mask: Uint8Array): TextureFeatures {
  const { width: w, height: h } = p;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = (0.2126 * p.data[i * 4] + 0.7152 * p.data[i * 4 + 1] + 0.0722 * p.data[i * 4 + 2]) / 255;
  let gx = 0, gy = 0, cnt = 0, mean = 0, sheen = 0;
  const labs: number[][] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = idx(x, y, w);
    // erode by one pixel so the silhouette edge itself is not counted as texture
    if (!mask[i] || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) continue;
    const dx = Math.abs(lum[i + 1] - lum[i - 1]) / 2;
    const dy = Math.abs(lum[i + w] - lum[i - w]) / 2;
    gx += dx; gy += dy; cnt++; mean += lum[i];
    if ((x + y) % 7 === 0) labs.push(labAt(p, i));
  }
  if (!cnt) return { edgeDensity: 0, horizontalBias: 0, gridiness: 0, colorSpread: 0, sheen: 0 };
  mean /= cnt;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = idx(x, y, w);
    if (mask[i] && lum[i] > mean + 0.28 && lum[i] > 0.75) sheen++;
  }
  gx /= cnt; gy /= cnt;
  const c = [0, 1, 2].map((k) => labs.reduce((s, v) => s + v[k], 0) / Math.max(1, labs.length));
  const spread = Math.sqrt(labs.reduce((s, v) => s + dist3(v, c) ** 2, 0) / Math.max(1, labs.length));
  const total = gx + gy || 1e-6;
  return {
    edgeDensity: gx + gy,
    // Horizontal stripes produce vertical gradients (gy), so bias = gy - gx
    horizontalBias: (gy - gx) / total,
    gridiness: Math.min(gx, gy) / (Math.max(gx, gy) || 1e-6) * Math.min(1, (gx + gy) / 0.08),
    colorSpread: spread,
    sheen: sheen / cnt,
  };
}

/** Composite the garment onto a clean studio background (product-style image). */
export function compositeClean(p: Pixels, mask: Uint8Array, bg = [246, 242, 234], transparent = false): Uint8ClampedArray {
  const { width: w, height: h } = p;
  const out = new Uint8ClampedArray(w * h * 4);
  // 1px feather: average mask over a 3x3 window for soft edges
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = idx(x, y, w);
    let s = 0, c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      s += mask[idx(xx, yy, w)]; c++;
    }
    const a = s / c;
    const o = i * 4;
    if (transparent) {
      out[o] = p.data[o]; out[o + 1] = p.data[o + 1]; out[o + 2] = p.data[o + 2]; out[o + 3] = Math.round(a * 255);
    } else {
      out[o] = p.data[o] * a + bg[0] * (1 - a);
      out[o + 1] = p.data[o + 1] * a + bg[1] * (1 - a);
      out[o + 2] = p.data[o + 2] * a + bg[2] * (1 - a);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Average colour of a central region (Colour Match Camera, selfie skin tone). */
export function sampleCenter(p: Pixels, frac = 0.2): string {
  const { width: w, height: h } = p;
  const x0 = Math.floor(w * (0.5 - frac / 2)), x1 = Math.floor(w * (0.5 + frac / 2));
  const y0 = Math.floor(h * (0.5 - frac / 2)), y1 = Math.floor(h * (0.5 + frac / 2));
  const sub = new Uint8Array((x1 - x0) * (y1 - y0) * 4);
  let o = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = idx(x, y, w) * 4;
    sub[o++] = p.data[i]; sub[o++] = p.data[i + 1]; sub[o++] = p.data[i + 2]; sub[o++] = 255;
  }
  const sw = dominantColors({ data: sub, width: x1 - x0, height: y1 - y0 }, undefined, 3);
  return sw[0]?.hex ?? '#8E8E8E';
}
