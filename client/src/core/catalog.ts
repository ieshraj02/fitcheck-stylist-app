// Garment knowledge base. Each subtype carries the stylist's intuitions the
// engine needs: how formal it is, how warm, which aesthetics it belongs to.

import type { Aesthetic, Category, Season } from './types';

export interface Subtype {
  key: string;
  label: string;
  category: Category;
  /** 1 = athletic/lounge … 5 = black tie */
  formality: number;
  /** 0 = summer-weight … 3 = heavy winter */
  warmth: number;
  styles: Aesthetic[];
  seasons: Season[];
  keywords: string[];
  /** Visual weight: structured pieces read heavier / more masculine */
  structure: number; // 0..1
  sporty?: boolean;
}

const ALL: Season[] = ['spring', 'summer', 'autumn', 'winter'];
const WARM: Season[] = ['spring', 'summer'];
const COOL: Season[] = ['autumn', 'winter'];
const TRANS: Season[] = ['spring', 'autumn'];

export const SUBTYPES: Subtype[] = [
  // Tops
  { key: 'tshirt', label: 'T-shirt', category: 'top', formality: 2, warmth: 0, styles: ['casual', 'minimalist', 'clean-fit', 'streetwear', 'korean'], seasons: ALL, keywords: ['tee', 't-shirt', 'tshirt', 'crew'], structure: 0.1 },
  { key: 'graphic-tee', label: 'Graphic tee', category: 'top', formality: 1, warmth: 0, styles: ['streetwear', 'casual'], seasons: WARM.concat('autumn'), keywords: ['graphic', 'print tee', 'band'], structure: 0.1 },
  { key: 'tank', label: 'Tank top', category: 'top', formality: 1, warmth: 0, styles: ['sporty', 'casual'], seasons: ['summer'], keywords: ['tank', 'vest top', 'singlet', 'sleeveless'], structure: 0, sporty: true },
  { key: 'polo', label: 'Polo shirt', category: 'top', formality: 3, warmth: 0, styles: ['old-money', 'smart-casual', 'classic-menswear', 'quiet-luxury'], seasons: WARM.concat('autumn'), keywords: ['polo'], structure: 0.3 },
  { key: 'oxford-shirt', label: 'Oxford shirt', category: 'top', formality: 3, warmth: 1, styles: ['old-money', 'smart-casual', 'classic-menswear', 'dark-academia'], seasons: ALL, keywords: ['oxford', 'button down', 'button-down', 'ocbd'], structure: 0.5 },
  { key: 'dress-shirt', label: 'Dress shirt', category: 'top', formality: 4, warmth: 1, styles: ['formal', 'classic-menswear', 'contemporary-luxury'], seasons: ALL, keywords: ['dress shirt', 'formal shirt', 'poplin'], structure: 0.6 },
  { key: 'linen-shirt', label: 'Linen shirt', category: 'top', formality: 3, warmth: 0, styles: ['old-money', 'quiet-luxury', 'smart-casual', 'minimalist'], seasons: WARM, keywords: ['linen'], structure: 0.35 },
  { key: 'overshirt', label: 'Overshirt', category: 'top', formality: 2, warmth: 2, styles: ['smart-casual', 'clean-fit', 'korean', 'streetwear'], seasons: TRANS, keywords: ['overshirt', 'shacket', 'flannel'], structure: 0.6 },
  { key: 'knit', label: 'Knit sweater', category: 'top', formality: 3, warmth: 2, styles: ['old-money', 'quiet-luxury', 'minimalist', 'dark-academia', 'smart-casual'], seasons: COOL.concat('spring'), keywords: ['knit', 'sweater', 'jumper', 'crewneck', 'merino', 'cashmere'], structure: 0.3 },
  { key: 'turtleneck', label: 'Turtleneck', category: 'top', formality: 3, warmth: 2, styles: ['dark-academia', 'minimalist', 'contemporary-luxury', 'quiet-luxury'], seasons: COOL, keywords: ['turtleneck', 'roll neck', 'rollneck', 'mock neck'], structure: 0.3 },
  { key: 'cardigan', label: 'Cardigan', category: 'top', formality: 3, warmth: 2, styles: ['dark-academia', 'korean', 'old-money'], seasons: COOL.concat('spring'), keywords: ['cardigan'], structure: 0.25 },
  { key: 'hoodie', label: 'Hoodie', category: 'top', formality: 1, warmth: 2, styles: ['streetwear', 'sporty', 'casual'], seasons: COOL.concat('spring'), keywords: ['hoodie', 'hooded'], structure: 0.2 },
  { key: 'sweatshirt', label: 'Sweatshirt', category: 'top', formality: 2, warmth: 2, styles: ['streetwear', 'casual', 'clean-fit', 'korean'], seasons: COOL.concat('spring'), keywords: ['sweatshirt', 'crew sweat'], structure: 0.2 },
  { key: 'blouse', label: 'Blouse', category: 'top', formality: 3, warmth: 0, styles: ['quiet-luxury', 'contemporary-luxury', 'smart-casual'], seasons: ALL, keywords: ['blouse', 'silk top'], structure: 0.2 },
  { key: 'sport-top', label: 'Training top', category: 'top', formality: 1, warmth: 0, styles: ['sporty'], seasons: ALL, keywords: ['training', 'gym', 'dri-fit', 'running', 'performance'], structure: 0.05, sporty: true },
  // Bottoms
  { key: 'jeans', label: 'Jeans', category: 'bottom', formality: 2, warmth: 1, styles: ['casual', 'streetwear', 'clean-fit', 'smart-casual', 'korean'], seasons: ALL, keywords: ['jeans', 'denim'], structure: 0.6 },
  { key: 'chinos', label: 'Chinos', category: 'bottom', formality: 3, warmth: 1, styles: ['smart-casual', 'old-money', 'classic-menswear', 'clean-fit'], seasons: ALL, keywords: ['chino', 'khakis'], structure: 0.5 },
  { key: 'trousers', label: 'Tailored trousers', category: 'bottom', formality: 4, warmth: 1, styles: ['quiet-luxury', 'classic-menswear', 'contemporary-luxury', 'old-money', 'minimalist', 'formal'], seasons: ALL, keywords: ['trouser', 'pleated', 'slacks', 'wool pants', 'dress pants'], structure: 0.6 },
  { key: 'cargo', label: 'Cargo trousers', category: 'bottom', formality: 1, warmth: 1, styles: ['streetwear', 'korean'], seasons: ALL, keywords: ['cargo', 'utility'], structure: 0.4 },
  { key: 'joggers', label: 'Joggers', category: 'bottom', formality: 1, warmth: 1, styles: ['sporty', 'streetwear', 'casual'], seasons: ALL, keywords: ['jogger', 'sweatpants', 'track pants', 'trackies'], structure: 0.1, sporty: true },
  { key: 'shorts', label: 'Shorts', category: 'bottom', formality: 2, warmth: 0, styles: ['casual', 'old-money', 'smart-casual'], seasons: ['summer'], keywords: ['shorts', 'bermuda'], structure: 0.4 },
  { key: 'sport-shorts', label: 'Training shorts', category: 'bottom', formality: 1, warmth: 0, styles: ['sporty'], seasons: ALL, keywords: ['gym shorts', 'running shorts', 'training shorts'], structure: 0.05, sporty: true },
  { key: 'skirt', label: 'Skirt', category: 'bottom', formality: 3, warmth: 0, styles: ['quiet-luxury', 'korean', 'dark-academia', 'contemporary-luxury'], seasons: ALL, keywords: ['skirt', 'midi', 'pleated skirt'], structure: 0.3 },
  // One-pieces
  { key: 'dress', label: 'Dress', category: 'onepiece', formality: 3, warmth: 0, styles: ['quiet-luxury', 'contemporary-luxury', 'minimalist', 'korean'], seasons: ALL, keywords: ['dress', 'gown', 'slip dress'], structure: 0.3 },
  { key: 'jumpsuit', label: 'Jumpsuit', category: 'onepiece', formality: 3, warmth: 1, styles: ['contemporary-luxury', 'minimalist'], seasons: ALL, keywords: ['jumpsuit', 'overall', 'boilersuit'], structure: 0.4 },
  { key: 'suit', label: 'Suit', category: 'onepiece', formality: 5, warmth: 2, styles: ['formal', 'classic-menswear', 'contemporary-luxury'], seasons: ALL, keywords: ['suit', 'tuxedo'], structure: 0.9 },
  // Outerwear
  { key: 'blazer', label: 'Blazer', category: 'outerwear', formality: 4, warmth: 1, styles: ['old-money', 'quiet-luxury', 'smart-casual', 'classic-menswear', 'contemporary-luxury', 'dark-academia'], seasons: ALL, keywords: ['blazer', 'sport coat', 'sportcoat', 'jacket tailored'], structure: 0.85 },
  { key: 'overcoat', label: 'Overcoat', category: 'outerwear', formality: 4, warmth: 3, styles: ['old-money', 'quiet-luxury', 'classic-menswear', 'minimalist', 'contemporary-luxury', 'dark-academia'], seasons: COOL, keywords: ['overcoat', 'topcoat', 'wool coat', 'coat'], structure: 0.85 },
  { key: 'trench', label: 'Trench coat', category: 'outerwear', formality: 4, warmth: 2, styles: ['old-money', 'quiet-luxury', 'classic-menswear', 'contemporary-luxury'], seasons: TRANS, keywords: ['trench', 'mac', 'raincoat'], structure: 0.7 },
  { key: 'bomber', label: 'Bomber jacket', category: 'outerwear', formality: 2, warmth: 2, styles: ['streetwear', 'clean-fit', 'casual'], seasons: TRANS, keywords: ['bomber', 'ma-1', 'flight jacket'], structure: 0.5 },
  { key: 'denim-jacket', label: 'Denim jacket', category: 'outerwear', formality: 2, warmth: 1, styles: ['casual', 'streetwear', 'clean-fit'], seasons: TRANS, keywords: ['denim jacket', 'trucker', 'jean jacket'], structure: 0.6 },
  { key: 'leather-jacket', label: 'Leather jacket', category: 'outerwear', formality: 3, warmth: 2, styles: ['streetwear', 'contemporary-luxury', 'clean-fit'], seasons: TRANS, keywords: ['leather jacket', 'biker', 'suede jacket'], structure: 0.8 },
  { key: 'puffer', label: 'Puffer jacket', category: 'outerwear', formality: 1, warmth: 3, styles: ['streetwear', 'sporty', 'casual'], seasons: ['winter'], keywords: ['puffer', 'down jacket', 'parka'], structure: 0.4 },
  { key: 'field-jacket', label: 'Field jacket', category: 'outerwear', formality: 3, warmth: 2, styles: ['smart-casual', 'old-money', 'classic-menswear'], seasons: TRANS, keywords: ['field jacket', 'barbour', 'waxed', 'chore', 'harrington'], structure: 0.6 },
  { key: 'windbreaker', label: 'Technical shell', category: 'outerwear', formality: 1, warmth: 1, styles: ['sporty', 'streetwear'], seasons: TRANS, keywords: ['windbreaker', 'shell', 'anorak', 'track jacket'], structure: 0.2, sporty: true },
  // Shoes
  { key: 'sneakers', label: 'Minimal sneakers', category: 'shoes', formality: 2, warmth: 1, styles: ['minimalist', 'clean-fit', 'smart-casual', 'korean', 'casual', 'quiet-luxury'], seasons: ALL, keywords: ['sneaker', 'trainer', 'court', 'low top', 'common projects'], structure: 0.3 },
  { key: 'chunky-sneakers', label: 'Statement sneakers', category: 'shoes', formality: 1, warmth: 1, styles: ['streetwear', 'sporty'], seasons: ALL, keywords: ['chunky', 'jordan', 'dunk', 'high top', 'basketball'], structure: 0.4 },
  { key: 'running-shoes', label: 'Running shoes', category: 'shoes', formality: 1, warmth: 1, styles: ['sporty'], seasons: ALL, keywords: ['running shoe', 'runner', 'gym shoe'], structure: 0.2, sporty: true },
  { key: 'loafers', label: 'Loafers', category: 'shoes', formality: 4, warmth: 1, styles: ['old-money', 'quiet-luxury', 'classic-menswear', 'dark-academia', 'contemporary-luxury'], seasons: ALL, keywords: ['loafer', 'penny', 'moccasin'], structure: 0.6 },
  { key: 'derbies', label: 'Derbies / Oxfords', category: 'shoes', formality: 5, warmth: 1, styles: ['formal', 'classic-menswear', 'dark-academia'], seasons: ALL, keywords: ['derby', 'oxford shoe', 'brogue', 'dress shoe'], structure: 0.8 },
  { key: 'chelsea-boots', label: 'Chelsea boots', category: 'shoes', formality: 4, warmth: 2, styles: ['contemporary-luxury', 'classic-menswear', 'minimalist', 'dark-academia', 'smart-casual'], seasons: COOL.concat('spring'), keywords: ['chelsea'], structure: 0.75 },
  { key: 'boots', label: 'Lace-up boots', category: 'shoes', formality: 3, warmth: 3, styles: ['dark-academia', 'classic-menswear', 'casual', 'streetwear'], seasons: COOL, keywords: ['boot', 'work boot', 'combat'], structure: 0.85 },
  { key: 'sandals', label: 'Sandals', category: 'shoes', formality: 1, warmth: 0, styles: ['casual', 'minimalist'], seasons: ['summer'], keywords: ['sandal', 'slide', 'flip flop'], structure: 0.1 },
  { key: 'heels', label: 'Heels', category: 'shoes', formality: 4, warmth: 0, styles: ['contemporary-luxury', 'formal', 'quiet-luxury'], seasons: ALL, keywords: ['heel', 'pump', 'stiletto', 'mule'], structure: 0.5 },
  { key: 'flats', label: 'Flats', category: 'shoes', formality: 3, warmth: 0, styles: ['quiet-luxury', 'minimalist', 'korean'], seasons: ALL, keywords: ['ballet', 'flat', 'mary jane'], structure: 0.3 },
  // Accessories
  { key: 'belt', label: 'Belt', category: 'accessory', formality: 3, warmth: 0, styles: ['classic-menswear', 'old-money', 'smart-casual'], seasons: ALL, keywords: ['belt'], structure: 0.5 },
  { key: 'watch', label: 'Watch', category: 'accessory', formality: 4, warmth: 0, styles: ['classic-menswear', 'quiet-luxury', 'old-money', 'contemporary-luxury'], seasons: ALL, keywords: ['watch'], structure: 0.5 },
  { key: 'scarf', label: 'Scarf', category: 'accessory', formality: 3, warmth: 2, styles: ['dark-academia', 'old-money', 'quiet-luxury'], seasons: COOL, keywords: ['scarf'], structure: 0.1 },
  { key: 'cap', label: 'Cap', category: 'accessory', formality: 1, warmth: 0, styles: ['streetwear', 'sporty', 'casual'], seasons: ALL, keywords: ['cap', 'baseball'], structure: 0.2 },
  { key: 'beanie', label: 'Beanie', category: 'accessory', formality: 1, warmth: 2, styles: ['streetwear', 'casual', 'korean'], seasons: ['winter'], keywords: ['beanie'], structure: 0.1 },
  { key: 'sunglasses', label: 'Sunglasses', category: 'accessory', formality: 3, warmth: 0, styles: ['old-money', 'contemporary-luxury', 'streetwear'], seasons: WARM, keywords: ['sunglasses', 'shades'], structure: 0.4 },
  { key: 'jewellery', label: 'Jewellery', category: 'accessory', formality: 3, warmth: 0, styles: ['contemporary-luxury', 'streetwear', 'quiet-luxury'], seasons: ALL, keywords: ['necklace', 'chain', 'ring', 'bracelet', 'earring'], structure: 0.2 },
  { key: 'tie', label: 'Tie', category: 'accessory', formality: 5, warmth: 0, styles: ['formal', 'classic-menswear'], seasons: ALL, keywords: ['tie', 'bow tie'], structure: 0.3 },
  // Bags
  { key: 'tote', label: 'Tote', category: 'bag', formality: 3, warmth: 0, styles: ['minimalist', 'quiet-luxury', 'casual'], seasons: ALL, keywords: ['tote'], structure: 0.4 },
  { key: 'backpack', label: 'Backpack', category: 'bag', formality: 1, warmth: 0, styles: ['streetwear', 'casual', 'sporty'], seasons: ALL, keywords: ['backpack', 'rucksack'], structure: 0.4 },
  { key: 'crossbody', label: 'Crossbody bag', category: 'bag', formality: 2, warmth: 0, styles: ['streetwear', 'korean', 'casual'], seasons: ALL, keywords: ['crossbody', 'sling', 'shoulder bag'], structure: 0.3 },
  { key: 'briefcase', label: 'Briefcase', category: 'bag', formality: 4, warmth: 0, styles: ['classic-menswear', 'quiet-luxury', 'old-money'], seasons: ALL, keywords: ['briefcase', 'messenger', 'document'], structure: 0.8 },
  { key: 'handbag', label: 'Handbag', category: 'bag', formality: 4, warmth: 0, styles: ['contemporary-luxury', 'quiet-luxury'], seasons: ALL, keywords: ['handbag', 'clutch', 'purse'], structure: 0.6 },
];

