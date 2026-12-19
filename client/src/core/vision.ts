// On-device image analysis: background removal, dominant colours, shape and
// texture features. Pure functions over RGBA pixel buffers so they run in the
// browser, in a worker, or in tests without a canvas.

import { rgbToOklab, oklabToRgb, rgbToHex, deltaE } from './color';
import type { ColorSwatch } from './types';

export interface Pixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

const idx = (x: number, y: number, w: number) => y * w + x;

function labAt(p: Pixels, i: number): [number, number, number] {
  const o = i * 4;
  return rgbToOklab({ r: p.data[o], g: p.data[o + 1], b: p.data[o + 2] });
}

const dist3 = (a: number[], b: number[]) =>
  Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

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
 * Removes a roughly uniform background (bed sheet, wall, floor, table).
 *
 * 1. Flood-fill from the image border through pixels similar to the border
 *    colour. Darkening is tolerated more than colour change, so soft shadows
 *    cast by the garment are treated as background.
 * 2. Build colour models of garment and background (k-means in OKLab) and
 *    re-decide every pixel near the boundary — this removes the halo of
 *    background colour that otherwise rims a cut-out.
 * 3. Close thin gaps, drop specks.
 * Anything not reachable from the border stays garment, so interior details
 * (a white logo on a navy tee photographed on white) are kept.
 */
export function segment(p: Pixels): Segmentation {
  const { width: w, height: h } = p;
  const n = w * h;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const l = labAt(p, i);
    lab[i * 3] = l[0];
    lab[i * 3 + 1] = l[1];
    lab[i * 3 + 2] = l[2];
  }
  const model = fitBackground(lab, w, h);
  const run = (mode: 'shadow' | 'strict' | 'tight') => {
    const m = floodBackground(lab, w, h, model, mode);
    refineEdges(m, lab, w, h);
    closeGaps(m, w, h);
    keepMainComponents(m, w, h);
    return { m, area: m.reduce((s, v) => s + v, 0) };
  };
  const plausible = (area: number) => area / n >= 0.04 && area / n <= 0.93;
  const A = run('shadow'),
    B = run('strict');
  // Shadow-aware pass wins unless it swallowed real garment (light-on-light photos).
  let pick = A,
    used = 0;
  if (!plausible(A.area) || (plausible(B.area) && A.area < B.area * 0.65)) {
    pick = B;
    used = 1;
  }
  if (!plausible(pick.area)) {
    const C = run('tight');
    if (plausible(C.area)) {
      pick = C;
      used = 2;
    }
  }
  // Textured floors (wood grain, rugs): flood-fill stops at every grain line.
  // A colour model of the surface handles those — use it when it's clearly cleaner.
  const M = colourModelMask(lab, w, h);
  refineEdges(M, lab, w, h);
  closeGaps(M, w, h);
  keepMainComponents(M, w, h);
  fillSmallHoles(M, w, h);
  const mArea = M.reduce((s, v) => s + v, 0);
  fillSmallHoles(pick.m, w, h);
  if (plausible(mArea) && (!plausible(pick.area) || raggedness(M, w, h) < raggedness(pick.m, w, h) * 0.7)) {
    pick = { m: M, area: mArea };
    used = 1;
  }
  const mask = pick.m;
  const ratio = pick.area / n;
  let confidence = (1 - Math.min(1, model.spread / 0.12)) * (used === 0 ? 1 : used === 1 ? 0.75 : 0.55);
  if (ratio < 0.04 || ratio > 0.93) confidence *= 0.3;
  // Last resort: assume the garment fills a centred ellipse (UI asks for touch-up).
  if (ratio < 0.03 || ratio > 0.96) {
    mask.fill(0);
    const cx = w / 2,
      cy = h / 2,
      rx = w * 0.42,
      ry = h * 0.45;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) mask[idx(x, y, w)] = 1;
      }
    confidence = 0.15;
  }
  const c = model.at(w / 2, h / 2);
  return { mask, background: rgbToHex(oklabToRgb(c[0], c[1], c[2])), confidence, bbox: bboxOf(mask, w, h) };
}

interface BgModel {
  at: (x: number, y: number) => number[];
  spread: number;
}

/**
 * Background as a lighting gradient: each OKLab channel = c0 + c1·x + c2·y,
 * fitted robustly to the border. Window light and vignetting are explained
 * by the plane instead of being mistaken for "different colour".
 */
