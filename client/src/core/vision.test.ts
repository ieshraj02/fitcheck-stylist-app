import { describe, expect, it } from 'vitest';
import { autoCorrect, dominantColors, magicWand, paintMask, rotate90, segment } from './vision';
import { colorFamily, rgbToOklab } from './color';
import { recognize } from './recognize';

// A realistic "phone photo": warm-cast, unevenly lit, noisy background, a
// garment, and the soft shadow it casts down-right.
function photo(opts: {
  garment: [number, number, number];
  bg?: [number, number, number];
  shape: 'tee' | 'trousers';
  shadow?: boolean;
  cast?: boolean;
  seed?: number;
}) {
  const W = 360,
    H = 430;
  const data = new Uint8ClampedArray(W * H * 4);
  let s = opts.seed ?? 3;
  const noise = () => {
    s = (s * 16807) % 2147483647;
    return (s / 2147483647 - 0.5) * 14;
  };
  const inside = (x: number, y: number) => {
    if (opts.shape === 'tee') {
      if (y >= 70 && y < 130 && x >= 40 && x < 320) return y - 70 < (x < 180 ? x - 40 : 320 - x) * 1.2 + 25; // sleeves
      return x >= 105 && x < 255 && y >= 70 && y < 380;
    }
    if (y >= 50 && y < 150) return x >= 110 && x < 250;
    return y >= 150 && y < 400 && ((x >= 110 && x < 172) || (x >= 188 && x < 250));
  };
  const truth = new Uint8Array(W * H);
  const bg = opts.bg ?? [236, 232, 224];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        o = i * 4;
      const light = 1 - 0.12 * (x / W) - 0.06 * (y / H); // vignette / window light
      let c: number[];
      if (inside(x, y)) {
        truth[i] = 1;
        c = opts.garment.map((v) => v * (0.92 + 0.08 * light));
      } else {
        c = bg.map((v) => v * light);
        if (opts.shadow && inside(x - 14, y - 12)) c = c.map((v) => v * 0.8);
        else if (opts.shadow && (inside(x - 10, y - 8) || inside(x - 18, y - 16))) c = c.map((v) => v * 0.88);
      }
      if (opts.cast) c = [c[0] * 1.06, c[1] * 1.0, c[2] * 0.86]; // tungsten light
      data[o] = c[0] + noise();
      data[o + 1] = c[1] + noise();
      data[o + 2] = c[2] + noise();
      data[o + 3] = 255;
    }
  return { p: { data, width: W, height: H }, truth };
}

const iou = (a: Uint8Array, b: Uint8Array) => {
  let i = 0,
    u = 0;
  for (let k = 0; k < a.length; k++) {
    if (a[k] && b[k]) i++;
    if (a[k] || b[k]) u++;
  }
  return i / u;
};

describe('photo studio vision', () => {
  it('cuts out a garment cleanly despite noise, uneven light and a cast shadow', () => {
    const { p, truth } = photo({ garment: [34, 48, 77], shape: 'tee', shadow: true });
    const seg = segment(p);
    expect(iou(seg.mask, truth)).toBeGreaterThan(0.93);
    // The shadow must be background, not garment
    let shadowAsGarment = 0,
      shadowPx = 0;
    for (let y = 0; y < 430; y++)
      for (let x = 0; x < 360; x++) {
        const i = y * 360 + x;
        if (!truth[i] && x > 255 && x < 275 && y > 150 && y < 380) {
          shadowPx++;
          if (seg.mask[i]) shadowAsGarment++;
        }
      }
    expect(shadowAsGarment / shadowPx).toBeLessThan(0.15);
  });

  it('light garment on light background: keeps the whole garment; one tap removes the shadow', () => {
    const { p, truth } = photo({
      garment: [200, 196, 186],
      bg: [244, 242, 238],
      shape: 'trousers',
      shadow: true,
      seed: 9,
    });
    const seg = segment(p);
    let missed = 0,
      total = 0;
    for (let i = 0; i < truth.length; i++)
      if (truth[i]) {
        total++;
        if (!seg.mask[i]) missed++;
      }
    expect(missed / total).toBeLessThan(0.02); // never eats the garment
    expect(iou(seg.mask, truth)).toBeGreaterThan(0.75);
    expect(seg.confidence).toBeLessThan(0.9); // UI suggests a touch-up
    // Shadow and light-grey fabric are ambiguous by colour alone → one magic-wand tap on the shadow
    magicWand(p, seg.mask, 262, 300, 0, 0.06);
    expect(iou(seg.mask, truth)).toBeGreaterThan(0.85);
  });

  it('removes a tungsten colour cast so colours are true', () => {
    const { p } = photo({ garment: [128, 128, 128], shape: 'tee', cast: true });
    const before = dominantColors(p, segment(p).mask)[0].hex;
    const { pixels, corrected } = autoCorrect(p);
    expect(corrected).toBe(true);
    const after = dominantColors(pixels, segment(pixels).mask)[0].hex;
    const chroma = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      const [, a, b] = rgbToOklab({ r: n >> 16, g: (n >> 8) & 255, b: n & 255 });
      return Math.hypot(a, b);
    };
    expect(chroma(after)).toBeLessThan(chroma(before) * 0.5);
    expect(colorFamily(after)).toBe('grey');
  });

  it('leaves genuinely coloured backgrounds alone', () => {
    const { p } = photo({ garment: [240, 240, 240], bg: [40, 90, 160], shape: 'tee' });
    expect(autoCorrect(p).corrected).toBe(false);
  });

  it('recognises garments from realistic photos', () => {
    expect(recognize(photo({ garment: [34, 48, 77], shape: 'tee', shadow: true }).p).category).toBe('top');
    expect(recognize(photo({ garment: [60, 64, 70], shape: 'trousers', shadow: true }).p).category).toBe(
      'bottom',
    );
  });

  it('touch-up tools: magic wand, brush, rotate', () => {
    const { p } = photo({ garment: [34, 48, 77], shape: 'tee' });
    const mask = new Uint8Array(360 * 430);
    const changed = magicWand(p, mask, 180, 250, 1, 0.1);
    expect(changed).toBeGreaterThan(30000);
    expect(mask[5]).toBe(0);
    paintMask(mask, 360, 430, 180, 250, 20, 0);
    expect(mask[250 * 360 + 180]).toBe(0);
    const r = rotate90(p, mask);
    expect([r.pixels.width, r.pixels.height]).toEqual([430, 360]);
  });
});

