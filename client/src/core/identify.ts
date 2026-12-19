// Identification helpers:
//  • parseDescription — "black wool overcoat from COS" → structured attributes
//  • learnedGuess     — recognise a new photo from items you've already labelled
//    (your own wardrobe is the best training data for your camera and space)

import { NAMED_COLORS, colorName } from './color';
import { SUBTYPES, SUBTYPE_BY_KEY, type Subtype } from './catalog';
import type { Category, ClothingItem, ColorSwatch, Fit, Pattern, Season } from './types';

export interface ParsedDescription {
  name?: string;
  subtype?: string;
  category?: Category;
  colors?: ColorSwatch[];
  material?: string;
  pattern?: Pattern;
  fit?: Fit;
  brand?: string;
  seasons?: Season[];
  /** Words we understood, for showing the user what we picked up. */
  understood: string[];
}

// Everyday words people use → garment type (checked longest-first)
const TYPE_WORDS: [string, string][] = [
  ['t shirt', 'tshirt'],
  ['tshirt', 'tshirt'],
  ['tee', 'tshirt'],
  ['crew neck tee', 'tshirt'],
  ['long sleeve', 'tshirt'],
  ['top', 'tshirt'],
  ['graphic tee', 'graphic-tee'],
  ['band tee', 'graphic-tee'],
  ['tank top', 'tank'],
  ['vest top', 'tank'],
  ['singlet', 'tank'],
  ['polo', 'polo'],
  ['rugby', 'polo'],
  ['oxford', 'oxford-shirt'],
  ['button down', 'oxford-shirt'],
  ['button up', 'oxford-shirt'],
  ['shirt', 'oxford-shirt'],
  ['dress shirt', 'dress-shirt'],
  ['formal shirt', 'dress-shirt'],
  ['linen shirt', 'linen-shirt'],
  ['overshirt', 'overshirt'],
  ['shacket', 'overshirt'],
  ['flannel', 'overshirt'],
  ['sweater', 'knit'],
  ['jumper', 'knit'],
  ['pullover', 'knit'],
  ['knit', 'knit'],
  ['knitwear', 'knit'],
  ['crewneck', 'knit'],
  ['v neck', 'knit'],
  ['turtleneck', 'turtleneck'],
  ['roll neck', 'turtleneck'],
  ['mock neck', 'turtleneck'],
  ['cardigan', 'cardigan'],
  ['cardi', 'cardigan'],
  ['hoodie', 'hoodie'],
  ['hoody', 'hoodie'],
  ['zip hoodie', 'hoodie'],
  ['sweatshirt', 'sweatshirt'],
  ['crew sweat', 'sweatshirt'],
  ['blouse', 'blouse'],
  ['camisole', 'blouse'],
  ['gym top', 'sport-top'],
  ['training top', 'sport-top'],
  ['running top', 'sport-top'],
  ['jeans', 'jeans'],
  ['denims', 'jeans'],
  ['chinos', 'chinos'],
  ['chino', 'chinos'],
  ['khakis', 'chinos'],
  ['trousers', 'trousers'],
  ['pants', 'trousers'],
  ['slacks', 'trousers'],
  ['suit trousers', 'trousers'],
  ['dress pants', 'trousers'],
  ['cargos', 'cargo'],
  ['cargo', 'cargo'],
  ['cargo pants', 'cargo'],
  ['cargo trousers', 'cargo'],
  ['chino pants', 'chinos'],
  ['chino shorts', 'shorts'],
  ['denim shorts', 'shorts'],
  ['jogger pants', 'joggers'],
  ['wool trousers', 'trousers'],
  ['leather shoes', 'derbies'],
  ['running sneakers', 'running-shoes'],
  ['joggers', 'joggers'],
  ['sweatpants', 'joggers'],
  ['track pants', 'joggers'],
  ['trackies', 'joggers'],
  ['leggings', 'joggers'],
  ['shorts', 'shorts'],
  ['gym shorts', 'sport-shorts'],
  ['running shorts', 'sport-shorts'],
  ['skirt', 'skirt'],
  ['mini skirt', 'skirt'],
  ['midi skirt', 'skirt'],
  ['dress', 'dress'],
  ['gown', 'dress'],
  ['jumpsuit', 'jumpsuit'],
  ['playsuit', 'jumpsuit'],
  ['dungarees', 'jumpsuit'],
  ['suit', 'suit'],
  ['tuxedo', 'suit'],
  ['blazer', 'blazer'],
  ['sport coat', 'blazer'],
  ['suit jacket', 'blazer'],
  ['coat', 'overcoat'],
  ['overcoat', 'overcoat'],
  ['wool coat', 'overcoat'],
  ['trench', 'trench'],
  ['mac', 'trench'],
  ['raincoat', 'trench'],
  ['bomber', 'bomber'],
  ['jacket', 'bomber'],
  ['denim jacket', 'denim-jacket'],
  ['jean jacket', 'denim-jacket'],
  ['trucker', 'denim-jacket'],
  ['leather jacket', 'leather-jacket'],
  ['biker', 'leather-jacket'],
  ['puffer', 'puffer'],
  ['parka', 'puffer'],
  ['down jacket', 'puffer'],
  ['gilet', 'puffer'],
  ['field jacket', 'field-jacket'],
  ['chore jacket', 'field-jacket'],
  ['barbour', 'field-jacket'],
  ['harrington', 'field-jacket'],
  ['windbreaker', 'windbreaker'],
  ['shell', 'windbreaker'],
  ['track jacket', 'windbreaker'],
  ['sneakers', 'sneakers'],
  ['trainers', 'sneakers'],
  ['tennis shoes', 'sneakers'],
  ['shoes', 'sneakers'],
  ['high tops', 'chunky-sneakers'],
  ['dunks', 'chunky-sneakers'],
  ['jordans', 'chunky-sneakers'],
  ['running shoes', 'running-shoes'],
  ['runners', 'running-shoes'],
  ['loafers', 'loafers'],
  ['loafer', 'loafers'],
  ['moccasins', 'loafers'],
  ['derbies', 'derbies'],
  ['oxford shoes', 'derbies'],
  ['brogues', 'derbies'],
  ['dress shoes', 'derbies'],
  ['chelsea boots', 'chelsea-boots'],
  ['chelseas', 'chelsea-boots'],
  ['boots', 'boots'],
  ['boot', 'boots'],
  ['sandals', 'sandals'],
  ['slides', 'sandals'],
  ['flip flops', 'sandals'],
  ['heels', 'heels'],
  ['pumps', 'heels'],
  ['mules', 'heels'],
  ['flats', 'flats'],
  ['ballet flats', 'flats'],
  ['belt', 'belt'],
  ['watch', 'watch'],
  ['scarf', 'scarf'],
  ['cap', 'cap'],
  ['hat', 'cap'],
  ['beanie', 'beanie'],
  ['sunglasses', 'sunglasses'],
  ['shades', 'sunglasses'],
  ['necklace', 'jewellery'],
  ['chain', 'jewellery'],
  ['bracelet', 'jewellery'],
  ['ring', 'jewellery'],
  ['earrings', 'jewellery'],
  ['tie', 'tie'],
  ['tote', 'tote'],
  ['backpack', 'backpack'],
  ['rucksack', 'backpack'],
  ['crossbody', 'crossbody'],
  ['sling bag', 'crossbody'],
  ['bag', 'tote'],
  ['briefcase', 'briefcase'],
  ['messenger', 'briefcase'],
  ['handbag', 'handbag'],
  ['clutch', 'handbag'],
  ['purse', 'handbag'],
];