function fitBackground(lab: Float32Array, w: number, h: number): BgModel {
  const pts: { x: number; y: number; v: number[] }[] = [];
  const step = Math.max(1, Math.floor((w + h) / 300));
  const add = (x: number, y: number) => {
    const i = y * w + x;
    pts.push({ x: x / w, y: y / h, v: [lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]] });
  };
  for (let x = 0; x < w; x += step) {
    add(x, 0);
    add(x, h - 1);
  }
  for (let y = 0; y < h; y += step) {
    add(0, y);
    add(w - 1, y);
  }
  const fit = (ps: typeof pts) =>
    [0, 1, 2].map((k) => {
      // Normal equations for v = a + b·x + c·y
      let s1 = 0,
        sx = 0,
        sy = 0,
        sxx = 0,
        syy = 0,
        sxy = 0,
        sv = 0,
        sxv = 0,
        syv = 0;
      for (const p of ps) {
        s1++;
        sx += p.x;
        sy += p.y;
        sxx += p.x * p.x;
        syy += p.y * p.y;
        sxy += p.x * p.y;
        sv += p.v[k];
        sxv += p.x * p.v[k];
        syv += p.y * p.v[k];
      }
      const M = [
          [s1, sx, sy],
          [sx, sxx, sxy],
          [sy, sxy, syy],
        ],
        r = [sv, sxv, syv];
      return solve3(M, r) ?? [sv / Math.max(1, s1), 0, 0];
    });
  let coef = fit(pts);
  const pred = (x: number, y: number) => coef.map((c) => c[0] + c[1] * x + c[2] * y);
  const resid = (p: (typeof pts)[number]) => dist3(p.v, pred(p.x, p.y));
  // Robust refit: drop the worst 25% (garment touching the edge, clutter)
  const rs = pts.map(resid).sort((a, b) => a - b);
  const cut = rs[Math.floor(rs.length * 0.75)] ?? Infinity;
  const inliers = pts.filter((p) => resid(p) <= cut);
  if (inliers.length > 10) coef = fit(inliers);
  const rs2 = inliers.map(resid).sort((a, b) => a - b);
  return { at: (x, y) => pred(x / w, y / h), spread: rs2[Math.floor(rs2.length * 0.8)] ?? 0 };
}

function solve3(M: number[][], r: number[]): number[] | null {
  const det = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  if (Math.abs(D) < 1e-12) return null;
  return [0, 1, 2].map((c) => det(M.map((row, i) => row.map((v, j) => (j === c ? r[i] : v)))) / D);
}

