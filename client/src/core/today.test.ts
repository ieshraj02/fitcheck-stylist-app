import { describe, expect, it } from 'vitest';
import { sampleWardrobe } from './sample';
import { buildWardrobe, coreKey } from './engine/generate';
import { applyFeedback, newSession, nextLook, removeAsk, type TodaySession } from './engine/today';
import { colorFamily } from './color';
import type { GenerateRequest } from './types';

const s = sampleWardrobe(Date.parse('2026-11-30'));
const W = buildWardrobe(s.items, s.wears, Date.parse('2026-11-30'));
const ctx = { wardrobe: W };
const req: GenerateRequest = {
  occasion: 'everyday',
  moods: ['relaxed'],
  season: 'autumn',
  weather: { tempC: 13, precipitation: 0, condition: 'cloudy', source: 'manual' },
  seed: 1,
};

function run(n: number, sess: TodaySession = newSession(), r = req) {
  const looks = [];
  for (let i = 0; i < n; i++) {
    const out = nextLook(r, ctx, sess);
    sess = out.session;
    if (!out.look) break;
    looks.push(out.look);
  }
  return { looks, sess };
}

describe('What should I wear today?', () => {
  it('keeps coming up with new looks — no repeats', () => {
    const { looks } = run(15);
    expect(looks.length).toBe(15);
    expect(new Set(looks.map(coreKey)).size).toBe(15);
    for (const l of looks) expect(l.score.total).toBeGreaterThanOrEqual(55);
  });

  it('consecutive looks feel different (rotates the main pieces)', () => {
    const { looks } = run(8);
    let sameTopAndBottom = 0;
    for (let i = 1; i < looks.length; i++) {
      if (
        looks[i].items.top === looks[i - 1].items.top &&
        looks[i].items.bottom === looks[i - 1].items.bottom
      )
        sameTopAndBottom++;
    }
    expect(sameTopAndBottom).toBe(0);
  });

  it('"not this piece" removes it from every following look', () => {
    let { looks, sess } = run(1);
    const top = looks[0].items.top!;
    sess = applyFeedback(sess, { kind: 'not-piece', id: top });
    ({ looks } = run(6, sess));
    for (const l of looks) expect(Object.values(l.items)).not.toContain(top);
    expect(looks[0].reasons[0].text).toMatch(/without/i);
    expect(sess.shown.length).toBe(1);
  });

  it('"not this colour" removes that colour family', () => {
    let sess = applyFeedback(newSession(), { kind: 'not-colour', family: 'navy' });
    const { looks } = run(6, sess);
    for (const l of looks)
      for (const id of Object.values(l.items)) expect(colorFamily(W.byId.get(id!)!.primary)).not.toBe('navy');
    sess = removeAsk(sess, 0);
    expect(sess.steer.avoidFamilies ?? []).toEqual([]);
  });

  it('"too formal" makes looks more casual, "too casual" dressier', () => {
    const avgF = (looks: { items: Record<string, string | undefined> }[]) =>
      looks.reduce(
        (s, l) =>
          s +
          ['top', 'bottom', 'shoes'].reduce((t, k) => t + (W.byId.get(l.items[k]!)?.formality ?? 3), 0) / 3,
        0,
      ) / looks.length;
    const work: GenerateRequest = { ...req, occasion: 'work', moods: [] };
    const base = run(4, newSession(), work).looks;
    const casual = run(
      4,
      applyFeedback(applyFeedback(newSession(), { kind: 'too-formal' }), { kind: 'too-formal' }),
      work,
    ).looks;
    const dressy = run(
      4,
      applyFeedback(applyFeedback(newSession(), { kind: 'too-casual' }), { kind: 'too-casual' }),
      { ...req, occasion: 'casual', moods: [] },
    ).looks;
    const baseCasual = run(4, newSession(), { ...req, occasion: 'casual', moods: [] }).looks;
    expect(avgF(casual)).toBeLessThan(avgF(base));
    expect(avgF(dressy)).toBeGreaterThan(avgF(baseCasual));
  });

  it('"too cold" adds warmth; opposite feedback cancels out', () => {
    const warm = applyFeedback(newSession(), { kind: 'too-cold' });
    const { looks } = run(3, warm, {
      ...req,
      weather: { tempC: 12, precipitation: 0, condition: 'cloudy', source: 'manual' },
    });
    expect(looks.every((l) => !!l.items.outerwear)).toBe(true);
    const back = applyFeedback(warm, { kind: 'too-warm' });
    expect(back.asks.length).toBe(0);
    expect(back.steer.warmthShift).toBe(0);
  });

  it('eventually reports when every good combination has been shown', () => {
    const tiny = buildWardrobe(
      s.items.filter((i) =>
        ['sample-tee-white', 'sample-tee-black', 'sample-jeans-indigo', 'sample-sneaker-white'].includes(
          i.id,
        ),
      ),
    );
    let sess = newSession();
    const keys = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const out = nextLook(req, { wardrobe: tiny }, sess);
      sess = out.session;
      if (!out.look) break;
      keys.add(coreKey(out.look));
    }
    expect(keys.size).toBe(2);
    expect(sess.exhausted).toBe(true);
  });
});

it('"more relaxed" never turns into gym clothes for an everyday look', () => {
  let sess = applyFeedback(applyFeedback(newSession(), { kind: 'too-formal' }), { kind: 'too-formal' });
  const looks = [];
  for (let i = 0; i < 8; i++) {
    const o = nextLook(req, ctx, sess);
    sess = o.session;
    if (o.look) looks.push(o.look);
  }
  for (const l of looks) {
    const sporty = Object.values(l.items).filter((id) => W.byId.get(id!)!.sporty).length;
    expect(sporty, JSON.stringify(l.items)).toBeLessThanOrEqual(1);
  }
});

it('never serves a look the stylist would warn about while better ones exist', () => {
  let sess = newSession();
  for (let i = 0; i < 10; i++) {
    const o = nextLook(
      { ...req, weather: { tempC: 12, precipitation: 0, condition: 'cloudy', source: 'manual' } },
      ctx,
      sess,
    );
    sess = o.session;
    expect(o.look!.reasons.filter((r) => r.kind === 'warning' && !r.mild)).toEqual([]);
    expect(Object.values(o.look!.items)).not.toContain('sample-shorts-navy');
  }
});
