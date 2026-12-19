// Local clothing recognition. Combines silhouette, texture and colour cues
// with hints from the file name. Honest about uncertainty: every guess comes
// with a confidence so the UI can ask the user to confirm weak ones.

import { colorName, toLch, temperature } from './color';
import { matchSubtypeFromText, subtypeOf, subtypesFor, type Subtype } from './catalog';
import {
  dominantColors,
  segment,
  shapeFeatures,
  textureFeatures,
  type Pixels,
  type ShapeFeatures,
  type TextureFeatures,
} from './vision';
import type { Aesthetic, Category, ColorSwatch, Fit, Pattern, Season } from './types';

export interface Recognition {
  name: string;
  category: Category;
  subtype: string;
  colors: ColorSwatch[];
  pattern: Pattern;
  material: string;
  styles: Aesthetic[];
  fit: Fit;
  seasons: Season[];
  confidence: { category: number; pattern: number; material: number; fit: number };
  segmentationConfidence: number;
  mask: Uint8Array;
  features: number[];
  /** Ranked possibilities for one-tap correction (first = current guess). */
  alternatives: { category: Category; subtype: string }[];
}

export function guessCategory(s: ShapeFeatures): {
  category: Category;
  confidence: number;
  ranked: [Category, number][];
} {
  const votes: Partial<Record<Category, number>> = {};
  const vote = (c: Category, w: number) => {
    votes[c] = (votes[c] ?? 0) + w;
  };
  if (s.legGap) vote('bottom', 2.2);
  if (s.aspect > 1.45 && s.coverage < 0.45) vote('shoes', 1.6);
  if (s.aspect > 1.9) vote('accessory', 0.8);
  if (s.shoulderDrop > 0.12) vote('top', 1.2 + s.shoulderDrop * 2);
  if (s.aspect >= 0.75 && s.aspect <= 1.45 && !s.legGap) vote('top', 0.9);
  if (s.aspect < 0.62 && !s.legGap) {
    if (s.bottomWidth > s.midWidth * 1.05) vote('onepiece', 1.3);
    else vote('bottom', 0.7);
  }
  if (s.aspect < 0.62 && s.legGap) vote('bottom', 1);
  if (s.coverage < 0.12) {
    vote('accessory', 0.9);
    vote('bag', 0.5);
  }
  if (s.fill > 0.85 && s.aspect > 0.7 && s.aspect < 1.4 && s.shoulderDrop < 0.05) vote('bag', 1.1);
  const ranked = Object.entries(votes).sort((a, b) => b[1] - a[1]) as [Category, number][];
  if (!ranked.length) return { category: 'top', confidence: 0.3, ranked: [['top', 0.3]] };
  const [best, bv] = ranked[0];
  const second = ranked[1]?.[1] ?? 0;
  return { category: best, confidence: Math.min(0.85, 0.35 + (bv - second) * 0.25), ranked };
}

export function guessPattern(
  t: TextureFeatures,
  colors: ColorSwatch[],
): { pattern: Pattern; confidence: number } {
  const multi = colors.filter((c) => c.share > 0.12).length;
  // Regular alternation along one axis = stripes, along both = checks
  if (t.vBands >= 6 && t.hBands >= 6) return { pattern: 'checked', confidence: 0.7 };
  if (t.vBands >= 6 || t.hBands >= 6) return { pattern: 'striped', confidence: 0.75 };
  if (t.edgeDensity < 0.035 && t.colorSpread < 0.06) return { pattern: 'solid', confidence: 0.8 };
  if (t.edgeDensity > 0.07 && multi >= 2) {
    if (t.gridiness > 0.55) return { pattern: 'checked', confidence: 0.55 };
    if (Math.abs(t.horizontalBias) > 0.35) return { pattern: 'striped', confidence: 0.6 };
    return { pattern: 'printed', confidence: 0.45 };
  }
  if (t.edgeDensity > 0.045) return { pattern: 'textured', confidence: 0.4 };
  return { pattern: 'solid', confidence: 0.55 };
}

export function guessMaterial(
  sub: Subtype,
  t: TextureFeatures,
  primary: string,
): { material: string; confidence: number } {
  const { L, C, h } = toLch(primary);
  const denimHue = h > 220 && h < 275 && C > 0.03 && C < 0.13 && L > 0.25 && L < 0.7;
  if (sub.key === 'jeans' || sub.key === 'denim-jacket') return { material: 'denim', confidence: 0.75 };
  if (sub.category === 'shoes') {
    if (sub.key === 'running-shoes' || sub.key === 'chunky-sneakers')
      return { material: 'synthetic', confidence: 0.5 };
    if (t.sheen > 0.01 || L < 0.35) return { material: 'leather', confidence: 0.5 };
    if (t.edgeDensity > 0.05) return { material: 'suede', confidence: 0.35 };
    return { material: 'leather', confidence: 0.4 };
  }
  if (sub.key === 'leather-jacket' || sub.key === 'belt') return { material: 'leather', confidence: 0.6 };
  if (sub.key === 'knit' || sub.key === 'turtleneck' || sub.key === 'cardigan')
    return { material: t.edgeDensity < 0.04 ? 'wool' : 'knit', confidence: 0.5 };
  if (sub.key === 'linen-shirt') return { material: 'linen', confidence: 0.6 };
  if (sub.key === 'overcoat' || sub.key === 'trousers' || sub.key === 'blazer')
    return { material: 'wool', confidence: 0.45 };
  if (sub.key === 'puffer' || sub.key === 'windbreaker' || sub.sporty)
    return { material: 'synthetic', confidence: 0.55 };
  if (sub.key === 'hoodie' || sub.key === 'sweatshirt' || sub.key === 'joggers')
    return { material: 'jersey', confidence: 0.5 };
  if (denimHue && t.edgeDensity > 0.04 && sub.category === 'bottom')
    return { material: 'denim', confidence: 0.55 };
  if (t.edgeDensity > 0.06 && sub.category === 'top') return { material: 'knit', confidence: 0.35 };
  return { material: 'cotton', confidence: 0.4 };
}

