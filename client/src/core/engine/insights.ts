// Wardrobe intelligence: versatility, usage economics, gap analysis,
// capsule building and the data behind Outfit DNA.

import { colorFamily, FAMILY_HEX, toLch } from '../color';
import { subtypeOf } from '../catalog';
import type { Aesthetic, ClothingItem, Fit, Occasion, Season, Slot, StyleProfile, WearEvent } from '../types';
import { featurize, type Feat } from './features';
import { evaluate, type EvalContext, type Pieces } from './evaluate';
import { buildWardrobe, generateMany, type Wardrobe } from './generate';

const NEUTRAL_CTX: EvalContext = { occasion: 'everyday', moods: [], season: 'spring' };

/** A combination counts as a real outfit when colour and proportion both hold up. */
function isValid(p: Pieces): boolean {
  const e = evaluate(p, NEUTRAL_CTX, { explain: false });
  return e.score.color >= 66 && e.score.proportion >= 62;
}

export interface OutfitIndex {
  count: number;
  perItem: Record<string, number>;
  sampled: boolean;
  /** Some high-scoring combos (for "pairings you haven't tried"), as item ids. */
  top: { items: Partial<Record<Slot, string>>; score: number }[];
}

/** Enumerate base outfits (top+bottom+shoes | onepiece+shoes). Samples huge wardrobes. */
export function indexOutfits(w: Wardrobe, budget = 12000): OutfitIndex {
  const { top, bottom, onepiece, shoes } = w.bySlot;
  const shoeList = shoes.length ? shoes : [undefined];
  const total = top.length * bottom.length * shoeList.length + onepiece.length * shoeList.length;
  const keepProb = total > budget ? budget / total : 1;
  let r = 12345;
  const rand = () => {
    r = (r * 16807) % 2147483647;
    return r / 2147483647;
  };
  const perItem: Record<string, number> = {};
  let count = 0;
  const best: OutfitIndex['top'] = [];
  const consider = (p: Pieces) => {
    if (keepProb < 1 && rand() > keepProb) return;
    const e = evaluate(p, NEUTRAL_CTX, { explain: false });
    if (e.score.color < 66 || e.score.proportion < 62) return;
    count++;
    for (const f of Object.values(p)) if (f) perItem[f.id] = (perItem[f.id] ?? 0) + 1;
    if (best.length < 40 || e.score.total > best[best.length - 1].score) {
      best.push({
        items: Object.fromEntries(Object.entries(p).map(([slot, f]) => [slot, f!.id])),
        score: e.score.total,
      });
      best.sort((a, b) => b.score - a.score);
      if (best.length > 40) best.pop();
    }
  };
  for (const t of top)
    for (const b of bottom)
      for (const s of shoeList) consider(s ? { top: t, bottom: b, shoes: s } : { top: t, bottom: b });
  for (const o of onepiece)
    for (const s of shoeList) consider(s ? { onepiece: o, shoes: s } : { onepiece: o });
  if (keepProb < 1) {
    count = Math.round(count / keepProb);
    for (const k in perItem) perItem[k] = Math.round(perItem[k] / keepProb);
  }
  // Layers: a jacket, accessory or bag is versatile if it works over many of
  // your outfits. Test it against a fixed sample of up to 120 top+bottom pairs
  // (the same sample for every layer, so they rank fairly against each other).
  const bases: Pieces[] = [];
  for (const t of top) for (const b of bottom) bases.push({ top: t, bottom: b });
  const step = Math.max(1, Math.floor(bases.length / 120));
  const sample = bases.filter((_, i) => i % step === 0).slice(0, 120);
  const scale = sample.length ? bases.length / sample.length : 1;
  for (const slot of ['outerwear', 'accessory', 'bag'] as Slot[]) {
    for (const f of w.bySlot[slot]) {
      let n = 0;
      for (const base of sample) if (isValid({ ...base, [slot]: f })) n++;
      perItem[f.id] = Math.round(n * scale);
    }
  }
  return { count, perItem, sampled: keepProb < 1, top: best };
}

