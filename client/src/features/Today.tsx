// "What should I wear today?" — pick a mood, get a look, and keep asking for
// more until one feels right. Every "not quite" teaches the next suggestion.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, logWear, saveCalendar, feedback, uid, removeCalendar } from '../data/store';
import { useGenContext, useSeason, useWardrobe } from '../data/engine';
import { canGenerate, swapPiece } from '../core/engine/generate';
import {
  applyFeedback,
  newSession,
  nextLook,
  removeAsk,
  type Feedback,
  type TodaySession,
} from '../core/engine/today';
import { colorFamily, colorName, FAMILY_HEX } from '../core/color';
import {
  MOOD_LABEL,
  OCCASION_LABEL,
  type GeneratedOutfit,
  type GenerateRequest,
  type Mood,
  type Occasion,
  type Slot,
} from '../core/types';
import { OutfitBoard, ScoreRing } from '../ui/Outfit';
import { Icon, ItemImage, Sheet, go, today, toast, routeParams, useRoute, Swatch } from '../ui/kit';
import { fmtTemp, CONDITION_LABEL } from '../data/weather';

export const MOOD_CARDS: { mood: Mood | 'surprise'; title: string; line: string }[] = [
  { mood: 'relaxed', title: 'Relaxed', line: 'Comfort first, still put-together' },
  { mood: 'attractive', title: 'Attractive', line: 'Fitted, sharp, a little contrast' },
  { mood: 'sophisticated', title: 'Sophisticated', line: 'Refined, tonal, considered' },
  { mood: 'professional', title: 'Professional', line: 'Polished and credible' },
  { mood: 'approachable', title: 'Approachable', line: 'Soft colours, easy and warm' },
  { mood: 'mysterious', title: 'Mysterious', line: 'Dark, tonal, understated' },
  { mood: 'masculine', title: 'Masculine', line: 'Structured, grounded lines' },
  { mood: 'fashion-forward', title: 'Fashion-forward', line: 'Unexpected and directional' },
  { mood: 'surprise', title: 'Surprise me', line: 'Just pick something great' },
];

const OCCASIONS: Occasion[] = [
  'everyday',
  'work',
  'university',
  'date',
  'casual',
  'party',
  'gym',
  'formal',
  'wedding',
  'holiday',
];

// The session survives navigating away and back (same day, same settings).
let memo: { key: string; session: TodaySession; index: number } | null = null;