export function guessFit(category: Category, s: ShapeFeatures): { fit: Fit; confidence: number } {
  if (category === 'top' || category === 'outerwear') {
    const body = s.midWidth / Math.max(0.2, Math.min(1, 1 / s.aspect));
    if (s.aspect > 1.3 || body > 1.15) return { fit: 'oversized', confidence: 0.4 };
    if (s.aspect < 0.8) return { fit: 'slim', confidence: 0.35 };
    return { fit: 'regular', confidence: 0.4 };
  }
  if (category === 'bottom') {
    // wide hems relative to the waist suggest relaxed / wide-leg
    if (s.bottomWidth > s.topWidth * 0.95) return { fit: 'relaxed', confidence: 0.35 };
    if (s.bottomWidth < s.topWidth * 0.6) return { fit: 'slim', confidence: 0.35 };
    return { fit: 'regular', confidence: 0.4 };
  }
  return { fit: 'regular', confidence: 0.3 };
}

function pickSubtype(category: Category, primary: string, t: TextureFeatures, s: ShapeFeatures): Subtype {
  const { L, C, h } = toLch(primary);
  const opts = subtypesFor(category);
  const by = (k: string) => opts.find((o) => o.key === k) ?? opts[0];
  switch (category) {
    case 'bottom': {
      const denim = h > 220 && h < 275 && C > 0.03 && C < 0.13 && L > 0.25 && L < 0.72;
      if (s.aspect > 0.75) return by('shorts');
      if (denim) return by('jeans');
      if (L > 0.55 && temperature(primary) !== 'cool') return by('chinos');
      return by('trousers');
    }
    case 'top':
      if (t.edgeDensity > 0.055 && t.colorSpread < 0.08) return by('knit');
      if (s.shoulderDrop > 0.35) return by('tshirt');
      return s.aspect < 0.85 ? by('oxford-shirt') : by('tshirt');
    case 'shoes':
      if (L > 0.8) return by('sneakers');
      if (L < 0.4) return s.aspect < 1.4 ? by('chelsea-boots') : by('loafers');
      return by('sneakers');
    case 'outerwear':
      return s.aspect < 0.7 ? by('overcoat') : by('bomber');
    case 'onepiece':
      return by('dress');
    case 'bag':
      return by('tote');
    default:
      return opts[0];
  }
}

function seasonsFor(sub: Subtype, material: string, primary: string): Season[] {
  const set = new Set(sub.seasons);
  const { L } = toLch(primary);
  if (material === 'linen') {
    set.delete('winter');
    set.delete('autumn');
    set.add('summer');
  }
  if (material === 'wool' || material === 'cashmere' || material === 'corduroy' || material === 'fleece') {
    set.delete('summer');
  }
  // Very dark, heavy colours lean autumn/winter; very light lean spring/summer
  if (L < 0.3 && sub.warmth >= 1) set.delete('summer');
  return [...set];
}

/** Run the full local recognition pipeline on decoded pixels. */
export function recognize(p: Pixels, fileName = ''): Recognition {
  const seg = segment(p);
  return classify(p, seg.mask, fileName, seg.confidence);
}

/** Recognise from pixels + an existing (possibly hand-edited) garment mask. */
export function classify(
  p: Pixels,
  mask: Uint8Array,
  fileName = '',
  segmentationConfidence = 1,
): Recognition {
  const shape = shapeFeatures(mask, p.width, p.height);
  const colors = dominantColors(p, mask, 5);
  const primary = colors[0]?.hex ?? '#8E8E8E';
  const tex = textureFeatures(p, mask);

  const hinted = fileName ? matchSubtypeFromText(fileName) : undefined;
  const guessed = guessCategory(shape);
  const cat = hinted ? { category: hinted.category, confidence: 0.9 } : guessed;
  const sub = hinted ?? pickSubtype(cat.category, primary, tex, shape);
  const pat = guessPattern(tex, colors);
  const mat = guessMaterial(sub, tex, primary);
  const fit = guessFit(cat.category, shape);

  return {
    name: describe(primary, colors, pat.pattern, sub),
    category: cat.category,
    subtype: sub.key,
    colors,
    pattern: pat.pattern,
    material: mat.material,
    styles: inferStyles(sub, colors, pat.pattern),
    fit: fit.fit,
    seasons: seasonsFor(sub, mat.material, primary),
    confidence: {
      category: cat.confidence,
      pattern: pat.confidence,
      material: mat.confidence,
      fit: fit.confidence,
    },
    segmentationConfidence,
    mask,
    features: featureVector(shape, tex),
    alternatives: alternativesFor(sub, guessed.ranked, primary, tex, shape),
  };
}

