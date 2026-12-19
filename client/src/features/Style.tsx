import { useMemo, useRef, useState } from 'react';
import { useStore } from '../data/store';
import { useGenContext, useSeason, useWardrobe } from '../data/engine';
import { canGenerate, generateDirections, outfitKey, scoreOutfit } from '../core/engine/generate';
import {
  MOOD_LABEL,
  OCCASION_LABEL,
  type GeneratedOutfit,
  type GenerateRequest,
  type Mood,
  type Occasion,
  type Outfit,
  type Slot,
} from '../core/types';
import { OutfitCard, OutfitBoard } from '../ui/Outfit';
import { Chips, Icon, ItemImage, SourceBadge, Swatch, go, useRoute, routeParams } from '../ui/kit';
import { fmtTemp } from '../data/weather';
import { geminiReady, gate, UNAVAILABLE_TEXT } from '../ai/gemini';
import { guideAnswer, outfitPhotoFeedback, styleRequest } from '../ai/tasks';
import type { GuideAnswer } from '../core/guide';

export function StyleTabs({ on }: { on: 'outfits' | 'guide' | 'palette' | 'tools' }) {
  const tabs: [typeof on, string, string][] = [
    ['outfits', 'Outfits', '/style'],
    ['guide', 'Fashion guide', '/guide'],
    ['palette', 'Colour studio', '/palette'],
    ['tools', 'Creative tools', '/tools'],
  ];
  return (
    <nav className="tabs" aria-label="Style AI">
      {tabs.map(([k, l, p]) => (
        <a key={k} href={`#${p}`} className={on === k ? 'on' : ''}>
          {l}
        </a>
      ))}
    </nav>
  );
}

const OCCASIONS: Occasion[] = [
  'everyday',
  'work',
  'university',
  'date',
  'party',
  'casual',
  'wedding',
  'formal',
  'gym',
  'holiday',
];
const MOODS = Object.keys(MOOD_LABEL) as Mood[];