function floodBackground(
  lab: Float32Array,
  w: number,
  h: number,
  model: BgModel,
  mode: 'shadow' | 'strict' | 'tight',
): Uint8Array {
  const n = w * h;
  const tolK = mode === 'tight' ? 0.6 : 1;
  const tol = Math.min(0.17, Math.max(0.035, model.spread * 1.6 + 0.035)) * tolK;
  const tolC = Math.max(0.016, model.spread * 1.2 + 0.01) * tolK;
  const m00 = model.at(0, 0),
    m10 = model.at(w, 0),
    m01 = model.at(0, h);
  const gx = [0, 1, 2].map((k) => (m10[k] - m00[k]) / w),
    gy = [0, 1, 2].map((k) => (m01[k] - m00[k]) / h);
  const bgAt = (i: number) => {
    const x = i % w,
      y = (i - x) / w;
    return [m00[0] + gx[0] * x + gy[0] * y, m00[1] + gx[1] * x + gy[1] * y, m00[2] + gx[2] * x + gy[2] * y];
  };
  // Background-like: same colour as the surface; in shadow mode it may also be
  // the same surface in shadow (darker, chroma shrinking proportionally).
  const bgLike = (i: number) => {
    const r = bgAt(i);
    const L = lab[i * 3],
      a = lab[i * 3 + 1],
      b = lab[i * 3 + 2];
    const dFull = (L - r[0]) ** 2 + ((a - r[1]) ** 2 + (b - r[2]) ** 2) * 1.15;
    if (dFull < tol * tol) return true;
    if (mode !== 'shadow') return false;
    if (L > r[0] + tol || L < r[0] * 0.45) return false;
    const k = L / Math.max(0.05, r[0]);
    return (a - r[1] * k) ** 2 + (b - r[2] * k) ** 2 < tolC * tolC;
  };
  const step2 = (j: number, i: number) =>
    (lab[j * 3] - lab[i * 3]) ** 2 +
    (lab[j * 3 + 1] - lab[i * 3 + 1]) ** 2 +
    (lab[j * 3 + 2] - lab[i * 3 + 2]) ** 2;
  // Garment edges are sharp steps; shadows and light gradients are gentler.
  const edge2 = (mode === 'shadow' ? 0.1 : Math.max(0.03, tol * 0.8)) ** 2;
  const local2 = Math.max(0.012, tol * 0.38) ** 2;
  const bg = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0,
    tail = 0;
  const seed = (i: number) => {
    if (!bg[i] && bgLike(i)) {
      bg[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % w,
      y = (i - x) / w;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of nb) {
      if (j < 0 || bg[j]) continue;
      const st = step2(j, i);
      if ((st < edge2 && bgLike(j)) || st < local2) {
        bg[j] = 1;
        queue[tail++] = j;
      }
    }
  }
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (!bg[i]) mask[i] = 1;
  return mask;
}

/** Background = anything close to one of the border's colour clusters. */
function colourModelMask(lab: Float32Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const pts: number[][] = [];
  const step = Math.max(1, Math.floor((w + h) / 400));
  for (let d = 0; d < 3; d++) {
    for (let x = 0; x < w; x += step)
      for (const y of [d, h - 1 - d]) {
        const i = y * w + x;
        pts.push([lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]]);
      }
    for (let y = 0; y < h; y += step)
      for (const x of [d, w - 1 - d]) {
        const i = y * w + x;
        pts.push([lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]]);
      }
  }
  const C = kmeans(pts, 6, 10);
  // Per-cluster radius (85th percentile of member distances), so tight clusters stay tight
  const members: number[][] = C.map(() => []);
  for (const q of pts) {
    let bi = 0,
      bd = Infinity;
    C.forEach((c, k) => {
      const d = dist3(q, c);
      if (d < bd) {
        bd = d;
        bi = k;
      }
    });
    members[bi].push(bd);
  }
  // Ignore tiny clusters (likely garment touching the edge)
  const keep = C.map((_, k) => members[k].length >= pts.length * 0.04);
  const rad = members.map((m) => {
    const s = m.sort((a, b) => a - b);
    return Math.max(0.035, (s[Math.floor(s.length * 0.85)] ?? 0) * 1.6);
  });
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let bg = false;
    for (let k = 0; k < C.length && !bg; k++) {
      if (!keep[k]) continue;
      const c = C[k];
      const L = lab[i * 3],
        a = lab[i * 3 + 1],
        b = lab[i * 3 + 2];
      const d = Math.sqrt((L - c[0]) ** 2 + (a - c[1]) ** 2 + (b - c[2]) ** 2);
      if (d < rad[k]) bg = true;
      // Same surface in shadow: darker, chroma shrinking in proportion
      else if (L < c[0] && L > c[0] * 0.4) {
        const kk = L / c[0];
        if (Math.hypot(a - c[1] * kk, b - c[2] * kk) < rad[k] * 0.6) bg = true;
      }
    }
    mask[i] = bg ? 0 : 1;
  }
  return mask;
}

/** Fill background holes enclosed by garment that are too small to be real gaps. */
function fillSmallHoles(mask: Uint8Array, w: number, h: number) {
  const n = w * h,
    maxArea = n * 0.015;
  const seen = new Uint8Array(n);
  const stack: number[] = [],
    region: number[] = [];
  for (let s0 = 0; s0 < n; s0++) {
    if (mask[s0] || seen[s0]) continue;
    region.length = 0;
    let touches = false;
    stack.push(s0);
    seen[s0] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      region.push(i);
      const x = i % w,
        y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
      if (x > 0 && !mask[i - 1] && !seen[i - 1]) {
        seen[i - 1] = 1;
        stack.push(i - 1);
      }
      if (x < w - 1 && !mask[i + 1] && !seen[i + 1]) {
        seen[i + 1] = 1;
        stack.push(i + 1);
      }
      if (y > 0 && !mask[i - w] && !seen[i - w]) {
        seen[i - w] = 1;
        stack.push(i - w);
      }
      if (y < h - 1 && !mask[i + w] && !seen[i + w]) {
        seen[i + w] = 1;
        stack.push(i + w);
      }
    }
    if (!touches && region.length < maxArea) for (const i of region) mask[i] = 1;
  }
}

/** Edge pixels relative to √area — high for fragmented, noisy masks. */
function raggedness(mask: Uint8Array, w: number, h: number): number {
  let edge = 0,
    area = 0;
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      area += mask[i];
      if (mask[i] !== mask[i + 1] || mask[i] !== mask[i + w]) edge++;
    }
  return edge / Math.sqrt(Math.max(1, area));
}