const MATERIAL_WORDS: [string, string][] = [
  ['cashmere', 'cashmere'],
  ['merino', 'wool'],
  ['wool', 'wool'],
  ['tweed', 'wool'],
  ['flannel', 'wool'],
  ['linen', 'linen'],
  ['silk', 'silk'],
  ['satin', 'silk'],
  ['denim', 'denim'],
  ['leather', 'leather'],
  ['suede', 'suede'],
  ['corduroy', 'corduroy'],
  ['cord', 'corduroy'],
  ['fleece', 'fleece'],
  ['knit', 'knit'],
  ['knitted', 'knit'],
  ['cotton', 'cotton'],
  ['jersey', 'jersey'],
  ['canvas', 'canvas'],
  ['nylon', 'synthetic'],
  ['polyester', 'synthetic'],
  ['gore tex', 'synthetic'],
  ['metal', 'metal'],
  ['gold', 'metal'],
  ['silver', 'metal'],
];

const PATTERN_WORDS: [string, Pattern][] = [
  ['pinstripe', 'striped'],
  ['striped', 'striped'],
  ['stripes', 'striped'],
  ['stripe', 'striped'],
  ['breton', 'striped'],
  ['checked', 'checked'],
  ['check', 'checked'],
  ['plaid', 'checked'],
  ['tartan', 'checked'],
  ['gingham', 'checked'],
  ['houndstooth', 'checked'],
  ['windowpane', 'checked'],
  ['floral', 'printed'],
  ['printed', 'printed'],
  ['print', 'printed'],
  ['graphic', 'printed'],
  ['logo', 'printed'],
  ['camo', 'printed'],
  ['paisley', 'printed'],
  ['polka', 'printed'],
  ['leopard', 'printed'],
  ['cable', 'textured'],
  ['ribbed', 'textured'],
  ['waffle', 'textured'],
  ['textured', 'textured'],
  ['boucle', 'textured'],
  ['plain', 'solid'],
  ['solid', 'solid'],
];

