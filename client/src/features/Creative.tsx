import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, saveChallenge, uid } from '../data/store';
import { useGenContext, useSeason, useWardrobe } from '../data/engine';
import { generateMany, scoreOutfit, swapPiece } from '../core/engine/generate';
import { buildCapsule } from '../core/engine/insights';
import { challengesFor, type Challenge } from '../core/personal';
import { colorName, harmony, HARMONY_LABEL, colorFamily } from '../core/color';
import { centerColor } from '../data/images';
import {
  CATEGORY_LABEL,
  OCCASION_LABEL,
  SEASONS,
  type GeneratedOutfit,
  type GenerateRequest,
  type Occasion,
  type Outfit,
  type Season,
} from '../core/types';
import { OutfitCard, OutfitBoard, ScoreBars, ScoreRing } from '../ui/Outfit';
import { Chips, Empty, Icon, ItemImage, Seg, Swatch, go, routeParams, useRoute, toast } from '../ui/kit';
import { StyleTabs } from './Style';

const TOOLS: [string, string, string][] = [
  ['/creative/one-item', 'One item, five looks', 'Five distinct outfits around a single piece.'],
  ['/creative/remix', 'Closet remix', 'Rediscover forgotten pieces in unexpected combinations.'],
  ['/creative/camera', 'Colour match camera', 'Point your camera at anything and find matching pieces.'],
  ['/creative/battle', 'Outfit battle', 'Two outfits, one occasion — which is stronger and why.'],
  ['/creative/challenges', 'Style challenges', 'Daily and weekly prompts using what you own.'],
  ['/creative/capsule', 'Capsule wardrobe', 'The smallest set of pieces that makes the most outfits.'],
  ['/insights', 'Outfit DNA & intelligence', 'Your colours, silhouettes, habits and versatility.'],
  ['/shopping', 'Smart shopping', 'The one purchase that unlocks the most new outfits.'],
  ['/calendar/packing', 'Packing planner', 'A mix-and-match suitcase for any trip.'],
];

export function Tools() {
  return (
    <div className="page">
      <div className="eyebrow">Style AI</div>
      <h1 style={{ marginTop: 6 }}>Creative tools</h1>
      <StyleTabs on="tools" />
      <div className="grid-3">
        {TOOLS.map(([p, t, d], i) => (
          <a key={p} href={`#${p}`} className={`card tool-card ${i === 0 ? 'dark' : ''}`}>
            <h3>{t}</h3>
            <span className={i === 0 ? 'muted small' : 'small muted'}>{d}</span>
            <span className="small">Open →</span>
          </a>
        ))}
      </div>
    </div>
  );
}

function Back({ title, eyebrow, lede }: { title: string; eyebrow?: string; lede?: string }) {
  return (
    <>
      <button className="link" onClick={() => go('/tools')}>
        ← Creative tools
      </button>
      {eyebrow && (
        <div className="eyebrow" style={{ marginTop: 14 }}>
          {eyebrow}
        </div>
      )}
      <h1 style={{ marginTop: eyebrow ? 6 : 12 }}>{title}</h1>
      {lede && <p className="lede">{lede}</p>}
    </>
  );
}

function ItemPicker({
  value,
  onChange,
  filter,
}: {
  value?: string;
  onChange: (id: string) => void;
  filter?: (c: string) => boolean;
}) {
  const items = useStore((s) => s.items).filter((i) => !filter || filter(i.category));
  return (
    <div className="scroller" style={{ marginTop: 14 }}>
      {items.map((i) => (
        <button
          key={i.id}
          className="tile"
          style={{ width: 96, outline: value === i.id ? '2px solid var(--ink)' : 'none' }}
          onClick={() => onChange(i.id)}
          aria-pressed={value === i.id}
        >
          <div className="ph">
            <ItemImage item={i} />
          </div>
          <div className="meta">
            <div className="name tiny">{i.name}</div>
          </div>
        </button>
      ))}
    </div>
  );
}