export const SUBTYPE_BY_KEY: Record<string, Subtype> = Object.fromEntries(SUBTYPES.map((s) => [s.key, s]));

export function subtypeOf(key: string | undefined, category: Category): Subtype {
  if (key && SUBTYPE_BY_KEY[key]) return SUBTYPE_BY_KEY[key];
  return SUBTYPES.find((s) => s.category === category)!;
}

export function subtypesFor(category: Category): Subtype[] {
  return SUBTYPES.filter((s) => s.category === category);
}

export function matchSubtypeFromText(text: string): Subtype | undefined {
  const t = text.toLowerCase().replace(/[_-]+/g, ' ');
  let best: Subtype | undefined, bestLen = 0;
  for (const s of SUBTYPES) for (const k of s.keywords) {
    if (t.includes(k.replace(/-/g, ' ')) && k.length > bestLen) { best = s; bestLen = k.length; }
  }
  return best;
}

export const MATERIALS = ['cotton', 'linen', 'wool', 'cashmere', 'denim', 'leather', 'suede', 'knit', 'silk', 'synthetic', 'canvas', 'corduroy', 'fleece', 'jersey', 'metal'];

/** Material modifiers on warmth and formality. */
export const MATERIAL_TRAITS: Record<string, { warmth: number; formality: number; refined: number; rainSafe: boolean }> = {
  cotton: { warmth: 0, formality: 0, refined: 0.4, rainSafe: true },
  linen: { warmth: -1, formality: 0, refined: 0.6, rainSafe: true },
  wool: { warmth: 1, formality: 0.3, refined: 0.8, rainSafe: true },
  cashmere: { warmth: 1, formality: 0.4, refined: 1, rainSafe: true },
  denim: { warmth: 0, formality: -0.3, refined: 0.3, rainSafe: true },
  leather: { warmth: 0.5, formality: 0.3, refined: 0.8, rainSafe: true },
  suede: { warmth: 0.5, formality: 0.2, refined: 0.85, rainSafe: false },
  knit: { warmth: 1, formality: 0, refined: 0.6, rainSafe: true },
  silk: { warmth: -0.5, formality: 0.5, refined: 1, rainSafe: false },
  synthetic: { warmth: 0, formality: -0.3, refined: 0.15, rainSafe: true },
  canvas: { warmth: 0, formality: -0.4, refined: 0.25, rainSafe: false },
  corduroy: { warmth: 0.5, formality: 0, refined: 0.6, rainSafe: true },
  fleece: { warmth: 1, formality: -0.6, refined: 0.1, rainSafe: true },
  jersey: { warmth: 0, formality: -0.4, refined: 0.25, rainSafe: true },
  metal: { warmth: 0, formality: 0.3, refined: 0.7, rainSafe: true },
};

export function materialTraits(m: string) {
  return MATERIAL_TRAITS[m] ?? MATERIAL_TRAITS.cotton;
}
