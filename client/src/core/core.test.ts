import { describe, expect, it } from 'vitest';
import {
  colorFamily,
  colorName,
  harmony,
  isNeutral,
  palettesFor,
  parseColorWord,
  temperature,
  toLch,
  lchToHex,
  hexToRgb,
} from './color';
import { dominantColors, segment, shapeFeatures } from './vision';
import { guessCategory, recognize } from './recognize';
import { sampleWardrobe } from './sample';
import { buildWardrobe, generateDirections, generateMany, swapPiece, piecesOf } from './engine/generate';
import { evaluate } from './engine/evaluate';
import {
  buildCapsule,
  gapAnalysis,
  indexOutfits,
  outfitDNA,
  planPacking,
  versatilityScore,
  usage,
  essentials,
} from './engine/insights';
import { analyseColor, colorAdvice, emptyProfile, learn, seedWeights, challengesFor } from './personal';
import { ask, findItems, photoFeedback } from './guide';
import type { ClothingItem, GenerateRequest } from './types';

// ---------- synthetic image helpers ----------
function canvas(w: number, h: number, bg: [number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  return { data, width: w, height: h };
}
function fillRect(
  p: ReturnType<typeof canvas>,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  c: [number, number, number],
) {
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const o = (y * p.width + x) * 4;
      p.data[o] = c[0];
      p.data[o + 1] = c[1];
      p.data[o + 2] = c[2];
    }
}
const rgb = (hex: string): [number, number, number] => {
  const { r, g, b } = hexToRgb(hex);
  return [r, g, b];
};

