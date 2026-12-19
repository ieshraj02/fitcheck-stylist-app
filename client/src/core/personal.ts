// Personal colour profile, style-profile learning and Style Challenges.

import { colorFamily, harmony, SEASON_PALETTES, toLch, type SeasonPalette } from './color';
import type {
  Aesthetic,
  ClothingItem,
  ColorProfile,
  ColorSeason,
  StyleProfile,
  StyleSnapshot,
  Undertone,
} from './types';

// ---------------------------------------------------------------------------
// Colour analysis
// ---------------------------------------------------------------------------

export interface ColorQuestion {
  key: string;
  q: string;
  options: { value: string; label: string; warm?: number; depth?: number; contrast?: number }[];
}

export const COLOR_QUESTIONS: ColorQuestion[] = [
  {
    key: 'veins',
    q: 'In daylight, the veins on your inner wrist look…',
    options: [
      { value: 'green', label: 'Greenish', warm: 1 },
      { value: 'blue', label: 'Blue or purple', warm: -1 },
      { value: 'mix', label: 'Hard to tell', warm: 0 },
    ],
  },
  {
    key: 'metal',
    q: 'Which jewellery flatters you more?',
    options: [
      { value: 'gold', label: 'Gold', warm: 1 },
      { value: 'silver', label: 'Silver', warm: -1 },
      { value: 'both', label: 'Both equally', warm: 0 },
    ],
  },
  {
    key: 'sun',
    q: 'In the sun, your skin…',
    options: [
      { value: 'tans', label: 'Tans easily, golden', warm: 1, depth: 1 },
      { value: 'burns', label: 'Burns, then pinkish', warm: -1, depth: -1 },
      { value: 'both', label: 'Burns a little, then tans', warm: 0 },
    ],
  },
  {
    key: 'white',
    q: 'Which white looks better next to your face?',
    options: [
      { value: 'ivory', label: 'Ivory / cream', warm: 1 },
      { value: 'pure', label: 'Pure bright white', warm: -1, contrast: 1 },
    ],
  },
  {
    key: 'hair',
    q: 'Your natural hair colour is…',
    options: [
      { value: 'black', label: 'Black / very dark brown', depth: 2, contrast: 1 },
      { value: 'brown', label: 'Medium brown', depth: 1 },
      { value: 'blonde', label: 'Blonde / light brown', depth: -1 },
      { value: 'red', label: 'Red / auburn', warm: 2 },
      { value: 'grey', label: 'Grey / silver', warm: -1 },
    ],
  },
  {
    key: 'eyes',
    q: 'Your eyes are…',
    options: [
      { value: 'dark', label: 'Dark brown / black', depth: 1, contrast: 1 },
      { value: 'hazel', label: 'Hazel / amber / green', warm: 1 },
      { value: 'blue', label: 'Blue / grey', warm: -1 },
    ],
  },
  {
    key: 'contrast',
    q: 'Contrast between your hair, skin and eyes is…',
    options: [
      { value: 'high', label: 'Striking (e.g. dark hair, light skin)', contrast: 2 },
      { value: 'medium', label: 'Medium', contrast: 0 },
      { value: 'low', label: 'Soft, blended', contrast: -2 },
    ],
  },
];

/** Optional selfie sample: undertone from the skin's OKLab hue/chroma. */
export function undertoneFromSkin(hex: string): { warm: number; depth: number } {
  const { L, h } = toLch(hex);
  // Skin hues ~40–80° in OKLCh; yellow-leaning (higher hue) = warm, pink-leaning = cool
  const warm = h > 62 ? 1 : h < 50 ? -1 : 0;
  const depth = L < 0.55 ? 1 : L > 0.78 ? -1 : 0;
  return { warm, depth };
}

export function analyseColor(answers: Record<string, string>, skinHex?: string): ColorProfile {
  let warm = 0,
    depth = 0,
    contrast = 0;
  for (const q of COLOR_QUESTIONS) {
    const o = q.options.find((x) => x.value === answers[q.key]);
    if (!o) continue;
    warm += o.warm ?? 0;
    depth += o.depth ?? 0;
    contrast += o.contrast ?? 0;
  }
  if (skinHex) {
    const s = undertoneFromSkin(skinHex);
    warm += s.warm * 1.5;
    depth += s.depth;
  }
  const undertone: Undertone = warm >= 2 ? 'warm' : warm <= -2 ? 'cool' : 'neutral';
  const c: ColorProfile['contrast'] = contrast >= 2 ? 'high' : contrast <= -1 ? 'low' : 'medium';
  let season: ColorSeason;
  if (undertone === 'warm') season = depth >= 1 || c === 'high' ? 'autumn' : 'spring';
  else if (undertone === 'cool') season = c === 'high' || depth >= 2 ? 'winter' : 'summer';
  else season = c === 'high' ? 'winter' : depth >= 1 ? 'autumn' : c === 'low' ? 'summer' : 'spring';
  return { undertone, contrast: c, season, skinHex, answers };
}

export interface ColorAdvice {
  palette: SeasonPalette;
  best: string[];
  contrast: string[];
  complements: [string, string][];
  difficult: string[];
  neutrals: string[];
}