const FIT_WORDS: [string, Fit][] = [
  ['skinny', 'slim'],
  ['slim', 'slim'],
  ['fitted', 'slim'],
  ['tapered', 'slim'],
  ['regular', 'regular'],
  ['straight', 'regular'],
  ['classic fit', 'regular'],
  ['relaxed', 'relaxed'],
  ['loose', 'relaxed'],
  ['wide leg', 'relaxed'],
  ['wide', 'relaxed'],
  ['baggy', 'oversized'],
  ['oversized', 'oversized'],
  ['boxy', 'oversized'],
];

export const BRANDS = [
  'Acne Studios',
  'Adidas',
  'Arket',
  'A.P.C.',
  "Arc'teryx",
  'Banana Republic',
  'Barbour',
  'Bershka',
  'Birkenstock',
  'Bottega Veneta',
  'Burberry',
  'Calvin Klein',
  'Carhartt',
  'Celine',
  'Champion',
  'Charles Tyrwhitt',
  'Clarks',
  'Columbia',
  'Common Projects',
  'Converse',
  'COS',
  'Diesel',
  'Dior',
  'Dr. Martens',
  'Everlane',
  'Fred Perry',
  'Gap',
  'Gucci',
  'H&M',
  'Hermès',
  'Hugo Boss',
  'Boss',
  'J.Crew',
  'Jil Sander',
  'Lacoste',
  "Levi's",
  'Loewe',
  'Loro Piana',
  'Lululemon',
  'Mango',
  'Massimo Dutti',
  'Muji',
  'New Balance',
  'Nike',
  'Norse Projects',
  'Our Legacy',
  'Patagonia',
  'Prada',
  'Puma',
  'Ralph Lauren',
  'Polo Ralph Lauren',
  'Reiss',
  'Saint Laurent',
  'Salomon',
  'Sandro',
  'Stone Island',
  'Stüssy',
  'Supreme',
  'The North Face',
  'Theory',
  'Timberland',
  'Todd Snyder',
  'Tommy Hilfiger',
  'Uniqlo',
  'Vans',
  'Veja',
  'Zara',
  'Ami',
  'Asics',
  'Margiela',
];

const norm = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9&.\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;

function findLongest<T>(text: string, table: [string, T][]): { word: string; value: T } | undefined {
  let best: { word: string; value: T } | undefined;
  for (const [w, v] of table) {
    const re = new RegExp(`\\s${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\s`);
    if (re.test(text) && (!best || w.length > best.word.length)) best = { word: w, value: v };
  }
  return best;
}