function kmeans(pts: number[][], k: number, iters = 8): number[][] {
  if (!pts.length) return [];
  const centers = Array.from({ length: Math.min(k, pts.length) }, (_, i) =>
    pts[Math.floor(((i + 0.5) * pts.length) / k)].slice(),
  );
  for (let it = 0; it < iters; it++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const q of pts) {
      let bi = 0,
        bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist3(q, centers[c]);
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      const s = sums[bi];
      s[0] += q[0];
      s[1] += q[1];
      s[2] += q[2];
      s[3]++;
    }
    sums.forEach((s, c) => {
      if (s[3]) centers[c] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
    });
  }
  return centers;
}

/** Re-decide pixels within a few px of the boundary using garment/background colour models. */
function refineEdges(mask: Uint8Array, lab: Float32Array, w: number, h: number) {
  const n = w * h;
  const band = Math.max(2, Math.round(Math.max(w, h) / 160));
  // Distance (in px, chessboard) to the boundary, capped at band+1
  const near = new Uint8Array(n);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if ((x < w - 1 && mask[i] !== mask[i + 1]) || (y < h - 1 && mask[i] !== mask[i + w])) near[i] = 1;
    }
  for (let r = 0; r < band; r++) {
    const add: number[] = [];
    for (let i = 0; i < n; i++)
      if (near[i]) {
        const x = i % w;
        if (x > 0 && !near[i - 1]) add.push(i - 1);
        if (x < w - 1 && !near[i + 1]) add.push(i + 1);
        if (i >= w && !near[i - w]) add.push(i - w);
        if (i < n - w && !near[i + w]) add.push(i + w);
      }
    for (const j of add) near[j] = 1;
  }
  // Colour models from confident (non-band) pixels
  const fgPts: number[][] = [],
    bgPts: number[][] = [];
  const stride = Math.max(1, Math.floor(n / 5000));
  for (let i = 0; i < n; i += stride) {
    if (near[i]) continue;
    const v = [lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]];
    (mask[i] ? fgPts : bgPts).push(v);
  }
  if (fgPts.length < 20 || bgPts.length < 20) return;
  const F = kmeans(fgPts, 5),
    B = kmeans(bgPts, 4);
  const md = (i: number, C: number[][]) => {
    let best = Infinity;
    for (const c of C) {
      const d = (lab[i * 3] - c[0]) ** 2 + (lab[i * 3 + 1] - c[1]) ** 2 + (lab[i * 3 + 2] - c[2]) ** 2;
      if (d < best) best = d;
    }
    return best;
  };
  for (let i = 0; i < n; i++) {
    if (!near[i]) continue;
    const df = md(i, F),
      db = md(i, B);
    // Hysteresis: only flip when one model is clearly better
    if (mask[i] && db * 2.2 < df) mask[i] = 0;
    else if (!mask[i] && df * 2.2 < db) mask[i] = 1;
  }
  // 3×3 majority vote in the band to smooth jagged flips
  const copy = mask.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!near[i]) continue;
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += copy[i + dy * w + dx];
      mask[i] = s >= 5 ? 1 : 0;
    }
}

/**
 * Automatic colour correction. If the background is close to neutral (a white
 * wall, grey floor, bed sheet) any colour cast on it is the light's, so we
 * neutralise it across the whole photo — making garment colours accurate.
 * Very dark photos get a gentle exposure lift.
 */