/** Common sibling types people confuse, for one-tap correction chips. */
const SIBLINGS: Record<string, string[]> = {
  tshirt: ['sweatshirt', 'knit', 'polo'],
  'oxford-shirt': ['linen-shirt', 'overshirt', 'dress-shirt'],
  knit: ['sweatshirt', 'cardigan', 'turtleneck'],
  sweatshirt: ['hoodie', 'knit', 'tshirt'],
  hoodie: ['sweatshirt', 'knit'],
  jeans: ['chinos', 'trousers', 'cargo'],
  chinos: ['trousers', 'jeans', 'cargo'],
  trousers: ['chinos', 'jeans', 'joggers'],
  shorts: ['sport-shorts', 'skirt'],
  overcoat: ['trench', 'blazer', 'puffer'],
  bomber: ['denim-jacket', 'leather-jacket', 'field-jacket'],
  sneakers: ['chunky-sneakers', 'running-shoes', 'loafers'],
  loafers: ['derbies', 'sneakers', 'chelsea-boots'],
  'chelsea-boots': ['boots', 'loafers', 'derbies'],
  dress: ['jumpsuit', 'skirt'],
  tote: ['crossbody', 'backpack', 'handbag'],
};

function alternativesFor(
  sub: Subtype,
  ranked: [Category, number][],
  primary: string,
  tex: TextureFeatures,
  shape: ShapeFeatures,
) {
  const out: { category: Category; subtype: string }[] = [{ category: sub.category, subtype: sub.key }];
  const add = (k: string) => {
    const st = subtypeOf(k, sub.category);
    if (st.key === k && !out.some((o) => o.subtype === k)) out.push({ category: st.category, subtype: k });
  };
  (SIBLINGS[sub.key] ?? []).forEach(add);
  for (const [c] of ranked)
    if (c !== sub.category) {
      const st = pickSubtype(c, primary, tex, shape);
      if (!out.some((o) => o.subtype === st.key)) out.push({ category: c, subtype: st.key });
    }
  return out.slice(0, 5);
}

/** "Navy striped t-shirt", "Grey checked overshirt", "Camel overcoat". */
function describe(primary: string, colors: ColorSwatch[], pattern: Pattern, sub: Subtype): string {
  const patternWord =
    pattern === 'striped'
      ? 'striped '
      : pattern === 'checked'
        ? 'checked '
        : pattern === 'printed'
          ? 'printed '
          : '';
  // For stripes/checks name the contrasting colour too ("Navy & white striped")
  const second =
    patternWord && colors[1] && colors[1].share >= 0.2 && colorName(colors[1].hex) !== colorName(primary)
      ? ` & ${colorName(colors[1].hex).toLowerCase()}`
      : '';
  return `${colorName(primary)}${second} ${patternWord}${sub.label.toLowerCase()}`.replace(/^\w/, (c) =>
    c.toUpperCase(),
  );
}

/** Compact descriptor of a garment's silhouette and surface (used for personal learning). */
export function featureVector(s: ShapeFeatures, t: TextureFeatures): number[] {
  return [
    Math.min(3, s.aspect) / 3,
    s.fill,
    s.topWidth,
    s.midWidth,
    s.bottomWidth,
    s.legGap ? 1 : 0,
    Math.max(-1, Math.min(1, s.shoulderDrop)),
    Math.min(1, t.edgeDensity / 0.15),
    Math.min(1, t.colorSpread / 0.15),
  ].map((v) => Math.round(v * 1000) / 1000);
}

/** Style tags: the subtype's natural aesthetics, refined by colour and pattern. */
export function inferStyles(sub: Subtype, colors: ColorSwatch[], pattern: Pattern): Aesthetic[] {
  const styles = new Set<Aesthetic>(sub.styles.slice(0, 4));
  const primary = colors[0]?.hex ?? '#8E8E8E';
  const { C } = toLch(primary);
  if (pattern === 'solid' && C < 0.05) {
    styles.add('minimalist');
    if (sub.formality >= 3) styles.add('quiet-luxury');
  }
  if (pattern === 'printed' && sub.formality <= 2) styles.add('streetwear');
  if (pattern === 'checked' && sub.formality >= 3) styles.add('dark-academia');
  return [...styles].slice(0, 5);
}

export function defaultsForSubtype(subKey: string, category: Category) {
  const s = subtypeOf(subKey, category);
  return { styles: s.styles.slice(0, 4), seasons: s.seasons };
}