export function Generator() {
  const route = useRoute();
  const params = routeParams(route, '/style') ?? {};
  const profile = useStore((s) => s.profile);
  const weather = useStore((s) => s.weather);
  const units = useStore((s) => s.settings.weather.units);
  const season = useSeason();
  const ctx = useGenContext();
  const w = useWardrobe();
  const [occasion, setOccasion] = useState<Occasion>(
    (params.occasion as Occasion) ?? profile.lifestyle?.[0] ?? 'everyday',
  );
  const [moods, setMoods] = useState<Mood[]>(profile.desiredLook?.slice(0, 2) ?? []);
  const [useWeather, setUseWeather] = useState(true);
  const [seed, setSeed] = useState(1);
  const req: GenerateRequest = { occasion, moods, weather: useWeather ? weather : undefined, season, seed };
  const base = useMemo(
    () => generateDirections(req, ctx),
    [occasion, moods, useWeather, weather, season, seed, ctx],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const [edits, setEdits] = useState<Record<string, GeneratedOutfit>>({});
  const looks = base.map((l) => edits[`${seed}:${l.direction}`] ?? l);
  const check = canGenerate(w);

  return (
    <div className="page">
      <div className="eyebrow">Style AI</div>
      <h1 style={{ marginTop: 6 }}>Your stylist</h1>
      <StyleTabs on="outfits" />
      <div className="stack" style={{ gap: 14 }}>
        <div>
          <div className="label" style={{ marginBottom: 8 }}>
            Occasion
          </div>
          <Chips
            scroll
            options={OCCASIONS}
            labels={OCCASION_LABEL}
            value={occasion}
            onChange={(v) => {
              setOccasion(v as Occasion);
              setEdits({});
            }}
          />
        </div>
        <div>
          <div className="label" style={{ marginBottom: 8 }}>
            I want to look…
          </div>
          <Chips
            scroll
            multi
            options={MOODS}
            labels={MOOD_LABEL}
            value={moods}
            onChange={(v) => {
              setMoods(v as Mood[]);
              setEdits({});
            }}
          />
        </div>
        <div className="row between wrap">
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={useWeather} onChange={(e) => setUseWeather(e.target.checked)} />
            {weather
              ? `Dress for ${fmtTemp(weather.tempC, units)}, ${weather.condition}`
              : `Dress for ${season}`}
          </label>
          <button
            className="btn sm ghost"
            onClick={() => {
              setSeed(seed + 1);
            }}
          >
            {Icon.refresh} Regenerate
          </button>
        </div>
      </div>

      {!check.ok ? (
        <div className="card flat" style={{ marginTop: 24 }}>
          <p style={{ margin: 0 }}>Add {check.missing.join(' and ')} to start generating outfits.</p>
          <button className="btn sm" style={{ marginTop: 10 }} onClick={() => go('/wardrobe/add')}>
            Add a piece
          </button>
        </div>
      ) : (
        <div className="grid-3" style={{ marginTop: 24, alignItems: 'start' }}>
          {looks.map((l) => (
            <OutfitCard
              key={l.direction}
              look={l}
              req={req}
              onChange={(o) => setEdits({ ...edits, [`${seed}:${l.direction}`]: o })}
            />
          ))}
        </div>
      )}
      <p className="tiny muted" style={{ marginTop: 14 }}>
        Every look uses only pieces you own. Generated on this device — works offline.
      </p>
      {check.ok && <GeminiIdeas req={req} />}
    </div>
  );
}

function GeminiIdeas({ req }: { req: GenerateRequest }) {
  const items = useStore((s) => s.items);
  const ctx = useGenContext();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ look: GeneratedOutfit; why: string }[] | null>(null);
  const [msg, setMsg] = useState<string>();
  const reason = gate();
  if (reason === 'local-only') return null;
  const run = async () => {
    setBusy(true);
    setMsg(undefined);
    const r = await styleRequest(text, items);
    setBusy(false);
    if (!r.ok) {
      setMsg(`${r.message} Showing on-device looks above instead.`);
      return;
    }
    const byId = new Map(items.map((i) => [i.id, i]));
    setRes(
      r.outfits.map((o) => {
        const outfit: Outfit = { items: {} };
        for (const id of o.itemIds) {
          const it = byId.get(id)!;
          outfit.items[it.category as Slot] ??= id;
        }
        const e = scoreOutfit(outfit, req, ctx);
        return {
          look: {
            ...outfit,
            direction: 'experimental',
            score: e.score,
            reasons: e.reasons,
            key: outfitKey(outfit),
          },
          why: o.why,
        };
      }),
    );
  };
  return (
    <section className="section card flat">
      <div className="row between">
        <h3>Describe a look</h3>
        <span className="badge-gemini">✦ Gemini · optional</span>
      </div>
      <p className="small muted" style={{ margin: '6px 0 12px' }}>
        Natural-language requests like “something that feels like a Paris café in autumn”. Gemini picks only
        from your wardrobe; FITMIND then scores the result locally.
      </p>
      {reason ? (
        <div className="notice small">
          {UNAVAILABLE_TEXT[reason]}{' '}
          {reason === 'not-configured' || reason === 'disabled' || reason === 'signed-out' ? (
            <a href="#/settings/ai">Set up Gemini</a>
          ) : null}
        </div>
      ) : (
        <div className="row">
          <input
            className="input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Describe the vibe…"
          />
          <button className="btn" disabled={!text || busy} onClick={run}>
            {busy ? <span className="spinner" /> : 'Ask'}
          </button>
        </div>
      )}
      {msg && (
        <div className="notice small" style={{ marginTop: 10 }}>
          {msg}
        </div>
      )}
      {res &&
        (res.length ? (
          <div className="grid-2" style={{ marginTop: 14 }}>
            {res.map((r, i) => (
              <div key={i} className="stack">
                <OutfitBoard outfit={r.look} />
                <div className="row" style={{ gap: 8 }}>
                  <SourceBadge source="gemini" />
                  <span className="small">{r.why}</span>
                </div>
                <div className="tiny muted">Local score: {r.look.score.total}/100</div>
              </div>
            ))}
          </div>
        ) : (
          <p className="small muted">Gemini didn’t return a usable outfit from your pieces.</p>
        ))}
    </section>
  );
}

// ---------------------------------------------------------------- Guide

interface Msg {
  role: 'user' | 'bot';
  text: string;
  answer?: GuideAnswer;
  source?: 'local' | 'gemini';
  note?: string;
  image?: string;
}