export function autoCorrect(p: Pixels): { pixels: Pixels; corrected: boolean; cast: number } {
  const { width: w, height: h, data } = p;
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const enc = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)) * 255);
  // Border mean in linear RGB, rejecting outliers by keeping pixels near the median lightness
  const samples: [number, number, number][] = [];
  const step = Math.max(1, Math.floor((w + h) / 300));
  const push = (x: number, y: number) => {
    const o = (y * w + x) * 4;
    samples.push([lin(data[o]), lin(data[o + 1]), lin(data[o + 2])]);
  };
  for (let x = 0; x < w; x += step) {
    push(x, 0);
    push(x, h - 1);
    push(x, Math.min(h - 1, 3));
    push(x, Math.max(0, h - 4));
  }
  for (let y = 0; y < h; y += step) {
    push(0, y);
    push(w - 1, y);
  }
  const Ls = samples.map((s) => 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2]).sort((a, b) => a - b);
  const mL = Ls[Math.floor(Ls.length / 2)];
  const good = samples.filter(
    (s) => Math.abs(0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2] - mL) < mL * 0.25,
  );
  const mean = [0, 1, 2].map((k) => good.reduce((a, s) => a + s[k], 0) / Math.max(1, good.length));
  const Y = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
  const bgHex = rgbToHex({ r: enc(mean[0]), g: enc(mean[1]), b: enc(mean[2]) });
  const [, a, b] = rgbToOklab(hexToRgbLocal(bgHex));
  const cast = Math.sqrt(a * a + b * b);
  // Only correct near-neutral backgrounds (a blue bed sheet is genuinely blue)
  let gains = [1, 1, 1];
  // …and only uniform surfaces: wood grain, rugs and patterned sheets are real colour, not a cast
  // Texture check: fit a smooth lighting plane to the border luminance and
  // measure what's left. A lit wall leaves only sensor noise; wood grain,
  // rugs and patterned sheets leave a lot — those are real colour, not a cast.
  const pl: { x: number; y: number; v: number }[] = [];
  const addS = (x: number, y: number) => {
    const o = (y * w + x) * 4;
    pl.push({
      x: x / w,
      y: y / h,
      v: 0.2126 * lin(data[o]) + 0.7152 * lin(data[o + 1]) + 0.0722 * lin(data[o + 2]),
    });
  };
  for (let x = 0; x < w; x += step) {
    addS(x, 0);
    addS(x, h - 1);
  }
  for (let y = 0; y < h; y += step) {
    addS(0, y);
    addS(w - 1, y);
  }
  let s1 = 0,
    sx = 0,
    sy = 0,
    sxx = 0,
    syy = 0,
    sxy = 0,
    sv = 0,
    sxv = 0,
    syv = 0;
  for (const q of pl) {
    s1++;
    sx += q.x;
    sy += q.y;
    sxx += q.x * q.x;
    syy += q.y * q.y;
    sxy += q.x * q.y;
    sv += q.v;
    sxv += q.x * q.v;
    syv += q.y * q.v;
  }
  const cf = solve3(
    [
      [s1, sx, sy],
      [sx, sxx, sxy],
      [sy, sxy, syy],
    ],
    [sv, sxv, syv],
  ) ?? [sv / Math.max(1, s1), 0, 0];
  const res = pl.map((q) => Math.abs(q.v - (cf[0] + cf[1] * q.x + cf[2] * q.y))).sort((x1, x2) => x1 - x2);
  // Use the 70th percentile so a garment touching one edge doesn't count as texture
  const rough = (res[Math.floor(res.length * 0.7)] ?? 0) / Math.max(1e-4, Y);
  const uniform = rough < 0.05;
  if (cast > 0.008 && cast < 0.075 && Y > 0.08 && uniform)
    gains = mean.map((m) => Math.max(0.6, Math.min(1.6, Y / Math.max(1e-4, m))));
  // Exposure: lift genuinely dark photos so the brightest garment detail isn't muddy
  const allL: number[] = [];
  for (let i = 0; i < w * h; i += Math.max(1, Math.floor((w * h) / 4000))) {
    const o = i * 4;
    allL.push(0.2126 * lin(data[o]) + 0.7152 * lin(data[o + 1]) + 0.0722 * lin(data[o + 2]));
  }
  allL.sort((x, y) => x - y);
  const p98 = allL[Math.floor(allL.length * 0.98)] ?? 1;
  const expo = p98 < 0.45 ? Math.min(1.8, 0.62 / Math.max(0.05, p98)) : 1;
  if (gains.every((g) => Math.abs(g - 1) < 0.01) && expo === 1) return { pixels: p, corrected: false, cast };
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = lin(i);
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = enc(lut[data[i]] * gains[0] * expo);
    out[i + 1] = enc(lut[data[i + 1]] * gains[1] * expo);
    out[i + 2] = enc(lut[data[i + 2]] * gains[2] * expo);
    out[i + 3] = data[i + 3];
  }
  return { pixels: { data: out, width: w, height: h }, corrected: true, cast };
}

function hexToRgbLocal(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

// ---------------------------------------------------------------------------
// Touch-up tools (used by the photo studio editor)
// ---------------------------------------------------------------------------

/** Magic wand: set every connected pixel similar to (x, y) to `value` in the mask. */
export function magicWand(
  p: Pixels,
  mask: Uint8Array,
  x: number,
  y: number,
  value: 0 | 1,
  tolerance = 0.08,
): number {
  const { width: w, height: h } = p;
  const start = idx(Math.round(x), Math.round(y), w);
  if (start < 0 || start >= w * h) return 0;
  const ref = labAt(p, start);
  const seen = new Uint8Array(w * h);
  const stack = [start];
  seen[start] = 1;
  let changed = 0;
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const i = stack.pop()!;
    if (mask[i] !== value) {
      mask[i] = value;
      changed++;
    }
    const cx = i % w,
      cy = (i - cx) / w;
    const nb = [cx > 0 ? i - 1 : -1, cx < w - 1 ? i + 1 : -1, cy > 0 ? i - w : -1, cy < h - 1 ? i + w : -1];
    for (const j of nb) {
      if (j < 0 || seen[j]) continue;
      seen[j] = 1;
      const l = labAt(p, j);
      if ((l[0] - ref[0]) ** 2 + (l[1] - ref[1]) ** 2 + (l[2] - ref[2]) ** 2 < t2) stack.push(j);
    }
  }
  return changed;
}

