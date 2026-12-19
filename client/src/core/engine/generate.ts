// Outfit generator: beam search over the user's *actual* wardrobe. It never
// invents pieces — every slot is filled from owned items or left empty.

import type {
  ClothingItem,
  Direction,
  GeneratedOutfit,
  GenerateRequest,
  Outfit,
  Season,
  Slot,
  StyleProfile,
  WearEvent,
} from '../types';
import { combineMoods, featurize, seasonFromDate, weatherFromSeason, type Feat } from './features';
import { colorFamily } from '../color';
import { evaluate, objective, type EvalContext, type Evaluation, type Pieces } from './evaluate';

export interface Wardrobe {
  feats: Feat[];
  bySlot: Record<Slot, Feat[]>;
  byId: Map<string, Feat>;
}

const SLOTS: Slot[] = ['top', 'bottom', 'onepiece', 'outerwear', 'shoes', 'accessory', 'bag'];

export function buildWardrobe(items: ClothingItem[], wears: WearEvent[] = [], now = Date.now()): Wardrobe {
  const counts = new Map<string, number>();
  const last = new Map<string, number>();
  for (const w of wears) {
    if (w.deleted) continue;
    const t = Date.parse(w.date);
    for (const id of w.itemIds) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (!last.has(id) || last.get(id)! < t) last.set(id, t);
    }
  }
  const feats = items
    .filter((i) => !i.deleted)
    .map((i) =>
      featurize(
        i,
        counts.get(i.id) ?? 0,
        last.has(i.id) ? Math.floor((now - last.get(i.id)!) / 86400000) : 999,
      ),
    );
  const bySlot = Object.fromEntries(SLOTS.map((s) => [s, [] as Feat[]])) as unknown as Record<Slot, Feat[]>;
  for (const f of feats) bySlot[f.slot].push(f);
  return { feats, bySlot, byId: new Map(feats.map((f) => [f.id, f])) };
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

export function outfitKey(o: Outfit): string {
  return SLOTS.map((s) => o.items[s] ?? '').join('|');
}

/** Identity of the look itself, ignoring optional layers (a new watch isn't a new outfit). */
export function coreKey(o: Outfit): string {
  return (['top', 'bottom', 'onepiece', 'shoes'] as Slot[]).map((s) => o.items[s] ?? '').join('|');
}

export function piecesOf(o: Outfit, w: Wardrobe): Pieces {
  const p: Pieces = {};
  for (const s of SLOTS) {
    const id = o.items[s];
    if (id && w.byId.has(id)) p[s] = w.byId.get(id);
  }
  return p;
}

function toOutfit(p: Pieces): Outfit {
  const items: Outfit['items'] = {};
  for (const s of SLOTS) if (p[s]) items[s] = p[s]!.id;
  return { items };
}

export interface GenContext {
  wardrobe: Wardrobe;
  profile?: StyleProfile;
  versatility?: Record<string, number>;
  /** Outfit keys worn recently — avoided to prevent repeats. */
  recentKeys?: Set<string>;
}

function evalCtx(req: GenerateRequest, ctx: GenContext): EvalContext {
  const season = req.season ?? seasonFromDate();
  const ws = req.steer?.warmthShift ?? 0;
  // No forecast → assume typical weather for the season (so no shorts in autumn)
  let weather = req.weather ?? weatherFromSeason(season);
  if (ws) {
    const base = weather;
    weather = {
      ...base,
      tempC: base.tempC + ws,
      feelsLikeC: base.feelsLikeC !== undefined ? base.feelsLikeC + ws : undefined,
    };
  }
  return {
    occasion: req.occasion,
    moods: req.moods,
    weather,
    formalityShift: req.steer?.formalityShift,
    season,
    profile: ctx.profile,
    versatility: ctx.versatility,
  };
}

/** Can this wardrobe produce a complete outfit at all? */
export function canGenerate(w: Wardrobe): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  const hasBase = (w.bySlot.top.length && w.bySlot.bottom.length) || w.bySlot.onepiece.length;
  if (!hasBase) {
    if (!w.bySlot.onepiece.length) {
      if (!w.bySlot.top.length) missing.push('a top');
      if (!w.bySlot.bottom.length) missing.push('a bottom');
    }
  }
  if (!w.bySlot.shoes.length) missing.push('a pair of shoes');
  return { ok: !!hasBase && w.bySlot.shoes.length > 0, missing };
}

interface Cand {
  p: Pieces;
  v: number;
}

/**
 * Generate candidates for one direction using beam search:
 * base (top+bottom | onepiece) → shoes → outerwear → accessory → bag.
 */