/** Everything the UI needs from the (expensive) outfit index, in one call — runs in a worker. */
export function computeOutfitIndex(items: ClothingItem[], wears: WearEvent[]) {
  const w = buildWardrobe(items, wears);
  const index = indexOutfits(w);
  return { index, versatility: versatilityMap(index, w) };
}

export function versatilityMap(index: OutfitIndex, w: Wardrobe): Record<string, number> {
  const out: Record<string, number> = {};
  const maxBySlot: Partial<Record<Slot, number>> = {};
  for (const f of w.feats) maxBySlot[f.slot] = Math.max(maxBySlot[f.slot] ?? 1, index.perItem[f.id] ?? 0);
  for (const f of w.feats) out[f.id] = (index.perItem[f.id] ?? 0) / (maxBySlot[f.slot] || 1);
  return out;
}

/** 0–100: how well the wardrobe works as a system. */
export function versatilityScore(
  w: Wardrobe,
  index: OutfitIndex,
): { score: number; parts: { label: string; value: number }[] } {
  const core = w.feats.filter((f) => ['top', 'bottom', 'onepiece', 'shoes'].includes(f.slot));
  if (!core.length) return { score: 0, parts: [] };
  const working = core.filter((f) => (index.perItem[f.id] ?? 0) >= 3).length / core.length;
  const neutralShare = w.feats.filter((f) => f.neutral >= 0.7).length / w.feats.length;
  const neutralFit = 1 - Math.abs(neutralShare - 0.7) / 0.7;
  const perPiece = Math.min(1, index.count / Math.max(1, core.length * 4));
  const slots: Slot[] = ['top', 'bottom', 'shoes', 'outerwear'];
  const balance =
    slots.filter((s) => w.bySlot[s].length >= (s === 'top' ? 3 : s === 'outerwear' ? 1 : 2)).length /
    slots.length;
  const parts = [
    { label: 'Pieces that pull their weight', value: Math.round(working * 100) },
    { label: 'Neutral foundation', value: Math.round(Math.max(0, neutralFit) * 100) },
    { label: 'Outfits per piece', value: Math.round(perPiece * 100) },
    { label: 'Category balance', value: Math.round(balance * 100) },
  ];
  const score = Math.round(working * 35 + Math.max(0, neutralFit) * 20 + perPiece * 30 + balance * 15);
  return { score, parts };
}

export interface UsageRow {
  item: ClothingItem;
  wears: number;
  costPerWear?: number;
  lastWorn?: string;
}

export function usage(items: ClothingItem[], wears: WearEvent[]): UsageRow[] {
  const count = new Map<string, number>();
  const last = new Map<string, string>();
  for (const w of wears) {
    if (w.deleted) continue;
    for (const id of w.itemIds) {
      count.set(id, (count.get(id) ?? 0) + 1);
      if (!last.has(id) || last.get(id)! < w.date) last.set(id, w.date);
    }
  }
  return items
    .filter((i) => !i.deleted)
    .map((item) => {
      const n = count.get(item.id) ?? 0;
      return {
        item,
        wears: n,
        lastWorn: last.get(item.id),
        costPerWear: item.price ? item.price / Math.max(1, n) : undefined,
      };
    });
}

/** Most frequent colour-family pairings in what the user actually wears. */
export function commonColorCombos(
  items: ClothingItem[],
  wears: WearEvent[],
): { a: string; b: string; count: number }[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const m = new Map<string, number>();
  for (const w of wears) {
    if (w.deleted) continue;
    const fams = [
      ...new Set(
        w.itemIds
          .map((id) => byId.get(id))
          .filter((i) => i && ['top', 'bottom', 'outerwear', 'onepiece'].includes(i.category))
          .map((i) => colorFamily(i!.colors[0]?.hex ?? '#888888')),
      ),
    ].sort();
    for (let i = 0; i < fams.length; i++)
      for (let j = i + 1; j < fams.length; j++) {
        const k = `${fams[i]}+${fams[j]}`;
        m.set(k, (m.get(k) ?? 0) + 1);
      }
  }
  return [...m.entries()]
    .map(([k, count]) => {
      const [a, b] = k.split('+');
      return { a, b, count };
    })
    .sort((x, y) => y.count - x.count)
    .slice(0, 6);
}