/** Paint a filled circle into the mask (brush). */
export function paintMask(
  mask: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  value: 0 | 1,
) {
  const r2 = r * r;
  for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(h - 1, Math.ceil(y + r)); yy++) {
    for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(w - 1, Math.ceil(x + r)); xx++) {
      if ((xx - x) ** 2 + (yy - y) ** 2 <= r2) mask[yy * w + xx] = value;
    }
  }
}

/** Rotate pixels and mask 90° clockwise. */
export function rotate90(p: Pixels, mask: Uint8Array): { pixels: Pixels; mask: Uint8Array } {
  const { width: w, height: h, data } = p;
  const out = new Uint8ClampedArray(data.length);
  const m2 = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const nx = h - 1 - y,
        ny = x;
      const si = y * w + x,
        di = ny * h + nx;
      out[di * 4] = data[si * 4];
      out[di * 4 + 1] = data[si * 4 + 1];
      out[di * 4 + 2] = data[si * 4 + 2];
      out[di * 4 + 3] = data[si * 4 + 3];
      m2[di] = mask[si];
    }
  return { pixels: { data: out, width: h, height: w }, mask: m2 };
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
  const gy = Math.max(2, Math.round(h * 0.07)),
    gx = Math.max(2, Math.round(w * 0.025));
  for (let x = 0; x < w; x++)
    fill(
      h,
      (y) => mask[y * w + x],
      (y) => (mask[y * w + x] = 1),
      gy,
    );
  for (let y = 0; y < h; y++)
    fill(
      w,
      (x) => mask[y * w + x],
      (x) => (mask[y * w + x] = 1),
      gx,
    );
}

function keepMainComponents(mask: Uint8Array, w: number, h: number) {
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s] >= 0) continue;
    const id = sizes.length;
    let size = 0;
    stack.push(s);
    label[s] = id;
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % w,
        y = (i - x) / w;
      if (x > 0 && mask[i - 1] && label[i - 1] < 0) {
        label[i - 1] = id;
        stack.push(i - 1);
      }
      if (x < w - 1 && mask[i + 1] && label[i + 1] < 0) {
        label[i + 1] = id;
        stack.push(i + 1);
      }
      if (y > 0 && mask[i - w] && label[i - w] < 0) {
        label[i - w] = id;
        stack.push(i - w);
      }
      if (y < h - 1 && mask[i + w] && label[i + w] < 0) {
        label[i + w] = id;
        stack.push(i + w);
      }
    }
    sizes.push(size);
  }
  if (!sizes.length) return;
  const max = Math.max(...sizes);
  for (let i = 0; i < mask.length; i++) if (mask[i] && sizes[label[i]] < max * 0.03) mask[i] = 0;
}

export function bboxOf(mask: Uint8Array, w: number, h: number) {
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (mask[idx(x, y, w)]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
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
  const rand = () => {
    rnd = (rnd * 16807) % 2147483647;
    return rnd / 2147483647;
  };
  // k-means++ init
  const centers: number[][] = [pts[Math.floor(rand() * pts.length)]];
  while (centers.length < Math.min(k, pts.length)) {
    const d = pts.map((q) => Math.min(...centers.map((c) => dist3(q, c))) ** 2);
    const total = d.reduce((a, b) => a + b, 0);
    if (total === 0) break;
    let r = rand() * total,
      j = 0;
    while (r > d[j] && j < d.length - 1) {
      r -= d[j];
      j++;
    }
    centers.push(pts[j]);
  }
  const assign = new Int32Array(pts.length);
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < pts.length; i++) {
      let best = 0,
        bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist3(pts[i], centers[c]);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      assign[i] = best;
    }
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pts.length; i++) {
      const s = sums[assign[i]];
      s[0] += pts[i][0];
      s[1] += pts[i][1];
      s[2] += pts[i][2];
      s[3]++;
    }
    for (let c = 0; c < centers.length; c++)
      if (sums[c][3])
        centers[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]];
  }
  const counts = centers.map(() => 0);
  for (let i = 0; i < pts.length; i++) counts[assign[i]]++;
  let sw: ColorSwatch[] = centers.map((c, i) => ({
    hex: rgbToHex(oklabToRgb(c[0], c[1], c[2])),
    share: counts[i] / pts.length,
  }));
  sw = sw.filter((s) => s.share > 0).sort((a, b) => b.share - a.share);
  // Merge near-identical swatches into the larger one.
  const merged: ColorSwatch[] = [];
  for (const s of sw) {
    const m = merged.find((x) => deltaE(x.hex, s.hex) < 0.06);
    if (m) m.share += s.share;
    else merged.push({ ...s });
  }
  return merged
    .filter((s) => s.share >= 0.04)
    .map((s) => ({ hex: s.hex, share: Math.round(s.share * 100) / 100 }));
}