/** All colour names mentioned, in order ("navy and white" → two colours). */
export function findColors(text: string): { name: string; hex: string }[] {
  const t = norm(text);
  const extra: [string, string][] = [
    ['green', '#3F6B45'],
    ['blue', '#2F5A8A'],
    ['gray', '#8E8E8E'],
    ['dark grey', '#36454F'],
    ['dark gray', '#36454F'],
    ['light grey', '#D3D3D3'],
    ['light gray', '#D3D3D3'],
    ['maroon', '#6D1F2F'],
    ['light blue', '#9EC5E8'],
    ['dark green', '#2F4F3A'],
    ['dark brown', '#4A2C21'],
    ['light brown', '#B48A5A'],
    ['olive green', '#6B6B3A'],
    ['baby blue', '#C7D9EA'],
    ['indigo', '#2E3F5C'],
    ['dark wash', '#2E3F5C'],
    ['light wash', '#8FA9C4'],
    ['mid wash', '#4A6A8F'],
    ['brown', '#6F4E37'],
    ['oatmeal', '#D9CBA8'],
    ['nude', '#D7B49E'],
  ];
  const table = [...NAMED_COLORS.map(([n, h]) => [n.toLowerCase(), h] as [string, string]), ...extra].sort(
    (a, b) => b[0].length - a[0].length,
  );
  const found: { name: string; hex: string; at: number }[] = [];
  let rest = t;
  for (const [name, hex] of table) {
    const i = rest.indexOf(` ${name} `);
    if (i >= 0) {
      found.push({ name, hex, at: i });
      rest = rest.slice(0, i + 1) + ' '.repeat(name.length) + rest.slice(i + 1 + name.length);
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ name, hex }) => ({ name, hex }));
}

const titleCase = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());