/** High-scoring combinations the user has never worn together. */
export function untriedPairings(index: OutfitIndex, wears: WearEvent[], n = 4) {
  const worn = wears.filter((w) => !w.deleted).map((w) => new Set(w.itemIds));
  return index.top
    .filter(({ items }) => {
      const ids = Object.values(items) as string[];
      return !worn.some((s) => ids.every((id) => s.has(id)));
    })
    .slice(0, n);
}

// ---------------------------------------------------------------------------
// Essentials & gap analysis
// ---------------------------------------------------------------------------

export interface Archetype {
  key: string;
  name: string;
  category: ClothingItem['category'];
  subtype: string;
  hex: string;
  material: string;
  fit: Fit;
  why: string;
  price: Record<StyleProfile['budget'], [number, number]>;
  aesthetics?: Aesthetic[];
  seasons?: Season[];
}

export const ARCHETYPES: Archetype[] = [
  {
    key: 'white-sneakers',
    name: 'White leather sneakers',
    category: 'shoes',
    subtype: 'sneakers',
    hex: '#F4F2EC',
    material: 'leather',
    fit: 'regular',
    why: 'Bridges casual and smart-casual; pairs with every trouser colour.',
    price: { low: [40, 80], mid: [90, 160], high: [180, 350], luxury: [400, 700] },
  },
  {
    key: 'dark-denim',
    name: 'Dark indigo jeans',
    category: 'bottom',
    subtype: 'jeans',
    hex: '#26324A',
    material: 'denim',
    fit: 'regular',
    why: 'Dark denim dresses up and down and behaves as a neutral.',
    price: { low: [30, 60], mid: [70, 130], high: [150, 250], luxury: [280, 500] },
  },
  {
    key: 'cream-trousers',
    name: 'Cream trousers',
    category: 'bottom',
    subtype: 'trousers',
    hex: '#EDE3C8',
    material: 'wool',
    fit: 'regular',
    why: 'A light bottom flips the usual dark-trouser formula and lifts darker tops.',
    price: { low: [30, 60], mid: [70, 140], high: [160, 300], luxury: [350, 700] },
  },
  {
    key: 'charcoal-trousers',
    name: 'Charcoal tailored trousers',
    category: 'bottom',
    subtype: 'trousers',
    hex: '#3A3F45',
    material: 'wool',
    fit: 'regular',
    why: 'The workhorse of smart dressing — sharp without the stiffness of black.',
    price: { low: [35, 70], mid: [80, 150], high: [180, 320], luxury: [380, 700] },
  },
  {
    key: 'stone-chinos',
    name: 'Stone chinos',
    category: 'bottom',
    subtype: 'chinos',
    hex: '#C8B48E',
    material: 'cotton',
    fit: 'regular',
    why: 'Warm light neutral that works with navy, white, olive and brown.',
    price: { low: [25, 50], mid: [60, 110], high: [130, 220], luxury: [250, 450] },
  },
  {
    key: 'white-oxford',
    name: 'White Oxford shirt',
    category: 'top',
    subtype: 'oxford-shirt',
    hex: '#F7F6F2',
    material: 'cotton',
    fit: 'regular',
    why: 'Pairs with anything below it and layers under every jacket.',
    price: { low: [25, 45], mid: [50, 100], high: [120, 200], luxury: [220, 400] },
  },
  {
    key: 'white-tee',
    name: 'Heavyweight white T-shirt',
    category: 'top',
    subtype: 'tshirt',
    hex: '#F5F4F0',
    material: 'cotton',
    fit: 'regular',
    why: 'The cleanest base layer there is.',
    price: { low: [10, 25], mid: [30, 60], high: [70, 120], luxury: [150, 300] },
  },
  {
    key: 'black-tee',
    name: 'Black T-shirt',
    category: 'top',
    subtype: 'tshirt',
    hex: '#151515',
    material: 'cotton',
    fit: 'regular',
    why: 'Sharp under light outerwear, effortless with denim.',
    price: { low: [10, 25], mid: [30, 60], high: [70, 120], luxury: [150, 300] },
  },
  {
    key: 'navy-knit',
    name: 'Navy merino crewneck',
    category: 'top',
    subtype: 'knit',
    hex: '#1F2A44',
    material: 'wool',
    fit: 'regular',
    why: 'Navy is the most flattering dark neutral; merino layers over shirts.',
    price: { low: [30, 60], mid: [70, 140], high: [160, 300], luxury: [350, 800] },
  },
  {
    key: 'grey-knit',
    name: 'Grey crewneck sweater',
    category: 'top',
    subtype: 'knit',
    hex: '#9A9A9A',
    material: 'wool',
    fit: 'regular',
    why: 'Mid-grey softens any colour next to it.',
    price: { low: [30, 60], mid: [70, 140], high: [160, 300], luxury: [350, 800] },
  },
  {
    key: 'navy-blazer',
    name: 'Navy unstructured blazer',
    category: 'outerwear',
    subtype: 'blazer',
    hex: '#232D48',
    material: 'wool',
    fit: 'regular',
    why: 'Instantly upgrades tees, knits and jeans.',
    price: { low: [60, 120], mid: [150, 300], high: [350, 700], luxury: [900, 2500] },
  },
  {
    key: 'camel-coat',
    name: 'Camel overcoat',
    category: 'outerwear',
    subtype: 'overcoat',
    hex: '#C19A6B',
    material: 'wool',
    fit: 'regular',
    why: 'Warms up every dark winter outfit.',
    price: { low: [80, 150], mid: [180, 350], high: [400, 800], luxury: [1000, 3000] },
    seasons: ['autumn', 'winter'],
  },
  {
    key: 'denim-jacket',
    name: 'Mid-wash denim jacket',
    category: 'outerwear',
    subtype: 'denim-jacket',
    hex: '#5A7BA0',
    material: 'denim',
    fit: 'regular',
    why: 'Casual layer that works with chinos, black jeans and cream.',
    price: { low: [35, 60], mid: [70, 130], high: [150, 280], luxury: [300, 600] },
  },
  {
    key: 'brown-loafers',
    name: 'Dark brown loafers',
    category: 'shoes',
    subtype: 'loafers',
    hex: '#4A2C21',
    material: 'leather',
    fit: 'regular',
    why: 'Sits between sneakers and dress shoes — goes with denim and tailoring.',
    price: { low: [50, 90], mid: [100, 200], high: [250, 450], luxury: [500, 1000] },
  },
  {
    key: 'black-chelsea',
    name: 'Black Chelsea boots',
    category: 'shoes',
    subtype: 'chelsea-boots',
    hex: '#151515',
    material: 'leather',
    fit: 'regular',
    why: 'A sleek dark shoe for colder months and evenings.',
    price: { low: [50, 100], mid: [120, 220], high: [250, 450], luxury: [550, 1100] },
  },
  {
    key: 'olive-overshirt',
    name: 'Olive overshirt',
    category: 'top',
    subtype: 'overshirt',
    hex: '#5E6338',
    material: 'cotton',
    fit: 'relaxed',
    why: 'Olive behaves as a neutral and adds an earthy note.',
    price: { low: [30, 50], mid: [60, 120], high: [140, 260], luxury: [300, 600] },
  },
  {
    key: 'brown-belt',
    name: 'Brown leather belt',
    category: 'accessory',
    subtype: 'belt',
    hex: '#5A3825',
    material: 'leather',
    fit: 'regular',
    why: 'Finishes tucked looks and ties brown shoes in.',
    price: { low: [15, 30], mid: [40, 80], high: [100, 200], luxury: [250, 500] },
  },
];