export interface ShapeFeatures {
  aspect: number; // bbox width / height
  fill: number; // mask pixels / bbox area
  topWidth: number; // relative width of the mask at 15% height of bbox
  midWidth: number; // at 50%
  bottomWidth: number; // at 90%
  legGap: boolean; // background gap at the bottom centre (trousers)
  shoulderDrop: number; // how much wider the upper third is than the lower third
  coverage: number; // mask pixels / image
}

function rowWidth(mask: Uint8Array, w: number, y: number, x0: number, x1: number) {
  let first = -1,
    last = -1;
  for (let x = x0; x <= x1; x++)
    if (mask[idx(x, y, w)]) {
      if (first < 0) first = x;
      last = x;
    }
  return first < 0 ? 0 : last - first + 1;
}

export function shapeFeatures(mask: Uint8Array, w: number, h: number): ShapeFeatures {
  const b = bboxOf(mask, w, h);
  let count = 0;
  for (let i = 0; i < mask.length; i++) count += mask[i];
  const yAt = (f: number) => Math.min(h - 1, b.y + Math.floor(b.h * f));
  const x1 = b.x + b.w - 1;
  const rw = (f: number) => rowWidth(mask, w, yAt(f), b.x, x1) / b.w;
  // Leg gap: in the lower part, rows split into two runs separated by a real
  // gap somewhere in the middle third (robust to off-centre legs and shadows)
  let gapRows = 0,
    rows = 0;
  const minGap = Math.max(2, Math.round(b.w * 0.03));
  for (let y = yAt(0.7); y <= yAt(0.97); y++) {
    rows++;
    let run = 0,
      inGap = false,
      found = false,
      seenFg = false;
    for (let x = b.x; x <= x1; x++) {
      const on = mask[idx(x, y, w)];
      if (on) {
        if (inGap && run >= minGap && seenFg) {
          const mid = x - run / 2 - b.x;
          if (mid > b.w * 0.25 && mid < b.w * 0.75) found = true;
        }
        seenFg = true;
        inGap = false;
        run = 0;
      } else if (seenFg) {
        inGap = true;
        run++;
      }
    }
    if (found) gapRows++;
  }
  const upper = (rw(0.2) + rw(0.3)) / 2,
    lower = (rw(0.7) + rw(0.8)) / 2;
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
  edgeDensity: number; // mean gradient magnitude inside the garment (0..~0.3)
  horizontalBias: number; // >0: horizontal stripes dominate, <0: vertical
  gridiness: number; // both directions strong (checks)
  colorSpread: number; // OKLab std-dev inside mask
  sheen: number; // proportion of specular highlights (leather/satin)
  vBands: number; // light/dark alternations down the centre (horizontal stripes)
  hBands: number; // alternations across the centre (vertical stripes)
}

