// Colour science for FITMIND. Uses OKLab/OKLCh (perceptually uniform) for every
// judgement so "these two colours are close" means what a human eye means.

export interface RGB {
  r: number;
  g: number;
  b: number;
}
export interface OKLCh {
  L: number;
  C: number;
  h: number;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

/**
 * Colour maths is pure (same input → same answer) and a wardrobe reuses the
 * same few dozen colours, so results are remembered. Outfit scoring compares
 * colours thousands of times; this keeps it fast on phones.
 * Callers must treat returned objects as read-only.
 */
function cached<T>(cache: Map<string, T>, key: string, compute: () => T): T {
  let value = cache.get(key);
  if (value === undefined) {
    if (cache.size > 5000) cache.clear(); // bounded memory
    value = compute();
    cache.set(key, value);
  }
  return value;
}

export function hexToRgb(hex: string): RGB {
  let h = hex.replace('#', '').trim();
  if (h.length === 3)
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return { r: 128, g: 128, b: 128 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const p = (v: number) =>
    Math.round(clamp(v, 0, 255))
      .toString(16)
      .padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`.toUpperCase();
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};
const fromLinear = (v: number) => {
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return clamp(c) * 255;
};

export function rgbToOklab({ r, g, b }: RGB): [number, number, number] {
  const lr = toLinear(r),
    lg = toLinear(g),
    lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb(L: number, a: number, b: number): RGB {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

export function toLch(hex: string): OKLCh {
  return cached(toLchCache, hex, () => toLchUncached(hex));
}
const toLchCache = new Map<string, OKLCh>();
function toLchUncached(hex: string): OKLCh {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  const C = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h };
}

export function lchToHex({ L, C, h }: OKLCh): string {
  // Reduce chroma until in gamut, so generated palettes are always displayable.
  let c = C;
  for (let i = 0; i < 30; i++) {
    const rad = (h * Math.PI) / 180;
    const rgb = oklabToRgbRaw(L, c * Math.cos(rad), c * Math.sin(rad));
    if (rgb) return rgbToHex(rgb);
    c *= 0.9;
  }
  const rad = (h * Math.PI) / 180;
  return rgbToHex(oklabToRgb(L, c * Math.cos(rad), c * Math.sin(rad)));
}

function oklabToRgbRaw(L: number, a: number, b: number): RGB | null {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const eps = 0.0005;
  if ([lr, lg, lb].some((v) => v < -eps || v > 1 + eps)) return null;
  return { r: fromLinear(lr), g: fromLinear(lg), b: fromLinear(lb) };
}

/** Perceptual distance (OKLab Euclidean, ~0..0.5; <0.03 is "same colour"). */
export function deltaE(a: string, b: string): number {
  return cached(deltaECache, `${a}|${b}`, () => deltaEUncached(a, b));
}
const deltaECache = new Map<string, number>();
function deltaEUncached(a: string, b: string): number {
  const [L1, a1, b1] = rgbToOklab(hexToRgb(a));
  const [L2, a2, b2] = rgbToOklab(hexToRgb(b));
  return Math.sqrt((L1 - L2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2);
}

export function hueDiff(h1: number, h2: number): number {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

export function rotateHue(hex: string, deg: number): string {
  const c = toLch(hex);
  return lchToHex({ ...c, h: (c.h + deg + 360) % 360 });
}

// ---------------------------------------------------------------------------
// Naming
// ---------------------------------------------------------------------------

export const NAMED_COLORS: [string, string][] = [
  ['Black', '#111111'],
  ['Jet', '#1C1C1C'],
  ['Charcoal', '#36454F'],
  ['Graphite', '#474A51'],
  ['Slate grey', '#6B7178'],
  ['Grey', '#8E8E8E'],
  ['Heather grey', '#B5B5B5'],
  ['Light grey', '#D3D3D3'],
  ['White', '#FAFAFA'],
  ['Off-white', '#F3F0E8'],
  ['Ivory', '#F4EEDC'],
  ['Cream', '#EDE3C8'],
  ['Ecru', '#D9CBA8'],
  ['Beige', '#D7C4A3'],
  ['Sand', '#C8B48E'],
  ['Stone', '#B7AC97'],
  ['Taupe', '#8B7D6B'],
  ['Khaki', '#B0A270'],
  ['Camel', '#C19A6B'],
  ['Tan', '#B48A5A'],
  ['Cognac', '#9A4E1C'],
  ['Brown', '#6F4E37'],
  ['Chocolate', '#4A2C21'],
  ['Espresso', '#3B2A22'],
  ['Olive', '#6B6B3A'],
  ['Army green', '#4B5320'],
  ['Sage', '#9CAF88'],
  ['Moss', '#74854A'],
  ['Forest green', '#2F4F3A'],
  ['Bottle green', '#1F3B2D'],
  ['Emerald', '#2E8B57'],
  ['Mint', '#AEDBC2'],
  ['Navy', '#1F2A44'],
  ['Midnight', '#191F33'],
  ['Indigo denim', '#2E3F5C'],
  ['Mid denim', '#4A6A8F'],
  ['Light denim', '#8FA9C4'],
  ['Sky blue', '#9EC5E8'],
  ['Powder blue', '#C7D9EA'],
  ['Cobalt', '#2A52BE'],
  ['Royal blue', '#3456B0'],
  ['Teal', '#2A7B7B'],
  ['Petrol', '#215362'],
  ['Burgundy', '#6D1F2F'],
  ['Wine', '#5A1E2A'],
  ['Oxblood', '#4E1A1F'],
  ['Red', '#B3242C'],
  ['Brick', '#9C4532'],
  ['Rust', '#B5522B'],
  ['Terracotta', '#C3653F'],
  ['Burnt orange', '#CC5500'],
  ['Orange', '#E57A2E'],
  ['Mustard', '#C9A227'],
  ['Ochre', '#B8862E'],
  ['Yellow', '#E8C547'],
  ['Butter', '#F1E3A0'],
  ['Blush', '#E6BDB5'],
  ['Dusty pink', '#C99A9A'],
  ['Pink', '#E38AA6'],
  ['Fuchsia', '#C2297A'],
  ['Lavender', '#B9A9D4'],
  ['Lilac', '#C8B6D8'],
  ['Purple', '#5E3A7E'],
  ['Plum', '#5B2E4F'],
  ['Mauve', '#9B7487'],
];

const NAMED_LAB = NAMED_COLORS.map(([name, hex]) => ({ name, hex, lab: rgbToOklab(hexToRgb(hex)) }));

export function colorName(hex: string): string {
  return cached(colorNameCache, hex, () => colorNameUncached(hex));
}
const colorNameCache = new Map<string, string>();
function colorNameUncached(hex: string): string {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  let best = NAMED_LAB[0],
    bd = Infinity;
  for (const n of NAMED_LAB) {
    const d = (n.lab[0] - L) ** 2 + (n.lab[1] - a) ** 2 * 1.4 + (n.lab[2] - b) ** 2 * 1.4;
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  return best.name;
}

/** Look a named colour up ("olive green" → hex). Used by the fashion guide. */
export function parseColorWord(text: string): { name: string; hex: string } | null {
  const t = text.toLowerCase();
  const sorted = [...NAMED_COLORS].sort((a, b) => b[0].length - a[0].length);
  for (const [name, hex] of sorted) {
    if (t.includes(name.toLowerCase())) return { name, hex };
  }
  const aliases: Record<string, string> = {
    green: '#3F6B45',
    blue: '#2F5A8A',
    denim: '#4A6A8F',
    gray: '#8E8E8E',
    'dark grey': '#36454F',
    'dark gray': '#36454F',
    maroon: '#6D1F2F',
    violet: '#6E4C9E',
    gold: '#C9A227',
    silver: '#C0C0C0',
    'light blue': '#9EC5E8',
    'dark green': '#2F4F3A',
    'dark brown': '#4A2C21',
    'light brown': '#B48A5A',
    'olive green': '#6B6B3A',
    'baby blue': '#C7D9EA',
    tan: '#B48A5A',
  };
  const keys = Object.keys(aliases).sort((a, b) => b.length - a.length);
  for (const k of keys)
    if (new RegExp(`\\b${k}\\b`).test(t))
      return { name: k.replace(/\b\w/g, (c) => c.toUpperCase()), hex: aliases[k] };
  const hexMatch = t.match(/#?([0-9a-f]{6})\b/);
  if (hexMatch) return { name: `#${hexMatch[1].toUpperCase()}`, hex: `#${hexMatch[1].toUpperCase()}` };
  return null;
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export type Temperature = 'warm' | 'cool' | 'neutral';

export function temperature(hex: string): Temperature {
  return cached(temperatureCache, hex, () => temperatureUncached(hex));
}
const temperatureCache = new Map<string, Temperature>();
function temperatureUncached(hex: string): Temperature {
  const { C, h } = toLch(hex);
  if (C < 0.035) return 'neutral';
  // OKLCh hue: ~30 red, ~70 orange, ~100 yellow, ~145 green, ~200 cyan, ~265 blue, ~330 magenta
  if (h >= 20 && h < 115) return 'warm';
  if (h >= 160 && h < 300) return 'cool';
  return h >= 300 || h < 20 ? (h > 345 || h < 20 ? 'warm' : 'cool') : 'neutral';
}

/**
 * How much a colour behaves as a *fashion* neutral (0..1). Achromatics are
 * neutrals, but so are navy, denim, olive, camel, brown and khaki — colours
 * that pair with almost anything in a wardrobe.
 */
export function neutrality(hex: string): number {
  return cached(neutralityCache, hex, () => neutralityUncached(hex));
}
const neutralityCache = new Map<string, number>();
function neutralityUncached(hex: string): number {
  const { L, C, h } = toLch(hex);
  if (C < 0.03) return 1;
  // Earth tones: browns, camels, khaki, tan (warm hue, modest chroma)
  if (h >= 40 && h <= 105 && C < 0.11) return C < 0.07 ? 0.95 : 0.8;
  // Olive / army (yellow-green, muted)
  if (h > 100 && h <= 135 && C < 0.1 && L < 0.65) return 0.8;
  // Navy & dark denim (blue, dark)
  if (h >= 230 && h <= 275 && L < 0.42) return 0.9;
  // Mid denim
  if (h >= 225 && h <= 270 && C < 0.09 && L < 0.7) return 0.75;
  // Very dark anything reads near-black
  if (L < 0.26) return 0.85;
  if (C < 0.06) return 0.7;
  if (C < 0.09) return 0.45;
  return Math.max(0, 0.3 - (C - 0.09) * 3);
}

export function isNeutral(hex: string): boolean {
  return neutrality(hex) >= 0.7;
}

export function lightness(hex: string): number {
  return toLch(hex).L;
}

// ---------------------------------------------------------------------------
// Harmony between two colours
// ---------------------------------------------------------------------------

export type HarmonyType =
  | 'neutral'
  | 'monochrome'
  | 'tonal'
  | 'analogous'
  | 'complementary'
  | 'split-complementary'
  | 'triadic'
  | 'clash';

export interface Harmony {
  type: HarmonyType;
  /** 0..1, how well the pair works. */
  score: number;
  /** 0..1 — how unexpected the pairing is (used for experimental looks). */
  boldness: number;
}

export function harmony(a: string, b: string): Harmony {
  return cached(harmonyCache, `${a}|${b}`, () => harmonyUncached(a, b));
}
const harmonyCache = new Map<string, Harmony>();
function harmonyUncached(a: string, b: string): Harmony {
  const A = toLch(a),
    B = toLch(b);
  const nA = neutrality(a),
    nB = neutrality(b);
  const dL = Math.abs(A.L - B.L);
  if (nA >= 0.7 && nB >= 0.7) {
    // Two neutrals: work unless they are muddy near-matches of different temperatures
    const muddy = dL < 0.06 && deltaE(a, b) > 0.04 && deltaE(a, b) < 0.12;
    return { type: 'neutral', score: muddy ? 0.72 : 0.93, boldness: 0.05 };
  }
  if (nA >= 0.7 || nB >= 0.7) {
    const n = Math.max(nA, nB);
    return { type: 'neutral', score: 0.82 + 0.12 * n, boldness: 0.15 };
  }
  const dh = hueDiff(A.h, B.h);
  const chromaBoth = Math.min(A.C, B.C);
  if (dh < 14) {
    if (dL > 0.12) return { type: 'tonal', score: 0.92, boldness: 0.2 };
    return { type: 'monochrome', score: deltaE(a, b) < 0.03 ? 0.78 : 0.86, boldness: 0.2 };
  }
  if (dh < 45) return { type: 'analogous', score: 0.86, boldness: 0.35 };
  if (dh >= 140) {
    // Complementary — great when at least one side is muted or values differ
    const tame = chromaBoth < 0.1 || dL > 0.15;
    return { type: 'complementary', score: tame ? 0.84 : 0.66, boldness: 0.8 };
  }
  if (dh >= 120) return { type: 'split-complementary', score: 0.76, boldness: 0.7 };
  if (dh >= 95) return { type: 'triadic', score: chromaBoth < 0.12 ? 0.74 : 0.64, boldness: 0.85 };
  // 45..95°: the awkward zone (e.g. red + yellow-green, purple + orange)
  const softened = chromaBoth < 0.07 || dL > 0.25;
  return { type: 'clash', score: softened ? 0.6 : 0.38, boldness: 0.95 };
}

export const HARMONY_LABEL: Record<HarmonyType, string> = {
  neutral: 'Neutral foundation',
  monochrome: 'Monochrome',
  tonal: 'Tonal',
  analogous: 'Analogous',
  complementary: 'Complementary',
  'split-complementary': 'Split-complementary',
  triadic: 'Triadic',
  clash: 'Clashing',
};

// ---------------------------------------------------------------------------
// Palette generation
// ---------------------------------------------------------------------------

export interface Palette {
  name: string;
  kind: string;
  colors: string[];
  note: string;
}

export function palettesFor(hex: string): Palette[] {
  const c = toLch(hex);
  const mk = (h: number, L = c.L, C = c.C) => lchToHex({ L: clamp(L, 0.12, 0.97), C, h: (h + 360) % 360 });
  const mutedC = Math.min(c.C, 0.09);
  return [
    {
      name: 'Complementary',
      kind: 'complementary',
      colors: [hex, mk(c.h + 180, c.L, mutedC), mk(c.h + 180, clamp(c.L + 0.2, 0, 0.92), mutedC * 0.6)],
      note: 'Opposites on the wheel. Keep one side muted so the pairing reads intentional, not loud.',
    },
    {
      name: 'Analogous',
      kind: 'analogous',
      colors: [mk(c.h - 30), hex, mk(c.h + 30)],
      note: 'Neighbouring hues feel calm and cohesive — the easiest way to wear colour.',
    },
    {
      name: 'Monochromatic',
      kind: 'monochromatic',
      colors: [
        mk(c.h, c.L - 0.25),
        mk(c.h, c.L - 0.12),
        hex,
        mk(c.h, c.L + 0.12, c.C * 0.7),
        mk(c.h, c.L + 0.24, c.C * 0.45),
      ],
      note: 'One hue in several depths. Instantly elongating and expensive-looking.',
    },
    {
      name: 'Triadic',
      kind: 'triadic',
      colors: [hex, mk(c.h + 120, c.L, mutedC), mk(c.h + 240, c.L, mutedC)],
      note: 'Three evenly spaced hues — use one as the hero, the others as accents.',
    },
    {
      name: 'Split complementary',
      kind: 'split',
      colors: [hex, mk(c.h + 150, c.L, mutedC), mk(c.h + 210, c.L, mutedC)],
      note: 'The contrast of complementary with less tension.',
    },
    {
      name: 'Neutral foundation',
      kind: 'neutral',
      colors: [hex, ...bestNeutralsFor(hex).slice(0, 4)],
      note: 'Neutrals chosen to match this colour’s temperature and depth.',
    },
  ];
}

const NEUTRAL_BASES: [string, string][] = [
  ['Black', '#111111'],
  ['Charcoal', '#36454F'],
  ['Grey', '#8E8E8E'],
  ['White', '#FAFAFA'],
  ['Off-white', '#F3F0E8'],
  ['Cream', '#EDE3C8'],
  ['Beige', '#D7C4A3'],
  ['Camel', '#C19A6B'],
  ['Brown', '#6F4E37'],
  ['Navy', '#1F2A44'],
  ['Mid denim', '#4A6A8F'],
  ['Olive', '#6B6B3A'],
  ['Taupe', '#8B7D6B'],
];

export function bestNeutralsFor(hex: string): string[] {
  const t = temperature(hex);
  const { L } = toLch(hex);
  return NEUTRAL_BASES.map(([, n]) => {
    const nt = temperature(n);
    let s = harmony(hex, n).score;
    if (t !== 'neutral' && nt !== 'neutral') s += nt === t ? 0.08 : -0.04;
    s += Math.min(0.12, Math.abs(toLch(n).L - L) * 0.25); // reward value contrast
    return { n, s };
  })
    .filter(({ n }) => deltaE(n, hex) > 0.05)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.n);
}

// ---------------------------------------------------------------------------
// Seasonal colour analysis
// ---------------------------------------------------------------------------

export interface SeasonPalette {
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  title: string;
  description: string;
  best: string[];
  neutrals: string[];
  avoid: string[];
}

export const SEASON_PALETTES: SeasonPalette[] = [
  {
    season: 'spring',
    title: 'Spring — warm & light',
    description: 'Clear, warm, sunlit colours. Golden undertone with light-to-medium contrast.',
    best: ['#F28C6B', '#F6C177', '#8CC084', '#4FB0A5', '#F2A2A0', '#E9D36F', '#6FA8DC', '#D9825B'],
    neutrals: ['#F4EEDC', '#D7C4A3', '#C19A6B', '#8B6B4A', '#3E4A61'],
    avoid: ['#111111', '#5E3A7E', '#36454F', '#C2297A'],
  },
  {
    season: 'summer',
    title: 'Summer — cool & soft',
    description: 'Muted, cool, powdery colours. Rosy undertone with soft contrast.',
    best: ['#9EC5E8', '#B9A9D4', '#C99A9A', '#7FA7A0', '#8E9CC0', '#D8B4C8', '#6B8FA3', '#A7B8A8'],
    neutrals: ['#F3F0E8', '#B5B5B5', '#6B7178', '#4A5568', '#8B7D6B'],
    avoid: ['#E57A2E', '#CC5500', '#C9A227', '#111111'],
  },
  {
    season: 'autumn',
    title: 'Autumn — warm & deep',
    description: 'Rich, earthy, muted warmth. Golden undertone with medium-deep contrast.',
    best: ['#B5522B', '#6B6B3A', '#C9A227', '#2F4F3A', '#9A4E1C', '#215362', '#6D1F2F', '#C3653F'],
    neutrals: ['#EDE3C8', '#C19A6B', '#6F4E37', '#3B2A22', '#4B5320'],
    avoid: ['#E38AA6', '#9EC5E8', '#FAFAFA', '#C2297A'],
  },
  {
    season: 'winter',
    title: 'Winter — cool & clear',
    description: 'Crisp, saturated, high-contrast colours. Cool undertone with strong contrast.',
    best: ['#2A52BE', '#6D1F2F', '#2E8B57', '#C2297A', '#B3242C', '#5E3A7E', '#215362', '#FAFAFA'],
    neutrals: ['#111111', '#FAFAFA', '#36454F', '#1F2A44', '#8E8E8E'],
    avoid: ['#C19A6B', '#E57A2E', '#B0A270', '#D7C4A3'],
  },
];

/** Contrast between two colours in perceived lightness, 0..1. */
export function valueContrast(a: string, b: string): number {
  return Math.abs(toLch(a).L - toLch(b).L);
}

/** Readable text colour for a swatch background. */
export function inkFor(hex: string): string {
  return toLch(hex).L > 0.68 ? '#1B1A18' : '#FAF7F0';
}

export function colorFamily(hex: string): string {
  return cached(colorFamilyCache, hex, () => colorFamilyUncached(hex));
}
const colorFamilyCache = new Map<string, string>();
function colorFamilyUncached(hex: string): string {
  const { L, C, h } = toLch(hex);
  if (C < 0.03) return L > 0.85 ? 'white' : L < 0.3 ? 'black' : 'grey';
  if (neutrality(hex) >= 0.75) {
    if (h >= 225 && h <= 275) return L < 0.42 ? 'navy' : 'denim';
    if (h > 100 && h <= 135) return 'olive';
    return L > 0.75 ? 'cream' : L > 0.55 ? 'camel' : 'brown';
  }
  if (h >= 330 || h < 8) return L < 0.42 ? 'burgundy' : 'pink';
  if (h < 40) return L < 0.42 ? 'burgundy' : L > 0.75 ? 'pink' : 'red';
  if (h < 75) return 'orange';
  if (h < 105) return 'yellow';
  if (h < 170) return 'green';
  if (h < 220) return 'teal';
  if (h < 285) return 'blue';
  return 'purple';
}

export const FAMILY_HEX: Record<string, string> = {
  white: '#F3F0E8',
  black: '#111111',
  grey: '#8E8E8E',
  navy: '#1F2A44',
  denim: '#4A6A8F',
  olive: '#6B6B3A',
  cream: '#EDE3C8',
  camel: '#C19A6B',
  brown: '#6F4E37',
  red: '#B3242C',
  burgundy: '#6D1F2F',
  pink: '#E38AA6',
  orange: '#E57A2E',
  yellow: '#E8C547',
  green: '#2E8B57',
  teal: '#2A7B7B',
  blue: '#2A52BE',
  purple: '#5E3A7E',
};