export function archetypeFeat(a: Archetype): Feat {
  const sub = subtypeOf(a.subtype, a.category);
  const item: ClothingItem = {
    id: `arch:${a.key}`,
    updatedAt: 0,
    name: a.name,
    category: a.category,
    subtype: a.subtype,
    colors: [{ hex: a.hex, share: 1 }],
    pattern: 'solid',
    material: a.material,
    styles: sub.styles,
    fit: a.fit,
    seasons: a.seasons ?? sub.seasons,
    rating: 0,
    favorite: false,
    createdAt: 0,
    source: 'local',
  };
  return featurize(item);
}

/** How many new outfits would this one item create with the current wardrobe? */
export function outfitsUnlockedBy(f: Feat, w: Wardrobe): number {
  const { top, bottom, onepiece, shoes } = w.bySlot;
  const shoeList = shoes.length ? shoes : [undefined];
  let n = 0;
  const check = (p: Pieces) => {
    if (isValid(p)) n++;
  };
  switch (f.slot) {
    case 'top':
      for (const b of bottom) for (const s of shoeList) check({ top: f, bottom: b, ...(s && { shoes: s }) });
      break;
    case 'bottom':
      for (const t of top) for (const s of shoeList) check({ top: t, bottom: f, ...(s && { shoes: s }) });
      break;
    case 'shoes':
      for (const t of top) for (const b of bottom) check({ top: t, bottom: b, shoes: f });
      for (const o of onepiece) check({ onepiece: o, shoes: f });
      // Shoes only "unlock" what the current shoes couldn't already do
      if (shoes.length) n = Math.round(n * 0.5);
      break;
    case 'onepiece':
      for (const s of shoeList) check({ onepiece: f, ...(s && { shoes: s }) });
      break;
    default: {
      // Layers: count bases this layer works over
      for (const t of top)
        for (const b of bottom) {
          const s = shoes[0];
          if (isValid({ top: t, bottom: b, [f.slot]: f, ...(s && { shoes: s }) })) n++;
        }
      n = Math.round(n * 0.6);
    }
  }
  return n;
}