export function colorAdvice(cp: ColorProfile): ColorAdvice {
  const palette = SEASON_PALETTES.find((p) => p.season === cp.season)!;
  const best = palette.best;
  // Contrast colours: from the palette, the ones furthest in lightness from the person's depth
  const contrastPicks = [...best, ...palette.neutrals]
    .sort((a, b) => {
      const target = cp.contrast === 'high' ? 0.15 : cp.contrast === 'low' ? 0.6 : 0.35;
      return Math.abs(toLch(a).L - target) - Math.abs(toLch(b).L - target);
    })
    .slice(0, 4);
  const complements: [string, string][] = [];
  for (let i = 0; i < best.length; i++)
    for (let j = i + 1; j < best.length; j++) {
      const h = harmony(best[i], best[j]);
      if (h.score >= 0.8 && h.type !== 'neutral') complements.push([best[i], best[j]]);
    }
  return {
    palette,
    best,
    contrast: contrastPicks,
    complements: complements.slice(0, 5),
    difficult: palette.avoid,
    neutrals: palette.neutrals,
  };
}

// ---------------------------------------------------------------------------
// Style profile learning
// ---------------------------------------------------------------------------

export function emptyProfile(): StyleProfile {
  return {
    id: 'profile',
    updatedAt: 0,
    onboarded: false,
    aesthetics: [],
    aestheticWeights: {},
    favoriteColors: [],
    avoidColors: [],
    fitPreference: 'mixed',
    inspirations: '',
    desiredLook: [],
    budget: 'mid',
    lifestyle: ['everyday'],
    experimentation: 0.4,
    colorAffinity: {},
    history: [],
    feedback: { liked: 0, disliked: 0, saved: 0, worn: 0 },
  };
}

export function seedWeights(aesthetics: Aesthetic[]): Partial<Record<Aesthetic, number>> {
  const w: Partial<Record<Aesthetic, number>> = {};
  aesthetics.forEach((a, i) => {
    w[a] = 1 - i * 0.08;
  });
  return w;
}

export type Signal = 'liked' | 'disliked' | 'saved' | 'worn';
const SIGNAL_WEIGHT: Record<Signal, number> = { liked: 0.06, saved: 0.08, worn: 0.1, disliked: -0.07 };

/** Nudge the profile from an interaction with a set of items (learning loop). */
export function learn(
  profile: StyleProfile,
  items: ClothingItem[],
  signal: Signal,
  direction?: 'safe' | 'elevated' | 'experimental',
): StyleProfile {
  const k = SIGNAL_WEIGHT[signal];
  const weights = { ...profile.aestheticWeights };
  const affinity = { ...profile.colorAffinity };
  for (const it of items) {
    for (const s of it.styles)
      weights[s] = Math.max(0, Math.min(2, (weights[s] ?? 0) + k / Math.max(1, it.styles.length)));
    const fam = colorFamily(it.colors[0]?.hex ?? '#888888');
    affinity[fam] = Math.max(-3, Math.min(3, (affinity[fam] ?? 0) + Math.sign(k)));
  }
  let experimentation = profile.experimentation;
  if (direction === 'experimental')
    experimentation = Math.max(0, Math.min(1, experimentation + (k > 0 ? 0.03 : -0.03)));
  if (direction === 'safe' && k > 0) experimentation = Math.max(0, experimentation - 0.01);
  const feedback = { ...profile.feedback, [signal]: profile.feedback[signal] + 1 };
  return snapshot({
    ...profile,
    aestheticWeights: weights,
    colorAffinity: affinity,
    experimentation,
    feedback,
    updatedAt: Date.now(),
  });
}

export function weekStart(d = new Date()): string {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = (x.getUTCDay() + 6) % 7;
  x.setUTCDate(x.getUTCDate() - day);
  return x.toISOString().slice(0, 10);
}

/** Keep one snapshot per week for Style Evolution. */
export function snapshot(p: StyleProfile, now = new Date()): StyleProfile {
  const week = weekStart(now);
  const topColors = Object.entries(p.colorAffinity)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([f]) => f);
  const snap: StyleSnapshot = {
    week,
    weights: { ...p.aestheticWeights },
    topColors,
    experimentation: p.experimentation,
  };
  const history = p.history
    .filter((h) => h.week !== week)
    .concat(snap)
    .slice(-52);
  return { ...p, history };
}

// ---------------------------------------------------------------------------
// Style challenges
// ---------------------------------------------------------------------------

export interface Challenge {
  key: string;
  title: string;
  brief: string;
  cadence: 'daily' | 'weekly';
  /** Generator hints */
  rediscover?: boolean;
  monochrome?: boolean;
  anchorRule?: 'least-worn' | 'pattern' | 'colour';
  moods?: StyleProfile['desiredLook'];
}

const POOL: Omit<Challenge, 'key' | 'cadence'>[] = [
  {
    title: 'Forgotten hero',
    brief: 'Build a look around the piece you’ve worn least.',
    anchorRule: 'least-worn',
    rediscover: true,
  },
  { title: 'Tonal day', brief: 'Wear one colour family head to toe in different depths.', monochrome: true },
  {
    title: 'Pattern lead',
    brief: 'Let one patterned piece lead; keep everything else solid.',
    anchorRule: 'pattern',
  },
  {
    title: 'Colour courage',
    brief: 'Wear your boldest colour piece in a way that still looks intentional.',
    anchorRule: 'colour',
    moods: ['fashion-forward'],
  },
  { title: 'Dress it up', brief: 'Take your most casual piece somewhere smart.', moods: ['sophisticated'] },
  { title: 'Texture study', brief: 'Combine three different fabrics in one outfit.' },
  { title: 'Remix week', brief: 'Wear five outfits this week with no full repeat.', rediscover: true },
];

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function challengesFor(date = new Date()): Challenge[] {
  const day = date.toISOString().slice(0, 10);
  const week = weekStart(date);
  const d = POOL[hash(day) % POOL.length];
  const wk = POOL[(hash(week) + 3) % POOL.length];
  return [
    { ...d, key: `daily:${day}`, cadence: 'daily' },
    { ...wk, key: `weekly:${week}`, cadence: 'weekly' },
  ];
}
