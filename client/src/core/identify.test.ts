import { describe, expect, it } from 'vitest';
import { applyDescription, findColors, learnedGuess, parseDescription, suggestNames } from './identify';
import { colorFamily } from './color';
import type { ClothingItem } from './types';

describe('type what it is', () => {
  it.each([
    [
      'black wool overcoat from COS',
      { subtype: 'overcoat', category: 'outerwear', material: 'wool', brand: 'COS', fam: 'black' },
    ],
    ['my navy merino crewneck', { subtype: 'knit', category: 'top', material: 'wool', fam: 'navy' }],
    [
      'Levi’s 501 light wash jeans',
      { subtype: 'jeans', category: 'bottom', material: 'denim', brand: "Levi's" },
    ],
    ['white leather sneakers', { subtype: 'sneakers', category: 'shoes', material: 'leather', fam: 'white' }],
    [
      'brown suede chelsea boots',
      { subtype: 'chelsea-boots', category: 'shoes', material: 'suede', fam: 'brown' },
    ],
    ['oxford shoes', { subtype: 'derbies', category: 'shoes' }],
    ['blue oxford shirt', { subtype: 'oxford-shirt', category: 'top' }],
    ['oversized grey hoodie', { subtype: 'hoodie', fit: 'oversized', fam: 'grey' }],
    ['olive cargo pants', { subtype: 'cargo', category: 'bottom', fam: 'olive' }],
    ['red tartan scarf', { subtype: 'scarf', category: 'accessory', pattern: 'checked' }],
    ['gold watch', { subtype: 'watch', material: 'metal' }],
    ['linen shirt', { subtype: 'linen-shirt', material: 'linen' }],
    [
      'floral midi dress by Zara',
      { subtype: 'dress', category: 'onepiece', pattern: 'printed', brand: 'Zara' },
    ],
    ['wide leg trousers', { subtype: 'trousers', fit: 'relaxed' }],
  ])('%s', (text, exp) => {
    const d = parseDescription(text);
    const { fam, ...rest } = exp as Record<string, string>;
    for (const [k, v] of Object.entries(rest))
      expect((d as unknown as Record<string, unknown>)[k], k).toBe(v);
    if (fam) expect(colorFamily(d.colors![0].hex)).toBe(fam);
    expect(d.understood.length).toBeGreaterThan(0);
  });

  it('two colours imply a pattern; name is cleaned', () => {
    const d = parseDescription('my navy and white breton top from Arket');
    expect(d.colors!.length).toBe(2);
    expect(d.pattern).toBe('striped');
    expect(d.brand).toBe('Arket');
    expect(d.name).toBe('Navy and white breton top');
    expect(findColors('light blue and dark grey').map((c) => c.name)).toEqual(['light blue', 'dark grey']);
  });

  it('applies only what was said', () => {
    const base = {
      name: 'x',
      category: 'top',
      subtype: 'tshirt',
      colors: [{ hex: '#123456', share: 1 }],
      material: 'cotton',
      styles: [],
    } as unknown as ClothingItem;
    const out = applyDescription(base, parseDescription('cashmere'));
    expect(out.material).toBe('cashmere');
    expect(out.colors[0].hex).toBe('#123456');
    expect(out.subtype).toBe('tshirt');
  });

  it('suggests as you type', () => {
    expect(suggestNames('navy chel')).toContain('navy chelsea boots');
    expect(suggestNames('')).toEqual([]);
  });
});

describe('learns from your labelled items', () => {
  const mk = (id: string, subtype: string, category: string, features: number[]) =>
    ({ id, subtype, category, features, name: id, source: 'local' }) as unknown as ClothingItem;
  const tee = [0.36, 0.7, 0.95, 0.5, 0.5, 0, 0.45, 0.2, 0.1];
  const trousers = [0.18, 0.75, 0.6, 0.55, 0.62, 1, 0, 0.15, 0.1];
  const items = [
    mk('t1', 'tshirt', 'top', tee),
    mk(
      't2',
      'tshirt',
      'top',
      tee.map((v) => v + 0.02),
    ),
    mk('p1', 'chinos', 'bottom', trousers),
    mk(
      'p2',
      'chinos',
      'bottom',
      trousers.map((v) => v - 0.01),
    ),
  ];

  it('recognises a new photo like ones you labelled', () => {
    const g = learnedGuess(
      tee.map((v) => v + 0.01),
      items,
    )!;
    expect(g.subtype).toBe('tshirt');
    expect(g.confidence).toBeGreaterThan(0.5);
    expect(learnedGuess(trousers, items)!.subtype).toBe('chinos');
  });
  it('stays quiet when nothing similar exists', () => {
    expect(learnedGuess([0.9, 0.2, 0.1, 0.1, 0.9, 0, -0.5, 0.9, 0.9], items)).toBeNull();
    expect(learnedGuess(tee, items.slice(0, 1))).toBeNull();
  });
});