export interface GapSuggestion {
  archetype: Archetype;
  unlocks: number;
  priceRange: [number, number];
  reason: string;
}

export function gapAnalysis(w: Wardrobe, profile?: StyleProfile, limit = 6): GapSuggestion[] {
  const budget = profile?.budget ?? 'mid';
  const rows: (GapSuggestion & { rank: number })[] = [];
  for (const a of ARCHETYPES) {
    const f = archetypeFeat(a);
    // Skip if the user already owns something equivalent
    const owned = w.bySlot[f.slot].some(
      (g) =>
        g.sub.key === f.sub.key &&
        Math.abs(g.lch.L - f.lch.L) < 0.12 &&
        colorFamily(g.primary) === colorFamily(f.primary),
    );
    if (owned) continue;
    const unlocks = outfitsUnlockedBy(f, w);
    // Aesthetic fit nudges ranking but never invents outfits
    const weights = profile?.aestheticWeights ?? {};
    const affinity = Math.max(0, ...f.styles.map((s) => weights[s] ?? 0));
    const rank = unlocks * (1 + affinity * 0.15);
    rows.push({ archetype: a, unlocks, priceRange: a.price[budget], reason: a.why, rank });
  }
  return rows
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .map(({ rank: _r, ...g }) => g);
}

export interface Essential {
  key: string;
  label: string;
  owned: boolean;
  matchId?: string;
}

export function essentials(w: Wardrobe, profile?: StyleProfile): Essential[] {
  const has = (pred: (f: Feat) => boolean) => w.feats.find(pred);
  const list: [string, string, (f: Feat) => boolean][] = [
    ['white-top', 'A white or off-white top', (f) => f.slot === 'top' && f.lch.L > 0.88 && f.lch.C < 0.04],
    [
      'dark-bottom',
      'Dark trousers or jeans',
      (f) => f.slot === 'bottom' && f.lch.L < 0.42 && f.sub.key !== 'shorts' && !f.sporty,
    ],
    ['light-bottom', 'A light-coloured bottom', (f) => f.slot === 'bottom' && f.lch.L > 0.65],
    [
      'knit',
      'A neutral knit',
      (f) =>
        (f.sub.key === 'knit' || f.sub.key === 'turtleneck' || f.sub.key === 'cardigan') && f.neutral >= 0.7,
    ],
    [
      'tailored',
      'A tailored layer (blazer or overcoat)',
      (f) => f.sub.key === 'blazer' || f.sub.key === 'overcoat' || f.sub.key === 'trench',
    ],
    ['casual-jacket', 'A casual jacket', (f) => f.slot === 'outerwear' && f.formality <= 3],
    ['clean-sneakers', 'Clean minimal sneakers', (f) => f.sub.key === 'sneakers'],
    ['leather-shoes', 'Smart leather shoes or boots', (f) => f.slot === 'shoes' && f.formality >= 4],
    ['belt', 'A leather belt', (f) => f.sub.key === 'belt'],
  ];
  const aes = new Set(profile?.aesthetics ?? []);
  if (aes.has('streetwear'))
    list.push([
      'hoodie',
      'A quality hoodie or sweatshirt',
      (f) => f.sub.key === 'hoodie' || f.sub.key === 'sweatshirt',
    ]);
  if (aes.has('sporty') || profile?.lifestyle?.includes('gym'))
    list.push(['gym', 'Training top, shorts and running shoes', (f) => f.sporty]);
  if (aes.has('old-money') || aes.has('quiet-luxury'))
    list.push(['polo', 'A knitted or piqué polo', (f) => f.sub.key === 'polo']);
  return list.map(([key, label, pred]) => {
    const m = has(pred);
    return { key, label, owned: !!m, matchId: m?.id };
  });
}