export function textureFeatures(p: Pixels, mask: Uint8Array): TextureFeatures {
  const { width: w, height: h } = p;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++)
    lum[i] = (0.2126 * p.data[i * 4] + 0.7152 * p.data[i * 4 + 1] + 0.0722 * p.data[i * 4 + 2]) / 255;
  let gx = 0,
    gy = 0,
    cnt = 0,
    mean = 0,
    sheen = 0;
  const labs: number[][] = [];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = idx(x, y, w);
      // erode by one pixel so the silhouette edge itself is not counted as texture
      if (!mask[i] || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) continue;
      const dx = Math.abs(lum[i + 1] - lum[i - 1]) / 2;
      const dy = Math.abs(lum[i + w] - lum[i - w]) / 2;
      gx += dx;
      gy += dy;
      cnt++;
      mean += lum[i];
      if ((x + y) % 7 === 0) labs.push(labAt(p, i));
    }
  if (!cnt)
    return {
      edgeDensity: 0,
      horizontalBias: 0,
      gridiness: 0,
      colorSpread: 0,
      sheen: 0,
      vBands: 0,
      hBands: 0,
    };
  mean /= cnt;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = idx(x, y, w);
      if (mask[i] && lum[i] > mean + 0.28 && lum[i] > 0.75) sheen++;
    }
  gx /= cnt;
  gy /= cnt;
  const c = [0, 1, 2].map((k) => labs.reduce((s, v) => s + v[k], 0) / Math.max(1, labs.length));
  const spread = Math.sqrt(labs.reduce((s, v) => s + dist3(v, c) ** 2, 0) / Math.max(1, labs.length));
  const total = gx + gy || 1e-6;
  return {
    edgeDensity: gx + gy,
    // Horizontal stripes produce vertical gradients (gy), so bias = gy - gx
    horizontalBias: (gy - gx) / total,
    gridiness: (Math.min(gx, gy) / (Math.max(gx, gy) || 1e-6)) * Math.min(1, (gx + gy) / 0.08),
    colorSpread: spread,
    sheen: sheen / cnt,
    ...bands(lum, mask, w, h),
  };
}

/** Count clear light/dark alternations along lines through the garment (hysteresis, min run). */
function bands(
  lum: Float32Array,
  mask: Uint8Array,
  w: number,
  h: number,
): { vBands: number; hBands: number } {
  const count = (vals: number[]) => {
    if (vals.length < 20) return 0;
    const sorted = [...vals].sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.15)],
      hi = sorted[Math.floor(sorted.length * 0.85)];
    if (hi - lo < 0.12) return 0; // not enough contrast to be a pattern
    const mid = (lo + hi) / 2,
      hyst = (hi - lo) * 0.2,
      minRun = Math.max(2, Math.round(vals.length / 120));
    let state = 0,
      run = 0,
      flips = 0;
    for (const v of vals) {
      const s = v > mid + hyst ? 1 : v < mid - hyst ? -1 : 0;
      if (s && s !== state) {
        if (state && run >= minRun) flips++;
        state = s;
        run = 1;
      } else if (s === state) run++;
    }
    return flips;
  };
  const b = bboxOf(mask, w, h);
  const vLines: number[][] = [],
    hLines: number[][] = [];
  for (const f of [0.4, 0.5, 0.6]) {
    const x = b.x + Math.floor(b.w * f),
      y = b.y + Math.floor(b.h * f);
    const col: number[] = [],
      row: number[] = [];
    for (let yy = b.y; yy < b.y + b.h; yy++) if (mask[yy * w + x]) col.push(lum[yy * w + x]);
    for (let xx = b.x; xx < b.x + b.w; xx++) if (mask[y * w + xx]) row.push(lum[y * w + xx]);
    vLines.push(col);
    hLines.push(row);
  }
  // Median of the three lines is robust to a logo or a fold
  const med3 = (ls: number[][]) => ls.map(count).sort((a, c) => a - c)[1];
  return { vBands: med3(vLines), hBands: med3(hLines) };
}

/** Composite the garment onto a clean studio background (product-style image). */
export function compositeClean(
  p: Pixels,
  mask: Uint8Array,
  bg = [246, 242, 234],
  transparent = false,
): Uint8ClampedArray {
  const { width: w, height: h } = p;
  const out = new Uint8ClampedArray(w * h * 4);
  // 1px feather: average mask over a 3x3 window for soft edges
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = idx(x, y, w);
      let s = 0,
        c = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          s += mask[idx(xx, yy, w)];
          c++;
        }
      const a = s / c;
      const o = i * 4;
      if (transparent) {
        out[o] = p.data[o];
        out[o + 1] = p.data[o + 1];
        out[o + 2] = p.data[o + 2];
        out[o + 3] = Math.round(a * 255);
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
  const x0 = Math.floor(w * (0.5 - frac / 2)),
    x1 = Math.floor(w * (0.5 + frac / 2));
  const y0 = Math.floor(h * (0.5 - frac / 2)),
    y1 = Math.floor(h * (0.5 + frac / 2));
  const sub = new Uint8Array((x1 - x0) * (y1 - y0) * 4);
  let o = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = idx(x, y, w) * 4;
      sub[o++] = p.data[i];
      sub[o++] = p.data[i + 1];
      sub[o++] = p.data[i + 2];
      sub[o++] = 255;
    }
  const sw = dominantColors({ data: sub, width: x1 - x0, height: y1 - y0 }, undefined, 3);
  return sw[0]?.hex ?? '#8E8E8E';
}