/**
 * Scores shared between the searches of one request. Safe, Elevated and
 * Experimental (and each "show me another" attempt) score the same
 * combinations; only how they rank them differs.
 */
export type ScoreCache = Map<string, Evaluation>;

export function search(
  req: GenerateRequest,
  ctx: GenContext,
  dir: Direction,
  beam = 36,
  scores: ScoreCache = new Map(),
): Cand[] {
  const w = ctx.wardrobe;
  const ec = evalCtx(req, ctx);
  const rand = rng((req.seed ?? 1) * 7919 + dir.length * 104729);
  const moodBold = combineMoods(req.moods).boldness;
  const exclude = new Set([...(req.excludeIds ?? []), ...(req.steer?.avoidIds ?? [])]);
  const avoidFam = new Set(req.steer?.avoidFamilies ?? []);
  const penalize = req.steer?.penalize ?? {};
  const anchors = (req.anchorIds ?? []).map((id) => w.byId.get(id)).filter(Boolean) as Feat[];
  const anchorBySlot = new Map(anchors.map((a) => [a.slot, a]));
  const jitter = dir === 'safe' ? 0.02 : dir === 'elevated' ? 0.035 : 0.06;

  const pool = (slot: Slot): Feat[] => {
    const a = anchorBySlot.get(slot);
    if (a) return [a];
    let xs = w.bySlot[slot].filter((f) => !exclude.has(f.id));
    if (avoidFam.size) {
      const kept = xs.filter((f) => !avoidFam.has(colorFamily(f.primary)));
      // Never strand a required slot: only drop the colour if alternatives exist
      if (kept.length || slot === 'outerwear' || slot === 'accessory' || slot === 'bag') xs = kept;
    }
    if (req.occasion === 'gym' && (slot === 'top' || slot === 'bottom' || slot === 'shoes')) {
      const sporty = xs.filter((f) => f.sporty || f.styles.includes('sporty'));
      if (sporty.length) xs = sporty;
    }
    return xs;
  };

  const score = (p: Pieces) => {
    const key = outfitKey(toOutfit(p));
    let e = scores.get(key);
    if (!e) {
      e = evaluate(p, ec, { explain: false });
      scores.set(key, e);
    }
    let v = objective(e, dir, moodBold + (req.steer?.boldness ?? 0) * 0.5) + (rand() - 0.5) * jitter;
    for (const f of Object.values(p)) if (f && penalize[f.id]) v -= penalize[f.id];
    if (req.rediscover) {
      const fs = Object.values(p) as Feat[];
      v += fs.reduce(
        (s, f) => s + Math.min(1, f.daysSinceWorn / 60) * 0.05 - Math.min(10, f.wears) * 0.004,
        0,
      );
    }
    if (ctx.recentKeys?.has(outfitKey(toOutfit(p)))) v -= 0.15;
    return v;
  };

  const keep = (cs: Cand[], n = beam) => cs.sort((a, b) => b.v - a.v).slice(0, n);

  // 1. Bases
  let cands: Cand[] = [];
  const anchorOnepiece = anchorBySlot.has('onepiece');
  const anchorTopOrBottom = anchorBySlot.has('top') || anchorBySlot.has('bottom');
  if (!anchorOnepiece) {
    for (const t of pool('top'))
      for (const b of pool('bottom')) cands.push({ p: { top: t, bottom: b }, v: 0 });
  }
  if (!anchorTopOrBottom) for (const o of pool('onepiece')) cands.push({ p: { onepiece: o }, v: 0 });
  cands.forEach((c) => (c.v = score(c.p)));
  cands = keep(cands, beam * 2);

  // 2. Shoes (required when owned)
  const shoes = pool('shoes');
  if (shoes.length) {
    const next: Cand[] = [];
    for (const c of cands)
      for (const s of shoes) {
        const p = { ...c.p, shoes: s };
        next.push({ p, v: score(p) });
      }
    cands = keep(next);
  }

  // 3–5. Optional layers: keep "without" as an option so we never force a piece.
  const bagOccasions = new Set(['work', 'university', 'holiday', 'everyday', 'casual']);
  for (const slot of ['outerwear', 'accessory', 'bag'] as Slot[]) {
    let opts = pool(slot);
    if (slot === 'bag' && !bagOccasions.has(req.occasion))
      opts = opts.filter((f) => f.formality >= 4 || anchorBySlot.has('bag'));
    if (!opts.length) continue;
    const next: Cand[] = [];
    for (const c of cands) {
      if (!anchorBySlot.has(slot)) next.push(c);
      for (const o of opts) {
        const p = { ...c.p, [slot]: o };
        next.push({ p, v: score(p) + (slot !== 'outerwear' && dir === 'elevated' ? 0.01 : 0) });
      }
    }
    cands = keep(next, slot === 'outerwear' ? beam : Math.ceil(beam / 2));
  }

  // Anchored items must appear
  if (anchors.length) cands = cands.filter((c) => anchors.every((a) => c.p[a.slot]?.id === a.id));
  return cands;
}