// ---------------------------------------------------------------------------
// Capsule wardrobe
// ---------------------------------------------------------------------------

export interface Capsule {
  itemIds: string[];
  outfits: number;
  bySlot: Partial<Record<Slot, string[]>>;
}

export function buildCapsule(w: Wardrobe, size = 15, season?: Season): Capsule {
  const quotas: [Slot, number][] = [
    ['top', 0.34],
    ['bottom', 0.22],
    ['shoes', 0.17],
    ['outerwear', 0.17],
    ['accessory', 0.1],
  ];
  const eligible = (f: Feat) => !season || f.seasons.includes(season);
  const chosen: Feat[] = [];
  const countOutfits = (set: Feat[]) => {
    const tops = set.filter((f) => f.slot === 'top'),
      bots = set.filter((f) => f.slot === 'bottom'),
      sh = set.filter((f) => f.slot === 'shoes');
    let n = 0;
    for (const t of tops)
      for (const b of bots)
        for (const s of sh.length ? sh : [undefined])
          if (isValid({ top: t, bottom: b, ...(s && { shoes: s }) })) n++;
    return n;
  };
  // Seed each core slot with its most neutral, most-worn piece
  for (const slot of ['top', 'bottom', 'shoes'] as Slot[]) {
    const best = w.bySlot[slot]
      .filter(eligible)
      .sort((a, b) => b.neutral - a.neutral || b.wears - a.wears)[0];
    if (best) chosen.push(best);
  }
  while (chosen.length < size) {
    let best: Feat | null = null,
      bestGain = -Infinity;
    const base = countOutfits(chosen);
    for (const [slot, q] of quotas) {
      const inSlot = chosen.filter((f) => f.slot === slot).length;
      if (inSlot >= Math.ceil(size * q) + 1) continue;
      for (const f of w.bySlot[slot]) {
        if (chosen.includes(f) || !eligible(f)) continue;
        let gain: number;
        if (slot === 'outerwear' || slot === 'accessory') {
          gain =
            chosen
              .filter((c) => c.slot === 'top')
              .reduce(
                (s, t) =>
                  s + evaluate({ top: t, [slot]: f }, NEUTRAL_CTX, { explain: false }).score.color / 100,
                0,
              ) -
            inSlot * 0.8;
        } else {
          gain = countOutfits([...chosen, f]) - base + f.neutral * 0.3;
        }
        if (gain > bestGain) {
          bestGain = gain;
          best = f;
        }
      }
    }
    if (!best) break;
    chosen.push(best);
  }
  const bySlot: Partial<Record<Slot, string[]>> = {};
  for (const f of chosen) (bySlot[f.slot] ??= []).push(f.id);
  return { itemIds: chosen.map((f) => f.id), outfits: countOutfits(chosen), bySlot };
}

// ---------------------------------------------------------------------------
// Outfit DNA
// ---------------------------------------------------------------------------

export interface DNA {
  colors: { family: string; hex: string; share: number }[];
  fits: { fit: Fit; share: number }[];
  aesthetics: { aesthetic: Aesthetic; share: number }[];
  formality: number;
  patternShare: number;
  warmCool: { warm: number; cool: number; neutral: number };
  lightDark: { light: number; mid: number; dark: number };
}