const SUGGESTIONS = [
  'Does my white oxford match my stone chinos?',
  'What shoes should I wear with my charcoal trousers?',
  'How can I style my olive overshirt?',
  'What colours work with olive green?',
  'How can I make this outfit look more expensive?',
  'What am I missing in my wardrobe?',
];

export function Guide() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  const profile = useStore((s) => s.profile);
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      role: 'bot',
      text: 'Ask me anything about your wardrobe. I answer from the pieces you own — on-device, even offline.',
    },
  ]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [useGem, setUseGem] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const byId = new Map(items.map((i) => [i.id, i]));
  const ready = geminiReady();

  const send = async (text: string) => {
    if (!text.trim()) return;
    setMsgs((m) => [...m, { role: 'user', text }]);
    setQ('');
    setBusy(true);
    const r = await guideAnswer(text, { items, wears, profile }, useGem && ready);
    setBusy(false);
    setMsgs((m) => [
      ...m,
      { role: 'bot', text: r.value.text, answer: r.value, source: r.source, note: r.note },
    ]);
  };
  const photo = async (f: File) => {
    const url = URL.createObjectURL(f);
    setMsgs((m) => [...m, { role: 'user', text: 'How does this outfit look?', image: url }]);
    setBusy(true);
    const r = await outfitPhotoFeedback(f, '', useGem && ready);
    setBusy(false);
    setMsgs((m) => [...m, { role: 'bot', text: r.value, source: r.source, note: r.note }]);
  };

  return (
    <div className="page">
      <div className="eyebrow">Style AI</div>
      <h1 style={{ marginTop: 6 }}>Fashion guide</h1>
      <StyleTabs on="guide" />
      <div className="row between" style={{ marginBottom: 14 }}>
        <span className="small muted">Answers come from your actual wardrobe.</span>
        <label className="row small" style={{ gap: 8 }} title={ready ? '' : 'Set up Gemini in Settings'}>
          <input
            type="checkbox"
            disabled={!ready}
            checked={useGem && ready}
            onChange={(e) => setUseGem(e.target.checked)}
          />{' '}
          Use Gemini {ready ? '' : '(off)'}
        </label>
      </div>
      <div className="chat">
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.image && (
              <img
                src={m.image}
                alt="Your outfit"
                style={{ borderRadius: 12, maxHeight: 260, marginBottom: 8 }}
              />
            )}
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>
            {m.answer?.swatches && (
              <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
                {m.answer.swatches.map((h, j) => (
                  <Swatch key={j} hex={h} lg />
                ))}
              </div>
            )}
            {m.answer?.items && m.answer.items.length > 0 && (
              <div className="row wrap" style={{ marginTop: 10 }}>
                {m.answer.items.map(
                  (id) =>
                    byId.get(id) && (
                      <a key={id} href={`#/item/${id}`} className="thumb" title={byId.get(id)!.name}>
                        <ItemImage item={byId.get(id)} />
                      </a>
                    ),
                )}
              </div>
            )}
            {m.answer?.outfits && (
              <div className="stack" style={{ marginTop: 10 }}>
                {m.answer.outfits.map((o, j) => (
                  <div key={j}>
                    <OutfitBoard compact outfit={{ items: o.items }} />
                    <div className="tiny muted" style={{ marginTop: 4 }}>
                      {o.caption}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {m.role === 'bot' && m.source && (
              <div className="row" style={{ marginTop: 8, gap: 8 }}>
                <SourceBadge source={m.source} />
                {m.note && <span className="tiny muted">{m.note}</span>}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <div className="msg bot">
            <span className="spinner" />
          </div>
        )}
      </div>
      {msgs.length < 3 && (
        <div className="chips" style={{ marginTop: 18 }}>
          {SUGGESTIONS.map((s) => (
            <button key={s} className="chip sm" onClick={() => send(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <div style={{ height: 16 }} />
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(q);
        }}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => e.target.files?.[0] && photo(e.target.files[0])}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label="Upload outfit photo for feedback"
          onClick={() => fileRef.current?.click()}
        >
          {Icon.camera}
        </button>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ask about your wardrobe…"
          aria-label="Question"
        />
        <button className="btn sm" disabled={!q.trim() || busy}>
          Ask
        </button>
      </form>
    </div>
  );
}