it('cuts trousers cleanly off a wood-grain floor (with a soft shadow)', () => {
  const W = 450,
    H = 550,
    data = new Uint8ClampedArray(W * H * 4);
  const inside = (x: number, y: number) =>
    (y >= 75 && y < 225 && x >= 150 && x < 300) ||
    (y >= 225 && y < 500 && ((x >= 140 && x < 218) || (x >= 232 && x < 310)));
  const truth = new Uint8Array(W * H);
  let s = 5;
  const noise = () => {
    s = (s * 16807) % 2147483647;
    return (s / 2147483647 - 0.5) * 16;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        o = i * 4,
        v = 150 + 25 * Math.sin(y / 11.5) + 10 * Math.sin(y / 2.65);
      const shadow = inside(x - 12, y - 13) ? 0.7 : inside(x - 6, y - 7) ? 0.85 : 1;
      const c = inside(x, y) ? [91, 96, 104] : [(v + 40) * shadow, (v + 10) * shadow, (v - 30) * shadow];
      truth[i] = inside(x, y) ? 1 : 0;
      const nn = noise();
      data[o] = c[0] + nn;
      data[o + 1] = c[1] + nn;
      data[o + 2] = c[2] + nn;
      data[o + 3] = 255;
    }
  const p = { data, width: W, height: H };
  const seg = segment(p);
  expect(iou(seg.mask, truth)).toBeGreaterThan(0.9);
  expect(recognize(p).category).toBe('bottom');
});

it('spots wide stripes and checks at full resolution', () => {
  const W = 600,
    H = 700;
  const make = (fn: (x: number, y: number) => boolean) => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4,
          g = x > 150 && x < 450 && y > 100 && y < 620;
        const c = !g ? [232, 230, 226] : fn(x, y) ? [31, 42, 68] : [243, 239, 230];
        data[o] = c[0];
        data[o + 1] = c[1];
        data[o + 2] = c[2];
        data[o + 3] = 255;
      }
    return { data, width: W, height: H };
  };
  expect(recognize(make((_x, y) => y % 36 < 14)).pattern).toBe('striped');
  expect(recognize(make((x, y) => x % 40 < 14 !== y % 40 < 14)).pattern).toBe('checked');
  const r = recognize(make((_x, y) => y % 36 < 14));
  expect(r.name).toMatch(/striped/);
});

it('does not "correct" a warm wood floor (real colour, not a cast)', () => {
  const W = 300,
    H = 360,
    data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4,
        v = 150 + 25 * Math.sin(y / 11.5) + 10 * Math.sin(y / 2.65);
      const g = x > 100 && x < 200 && y > 80 && y < 300;
      data[o] = g ? 91 : v + 40;
      data[o + 1] = g ? 96 : v + 10;
      data[o + 2] = g ? 104 : v - 30;
      data[o + 3] = 255;
    }
  const r = autoCorrect({ data, width: W, height: H });
  expect(r.corrected).toBe(false);
});