export function Today() {
  const params = routeParams(useRoute(), '/today') ?? {};
  const profile = useStore((s) => s.profile);
  const weather = useStore((s) => s.weather);
  const units = useStore((s) => s.settings.weather.units);
  const calendar = useStore((s) => s.calendar);
  const items = useStore((s) => s.items);
  const season = useSeason();
  const ctx = useGenContext();
  const w = useWardrobe();
  const event = calendar.find((c) => c.date === today() && c.occasion && !c.outfit);
  const [mood, setMood] = useState<Mood | 'surprise' | null>((params.mood as Mood | 'surprise') ?? null);
  const [occasion, setOccasion] = useState<Occasion>(
    (params.occasion as Occasion) ?? event?.occasion ?? profile.lifestyle?.[0] ?? 'everyday',
  );

  const req: GenerateRequest = useMemo(
    () => ({
      occasion,
      moods: mood && mood !== 'surprise' ? [mood] : [],
      weather,
      season,
      seed: 7,
    }),
    [occasion, mood, weather, season],
  );
  // Not keyed on the wardrobe: pieces arriving from sync just become available to the next look
  const sessionKey = `${today()}|${occasion}|${mood}`;

  const [session, setSession] = useState<TodaySession>(() =>
    memo?.key === sessionKey ? memo.session : newSession(),
  );
  const [index, setIndex] = useState(() => (memo?.key === sessionKey ? memo.index : -1));
  const [edited, setEdited] = useState<Record<number, GeneratedOutfit>>({});
  const [sheet, setSheet] = useState<null | 'piece' | 'colour'>(null);
  const [worn, setWorn] = useState<{ calId: string } | null>(null);

  useEffect(() => {
    memo = { key: sessionKey, session, index };
  }, [sessionKey, session, index]);
  // Follow mood/occasion links even when already on this page
  useEffect(() => {
    if (params.mood) setMood(params.mood as Mood | 'surprise');
    if (params.occasion) setOccasion(params.occasion as Occasion);
  }, [params.mood, params.occasion]);

  // New mood/occasion → fresh session
  const lastKey = useRef(sessionKey);
  useEffect(() => {
    if (lastKey.current === sessionKey) return;
    lastKey.current = sessionKey;
    setSession(newSession());
    setIndex(-1);
    setEdited({});
    setWorn(null);
  }, [sessionKey]);

  // While you look at an outfit, quietly prepare the next one, so
  // "Show me another" appears instantly. Feedback ("too formal"…) changes the
  // session, so those requests are always computed fresh.
  const prefetched = useRef<{
    from: TodaySession;
    req: GenerateRequest;
    ctx: typeof ctx;
    out: ReturnType<typeof nextLook>;
  } | null>(null);
  useEffect(() => {
    if (!session.shown.length || session.exhausted) return;
    const from = session;
    const prepare = () => {
      prefetched.current = { from, req, ctx, out: nextLook(req, ctx, from) };
    };
    const idle = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (h: number) => void;
    };
    if (idle.requestIdleCallback) {
      const h = idle.requestIdleCallback(prepare, { timeout: 1500 });
      return () => idle.cancelIdleCallback?.(h);
    }
    const t = setTimeout(prepare, 600);
    return () => clearTimeout(t);
  }, [session, req, ctx]);

  const advance = (s: TodaySession) => {
    const p = prefetched.current;
    const out = p && p.from === s && p.req === req && p.ctx === ctx ? p.out : nextLook(req, ctx, s);
    prefetched.current = null;
    setSession(out.session);
    if (out.look) setIndex(out.session.shown.length - 1);
  };

  // First look as soon as a mood is chosen — or as soon as the wardrobe has
  // enough to build one (it may still be loading or syncing when you arrive)
  const canBuild = canGenerate(w).ok;
  useEffect(() => {
    if (mood && index === -1 && session.shown.length === 0 && canBuild) advance(session);
  }, [mood, sessionKey, canBuild]); // eslint-disable-line react-hooks/exhaustive-deps

  const look = index >= 0 ? (edited[index] ?? session.shown[index]) : undefined;
  const names = Object.fromEntries(items.map((i) => [i.id, i.name]));

  const give = (fb: Feedback) => {
    setWorn(null);
    const s = applyFeedback(session, fb, names);
    if (look && (fb.kind === 'not-piece' || fb.kind === 'not-colour')) {
      const ids =
        fb.kind === 'not-piece'
          ? [fb.id]
          : (Object.values(look.items).filter(
              (id) => id && colorFamily(w.byId.get(id)?.primary ?? '#888') === fb.family,
            ) as string[]);
      void feedback(ids, 'disliked');
    }
    advance(s);
  };
  const another = () => {
    setWorn(null);
    if (index < session.shown.length - 1) {
      setIndex(index + 1);
      return;
    }
    advance(session);
  };
  const wear = async () => {
    if (!look) return;
    const ids = Object.values(look.items).filter(Boolean) as string[];
    await logWear(ids, today());
    const cal = await saveCalendar({
      id: uid(),
      updatedAt: Date.now(),
      date: today(),
      outfit: { items: look.items, direction: look.direction },
      occasion,
      worn: true,
    });
    await feedback(ids, 'liked', look.direction);
    setWorn({ calId: cal.id });
  };

  // Swipe: left = another, right = previous
  const start = useRef<{ x: number; y: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    start.current = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: React.PointerEvent) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x,
      dy = e.clientY - start.current.y;
    start.current = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx)) return;
    if (dx < 0) another();
    else if (index > 0) setIndex(index - 1);
  };

  const check = canGenerate(w);
  if (!check.ok) {
    return (
      <div className="page">
        <h1>What should I wear today?</h1>
        <div className="card flat section">
          <p style={{ margin: 0 }}>Add {check.missing.join(' and ')} first — then I can build outfits.</p>
          <button className="btn sm" style={{ marginTop: 12 }} onClick={() => go('/wardrobe/add')}>
            {Icon.camera} Add clothes
          </button>
        </div>
      </div>
    );
  }

  const wxLine = weather
    ? `${fmtTemp(weather.tempC, units)}, ${CONDITION_LABEL[weather.condition].toLowerCase()}`
    : `${season} weather`;

  // ---------------- Step 1: mood ----------------
  if (!mood) {
    return (
      <div className="page">
        <div className="eyebrow">
          {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
          {wxLine}
        </div>
        <h1 style={{ marginTop: 8 }}>
          How do you want to <span className="italic">feel</span> today?
        </h1>
        <div className="mood-grid section" style={{ marginTop: 22 }}>
          {MOOD_CARDS.map((m) => (
            <button
              key={m.mood}
              className={`mood-card ${m.mood === 'surprise' ? 'dark' : ''}`}
              onClick={() => setMood(m.mood)}
            >
              <span className="mood-title">{m.title}</span>
              <span className="mood-line">{m.line}</span>
            </button>
          ))}
        </div>
        <div className="section">
          <div className="label" style={{ marginBottom: 8 }}>
            Where are you going?{event?.title ? ` (calendar: ${event.title})` : ''}
          </div>
          <div className="chips">
            {OCCASIONS.map((o) => (
              <button key={o} className={`chip ${o === occasion ? 'on' : ''}`} onClick={() => setOccasion(o)}>
                {OCCASION_LABEL[o]}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- Step 2: looks ----------------
  const lookItems = look
    ? (Object.entries(look.items) as [Slot, string][])
        .filter(([, id]) => id)
        .map(([slot, id]) => ({ slot, item: items.find((i) => i.id === id)! }))
        .filter((x) => x.item)
    : [];
  const families = [...new Set(lookItems.map((x) => colorFamily(x.item.colors[0]?.hex ?? '#888')))];

  return (
    <div className="page today">
      <div className="row between">
        <button className="link" onClick={() => setMood(null)}>
          ← Change mood
        </button>
        <span className="tiny muted">{wxLine}</span>
      </div>
      <h1 style={{ marginTop: 10, fontSize: 'clamp(30px, 7vw, 44px)' }}>
        {mood === 'surprise' ? 'Here’s an idea' : `Feeling ${MOOD_LABEL[mood].toLowerCase()}`}
      </h1>
      <div className="chips scroll" style={{ marginTop: 12 }}>
        {OCCASIONS.map((o) => (
          <button key={o} className={`chip sm ${o === occasion ? 'on' : ''}`} onClick={() => setOccasion(o)}>
            {OCCASION_LABEL[o]}
          </button>
        ))}
      </div>
      {session.asks.length > 0 && (
        <div className="row wrap" style={{ marginTop: 12, gap: 6 }}>
          <span className="tiny muted">You asked for:</span>
          {session.asks.map((a, i) => (
            <button
              key={i}
              className="chip sm on"
              onClick={() => {
                const s = removeAsk(session, i);
                setSession({ ...s, shown: session.shown });
              }}
              aria-label={`Remove ${a.label}`}
            >
              {a.label} ×
            </button>
          ))}
        </div>
      )}

      {look ? (
        <div className="card today-card section" style={{ marginTop: 18 }}>
          <div className="row between">
            <div className="row" style={{ gap: 10 }}>
              <button
                className="icon-btn"
                aria-label="Previous look"
                disabled={index <= 0}
                onClick={() => {
                  setWorn(null);
                  setIndex(index - 1);
                }}
                style={{ opacity: index <= 0 ? 0.35 : 1 }}
              >
                {Icon.back}
              </button>
              <span className="small muted">
                Look {index + 1}
                {session.shown.length > index + 1 ? ` of ${session.shown.length}` : ''}
              </span>
            </div>
            <ScoreRing v={look.score.total} />
          </div>
          <div
            onPointerDown={onDown}
            onPointerUp={onUp}
            style={{ touchAction: 'pan-y' }}
            key={look.key}
            className="look-enter"
          >
            <OutfitBoard
              outfit={look}
              onSlot={(slot) => {
                const next = swapPiece(look, slot, req, ctx, []);
                if (next) setEdited({ ...edited, [index]: { ...next, direction: look.direction } });
                else toast(`No other ${slot} to try`);
              }}
            />
          </div>
          <div className="tiny muted" style={{ marginTop: -4 }}>
            Tap a piece to swap just that piece · swipe left for another
          </div>
          <ul className="reasons">
            {look.reasons.slice(0, 3).map((r, i) => (
              <li
                key={i}
                className={r.kind === 'warning' ? 'warning' : ''}
                style={r.kind === 'personal' && i === 0 ? { fontWeight: 500 } : undefined}
              >
                {r.text}
              </li>
            ))}
          </ul>

          {worn ? (
            <div className="notice" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <span>✓ Logged as today’s outfit. Have a great day.</span>
              <button
                className="link"
                onClick={async () => {
                  await removeCalendar(worn.calId);
                  setWorn(null);
                  toast('Undone');
                }}
              >
                Undo
              </button>
            </div>
          ) : (
            <div className="today-actions">
              <button className="btn" onClick={wear}>
                {Icon.check} Wear this
              </button>
              <button className="btn ghost" onClick={another}>
                Show me another →
              </button>
            </div>
          )}

          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Not quite? Tell me why
            </div>
            <div className="chips">
              {(
                [
                  ['too-formal', 'Too formal'],
                  ['too-casual', 'Too casual'],
                  ['too-warm', 'Too warm'],
                  ['too-cold', 'Too cold'],
                  ['safer', 'Too much'],
                  ['bolder', 'Too boring'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} className="chip sm" onClick={() => give({ kind: k })}>
                  {l}
                </button>
              ))}
              <button className="chip sm" onClick={() => setSheet('colour')}>
                Not this colour…
              </button>
              <button className="chip sm" onClick={() => setSheet('piece')}>
                Not this piece…
              </button>
            </div>
          </div>
        </div>
      ) : session.exhausted ? (
        <div className="card flat section">
          <h3>That’s every strong combination for these settings.</h3>
          <p className="small muted">
            {session.asks.length
              ? 'Your requests narrowed things down a lot. Remove one above, or try another mood.'
              : 'Try another occasion or mood — or add a few pieces to unlock more.'}
          </p>
          <div className="row wrap">
            {session.asks.length > 0 && (
              <button
                className="btn sm"
                onClick={() => {
                  const s = { ...newSession(), shown: session.shown };
                  setSession(s);
                  advance(s);
                }}
              >
                Clear my requests
              </button>
            )}
            <button className="btn sm ghost" onClick={() => setMood(null)}>
              Change mood
            </button>
            <button className="btn sm ghost" onClick={() => go('/shopping')}>
              What would add variety?
            </button>
          </div>
        </div>
      ) : (
        <div className="card flat section">
          <span className="spinner" />
        </div>
      )}

      {session.shown.length > 1 && (
        <div className="section">
          <div className="label" style={{ marginBottom: 8 }}>
            Looks so far
          </div>
          <div className="scroller">
            {session.shown.map((l, i) => (
              <button
                key={l.key + i}
                className="card flat"
                style={{
                  width: 150,
                  padding: 6,
                  cursor: 'pointer',
                  outline: i === index ? '2px solid var(--ink)' : 'none',
                }}
                onClick={() => {
                  setWorn(null);
                  setIndex(i);
                }}
                aria-label={`Look ${i + 1}`}
              >
                <OutfitBoard compact outfit={edited[i] ?? l} />
              </button>
            ))}
          </div>
        </div>
      )}

      <Sheet open={sheet === 'piece'} onClose={() => setSheet(null)} title="Which piece isn’t working?">
        <div className="grid-2">
          {lookItems.map(({ slot, item }) => (
            <button
              key={item.id}
              className="card flat"
              style={{ padding: 8, cursor: 'pointer', textAlign: 'left' }}
              onClick={() => {
                setSheet(null);
                give({ kind: 'not-piece', id: item.id });
              }}
            >
              <div className="thumb" style={{ width: '100%', height: 120 }}>
                <ItemImage item={item} />
              </div>
              <div className="small" style={{ marginTop: 6 }}>
                {item.name}
              </div>
              <div className="tiny muted">{slot}</div>
            </button>
          ))}
        </div>
        <p className="tiny muted">I’ll leave it out of every look for the rest of today.</p>
      </Sheet>
      <Sheet open={sheet === 'colour'} onClose={() => setSheet(null)} title="Which colour isn’t working?">
        <div className="stack">
          {families.map((f) => (
            <button
              key={f}
              className="btn ghost block"
              style={{ justifyContent: 'flex-start' }}
              onClick={() => {
                setSheet(null);
                give({ kind: 'not-colour', family: f });
              }}
            >
              <Swatch hex={FAMILY_HEX[f] ?? '#888'} lg />{' '}
              <span style={{ textTransform: 'capitalize' }}>No {f} today</span>
              <span className="tiny muted" style={{ marginLeft: 'auto' }}>
                {lookItems
                  .filter((x) => colorFamily(x.item.colors[0]?.hex ?? '#888') === f)
                  .map((x) => colorName(x.item.colors[0].hex))
                  .join(', ')}
              </span>
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