export function OneItem() {
  const params = routeParams(useRoute(), '/creative/one-item') ?? {};
  const items = useStore((s) => s.items);
  const weather = useStore((s) => s.weather);
  const season = useSeason();
  const ctx = useGenContext();
  const [id, setId] = useState<string | undefined>(
    params.id ?? items.find((i) => ['top', 'bottom', 'outerwear'].includes(i.category))?.id,
  );
  const [occasion, setOccasion] = useState<Occasion>('everyday');
  const [seed, setSeed] = useState(1);
  const req: GenerateRequest = { occasion, moods: [], weather, season, anchorIds: id ? [id] : [], seed };
  const looks = useMemo(
    () => (id ? generateMany(req, ctx, 5) : []),
    [id, occasion, seed, ctx, weather, season],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const [edits, setEdits] = useState<Record<number, GeneratedOutfit>>({});
  const item = items.find((i) => i.id === id);
  return (
    <div className="page">
      <Back
        title="One item, five looks"
        lede="Pick a piece. FITMIND builds five genuinely different outfits around it."
      />
      <ItemPicker
        value={id}
        onChange={(v) => {
          setId(v);
          setEdits({});
        }}
        filter={(c) => c !== 'accessory'}
      />
      <div className="row between wrap" style={{ marginTop: 14 }}>
        <Chips
          scroll
          small
          options={['everyday', 'work', 'date', 'casual', 'party'] as Occasion[]}
          labels={OCCASION_LABEL}
          value={occasion}
          onChange={(v) => setOccasion(v as Occasion)}
        />
        <button
          className="btn sm ghost"
          onClick={() => {
            setSeed(seed + 1);
            setEdits({});
          }}
        >
          {Icon.refresh} Shuffle
        </button>
      </div>
      {item && (
        <h2 style={{ marginTop: 22 }}>
          {looks.length} ways to wear your {item.name.toLowerCase()}
        </h2>
      )}
      {id && !looks.length && (
        <Empty title="Not enough to work with">Add more pieces that go with this item.</Empty>
      )}
      <div className="grid-3" style={{ marginTop: 16, alignItems: 'start' }}>
        {looks.map((l, i) => (
          <OutfitCard
            key={l.key}
            look={edits[i] ?? l}
            req={req}
            onChange={(o) => setEdits({ ...edits, [i]: o })}
          />
        ))}
      </div>
    </div>
  );
}

export function Remix() {
  const weather = useStore((s) => s.weather);
  const season = useSeason();
  const ctx = useGenContext();
  const w = useWardrobe();
  const [seed, setSeed] = useState(1);
  const forgotten = useMemo(
    () =>
      w.feats
        .filter((f) => ['top', 'bottom', 'outerwear', 'shoes', 'onepiece'].includes(f.slot))
        .sort((a, b) => b.daysSinceWorn - a.daysSinceWorn || a.wears - b.wears)
        .slice(0, 4),
    [w],
  );
  const req: GenerateRequest = {
    occasion: 'everyday',
    moods: ['fashion-forward'],
    weather,
    season,
    rediscover: true,
    seed,
    anchorIds: forgotten[seed % Math.max(1, forgotten.length)] ? [forgotten[seed % forgotten.length].id] : [],
  };
  const looks = useMemo(
    () => generateMany(req, ctx, 3, ['experimental', 'elevated']),
    [seed, ctx, weather, season],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const [edits, setEdits] = useState<Record<number, GeneratedOutfit>>({});
  return (
    <div className="page">
      <Back
        title="Closet remix"
        lede="Pieces you haven’t worn lately, in combinations you probably haven’t considered."
      />
      <div className="label" style={{ marginTop: 20 }}>
        Most forgotten
      </div>
      <div className="row wrap" style={{ marginTop: 10 }}>
        {forgotten.map((f) => (
          <a
            key={f.id}
            href={`#/item/${f.id}`}
            className="stack"
            style={{ width: 90, gap: 4, textDecoration: 'none' }}
          >
            <div className="thumb" style={{ width: 90, height: 104 }}>
              <ItemImage item={f.item} />
            </div>
            <span className="tiny muted">
              {f.daysSinceWorn >= 999 ? 'never worn' : `${f.daysSinceWorn} days ago`}
            </span>
          </a>
        ))}
      </div>
      <button
        className="btn ghost sm"
        style={{ marginTop: 16 }}
        onClick={() => {
          setSeed(seed + 1);
          setEdits({});
        }}
      >
        {Icon.refresh} Remix again
      </button>
      <div className="grid-3" style={{ marginTop: 18, alignItems: 'start' }}>
        {looks.map((l, i) => (
          <OutfitCard
            key={l.key}
            look={edits[i] ?? l}
            req={req}
            onChange={(o) => setEdits({ ...edits, [i]: o })}
          />
        ))}
      </div>
    </div>
  );
}

export function ColourCamera() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [hex, setHex] = useState<string>();
  const [err, setErr] = useState<string>();
  const w = useWardrobe();
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);
  const start = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      setStream(s);
      setErr(undefined);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          void videoRef.current.play();
        }
      });
    } catch {
      setErr('Camera unavailable — you can upload a photo instead.');
    }
  };
  const capture = async () => {
    const v = videoRef.current;
    if (!v) return;
    setHex(await centerColor(v, v.videoWidth, v.videoHeight));
  };
  const matches = hex
    ? w.feats
        .map((f) => ({ f, h: harmony(hex, f.primary) }))
        .filter((x) => x.h.score >= 0.78)
        .sort((a, b) => b.h.score - a.h.score)
        .slice(0, 12)
    : [];
  return (
    <div className="page">
      <Back
        title="Colour match camera"
        lede="Point at a piece — in a shop, a friend’s jacket, a fabric swatch — and see what in your wardrobe goes with it. Analysed on-device; nothing is uploaded."
      />
      <div className="grid-2" style={{ marginTop: 20, alignItems: 'start' }}>
        <div className="stack">
          {stream ? (
            <div className="camera">
              <video ref={videoRef} playsInline muted />
              <div className="reticle" />
            </div>
          ) : (
            <div
              className="card flat"
              style={{ aspectRatio: '3/4', maxHeight: '60dvh', display: 'grid', placeItems: 'center' }}
            >
              <button className="btn" onClick={start}>
                {Icon.camera} Start camera
              </button>
            </div>
          )}
          <div className="row wrap">
            {stream && (
              <button className="btn" onClick={capture}>
                Match this colour
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const b = await createImageBitmap(f);
                setHex(await centerColor(b, b.width, b.height));
              }}
            />
            <button className="btn ghost" onClick={() => fileRef.current?.click()}>
              Upload a photo
            </button>
          </div>
          {err && <div className="notice warn small">{err}</div>}
        </div>
        <div>
          {hex ? (
            <div className="stack">
              <div className="row">
                <Swatch hex={hex} lg />
                <div>
                  <h3>{colorName(hex)}</h3>
                  <div className="small muted">
                    {hex} ·{' '}
                    <a href={`#/palette`} onClick={() => setTimeout(() => go('/palette'), 0)}>
                      open in colour studio
                    </a>
                  </div>
                </div>
              </div>
              <div className="label">Goes with, from your wardrobe</div>
              {matches.length ? (
                <div className="wgrid">
                  {matches.map(({ f, h }) => (
                    <a key={f.id} href={`#/item/${f.id}`} className="tile">
                      <div className="ph">
                        <ItemImage item={f.item} />
                      </div>
                      <div className="meta">
                        <div className="name">{f.item.name}</div>
                        <div className="sub">
                          {HARMONY_LABEL[h.type]} · {Math.round(h.score * 100)}
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="muted">Nothing in your wardrobe pairs strongly with this colour.</p>
              )}
            </div>
          ) : (
            <p className="muted">Centre the colour in the circle and tap “Match this colour”.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function Battle() {
  const saved = useStore((s) => s.outfits);
  const weather = useStore((s) => s.weather);
  const season = useSeason();
  const ctx = useGenContext();
  const [occasion, setOccasion] = useState<Occasion>('date');
  const req: GenerateRequest = { occasion, moods: [], weather, season, seed: 5 };
  const generated = useMemo(
    () => generateMany({ ...req, occasion: 'everyday' }, ctx, 4),
    [ctx, weather, season],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const options: { label: string; outfit: Outfit }[] = [
    ...saved.map((o) => ({ label: o.name, outfit: o as Outfit })),
    ...generated.map((g, i) => ({ label: `Suggestion ${i + 1}`, outfit: g as Outfit })),
  ];
  const [a, setA] = useState(0),
    [b, setB] = useState(1);
  if (options.length < 2)
    return (
      <div className="page">
        <Back title="Outfit battle" />
        <Empty title="Need two outfits">Save a couple of outfits first.</Empty>
      </div>
    );
  const A = options[a],
    B = options[b];
  const ea = scoreOutfit(A.outfit, req, ctx),
    eb = scoreOutfit(B.outfit, req, ctx);
  const winner = ea.score.total === eb.score.total ? null : ea.score.total > eb.score.total ? 'A' : 'B';
  const dims: [keyof typeof ea.score, string][] = [
    ['color', 'colour'],
    ['proportion', 'proportion'],
    ['occasion', 'occasion fit'],
    ['weather', 'weather'],
    ['personal', 'personal style'],
  ];
  const edges = dims
    .map(([k, l]) => ({ l, d: ea.score[k] - eb.score[k] }))
    .filter((x) => Math.abs(x.d) >= 4)
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  const W = winner === 'A' ? ea : eb;
  const swap = (side: 'A' | 'B') => {
    const o = side === 'A' ? A.outfit : B.outfit;
    const s = swapPiece(o, 'shoes', req, ctx);
    if (s) toast(`Tip: ${side}'s strongest shoe swap scores ${s.score.total}`);
  };
  return (
    <div className="page">
      <Back
        title="Outfit battle"
        lede="Two outfits, one occasion. FITMIND scores both on the same criteria and explains the verdict."
      />
      <div style={{ marginTop: 16 }}>
        <Chips
          scroll
          options={['date', 'work', 'party', 'wedding', 'casual', 'university', 'formal'] as Occasion[]}
          labels={OCCASION_LABEL}
          value={occasion}
          onChange={(v) => setOccasion(v as Occasion)}
        />
      </div>
      <div className="grid-2" style={{ marginTop: 18 }}>
        {(
          [
            ['A', a, setA, ea],
            ['B', b, setB, eb],
          ] as const
        ).map(([side, idx, set, e]) => (
          <div
            key={side}
            className="card stack"
            style={{ outline: winner === side ? '2px solid var(--ink)' : 'none' }}
          >
            <div className="row between">
              <select
                className="input"
                value={idx}
                onChange={(ev) => set(Number(ev.target.value))}
                style={{ maxWidth: 240 }}
              >
                {options.map((o, i) => (
                  <option key={i} value={i}>
                    {o.label}
                  </option>
                ))}
              </select>
              <ScoreRing v={e.score.total} />
            </div>
            <OutfitBoard outfit={options[idx].outfit} />
            <ScoreBars score={e.score} />
            <button className="link" onClick={() => swap(side)}>
              Suggest an improvement
            </button>
          </div>
        ))}
      </div>
      <div className="card dark section">
        <div className="eyebrow" style={{ color: '#c9bba8' }}>
          Verdict for {OCCASION_LABEL[occasion].toLowerCase()}
        </div>
        <h2 style={{ marginTop: 6 }}>
          {winner
            ? `Outfit ${winner} wins, ${Math.max(ea.score.total, eb.score.total)} to ${Math.min(ea.score.total, eb.score.total)}`
            : 'A dead heat'}
        </h2>
        {winner && (
          <p className="muted">
            {edges.length
              ? `It’s stronger on ${
                  edges
                    .filter((x) => (winner === 'A' ? x.d > 0 : x.d < 0))
                    .map((x) => x.l)
                    .join(', ') || 'overall balance'
                }.`
              : 'The difference is small — go with how you feel.'}{' '}
            {W.reasons[0]?.text}
          </p>
        )}
        {winner &&
          (winner === 'A' ? eb : ea).reasons
            .filter((r) => r.kind === 'warning')
            .slice(0, 2)
            .map((r, i) => (
              <p key={i} className="small" style={{ color: '#e7c9a5', margin: '4px 0' }}>
                Outfit {winner === 'A' ? 'B' : 'A'}: {r.text}
              </p>
            ))}
      </div>
    </div>
  );
}

export function Challenges() {
  const states = useStore((s) => s.challenges);
  const weather = useStore((s) => s.weather);
  const season = useSeason();
  const ctx = useGenContext();
  const w = useWardrobe();
  const list = challengesFor();
  const done = (c: Challenge) => states.find((s) => s.challengeKey === c.key && s.completedAt);
  const lookFor = (c: Challenge, seed: number): GeneratedOutfit | undefined => {
    const least = w.feats
      .filter((f) => ['top', 'bottom', 'outerwear'].includes(f.slot))
      .sort((a, b) => a.wears - b.wears)[0];
    const patterned = w.feats.find(
      (f) => f.pattern === 'striped' || f.pattern === 'checked' || f.pattern === 'printed',
    );
    const bold = [...w.feats].filter((f) => f.slot !== 'accessory').sort((a, b) => b.lch.C - a.lch.C)[0];
    const anchor =
      c.anchorRule === 'least-worn'
        ? least
        : c.anchorRule === 'pattern'
          ? patterned
          : c.anchorRule === 'colour'
            ? bold
            : undefined;
    const looks = generateMany(
      {
        occasion: 'everyday',
        moods: c.moods ?? [],
        weather,
        season,
        rediscover: c.rediscover,
        anchorIds: anchor ? [anchor.id] : [],
        seed,
      },
      ctx,
      6,
      c.monochrome ? ['elevated', 'safe'] : ['experimental', 'elevated'],
    );
    if (c.monochrome)
      return (
        looks.find(
          (l) => new Set(Object.values(l.items).map((id) => colorFamily(w.byId.get(id!)!.primary))).size <= 2,
        ) ?? looks[0]
      );
    return looks[0];
  };
  const [seeds, setSeeds] = useState<Record<string, number>>({});
  return (
    <div className="page">
      <Back
        title="Style challenges"
        lede="Small prompts that build confidence and get more out of what you own."
      />
      <div className="grid-2" style={{ marginTop: 20, alignItems: 'start' }}>
        {list.map((c) => {
          const look = lookFor(c, seeds[c.key] ?? 1);
          const completed = done(c);
          return (
            <div key={c.key} className="stack">
              <div className={`card ${c.cadence === 'weekly' ? 'dark' : ''}`}>
                <div className="eyebrow" style={c.cadence === 'weekly' ? { color: '#c9bba8' } : {}}>
                  {c.cadence === 'daily' ? 'Today' : 'This week'}
                </div>
                <h2 style={{ marginTop: 6 }}>{c.title}</h2>
                <p className={c.cadence === 'weekly' ? 'muted' : 'muted'}>{c.brief}</p>
                <div className="row wrap">
                  <button
                    className={`btn sm ${c.cadence === 'weekly' ? 'light' : ''}`}
                    disabled={!!completed}
                    onClick={async () => {
                      await saveChallenge({
                        id: uid(),
                        updatedAt: Date.now(),
                        challengeKey: c.key,
                        completedAt: Date.now(),
                        outfit: look,
                      });
                      toast('Challenge complete ✓');
                    }}
                  >
                    {completed ? 'Completed ✓' : 'Mark complete'}
                  </button>
                  <button
                    className={`btn sm ${c.cadence === 'weekly' ? 'light' : 'ghost'}`}
                    onClick={() => setSeeds({ ...seeds, [c.key]: (seeds[c.key] ?? 1) + 1 })}
                  >
                    Another idea
                  </button>
                </div>
              </div>
              {look && (
                <OutfitCard
                  look={look}
                  req={{ occasion: 'everyday', moods: [], weather, season }}
                  showDirection={false}
                />
              )}
            </div>
          );
        })}
      </div>
      <p className="small muted section">
        {states.filter((s) => s.completedAt).length} challenges completed so far.
      </p>
    </div>
  );
}

export function Capsule() {
  const w = useWardrobe();
  const [size, setSize] = useState(12);
  const [season, setSeason] = useState<Season | 'all'>('all');
  const cap = useMemo(() => buildCapsule(w, size, season === 'all' ? undefined : season), [w, size, season]);
  const byId = w.byId;
  return (
    <div className="page">
      <Back
        title="Capsule wardrobe"
        lede="The smallest collection from your own wardrobe that creates the most outfits."
      />
      <div className="row wrap" style={{ marginTop: 18, gap: 16 }}>
        <Seg
          options={['8', '12', '15', '20'] as const}
          value={String(size) as '12'}
          onChange={(v) => setSize(Number(v))}
          labels={{ 8: '8 pieces', 12: '12', 15: '15', 20: '20' }}
        />
        <Seg
          options={['all', ...SEASONS] as const}
          value={season}
          onChange={(v) => setSeason(v as Season | 'all')}
          labels={{ all: 'Any season' }}
        />
      </div>
      <div className="card dark section row between">
        <div>
          <div className="kpi" style={{ color: '#fbf7ef' }}>
            {cap.outfits}
          </div>
          <div className="muted small">outfits from {cap.itemIds.length} pieces</div>
        </div>
        <div className="small muted" style={{ maxWidth: 280, textAlign: 'right' }}>
          Built greedily: each piece added is the one that unlocks the most new combinations with what’s
          already in.
        </div>
      </div>
      {(['top', 'bottom', 'onepiece', 'outerwear', 'shoes', 'accessory'] as const)
        .filter((s) => cap.bySlot[s]?.length)
        .map((s) => (
          <div key={s} className="section">
            <div className="label" style={{ marginBottom: 10 }}>
              {CATEGORY_LABEL[s]}
            </div>
            <div className="wgrid">
              {cap.bySlot[s]!.map((id) => (
                <a key={id} href={`#/item/${id}`} className="tile">
                  <div className="ph">
                    <ItemImage item={byId.get(id)?.item} />
                  </div>
                  <div className="meta">
                    <div className="name">{byId.get(id)?.item.name}</div>
                    <div className="sub">
                      <Swatch hex={byId.get(id)?.primary ?? '#888'} />
                      {colorName(byId.get(id)?.primary ?? '#888')}
                    </div>
                  </div>
                </a>
              ))}
            </div>
          </div>
        ))}
    </div>
  );
}