describe('colour science', () => {
  it('round-trips through OKLCh', () => {
    for (const hex of ['#1F2A44', '#C19A6B', '#6B6B3A', '#FAFAFA', '#B3242C']) {
      expect(lchToHex(toLch(hex))).toBe(hex.toUpperCase());
    }
  });
  it('treats fashion neutrals as neutrals', () => {
    for (const hex of [
      '#111111',
      '#FAFAFA',
      '#1F2A44',
      '#C19A6B',
      '#6B6B3A',
      '#8E8E8E',
      '#27344F',
      '#6F4E37',
    ]) {
      expect(isNeutral(hex), `${hex} ${colorName(hex)} ${JSON.stringify(toLch(hex))}`).toBe(true);
    }
    for (const hex of ['#B3242C', '#E57A2E', '#2A52BE', '#C2297A', '#2E8B57'])
      expect(isNeutral(hex), hex).toBe(false);
  });
  it('names colours sensibly', () => {
    expect(colorName('#1E2945')).toMatch(/Navy|Midnight/);
    expect(colorName('#C29B6C')).toBe('Camel');
    expect(colorName('#FFFFFF')).toMatch(/White/);
    expect(colorFamily('#1F2A44')).toBe('navy');
    expect(colorFamily('#B3242C')).toBe('red');
    expect(colorFamily('#2E8B57')).toBe('green');
  });
  it('classifies harmonies', () => {
    expect(harmony('#1F2A44', '#C19A6B').type).toBe('neutral');
    expect(harmony('#2A52BE', '#E57A2E').type).toBe('complementary');
    expect(harmony('#B3242C', '#2E8B57').score).toBeLessThan(harmony('#1F2A44', '#FAFAFA').score);
    expect(harmony('#2E5A8A', '#9EC5E8').type).toBe('tonal');
    expect(temperature('#E57A2E')).toBe('warm');
    expect(temperature('#2A52BE')).toBe('cool');
  });
  it('builds palettes and parses colour words', () => {
    const p = palettesFor('#6B6B3A');
    expect(p.map((x) => x.kind)).toContain('complementary');
    expect(p.every((x) => x.colors.every((c) => /^#[0-9A-F]{6}$/.test(c)))).toBe(true);
    expect(parseColorWord('what colours work with olive green?')?.name).toMatch(/Olive/i);
    expect(parseColorWord('burgundy trousers')?.name).toBe('Burgundy');
  });
});

describe('vision & recognition', () => {
  it('removes a uniform background and finds garment colour', () => {
    const img = canvas(120, 140, [235, 232, 226]);
    fillRect(img, 30, 20, 90, 125, rgb('#1F2A44'));
    const seg = segment(img);
    const fg = seg.mask.reduce((s, v) => s + v, 0);
    expect(fg / (120 * 140)).toBeGreaterThan(0.3);
    expect(fg / (120 * 140)).toBeLessThan(0.45);
    const cols = dominantColors(img, seg.mask);
    expect(colorFamily(cols[0].hex)).toBe('navy');
    expect(cols[0].share).toBeGreaterThan(0.9);
  });
  it('detects trousers from the leg gap', () => {
    const img = canvas(120, 160, [240, 240, 240]);
    fillRect(img, 30, 10, 90, 60, rgb('#3B4047'));
    fillRect(img, 30, 60, 56, 150, rgb('#3B4047'));
    fillRect(img, 64, 60, 90, 150, rgb('#3B4047'));
    const seg = segment(img);
    const s = shapeFeatures(seg.mask, 120, 160);
    expect(s.legGap).toBe(true);
    expect(guessCategory(s).category).toBe('bottom');
    const r = recognize(img);
    expect(r.category).toBe('bottom');
  });
  it('detects a T-shape top (sleeves)', () => {
    const img = canvas(160, 140, [250, 250, 250]);
    fillRect(img, 20, 15, 140, 50, rgb('#B3242C')); // shoulders + sleeves
    fillRect(img, 50, 50, 110, 130, rgb('#B3242C')); // body
    const r = recognize(img);
    expect(r.category).toBe('top');
    expect(colorFamily(r.colors[0].hex)).toBe('red');
  });
  it('uses file-name hints with high confidence', () => {
    const img = canvas(100, 100, [250, 250, 250]);
    fillRect(img, 20, 20, 80, 80, rgb('#4A2C21'));
    const r = recognize(img, 'brown_loafers_IMG_2231.jpg');
    expect(r.category).toBe('shoes');
    expect(r.subtype).toBe('loafers');
    expect(r.confidence.category).toBeGreaterThan(0.8);
  });
  it('detects stripes as a pattern', () => {
    const img = canvas(120, 120, [250, 250, 250]);
    for (let y = 20; y < 100; y++)
      fillRect(img, 20, y, 100, y + 1, Math.floor(y / 5) % 2 ? rgb('#1F2A44') : rgb('#F4F1EA'));
    const r = recognize(img);
    expect(['striped', 'printed']).toContain(r.pattern);
  });
});

const sample = sampleWardrobe(Date.parse('2026-11-30'));
const W = buildWardrobe(sample.items, sample.wears, Date.parse('2026-11-30'));
const profile = {
  ...emptyProfile(),
  aesthetics: ['smart-casual', 'minimalist'] as const,
  aestheticWeights: seedWeights(['smart-casual', 'minimalist']),
} as ReturnType<typeof emptyProfile>;
const req = (over: Partial<GenerateRequest> = {}): GenerateRequest => ({
  occasion: 'everyday',
  moods: [],
  season: 'autumn',
  weather: { tempC: 12, precipitation: 0, condition: 'cloudy', source: 'manual' },
  seed: 1,
  ...over,
});

describe('outfit engine', () => {
  it('generates three distinct directions from owned items only', () => {
    const looks = generateDirections(req(), { wardrobe: W, profile });
    expect(looks.map((l) => l.direction)).toEqual(['safe', 'elevated', 'experimental']);
    const owned = new Set(sample.items.map((i) => i.id));
    for (const l of looks) {
      for (const id of Object.values(l.items)) expect(owned.has(id!)).toBe(true);
      expect(l.items.shoes).toBeTruthy();
      expect(!!(l.items.top && l.items.bottom) || !!l.items.onepiece).toBe(true);
      expect(l.reasons.length).toBeGreaterThan(0);
    }
    expect(new Set(looks.map((l) => l.key)).size).toBe(3);
    // Safe look should score well
    expect(looks[0].score.total).toBeGreaterThan(70);
  });
  it('respects the occasion: gym → sporty, work → tailored', () => {
    const gym = generateDirections(req({ occasion: 'gym' }), { wardrobe: W })[0];
    expect(gym.items.top).toBe('sample-gym-top');
    expect(gym.items.shoes).toBe('sample-runner-grey');
    const work = generateDirections(req({ occasion: 'work', moods: ['professional'] }), { wardrobe: W })[0];
    const bottom = W.byId.get(work.items.bottom!)!;
    expect(bottom.formality).toBeGreaterThanOrEqual(3);
    expect(W.byId.get(work.items.shoes!)!.sub.key).not.toBe('running-shoes');
  });
  it('respects the weather: no shorts when cold, coat when freezing', () => {
    const cold = generateDirections(
      req({
        weather: { tempC: 1, precipitation: 0, condition: 'clear', source: 'manual' },
        season: 'winter',
      }),
      { wardrobe: W },
    );
    for (const l of cold) {
      expect(l.items.bottom).not.toBe('sample-shorts-navy');
      expect(l.items.outerwear).toBeTruthy();
    }
    const hot = generateDirections(
      req({
        weather: { tempC: 29, precipitation: 0, condition: 'clear', source: 'manual' },
        season: 'summer',
      }),
      { wardrobe: W },
    )[0];
    expect(hot.items.outerwear).not.toBe('sample-coat-camel');
  });
  it('anchors an item for One Item, Five Looks', () => {
    const looks = generateMany(req({ anchorIds: ['sample-overshirt-olive'] }), { wardrobe: W }, 5);
    expect(looks.length).toBe(5);
    for (const l of looks) expect(l.items.top).toBe('sample-overshirt-olive');
    expect(new Set(looks.map((l) => l.key)).size).toBe(5);
  });
  it('swaps a single piece and keeps the rest', () => {
    const [look] = generateDirections(req(), { wardrobe: W });
    const swapped = swapPiece(look, 'shoes', req(), { wardrobe: W })!;
    expect(swapped.items.shoes).not.toBe(look.items.shoes);
    expect(swapped.items.top).toBe(look.items.top);
    expect(swapped.items.bottom).toBe(look.items.bottom);
  });
  it('penalises clashing patterns and sporty-with-tailored', () => {
    const a = evaluate(
      piecesOf(
        {
          items: {
            top: 'sample-oxford-white',
            bottom: 'sample-trousers-charcoal',
            shoes: 'sample-loafer-brown',
          },
        },
        W,
      ),
      { occasion: 'work', moods: [], season: 'autumn' },
    );
    const b = evaluate(
      piecesOf(
        {
          items: {
            top: 'sample-gym-top',
            bottom: 'sample-trousers-charcoal',
            shoes: 'sample-runner-grey',
            outerwear: 'sample-blazer-navy',
          },
        },
        W,
      ),
      { occasion: 'work', moods: [], season: 'autumn' },
    );
    expect(a.score.total).toBeGreaterThan(b.score.total + 10);
  });
});

describe('wardrobe intelligence', () => {
  const idx = indexOutfits(W);
  it('counts outfits and versatility', () => {
    expect(idx.count).toBeGreaterThan(50);
    expect(idx.perItem['sample-jeans-indigo']).toBeGreaterThan(idx.perItem['sample-polo-burgundy'] ?? 0);
    const v = versatilityScore(W, idx);
    expect(v.score).toBeGreaterThan(30);
    expect(v.score).toBeLessThanOrEqual(100);
  });
  it('finds the purchase that unlocks most outfits', () => {
    const gaps = gapAnalysis(W, profile);
    expect(gaps.length).toBeGreaterThan(2);
    expect(gaps[0].unlocks).toBeGreaterThan(0);
    // Owned archetypes are not recommended again
    expect(gaps.find((g) => g.archetype.key === 'white-sneakers')).toBeUndefined();
    expect(gaps[0].unlocks).toBeGreaterThanOrEqual(gaps[gaps.length - 1].unlocks);
  });
  it('builds a capsule and DNA', () => {
    const c = buildCapsule(W, 12);
    expect(c.itemIds.length).toBe(12);
    expect(c.outfits).toBeGreaterThan(5);
    const dna = outfitDNA(sample.items, sample.wears);
    expect(dna.colors[0].share).toBeGreaterThan(0);
    expect(dna.aesthetics.length).toBeGreaterThan(2);
  });
  it('tracks usage and cost per wear', () => {
    const u = usage(sample.items, sample.wears);
    const jeans = u.find((r) => r.item.id === 'sample-jeans-indigo')!;
    expect(jeans.wears).toBeGreaterThan(3);
    expect(jeans.costPerWear).toBeLessThan(95);
    expect(essentials(W).length).toBeGreaterThan(5);
  });
  it('plans packing for a trip', () => {
    const plan = planPacking(
      sample.items,
      sample.wears,
      ['2026-12-01', '2026-12-02', '2026-12-03'],
      ['casual', 'date'],
      'mild',
    );
    expect(plan.days.length).toBe(3);
    expect(plan.itemIds.length).toBeLessThanOrEqual(14);
  });
});

describe('personal & guide', () => {
  it('derives a colour season', () => {
    const cp = analyseColor({
      veins: 'green',
      metal: 'gold',
      sun: 'tans',
      hair: 'brown',
      eyes: 'hazel',
      contrast: 'medium',
      white: 'ivory',
    });
    expect(cp.undertone).toBe('warm');
    expect(['autumn', 'spring']).toContain(cp.season);
    const adv = colorAdvice(cp);
    expect(adv.best.length).toBeGreaterThan(4);
    const cool = analyseColor({
      veins: 'blue',
      metal: 'silver',
      sun: 'burns',
      hair: 'black',
      eyes: 'dark',
      contrast: 'high',
      white: 'pure',
    });
    expect(cool.season).toBe('winter');
  });
  it('learns from feedback', () => {
    const p = learn(profile, [sample.items[0]], 'worn');
    expect(p.feedback.worn).toBe(1);
    expect(p.history.length).toBe(1);
    expect(challengesFor(new Date('2026-11-30')).length).toBe(2);
  });
  it('answers wardrobe questions locally', () => {
    const ctx = { items: sample.items, wears: sample.wears, profile };
    expect(
      findItems('does my white oxford shirt match my stone chinos?', sample.items).map((i) => i.id),
    ).toEqual(['sample-oxford-white', 'sample-chinos-stone']);
    const a = ask('Does my white oxford shirt match my stone chinos?', ctx);
    expect(a.understood).toBe(true);
    expect(a.text).toMatch(/^Yes/);
    const b = ask('What colours work with olive green?', ctx);
    expect(b.understood).toBe(true);
    expect(b.swatches!.length).toBeGreaterThan(3);
    const c = ask('How can I style my olive overshirt?', ctx);
    expect(c.outfits!.length).toBeGreaterThan(0);
    const d = ask('What shoes should I wear with my charcoal trousers?', ctx);
    expect(d.items![0]).not.toBe('sample-runner-grey');
    expect(ask('What am I missing in my wardrobe?', ctx).text).toMatch(/new outfits/);
    expect(ask('How can I make this outfit look more expensive?', ctx).understood).toBe(true);
    expect(
      photoFeedback([
        { hex: '#1F2A44', share: 0.5 },
        { hex: '#C19A6B', share: 0.4 },
      ]),
    ).toMatch(/cohesive/);
  });
});

it('sample wardrobe is well-formed', () => {
  const ids = new Set<string>();
  for (const i of sample.items as ClothingItem[]) {
    expect(ids.has(i.id)).toBe(false);
    ids.add(i.id);
    expect(sample.svgs[i.id]).toMatch(/^<svg/);
    // Every tag must have unique attribute names, or browsers reject the SVG.
    for (const tag of sample.svgs[i.id].match(/<[a-zA-Z][^>]*>/g)!) {
      const names = [...tag.matchAll(/\s([a-zA-Z:-]+)="/g)].map((m) => m[1]);
      expect(new Set(names).size, `${i.id}: ${tag}`).toBe(names.length);
    }
  }
});

import { sha256js } from '../data/images';
import { createHash } from 'node:crypto';
it('JS SHA-256 fallback matches the real thing', () => {
  for (const s of ['', 'abc', 'x'.repeat(1000), 'FITMIND 👗'.repeat(37)]) {
    const b = new TextEncoder().encode(s);
    expect(sha256js(b)).toBe(createHash('sha256').update(b).digest('hex'));
  }
});
