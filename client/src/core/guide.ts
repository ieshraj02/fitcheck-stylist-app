// The local fashion guide. Parses common styling questions and answers them
// with the engine and the user's real wardrobe — direct, specific advice, no
// network needed. Gemini (if enabled) handles anything this can't.

import { bestNeutralsFor, colorName, harmony, HARMONY_LABEL, palettesFor, parseColorWord } from './color';
import type { ClothingItem, Occasion, StyleProfile, WearEvent } from './types';
import { OCCASION_LABEL } from './types';
import { buildWardrobe, generateMany, piecesOf } from './engine/generate';
import { evaluate, label } from './engine/evaluate';
import { essentials, gapAnalysis } from './engine/insights';
import { seasonFromDate, type Feat } from './engine/features';

export interface GuideAnswer {
  text: string;
  /** Item ids to display alongside the answer */
  items?: string[];
  outfits?: { items: Record<string, string>; caption: string }[];
  swatches?: string[];
  /** false when the local guide couldn't understand — UI may offer Gemini */
  understood: boolean;
}

interface Ctx {
  items: ClothingItem[];
  wears: WearEvent[];
  profile?: StyleProfile;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9#\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Find wardrobe items mentioned in free text ("my navy chinos", "the olive overshirt"). */
export function findItems(text: string, items: ClothingItem[]): ClothingItem[] {
  const t = ` ${norm(text)} `;
  const scored = items
    .filter((i) => !i.deleted)
    .map((i) => {
      const words = norm(`${i.name} ${i.subtype.replace('-', ' ')} ${i.brand ?? ''}`)
        .split(' ')
        .filter((w) => w.length > 2);
      const hits = words.filter((w) => t.includes(` ${w} `) || t.includes(` ${w}s `)).length;
      const color = norm(colorName(i.colors[0]?.hex ?? '#888'))
        .split(' ')
        .filter((w) => t.includes(` ${w} `)).length;
      return { i, s: hits + color * 0.8 };
    })
    .filter((x) => x.s >= 1.5)
    .sort((a, b) => b.s - a.s);
  // Keep the best match per category so "shirt and trousers" returns two items
  const out: ClothingItem[] = [];
  for (const { i } of scored) if (!out.some((o) => o.category === i.category)) out.push(i);
  return out.slice(0, 3);
}

function occasionIn(text: string): Occasion | undefined {
  const t = norm(text);
  const map: [RegExp, Occasion][] = [
    [/\b(wedding)\b/, 'wedding'],
    [/\b(date|dinner)\b/, 'date'],
    [/\b(work|office|meeting|interview)\b/, 'work'],
    [/\b(party|club|night out)\b/, 'party'],
    [/\b(gym|workout|run)\b/, 'gym'],
    [/\b(uni|university|class|campus|school)\b/, 'university'],
    [/\b(formal|gala|black tie)\b/, 'formal'],
    [/\b(holiday|vacation|trip|beach)\b/, 'holiday'],
  ];
  return map.find(([r]) => r.test(t))?.[1];
}

export function ask(question: string, ctx: Ctx): GuideAnswer {
  const q = norm(question);
  const w = buildWardrobe(ctx.items, ctx.wears);
  const season = seasonFromDate();
  const occasion = occasionIn(q) ?? 'everyday';
  const ec = { occasion, moods: [], season, profile: ctx.profile };
  const mentioned = findItems(question, ctx.items);

  // 1. "Does X match/go with Y?"
  if (/\b(match|go with|goes with|work with|works with|pair|combine)\b/.test(q) && mentioned.length >= 2) {
    const [a, b] = mentioned.map((i) => w.byId.get(i.id)!) as Feat[];
    const p = { [a.slot]: a, [b.slot]: b } as Record<string, Feat>;
    const e = evaluate(p, ec);
    const h = harmony(a.primary, b.primary);
    const verdict =
      e.score.color >= 80
        ? 'Yes — this works well.'
        : e.score.color >= 65
          ? 'Yes, with care.'
          : 'Not really.';
    const lines = [
      verdict,
      e.reasons.find((r) => r.kind === 'color')?.text ?? `${HARMONY_LABEL[h.type]} pairing.`,
    ];
    const warn = e.reasons.find((r) => r.kind === 'warning');
    if (warn) lines.push(warn.text);
    if (e.score.color < 65) {
      const alt = w.bySlot[b.slot]
        .map((f) => ({ f, s: evaluate({ [a.slot]: a, [b.slot]: f }, ec, { explain: false }).score.color }))
        .sort((x, y) => y.s - x.s)[0];
      if (alt && alt.f.id !== b.id) lines.push(`Better: your ${alt.f.item.name} (colour score ${alt.s}).`);
      return { text: lines.join(' '), items: [a.id, b.id, ...(alt ? [alt.f.id] : [])], understood: true };
    }
    return { text: lines.join(' '), items: [a.id, b.id], understood: true };
  }

  // 2. "What shoes should I wear (with X)?"
  if (/\bshoes?\b|\bfootwear\b|\bsneakers?\b|\bboots?\b/.test(q) && /\b(what|which|should)\b/.test(q)) {
    const base = mentioned.map((i) => w.byId.get(i.id)!).filter((f) => f.slot !== 'shoes');
    const shoes = w.bySlot.shoes;
    if (!shoes.length)
      return {
        text: 'You have no shoes in your wardrobe yet — add a pair and I can match them.',
        understood: true,
      };
    const ranked = shoes
      .map((s) => {
        const p: Record<string, Feat> = { shoes: s };
        base.forEach((f) => (p[f.slot] = f));
        if (!base.length) {
          const top = w.bySlot.top[0],
            bot = w.bySlot.bottom[0];
          if (top) p.top = top;
          if (bot) p.bottom = bot;
        }
        return { s, e: evaluate(p, ec) };
      })
      .sort((a, b) => b.e.score.total - a.e.score.total);
    const best = ranked[0];
    const fw = best.e.reasons.find((r) => r.kind === 'footwear')?.text ?? '';
    const text = `Wear your ${best.s.item.name}${base.length ? ` with the ${base.map((b) => b.item.name).join(' and ')}` : ''}${occasion !== 'everyday' ? ` for ${OCCASION_LABEL[occasion].toLowerCase()}` : ''}. ${fw}${ranked[1] ? ` Second choice: ${ranked[1].s.item.name}.` : ''}`;
    return {
      text,
      items: [best.s.id, ...(ranked[1] ? [ranked[1].s.id] : []), ...base.map((b) => b.id)],
      understood: true,
    };
  }

  // 3. "How can I style X?"
  if (/\b(style|wear|styling)\b/.test(q) && mentioned.length >= 1 && !/\bexpensive\b/.test(q)) {
    const anchor = mentioned[0];
    const looks = generateMany(
      { occasion, moods: [], season, anchorIds: [anchor.id], seed: 3 },
      { wardrobe: w, profile: ctx.profile },
      3,
    );
    if (!looks.length)
      return {
        text: `I couldn't build a full outfit around the ${anchor.name} yet — add a few more basics (a top, a bottom and shoes).`,
        items: [anchor.id],
        understood: true,
      };
    return {
      text: `Three ways to wear your ${anchor.name}, from easy to bold:`,
      outfits: looks.map((l) => ({
        items: l.items as Record<string, string>,
        caption: `${cap(l.direction)} · ${l.score.total}/100 — ${l.reasons[0]?.text ?? ''}`,
      })),
      understood: true,
    };
  }

  // 4. "What colours go with olive green?"
  const colorWord = parseColorWord(q);
  if (colorWord && /\b(colou?rs?|go with|goes with|pair|match|work with)\b/.test(q)) {
    const pal = palettesFor(colorWord.hex);
    const neutrals = bestNeutralsFor(colorWord.hex).slice(0, 4);
    const owned = w.feats
      .filter((f) => harmony(colorWord.hex, f.primary).score >= 0.84 && f.slot !== 'accessory')
      .slice(0, 6);
    const comp = pal.find((p) => p.kind === 'complementary')!.colors[1];
    const ana = pal.find((p) => p.kind === 'analogous')!.colors;
    return {
      text: `${colorWord.name} works best with ${neutrals.map((n) => colorName(n).toLowerCase()).join(', ')} as a base. For colour, try ${colorName(comp).toLowerCase()} (its complement — keep it muted) or neighbours like ${colorName(ana[0]).toLowerCase()} and ${colorName(ana[2]).toLowerCase()}.${owned.length ? ` From your wardrobe: ${owned.map((f) => f.item.name).join(', ')}.` : ''}`,
      swatches: [colorWord.hex, ...neutrals, comp, ana[0], ana[2]],
      items: owned.map((f) => f.id),
      understood: true,
    };
  }

  // 5. "How can I make this look more expensive?"
  if (/\bexpensive|luxur|elevat|classier|polished|upgrade\b/.test(q)) {
    const tips = [
      'Narrow the palette: two or three colours, ideally tonal or neutral — fewer colours reads more expensive.',
      'Swap the most casual piece for one level up (tee → knit or polo, sneakers → loafers or clean leather sneakers).',
      'Fit beats brand: hems that just touch the shoe and sleeves ending at the wrist bone.',
      'Add texture rather than colour: wool, suede, linen or leather next to cotton.',
      'Match your leathers — belt and shoes in the same tone.',
    ];
    const refined = w.feats.filter((f) => f.refined >= 0.75 && f.slot !== 'accessory').slice(0, 4);
    return {
      text: `${tips.join(' ')}${refined.length ? ` Your most refined pieces to build on: ${refined.map((f) => f.item.name).join(', ')}.` : ''}`,
      items: refined.map((f) => f.id),
      understood: true,
    };
  }

  // 6. "What am I missing?"
  if (/\bmissing|need|buy|gap|lacking|should i get\b/.test(q)) {
    const gaps = gapAnalysis(w, ctx.profile, 3);
    const ess = essentials(w, ctx.profile)
      .filter((e) => !e.owned)
      .map((e) => e.label.toLowerCase());
    if (!gaps.length && !ess.length)
      return {
        text: 'Your wardrobe covers the essentials. Rather than buying, try Closet Remix to rediscover pieces you rarely wear.',
        understood: true,
      };
    const g = gaps[0];
    return {
      text: `${g ? `The single most useful addition: ${g.archetype.name.toLowerCase()} — it would create about ${g.unlocks} new outfits with what you own. ${g.reason}` : ''}${ess.length ? ` Missing essentials: ${ess.slice(0, 4).join(', ')}.` : ''}`,
      swatches: gaps.map((x) => x.archetype.hex),
      understood: true,
    };
  }

  // 7. "What should I wear (to X)?"
  if (/\bwhat (should|do|can) i wear\b|\boutfit (for|idea)\b|\bwear (to|for|today|tomorrow)\b/.test(q)) {
    const looks = generateMany(
      { occasion, moods: [], season, seed: Date.now() % 1000 },
      { wardrobe: w, profile: ctx.profile },
      2,
      ['safe', 'elevated'],
    );
    if (!looks.length)
      return {
        text: 'Add at least one top, one bottom and a pair of shoes and I can suggest full outfits.',
        understood: true,
      };
    return {
      text: `For ${OCCASION_LABEL[occasion].toLowerCase()}:`,
      outfits: looks.map((l) => ({
        items: l.items as Record<string, string>,
        caption: `${cap(l.direction)} · ${l.score.total}/100 — ${l.reasons[0]?.text ?? ''}`,
      })),
      understood: true,
    };
  }

  // 8. Single item mentioned: give its best partners
  if (mentioned.length === 1) {
    const f = w.byId.get(mentioned[0].id)!;
    const partners = w.feats
      .filter((g) => g.slot !== f.slot && g.slot !== 'accessory')
      .map((g) => ({ g, s: evaluate({ [f.slot]: f, [g.slot]: g }, ec, { explain: false }).score.color }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 4);
    return {
      text: `Your ${f.item.name} pairs best with: ${partners.map((p) => p.g.item.name).join(', ')}.`,
      items: [f.id, ...partners.map((p) => p.g.id)],
      understood: true,
    };
  }

  return {
    text: 'I can answer things like “Does my white oxford match my olive chinos?”, “What shoes should I wear with my navy trousers?”, “How can I style my denim jacket?”, “What colours work with burgundy?”, “How do I make this look more expensive?” or “What am I missing?”',
    understood: false,
  };
}

/** Local feedback for an uploaded outfit photo, based on its colours. */
export function photoFeedback(colors: { hex: string; share: number }[]): string {
  const main = colors.filter((c) => c.share >= 0.08).slice(0, 4);
  if (main.length < 2)
    return 'The photo reads as a single colour — a tonal look. Add texture (knit, leather, suede) so it doesn’t fall flat.';
  const pairs: string[] = [];
  let worst = 1;
  for (let i = 0; i < main.length; i++)
    for (let j = i + 1; j < main.length; j++) {
      const h = harmony(main[i].hex, main[j].hex);
      worst = Math.min(worst, h.score);
      pairs.push(
        `${colorName(main[i].hex)} + ${colorName(main[j].hex).toLowerCase()}: ${HARMONY_LABEL[h.type].toLowerCase()}`,
      );
    }
  const verdict =
    worst >= 0.8
      ? 'The palette is cohesive.'
      : worst >= 0.62
        ? 'The palette mostly works; one pairing is doing a lot of work.'
        : 'There is a colour clash — swap one of the clashing pieces for a neutral.';
  return `${verdict} ${pairs.slice(0, 3).join('; ')}. (Local analysis looks at colour only — enable Gemini for fit and proportion feedback.)`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export { piecesOf, label };