export function finalize(p: Pieces, dir: Direction, req: GenerateRequest, ctx: GenContext): GeneratedOutfit {
  const e = evaluate(p, evalCtx(req, ctx));
  const o = toOutfit(p);
  return { ...o, direction: dir, score: e.score, reasons: e.reasons, key: outfitKey(o) };
}

const overlap = (a: Pieces, b: Pieces) => {
  const ids = (p: Pieces) =>
    new Set(
      Object.values(p)
        .filter(Boolean)
        .map((f) => f!.id),
    );
  const A = ids(a),
    B = ids(b);
  let n = 0;
  A.forEach((x) => B.has(x) && n++);
  return n / Math.max(1, Math.min(A.size, B.size));
};

/** The core feature: Safe, Elevated and Experimental looks, all distinct. */
export function generateDirections(req: GenerateRequest, ctx: GenContext): GeneratedOutfit[] {
  if (!canGenerate(ctx.wardrobe).ok) return [];
  const chosen: Pieces[] = [];
  const out: GeneratedOutfit[] = [];
  const scores: ScoreCache = new Map();
  for (const dir of ['safe', 'elevated', 'experimental'] as Direction[]) {
    const cands = search(req, ctx, dir, 36, scores);
    // Prefer a look that differs meaningfully from the ones already chosen
    const pick =
      cands.find((c) => chosen.every((p) => overlap(p, c.p) < 0.6)) ??
      cands.find((c) => chosen.every((p) => overlap(p, c.p) < 0.85)) ??
      cands[0];
    if (!pick) continue;
    chosen.push(pick.p);
    out.push(finalize(pick.p, dir, req, ctx));
  }
  return out;
}

/** N distinct looks (One Item Five Looks, Closet Remix, capsule previews). */
export function generateMany(
  req: GenerateRequest,
  ctx: GenContext,
  n: number,
  dirs: Direction[] = ['safe', 'elevated', 'experimental'],
): GeneratedOutfit[] {
  const all: { c: Cand; dir: Direction }[] = [];
  const scores: ScoreCache = new Map();
  for (const d of dirs) for (const c of search(req, ctx, d, 48, scores)) all.push({ c, dir: d });
  all.sort((a, b) => b.c.v - a.c.v);
  const picked: { c: Cand; dir: Direction }[] = [];
  for (const thresh of [0.5, 0.67, 0.8, 1.01]) {
    for (const x of all) {
      if (picked.length >= n) break;
      if (picked.includes(x)) continue;
      if (picked.every((p) => overlap(p.c.p, x.c.p) < thresh)) picked.push(x);
    }
    if (picked.length >= n) break;
  }
  return picked.map((x) => finalize(x.c.p, x.dir, req, ctx));
}

/**
 * Replace a single piece while keeping the rest of the look. `seen` lets the
 * UI cycle through alternatives instead of bouncing between two.
 */
export function swapPiece(
  outfit: Outfit,
  slot: Slot,
  req: GenerateRequest,
  ctx: GenContext,
  seen: string[] = [],
): GeneratedOutfit | null {
  const w = ctx.wardrobe;
  const base = piecesOf(outfit, w);
  const dir = outfit.direction ?? 'safe';
  const ec = evalCtx(req, ctx);
  const current = base[slot]?.id;
  const skip = new Set([...seen, ...(current ? [current] : []), ...(req.excludeIds ?? [])]);
  const opts = w.bySlot[slot].filter((f) => !skip.has(f.id));
  const optional = slot === 'outerwear' || slot === 'accessory' || slot === 'bag';
  const cands: Cand[] = opts.map((f) => {
    const p = { ...base, [slot]: f };
    return { p, v: objective(evaluate(p, ec, { explain: false }), dir) };
  });
  if (optional && current) {
    const p = { ...base };
    delete p[slot];
    cands.push({ p, v: objective(evaluate(p, ec, { explain: false }), dir) - 0.01 });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => b.v - a.v);
  return finalize(cands[0].p, dir, req, ctx);
}

/** Score an arbitrary outfit (Outfit Score, Outfit Battle, calendar). */
export function scoreOutfit(outfit: Outfit, req: GenerateRequest, ctx: GenContext) {
  const p = piecesOf(outfit, ctx.wardrobe);
  return evaluate(p, evalCtx(req, ctx));
}

export function seasonOrNow(s?: Season) {
  return s ?? seasonFromDate();
}
