import { neutrality, toLch, type OKLCh } from '../color';
import { materialTraits, subtypeOf, type Subtype } from '../catalog';
import type { Aesthetic, ClothingItem, Fit, Mood, Occasion, Pattern, Season, Slot, Weather } from '../types';

/** Pre-computed features for an item — everything the engine needs, once. */
export interface Feat {
  id: string;
  item: ClothingItem;
  slot: Slot;
  sub: Subtype;
  primary: string;
  secondary?: string;
  lch: OKLCh;
  neutral: number;
  formality: number;
  warmth: number;
  refined: number;
  pattern: Pattern;
  fit: Fit;
  seasons: Season[];
  styles: Aesthetic[];
  structure: number;
  sporty: boolean;
  rainSafe: boolean;
  material: string;
  wears: number;
  daysSinceWorn: number;
}

export function featurize(item: ClothingItem, wears = 0, daysSinceWorn = 999): Feat {
  const sub = subtypeOf(item.subtype, item.category);
  const m = materialTraits(item.material);
  const primary = item.colors[0]?.hex ?? '#8E8E8E';
  const secondary = item.colors[1] && item.colors[1].share >= 0.15 ? item.colors[1].hex : undefined;
  return {
    id: item.id,
    item,
    slot: item.category as Slot,
    sub,
    primary,
    secondary,
    lch: toLch(primary),
    neutral: neutrality(primary),
    formality: Math.max(
      1,
      Math.min(5, sub.formality + m.formality + (item.pattern === 'printed' ? -0.4 : 0)),
    ),
    warmth: Math.max(0, sub.warmth + m.warmth),
    refined: m.refined,
    pattern: item.pattern,
    fit: item.fit,
    seasons: item.seasons?.length ? item.seasons : sub.seasons,
    styles: item.styles?.length ? item.styles : sub.styles,
    structure: sub.structure,
    sporty: !!sub.sporty,
    rainSafe: m.rainSafe,
    material: item.material,
    wears,
    daysSinceWorn,
  };
}

export interface OccasionSpec {
  range: [number, number];
  label: string;
  prefersSporty?: boolean;
  wantsOuter?: boolean;
  note: string;
}

export const OCCASIONS: Record<Occasion, OccasionSpec> = {
  everyday: { range: [1.8, 3.2], label: 'everyday', note: 'comfortable but put-together' },
  university: { range: [1.5, 3], label: 'campus', note: 'relaxed, practical, still considered' },
  work: { range: [2.9, 4.3], label: 'the office', note: 'polished and credible' },
  date: { range: [2.6, 3.8], label: 'a date', note: 'effortless but clearly intentional' },
  party: { range: [2.2, 3.8], label: 'a party', note: 'a little more personality' },
  wedding: { range: [4, 5], label: 'a wedding', note: 'formal, never upstaging' },
  gym: { range: [1, 1.6], label: 'the gym', prefersSporty: true, note: 'performance first' },
  casual: { range: [1.5, 3], label: 'a casual outing', note: 'easy and relaxed' },
  formal: { range: [4.2, 5], label: 'a formal event', note: 'sharp and tailored' },
  holiday: { range: [1.5, 3], label: 'a holiday', note: 'light, versatile, travel-friendly' },
};

/** How each desired impression bends the stylist's choices. */
export interface MoodBias {
  formalityShift: number;
  contrast: number; // + wants more value contrast, - softer
  darkness: number; // + darker palette
  structure: number; // + structured pieces
  boldness: number; // + tolerance for unexpected colour
  fitPref?: Fit[];
}

export const MOODS: Record<Mood, MoodBias> = {
  attractive: {
    formalityShift: 0.2,
    contrast: 0.3,
    darkness: 0.1,
    structure: 0.2,
    boldness: 0.1,
    fitPref: ['slim', 'regular'],
  },
  sophisticated: { formalityShift: 0.5, contrast: -0.1, darkness: 0.2, structure: 0.3, boldness: -0.2 },
  masculine: { formalityShift: 0, contrast: 0.2, darkness: 0.2, structure: 0.6, boldness: -0.1 },
  approachable: { formalityShift: -0.3, contrast: -0.3, darkness: -0.4, structure: -0.3, boldness: 0 },
  professional: { formalityShift: 0.6, contrast: 0.1, darkness: 0.2, structure: 0.5, boldness: -0.4 },
  mysterious: { formalityShift: 0.1, contrast: -0.2, darkness: 0.8, structure: 0.2, boldness: -0.1 },
  relaxed: {
    formalityShift: -0.5,
    contrast: -0.1,
    darkness: 0,
    structure: -0.5,
    boldness: 0,
    fitPref: ['regular', 'relaxed', 'oversized'],
  },
  'fashion-forward': {
    formalityShift: 0,
    contrast: 0.2,
    darkness: 0,
    structure: 0,
    boldness: 0.6,
    fitPref: ['oversized', 'relaxed'],
  },
};

export function combineMoods(moods: Mood[]): MoodBias {
  const out: MoodBias = { formalityShift: 0, contrast: 0, darkness: 0, structure: 0, boldness: 0 };
  if (!moods.length) return out;
  const fits = new Set<Fit>();
  for (const m of moods) {
    const b = MOODS[m];
    out.formalityShift += b.formalityShift / moods.length;
    out.contrast += b.contrast / moods.length;
    out.darkness += b.darkness / moods.length;
    out.structure += b.structure / moods.length;
    out.boldness += b.boldness / moods.length;
    b.fitPref?.forEach((f) => fits.add(f));
  }
  if (fits.size) out.fitPref = [...fits];
  return out;
}

/** Ideal total warmth for a temperature (sum of piece warmth). */
export function targetWarmth(tempC: number): [number, number] {
  if (tempC >= 27) return [0, 1.5];
  if (tempC >= 21) return [0.5, 2.5];
  if (tempC >= 16) return [1.5, 4];
  if (tempC >= 10) return [3, 5.5];
  if (tempC >= 3) return [4.5, 7.5];
  return [6, 10];
}

export function seasonFromDate(d = new Date(), southern = false): Season {
  const m = d.getMonth();
  const north: Season = m <= 1 || m === 11 ? 'winter' : m <= 4 ? 'spring' : m <= 7 ? 'summer' : 'autumn';
  if (!southern) return north;
  return ({ winter: 'summer', summer: 'winter', spring: 'autumn', autumn: 'spring' } as const)[north];
}

export function weatherFromSeason(season: Season): Weather {
  const t = { winter: 4, spring: 14, summer: 24, autumn: 12 }[season];
  return { tempC: t, precipitation: 0, condition: 'cloudy', source: 'season' };
}
