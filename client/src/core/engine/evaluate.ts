// Outfit evaluation: scores every dimension a stylist would check and turns
// the numbers into plain-language reasons.

import {
  colorFamily,
  colorName,
  harmony,
  HARMONY_LABEL,
  hueDiff,
  valueContrast,
  type Harmony,
} from '../color';
import type {
  Direction,
  Mood,
  Occasion,
  Reason,
  ScoreBreakdown,
  Season,
  Slot,
  StyleProfile,
  Weather,
} from '../types';
import { combineMoods, OCCASIONS, targetWarmth, type Feat, type MoodBias } from './features';

export interface EvalContext {
  occasion: Occasion;
  moods: Mood[];
  weather?: Weather;
  season: Season;
  profile?: StyleProfile;
  /** Item id -> versatility 0..1 (optional; filled by insights). */
  versatility?: Record<string, number>;
  /** Extra shift of the occasion's formality window (from user feedback). */
  formalityShift?: number;
}

export type Pieces = Partial<Record<Slot, Feat>>;

export interface Evaluation {
  score: ScoreBreakdown;
  reasons: Reason[];
  /** 0..1 how adventurous the outfit is. */
  boldness: number;
  /** 0..1 sophistication signals (tonal depth, layering, refined materials). */
  elevation: number;
  harmonyTypes: Harmony['type'][];
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const PAIR_WEIGHTS: [Slot, Slot, number][] = [
  ['top', 'bottom', 1],
  ['outerwear', 'top', 0.8],
  ['outerwear', 'bottom', 0.6],
  ['shoes', 'bottom', 0.6],
  ['outerwear', 'onepiece', 0.8],
  ['shoes', 'onepiece', 0.6],
  ['shoes', 'top', 0.25],
  ['shoes', 'outerwear', 0.25],
  ['bag', 'shoes', 0.25],
  ['bag', 'top', 0.15],
  ['accessory', 'shoes', 0.2],
];

export function mainPieces(p: Pieces): Feat[] {
  return (['onepiece', 'top', 'bottom', 'outerwear', 'shoes'] as Slot[])
    .map((s) => p[s])
    .filter(Boolean) as Feat[];
}

/**
 * Score an outfit. `explain: false` skips writing the human-readable reasons —
 * the search scores thousands of candidates and only shows a few.
 */
export function evaluate(p: Pieces, ctx: EvalContext, opts: { explain?: boolean } = {}): Evaluation {
  const explain = opts.explain !== false;
  const reasons: Reason[] = [];
  const say = (reason: () => Reason) => {
    if (explain) reasons.push(reason());
  };
  const sayFirst = (reason: () => Reason) => {
    if (explain) reasons.unshift(reason());
  };
  const mood = combineMoods(ctx.moods);
  const main = mainPieces(p);
  const all = Object.values(p).filter(Boolean) as Feat[];

  // ---------------- Colour ----------------
  let cw = 0,
    cs = 0,
    bold = 0;
  const types: Harmony['type'][] = [];
  let worstPair: { a: Feat; b: Feat; h: Harmony } | null = null;
  let bestPair: { a: Feat; b: Feat; h: Harmony; w: number } | null = null;
  for (const [sa, sb, w] of PAIR_WEIGHTS) {
    const a = p[sa],
      b = p[sb];
    if (!a || !b) continue;
    const h = harmony(a.primary, b.primary);
    // secondary colours nudge the score a little
    let s = h.score;
    if (a.secondary) s = s * 0.85 + harmony(a.secondary, b.primary).score * 0.15;
    if (b.secondary) s = s * 0.85 + harmony(a.primary, b.secondary).score * 0.15;
    cw += w;
    cs += s * w;
    bold += h.boldness * w;
    types.push(h.type);
    if (!worstPair || h.score < worstPair.h.score) worstPair = { a, b, h };
    if (w >= 0.6 && (!bestPair || h.score * w > bestPair.h.score * bestPair.w)) bestPair = { a, b, h, w };
  }
  let color = cw ? cs / cw : 0.7;
  bold = cw ? bold / cw : 0.2;

  // Distinct chromatic families beyond neutrals
  const chromatic = main.filter((f) => f.neutral < 0.7);
  const families = new Set(chromatic.map((f) => colorFamily(f.primary)));
  if (families.size >= 3) {
    color -= 0.12 * (families.size - 2);
    bold += 0.15;
  }

  // Pattern discipline
  const patterned = all.filter(
    (f) => f.pattern === 'striped' || f.pattern === 'checked' || f.pattern === 'printed',
  );
  if (patterned.length >= 2) {
    color -= 0.12 * (patterned.length - 1);
    bold += 0.2;
  } else if (patterned.length === 1) bold += 0.1;
  if (main.some((f) => f.fit === 'oversized')) bold += 0.08;
  if (patterned.length === 1 && main.length >= 3)
    say(() => ({
      kind: 'texture',
      text: `The ${label(patterned[0])} is the only pattern, so it gets to be the focal point while everything else stays quiet.`,
    }));

  // Value contrast top/bottom (or outer/onepiece)
  const upper = p.top ?? p.onepiece;
  const lower = p.bottom ?? p.onepiece;
  let contrast = 0;
  if (p.top && p.bottom) contrast = valueContrast(p.top.primary, p.bottom.primary);
  const desiredContrast = 0.22 + mood.contrast * 0.2;
  if (p.top && p.bottom) {
    const tonal =
      hueDiff(p.top.lch.h, p.bottom.lch.h) < 20 || (p.top.neutral > 0.7 && p.bottom.neutral > 0.7);
    if (contrast < 0.06 && !tonal) color -= 0.08; // muddy: similar depth, unrelated hue
    color += 0.06 * (1 - Math.min(1, Math.abs(contrast - desiredContrast) / 0.4)) - 0.03;
  }

  // Mood: darkness preference
  if (mood.darkness !== 0 && main.length) {
    const avgL = main.reduce((s, f) => s + f.lch.L, 0) / main.length;
    color += mood.darkness * (0.55 - avgL) * 0.25;
  }

  // Shoes vs trousers and belt vs shoes
  let footwear = 0.8;
  if (p.shoes) {
    const ref = p.bottom ?? p.onepiece;
    if (ref) {
      const fdiff = Math.abs(p.shoes.formality - ref.formality);
      footwear = 1 - Math.min(0.6, fdiff * 0.22);
      if (p.shoes.sporty && !ref.sporty && ref.formality >= 3) footwear -= 0.3;
      // Formal looks want shoes as dark as or darker than trousers
      if (ref.formality >= 4 && p.shoes.lch.L > ref.lch.L + 0.15) footwear -= 0.2;
    }
    if (
      p.accessory?.sub.key === 'watch' &&
      p.shoes.material === 'leather' &&
      Math.abs(p.accessory.lch.L - p.shoes.lch.L) > 0.3
    )
      footwear -= 0.06;
    if (p.accessory?.sub.key === 'belt') {
      const belt = p.accessory,
        shoes = p.shoes;
      const d = Math.abs(belt.lch.L - shoes.lch.L);
      if (d < 0.12)
        say(() => ({
          kind: 'footwear',
          text: `The ${label(belt)} echoes the ${label(shoes)} — leathers that match tie the look together.`,
        }));
      else if (d > 0.3 && shoes.material === 'leather') footwear -= 0.1;
    }
  }
  color = clamp01(color);

  // ---------------- Proportion / silhouette ----------------
  let proportion = 0.85;
  if (p.top && p.bottom) {
    const top = p.top,
      bottom = p.bottom;
    proportion = fitPair(top.fit, bottom.fit);
    const loose = (f: Feat) => f.fit === 'oversized' || f.fit === 'relaxed';
    if (loose(top) && !loose(bottom))
      say(() => ({
        kind: 'proportion',
        text: `A ${top.fit} ${label(top, false)} over ${bottom.fit === 'slim' ? 'slim' : 'straight'} ${label(bottom, false)} keeps volume on top and the silhouette defined.`,
      }));
    else if (!loose(top) && loose(bottom))
      say(() => ({
        kind: 'proportion',
        text: `A neat ${label(top, false)} with ${bottom.fit} ${label(bottom, false)} is a modern, balanced proportion.`,
      }));
    else if (loose(top) && loose(bottom))
      say(() => ({
        kind: 'proportion',
        text: `Volume on both halves is a deliberate, relaxed silhouette — keep the shoes substantial to anchor it.`,
      }));
  }
  if (mood.fitPref && p.top && !mood.fitPref.includes(p.top.fit)) proportion -= 0.06;
  // Formality spread: high-low is good, sporty + tailored is not
  if (main.length >= 2) {
    const fs = main.map((f) => f.formality);
    const spread = Math.max(...fs) - Math.min(...fs);
    if (spread > 2.4) proportion -= 0.15 * (spread - 2.4);
    if (main.some((f) => f.sporty) && main.some((f) => f.formality >= 4)) proportion -= 0.25;
    else if (main.some((f) => f.sporty) && main.some((f) => !f.sporty && f.formality >= 3))
      proportion -= 0.14;
  }
  // Outerwear length logic
  if (p.outerwear && p.bottom?.sub.key === 'shorts' && p.outerwear.warmth >= 3) proportion -= 0.3;
  // Structure preference (masculine / professional wants structure)
  if (mood.structure !== 0 && main.length) {
    const st = main.reduce((s, f) => s + f.structure, 0) / main.length;
    proportion += mood.structure * (st - 0.45) * 0.2;
  }
  proportion = clamp01(proportion * 0.75 + footwear * 0.25);

  // ---------------- Occasion ----------------
  const spec = OCCASIONS[ctx.occasion];
  const fShift = mood.formalityShift * 0.5 + (ctx.formalityShift ?? 0);
  const [lo, hi] = [spec.range[0] + fShift, spec.range[1] + fShift];
  const formality = main.length ? weightedFormality(p) : 3;
  let occasion = 1;
  if (formality < lo) occasion -= (lo - formality) * 0.35;
  if (formality > hi) occasion -= (formality - hi) * 0.3;
  // Weakest link: one casual piece (a tee at a wedding) sinks a dressy look
  if (main.length && !spec.prefersSporty) {
    const minF = Math.min(...main.filter((f) => f.slot !== 'shoes' || lo >= 3.5).map((f) => f.formality));
    const floor = lo - 1.1 + Math.max(0, mood.formalityShift) * 0.8;
    if (minF < floor) {
      occasion -= (floor - minF) * 0.3;
      const weakest = main.find((f) => f.formality === minF)!;
      if (floor - minF >= 0.5)
        say(() => ({
          kind: 'warning',
          text: `The ${label(weakest, false)} is too casual for ${spec.label}.`,
        }));
    }
  }
  if (spec.prefersSporty) {
    const sportyShare = main.filter((f) => f.sporty).length / Math.max(1, main.length);
    occasion = occasion * 0.4 + sportyShare * 0.6;
  } else {
    // Performance sportswear is for training, not for "relaxed" — unless that's genuinely their style
    const sportyN = main.filter((f) => f.sporty).length;
    if (sportyN) {
      const likesSporty = (ctx.profile?.aestheticWeights?.sporty ?? 0) > 0.5;
      const per =
        ctx.occasion === 'casual' || ctx.occasion === 'everyday' || ctx.occasion === 'holiday' ? 0.2 : 0.3;
      occasion -= sportyN * per * (likesSporty ? 0.4 : 1);
    }
  }
  if (
    ctx.occasion === 'wedding' &&
    upper &&
    upper.slot === 'onepiece' &&
    upper.lch.L > 0.9 &&
    upper.neutral > 0.9
  ) {
    occasion -= 0.4;
    say(() => ({
      kind: 'warning',
      text: 'An all-white or ivory dress at a wedding can read as competing with the couple.',
    }));
  }
  if ((ctx.occasion === 'formal' || ctx.occasion === 'wedding') && !p.outerwear && !p.onepiece)
    occasion -= 0.12;
  occasion = clamp01(occasion);

  // ---------------- Weather ----------------
  let weather = 0.85;
  const warmthSum = all.reduce(
    (s, f) =>
      s +
      (f.slot === 'shoes'
        ? f.warmth * 0.3
        : f.slot === 'accessory'
          ? f.warmth * 0.5
          : f.slot === 'bag'
            ? 0
            : f.warmth),
    0,
  );
  if (ctx.weather) {
    const t = ctx.weather.feelsLikeC ?? ctx.weather.tempC;
    const [wlo, whi] = targetWarmth(t);
    weather = 1;
    if (warmthSum < wlo) weather -= (wlo - warmthSum) * 0.18;
    if (warmthSum > whi) weather -= (warmthSum - whi) * 0.15;
    const bySeason = ctx.weather.source === 'season';
    if (t < 17 && lower?.sub.key === 'shorts') {
      weather -= 0.35;
      say(() => ({
        kind: 'warning',
        text: bySeason
          ? `Shorts are a stretch for ${ctx.season}.`
          : `Shorts at ${Math.round(t)}°C will feel cold.`,
      }));
    }
    if (t < 18 && p.shoes?.sub.key === 'sandals') weather -= 0.3;
    if (t > 22 && p.outerwear && p.outerwear.warmth >= 2) weather -= 0.3;
    if (t < 11 && !p.outerwear && !p.onepiece?.sub.key.includes('suit')) weather -= 0.25;
    const { condition } = ctx.weather;
    const shoes = p.shoes;
    const wet = condition === 'rain' || condition === 'storm' || condition === 'snow';
    if (wet && shoes && !shoes.rainSafe) {
      weather -= 0.25;
      say(() => ({
        kind: 'warning',
        text: `${cap(label(shoes))} and rain don’t mix — consider a leather or rubber-soled pair.`,
      }));
    }
    if (wet && shoes && shoes.lch.L > 0.85) weather -= 0.08;
    // The day ahead: a big swing wants a layer you can take off
    const { dayMinC: lo2, dayMaxC: hi2, rainChance } = ctx.weather;
    const layer =
      p.outerwear ??
      (p.top && ['knit', 'cardigan', 'overshirt', 'sweatshirt', 'hoodie'].includes(p.top.sub.key)
        ? p.top
        : undefined);
    if (lo2 !== undefined && hi2 !== undefined && hi2 - lo2 >= 7) {
      if (layer)
        say(() => ({
          kind: 'weather',
          text: `It goes from ${Math.round(lo2)}° to ${Math.round(hi2)}° today — the ${label(layer, false)} comes off when it warms up.`,
        }));
      else if (lo2 < 13) {
        weather -= 0.12;
        say(() => ({
          kind: 'warning',
          mild: true,
          text: `Cool start (${Math.round(lo2)}°) and ${Math.round(hi2)}° later — bring a layer.`,
        }));
      }
    }
    if (rainChance !== undefined && rainChance >= 0.3 && rainChance < 0.55 && shoes && !shoes.rainSafe) {
      weather -= 0.08;
      say(() => ({
        kind: 'warning',
        mild: true,
        text: `${Math.round(rainChance * 100)}% chance of showers — maybe not the ${label(shoes, false)}.`,
      }));
    }
    if (weather > 0.75 && !bySeason && !reasons.some((r) => r.kind === 'weather'))
      say(() => ({ kind: 'weather', text: weatherLine(t, p, condition) }));
  }
  // Season fit for every piece
  const offSeason = all.filter((f) => !f.seasons.includes(ctx.season));
  weather -= offSeason.length * 0.07;
  weather = clamp01(weather);

  // ---------------- Personal ----------------
  let personal = 0.6;
  const prof = ctx.profile;
  if (prof) {
    const weights = prof.aestheticWeights ?? {};
    const totalW = Object.values(weights).reduce((s, v) => s + (v ?? 0), 0) || 1;
    let styleHit = 0;
    for (const f of main) {
      const m = Math.max(0, ...f.styles.map((s) => (weights[s] ?? 0) / totalW));
      styleHit += m;
    }
    personal = 0.45 + Math.min(0.4, (styleHit / Math.max(1, main.length)) * 1.6);
    for (const f of all) {
      if (prof.favoriteColors?.some((c) => colorFamily(c) === colorFamily(f.primary))) personal += 0.04;
      if (prof.avoidColors?.some((c) => colorFamily(c) === colorFamily(f.primary))) personal -= 0.12;
      const aff = prof.colorAffinity?.[colorFamily(f.primary)] ?? 0;
      personal += Math.max(-0.05, Math.min(0.05, aff * 0.02));
    }
    if (prof.fitPreference && prof.fitPreference !== 'mixed' && p.top && p.top.fit === prof.fitPreference)
      personal += 0.05;
  }
  for (const f of all) {
    if (f.item.favorite) personal += 0.03;
    if (f.item.rating) personal += (f.item.rating - 3) * 0.015;
  }
  personal = clamp01(personal);

  // ---------------- Elevation signals ----------------
  const materials = new Set(all.map((f) => f.material));
  const refined = all.reduce((s, f) => s + f.refined, 0) / Math.max(1, all.length);
  const tonal =
    types.length > 0 &&
    types.filter((t) => t === 'tonal' || t === 'monochrome' || t === 'neutral').length / types.length;
  const elevation = clamp01(
    0.3 * refined +
      0.2 * (p.outerwear && weather >= 0.85 ? 1 : 0) +
      0.15 * Math.min(1, (materials.size - 1) / 3) +
      0.2 * (tonal || 0) +
      0.15 * (p.accessory || p.bag ? 1 : 0),
  );
  if (materials.size >= 3 && main.length >= 3) {
    const ms = [...materials].filter((m) => m !== 'metal').slice(0, 3);
    say(() => ({
      kind: 'texture',
      text: `Mixing ${listJoin(ms)} adds depth, so a simple palette never looks flat.`,
    }));
  }

  // ---------------- Colour reasons ----------------
  const best = bestPair,
    worst = worstPair;
  if (best) sayFirst(() => ({ kind: 'color', text: colorLine(best.a, best.b, best.h) }));
  if (p.top && p.bottom) {
    const lightOverDark = p.top.lch.L > p.bottom.lch.L;
    if (contrast > 0.35)
      say(() => ({
        kind: 'contrast',
        text: `${lightOverDark ? 'Light over dark' : 'Dark over light'} gives strong value contrast — ${lightOverDark ? 'it draws the eye up to your face.' : 'a confident, graphic split.'}`,
      }));
    else if (
      contrast < 0.12 &&
      (hueDiff(p.top.lch.h, p.bottom.lch.h) < 25 || (p.top.neutral > 0.7 && p.bottom.neutral > 0.7))
    )
      say(() => ({
        kind: 'contrast',
        text: 'Low contrast between top and bottom creates one long, unbroken line — it lengthens the body and reads expensive.',
      }));
  }
  if (worst && worst.h.score < 0.55)
    say(() => ({
      kind: 'warning',
      text: `${cap(colorName(worst.a.primary))} against ${colorName(worst.b.primary).toLowerCase()} is a tense pairing; it only works if the rest stays neutral.`,
    }));
  const shoesForNote = p.shoes,
    belowForNote = p.bottom ?? p.onepiece;
  if (shoesForNote && belowForNote && footwear >= 0.85)
    say(() => ({
      kind: 'footwear',
      text: `${cap(label(shoesForNote))} sit at the same level of formality as the ${label(belowForNote, false)}.`,
    }));
  if (occasion >= 0.85)
    say(() => ({
      kind: 'occasion',
      text: `Formality ${formality.toFixed(1)}/5 lands right for ${spec.label} — ${spec.note}.`,
    }));
  else if (formality < lo)
    say(() => ({
      kind: 'warning',
      text: `A touch casual for ${spec.label}; a sharper piece would lift it.`,
    }));
  else if (formality > hi)
    say(() => ({
      kind: 'warning',
      mild: true,
      text: `A little dressy for ${spec.label}; that can be a choice, but know it is one.`,
    }));

  const versatility =
    ctx.versatility && all.length
      ? all.reduce((s, f) => s + (ctx.versatility![f.id] ?? 0.5), 0) / all.length
      : 0.5;

  const total = color * 0.32 + proportion * 0.18 + occasion * 0.22 + weather * 0.16 + personal * 0.12;
  return {
    score: {
      color: pct(color),
      proportion: pct(proportion),
      occasion: pct(occasion),
      weather: pct(weather),
      versatility: pct(versatility),
      personal: pct(personal),
      total: pct(total),
    },
    reasons: dedupe(reasons),
    boldness: clamp01(bold),
    elevation,
    harmonyTypes: types,
  };
}

/** Objective used by the generator for each direction (0..1). */
export function objective(e: Evaluation, dir: Direction, moodBold = 0): number {
  const base = e.score.total / 100;
  const s = e.score;
  switch (dir) {
    case 'safe':
      return base - Math.max(0, e.boldness - 0.3) * 0.25 + (s.color > 85 ? 0.03 : 0);
    case 'elevated':
      return base * 0.82 + e.elevation * 0.22 - Math.max(0, e.boldness - 0.6) * 0.15;
    case 'experimental': {
      const coherent = s.color >= 52 && s.occasion >= 50;
      return base * 0.7 + e.boldness * (0.32 + moodBold * 0.1) + (coherent ? 0 : -0.4);
    }
  }
}

function fitPair(top: string, bottom: string): number {
  const table: Record<string, Record<string, number>> = {
    slim: { slim: 0.86, regular: 0.9, relaxed: 0.86, oversized: 0.7 },
    regular: { slim: 0.92, regular: 0.92, relaxed: 0.88, oversized: 0.75 },
    relaxed: { slim: 0.93, regular: 0.9, relaxed: 0.8, oversized: 0.72 },
    oversized: { slim: 0.95, regular: 0.88, relaxed: 0.76, oversized: 0.68 },
  };
  return table[top]?.[bottom] ?? 0.85;
}

function weightedFormality(p: Pieces): number {
  const w: Partial<Record<Slot, number>> = { top: 1, bottom: 1, onepiece: 2, outerwear: 1.2, shoes: 0.9 };
  let s = 0,
    t = 0;
  for (const [slot, f] of Object.entries(p) as [Slot, Feat][]) {
    const k = w[slot];
    if (!f || !k) continue;
    s += f.formality * k;
    t += k;
  }
  return t ? s / t : 3;
}

const pct = (v: number) => Math.round(clamp01(v) * 100);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function label(f: Feat, withName = true): string {
  if (!withName) return f.sub.label.toLowerCase();
  const n = f.item.name?.trim();
  if (n) return /^[A-Z][a-z]/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n;
  return `${colorName(f.primary).toLowerCase()} ${f.sub.label.toLowerCase()}`;
}

function listJoin(xs: string[]) {
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

function colorLine(a: Feat, b: Feat, h: Harmony): string {
  const A = colorName(a.primary),
    B = colorName(b.primary).toLowerCase();
  switch (h.type) {
    case 'neutral':
      if (a.neutral >= 0.7 && b.neutral >= 0.7)
        return `${A} and ${B} are both foundation neutrals — a pairing that is very hard to get wrong.`;
      return `${a.neutral >= 0.7 ? B : A} carries the colour while ${a.neutral >= 0.7 ? A.toLowerCase() : B} grounds it — neutral foundation, one accent.`;
    case 'tonal':
      return `${A} and ${B} are the same hue in different depths — tonal dressing that looks considered and expensive.`;
    case 'monochrome':
      return `${A} with ${B} is a monochrome column; texture differences keep it from looking flat.`;
    case 'analogous':
      return `${A} and ${B} sit next to each other on the colour wheel (${HARMONY_LABEL.analogous.toLowerCase()}), so they blend calmly.`;
    case 'complementary':
      return `${A} and ${B} are near-opposites on the colour wheel — complementary contrast that makes both look richer.`;
    case 'split-complementary':
      return `${A} with ${B} is a split-complementary pairing: lively contrast without the tension of exact opposites.`;
    case 'triadic':
      return `${A} and ${B} are a triadic pair — confident and unexpected, held together by the neutrals around them.`;
    default:
      return `${A} with ${B} is an intentionally unexpected clash, balanced by the rest of the look.`;
  }
}

function weatherLine(t: number, p: Pieces, cond: string): string {
  const r = Math.round(t);
  if (p.outerwear && t < 14)
    return `At ${r}°C the ${label(p.outerwear, false)} does the heavy lifting — remove it indoors and the look still stands.`;
  if (t >= 24) return `Light, breathable layers suit ${r}°C${cond === 'clear' ? ' and sunshine' : ''}.`;
  return `The layering is right for ${r}°C${cond === 'rain' ? ' and showers' : ''}.`;
}

function dedupe(rs: Reason[]): Reason[] {
  const seen = new Set<string>();
  return rs.filter((r) => (seen.has(r.text) ? false : (seen.add(r.text), true))).slice(0, 7);
}

export type { MoodBias };