export function outfitDNA(items: ClothingItem[], wears: WearEvent[] = []): DNA {
  const w = buildWardrobe(items, wears);
  const weightOf = (f: Feat) => 1 + Math.min(5, f.wears) * 0.3;
  const total = w.feats.reduce((s, f) => s + weightOf(f), 0) || 1;
  const colors = new Map<string, number>(),
    fits = new Map<Fit, number>(),
    aes = new Map<Aesthetic, number>();
  let formality = 0,
    pattern = 0;
  const wc = { warm: 0, cool: 0, neutral: 0 },
    ld = { light: 0, mid: 0, dark: 0 };
  for (const f of w.feats) {
    const k = weightOf(f) / total;
    colors.set(colorFamily(f.primary), (colors.get(colorFamily(f.primary)) ?? 0) + k);
    fits.set(f.fit, (fits.get(f.fit) ?? 0) + k);
    for (const s of f.styles) aes.set(s, (aes.get(s) ?? 0) + k / f.styles.length);
    formality += f.formality * k;
    if (f.pattern !== 'solid' && f.pattern !== 'textured') pattern += k;
    const L = toLch(f.primary).L;
    if (L > 0.72) ld.light += k;
    else if (L < 0.4) ld.dark += k;
    else ld.mid += k;
    const { C, h } = f.lch;
    if (f.neutral >= 0.85 && C < 0.04) wc.neutral += k;
    else if (h >= 20 && h < 130) wc.warm += k;
    else wc.cool += k;
  }
  const sortMap = <K>(m: Map<K, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  return {
    colors: sortMap(colors).map(([family, share]) => ({
      family,
      hex: FAMILY_HEX[family] ?? '#888888',
      share,
    })),
    fits: sortMap(fits).map(([fit, share]) => ({ fit, share })),
    aesthetics: sortMap(aes)
      .slice(0, 6)
      .map(([aesthetic, share]) => ({ aesthetic, share })),
    formality,
    patternShare: pattern,
    warmCool: wc,
    lightDark: ld,
  };
}

// ---------------------------------------------------------------------------
// Packing planner
// ---------------------------------------------------------------------------

export interface PackingPlan {
  days: { date: string; occasion: Occasion; items: Partial<Record<Slot, string>> }[];
  itemIds: string[];
}

export function planPacking(
  items: ClothingItem[],
  wears: WearEvent[],
  dates: string[],
  occasions: Occasion[],
  climate: 'cold' | 'mild' | 'warm' | 'hot',
  profile?: StyleProfile,
): PackingPlan {
  const temp = { cold: 3, mild: 14, warm: 22, hot: 30 }[climate];
  const season: Season = { cold: 'winter', mild: 'spring', warm: 'summer', hot: 'summer' }[climate] as Season;
  const w = buildWardrobe(items, wears);
  // Pack from a capsule so outfits share pieces; size scales with trip length
  const capsule = buildCapsule(w, Math.min(18, 6 + Math.ceil(dates.length * 1.2)), season);
  const allowed = new Set(capsule.itemIds);
  const exclude = w.feats.filter((f) => !allowed.has(f.id)).map((f) => f.id);
  const days: PackingPlan['days'] = [];
  const usedKeys = new Set<string>();
  dates.forEach((date, i) => {
    const occasion = occasions[i % Math.max(1, occasions.length)] ?? 'casual';
    const looks = generateMany(
      {
        occasion,
        moods: [],
        weather: { tempC: temp, precipitation: 0, condition: 'cloudy', source: 'manual' },
        season,
        excludeIds: exclude,
        seed: i + 1,
      },
      { wardrobe: w, profile, recentKeys: usedKeys },
      3,
    );
    const pick = looks.find((l) => !usedKeys.has(l.key)) ?? looks[0];
    if (pick) {
      usedKeys.add(pick.key);
      days.push({ date, occasion, items: pick.items });
    }
  });
  const ids = new Set<string>();
  days.forEach((d) => Object.values(d.items).forEach((id) => id && ids.add(id)));
  return { days, itemIds: [...ids] };
}