export function parseDescription(text: string): ParsedDescription {
  const t = norm(text);
  const out: ParsedDescription = { understood: [] };
  if (!t.trim()) return out;
  const type = findLongest(t, TYPE_WORDS);
  if (type) {
    // "oxford shoes" is a shoe, "shirt dress" is a dress: longest phrase wins
    const sub: Subtype | undefined = SUBTYPE_BY_KEY[type.value];
    if (sub) {
      out.subtype = sub.key;
      out.category = sub.category;
      out.understood.push(sub.label);
    }
  }
  const mat = findLongest(t, MATERIAL_WORDS);
  if (mat && !(mat.value === 'denim' && out.subtype === 'jeans')) {
    out.material = mat.value;
    out.understood.push(mat.value);
  } else if (out.subtype === 'jeans' || out.subtype === 'denim-jacket') out.material = 'denim';
  const pat = findLongest(t, PATTERN_WORDS);
  if (pat) {
    out.pattern = pat.value;
    out.understood.push(pat.value);
  }
  const fit = findLongest(t, FIT_WORDS);
  if (fit) {
    out.fit = fit.value;
    out.understood.push(`${fit.value} fit`);
  }
  // Brand: known names, or "from X" / "by X"
  const brand = BRANDS.filter((b) => t.includes(` ${norm(b).trim()} `)).sort(
    (a, b) => b.length - a.length,
  )[0];
  const from = text.match(/\b(?:from|by)\s+([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*)*)/);
  if (brand) out.brand = brand;
  else if (from) out.brand = from[1];
  if (out.brand) out.understood.push(out.brand);
  // Colours — but "gold" in "gold watch" is a material, "oxford" isn't a colour, etc.
  const colors = findColors(text).filter((c) => !(out.material === 'metal' && /gold|silver/.test(c.name)));
  if (colors.length) {
    const share = colors.length === 1 ? [1] : colors.length === 2 ? [0.6, 0.4] : [0.5, 0.3, 0.2];
    out.colors = colors.slice(0, 3).map((c, i) => ({ hex: c.hex.toUpperCase(), share: share[i] }));
    out.understood.push(
      colors
        .slice(0, 3)
        .map((c) => colorName(c.hex))
        .join(' & '),
    );
    if (colors.length >= 2 && !out.pattern && /\band\b|&|\//.test(text)) {
      out.pattern = 'striped';
    }
  }
  if (out.material === 'linen') out.seasons = ['spring', 'summer'];
  if (['wool', 'cashmere', 'corduroy', 'fleece'].includes(out.material ?? ''))
    out.seasons = ['autumn', 'winter', 'spring'];
  // Clean display name: drop filler and the brand
  let name = text.replace(/\b(my|the|a|an|new|old|favourite|favorite|from|by)\b/gi, ' ');
  if (out.brand) name = name.replace(new RegExp(out.brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ');
  name = titleCase(name.replace(/\s+/g, ' '));
  if (name) out.name = name;
  return out;
}

/** Apply parsed attributes on top of an item (only fields the text mentions). */
export function applyDescription<T extends Partial<ClothingItem>>(item: T, d: ParsedDescription): T {
  const sub = d.subtype ? SUBTYPE_BY_KEY[d.subtype] : undefined;
  return {
    ...item,
    ...(d.name && { name: d.name }),
    ...(sub && {
      subtype: sub.key,
      category: sub.category,
      styles: item.styles?.length && item.subtype === sub.key ? item.styles : sub.styles.slice(0, 4),
    }),
    ...(d.colors && { colors: d.colors }),
    ...(d.material && { material: d.material }),
    ...(d.pattern && { pattern: d.pattern }),
    ...(d.fit && { fit: d.fit }),
    ...(d.brand && { brand: d.brand }),
    ...(d.seasons && { seasons: d.seasons }),
  };
}

/** Typing suggestions for the "What is it?" field. */
export function suggestNames(prefix: string, limit = 6): string[] {
  const p = prefix.toLowerCase().trim();
  if (!p) return [];
  const words = p.split(/\s+/);
  const last = words[words.length - 1];
  const head = words.slice(0, -1).join(' ');
  const pool = [
    ...new Set([
      ...TYPE_WORDS.map(([w]) => w),
      ...NAMED_COLORS.map(([n]) => n.toLowerCase()),
      ...MATERIAL_WORDS.map(([w]) => w),
    ]),
  ];
  return pool
    .filter((w) => w.startsWith(last) && w !== last)
    .sort((a, b) => a.length - b.length)
    .slice(0, limit)
    .map((w) => `${head ? head + ' ' : ''}${w}`);
}

// ---------------------------------------------------------------------------
// Personal learning: nearest neighbours over your own labelled items
// ---------------------------------------------------------------------------

const W8 = [1.2, 0.8, 1, 1, 1, 1.6, 1.3, 0.6, 0.5];
const dist = (a: number[], b: number[]) =>
  Math.sqrt(a.reduce((s, v, i) => s + W8[i] * (v - (b[i] ?? 0)) ** 2, 0));

export interface LearnedGuess {
  subtype: string;
  category: Category;
  confidence: number;
  neighbour: string;
}

/**
 * Look for items you've already labelled whose photo had a similar
 * silhouette and surface. Strong only when neighbours are close and agree.
 */
export function learnedGuess(
  features: number[] | undefined,
  items: ClothingItem[],
  k = 3,
): LearnedGuess | null {
  if (!features?.length) return null;
  const labelled = items.filter(
    (i) => !i.deleted && i.features?.length === features.length && i.source !== 'sample',
  );
  if (labelled.length < 2) return null;
  const nn = labelled
    .map((i) => ({ i, d: dist(features, i.features!) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, k);
  const votes = new Map<string, number>();
  for (const { i, d } of nn) votes.set(i.subtype, (votes.get(i.subtype) ?? 0) + 1 / (d + 0.03));
  const [best, v] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
  const total = [...votes.values()].reduce((s, x) => s + x, 0);
  const nearest = nn.find((x) => x.i.subtype === best)!;
  const agreement = v / total;
  const closeness = Math.max(0, 1 - nearest.d / 0.35);
  const confidence = Math.round(agreement * closeness * 100) / 100;
  if (confidence < 0.35) return null;
  const sub = SUBTYPE_BY_KEY[best] ?? SUBTYPES[0];
  return { subtype: sub.key, category: sub.category, confidence, neighbour: nearest.i.name };
}
