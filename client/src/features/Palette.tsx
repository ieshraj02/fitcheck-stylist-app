import { useMemo, useRef, useState } from 'react';
import { useStore, saveProfile } from '../data/store';
import { useWardrobe } from '../data/engine';
import {
  bestNeutralsFor,
  colorName,
  harmony,
  HARMONY_LABEL,
  inkFor,
  lchToHex,
  palettesFor,
  SEASON_PALETTES,
  temperature,
  toLch,
  valueContrast,
  hueDiff,
  type Palette,
} from '../core/color';
import { analyseColor, colorAdvice, COLOR_QUESTIONS } from '../core/personal';
import { centerColor } from '../data/images';
import { CATEGORY_LABEL, type ClothingItem } from '../core/types';
import { StyleTabs } from './Style';
import { ItemImage, Seg, Swatch, toast, useRoute, routeParams } from '../ui/kit';

function copy(hex: string) {
  navigator.clipboard?.writeText(hex).then(
    () => toast(`Copied ${hex}`),
    () => toast(hex),
  );
}

export function PaletteCard({ p }: { p: Pick<Palette, 'name' | 'colors' | 'note'> }) {
  return (
    <div className="card flat">
      <div className="row between" style={{ marginBottom: 10 }}>
        <strong style={{ fontWeight: 500 }}>{p.name}</strong>
      </div>
      <div className="palette">
        {p.colors.map((c, i) => (
          <div
            key={i}
            style={{ background: c, color: inkFor(c) }}
            onClick={() => copy(c)}
            title={`${colorName(c)} — click to copy`}
          >
            {c}
          </div>
        ))}
      </div>
      {p.note && (
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          {p.note}
        </p>
      )}
    </div>
  );
}

function Wheel({ value, onPick }: { value: string; onPick: (hex: string) => void }) {
  const N = 24,
    R = 130,
    r1 = 80,
    r2 = 50;
  const sel = toLch(value);
  const segs = [];
  for (let ring = 0; ring < 2; ring++)
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2 - Math.PI / 2,
        a1 = ((i + 1) / N) * Math.PI * 2 - Math.PI / 2;
      const ro = ring === 0 ? R : r1,
        ri = ring === 0 ? r1 + 3 : r2;
      const h = (i / N) * 360 + 15;
      const hex = lchToHex({ L: ring === 0 ? 0.66 : 0.84, C: ring === 0 ? 0.14 : 0.07, h });
      const p = (rad: number, a: number) => `${150 + rad * Math.cos(a)} ${150 + rad * Math.sin(a)}`;
      segs.push(
        <path
          key={`${ring}-${i}`}
          d={`M${p(ri, a0)} L${p(ro, a0)} A${ro} ${ro} 0 0 1 ${p(ro, a1)} L${p(ri, a1)} A${ri} ${ri} 0 0 0 ${p(ri, a0)} Z`}
          fill={hex}
          stroke="var(--ivory)"
          strokeWidth="1.5"
          style={{ cursor: 'pointer' }}
          onClick={() => onPick(hex)}
        >
          <title>
            {colorName(hex)} {hex}
          </title>
        </path>,
      );
    }
  const markers = [0, 180, 120, 240].map((d, i) => {
    const a = ((sel.h + d - 15) / 360) * Math.PI * 2 - Math.PI / 2;
    return (
      <circle
        key={i}
        cx={150 + (R - 25) * Math.cos(a)}
        cy={150 + (R - 25) * Math.sin(a)}
        r={i === 0 ? 9 : 6}
        fill="none"
        stroke={i === 0 ? '#111' : '#fff'}
        strokeWidth={i === 0 ? 2.5 : 2}
      />
    );
  });
  return (
    <svg viewBox="0 0 300 300" width="300" height="300" role="img" aria-label="Colour wheel — tap a colour">
      {segs}
      {markers}
      <circle cx="150" cy="150" r={r2 - 4} fill={value} stroke="var(--line)" />
      <text x="150" y="155" textAnchor="middle" fontSize="12" fill={inkFor(value)} fontFamily="var(--sans)">
        {value}
      </text>
    </svg>
  );
}

export function PaletteStudio() {
  const route = useRoute();
  const params = routeParams(route, '/palette') ?? {};
  const items = useStore((s) => s.items);
  const item = items.find((i) => i.id === params.item);
  const [base, setBase] = useState<string>(item?.colors[0]?.hex ?? '#6B6B3A');
  const [tab, setTab] = useState<'studio' | 'seasons' | 'personal'>(
    params.tab === 'personal' ? 'personal' : 'studio',
  );
  const pals = useMemo(() => palettesFor(base), [base]);
  const t = temperature(base);

  return (
    <div className="page">
      <div className="eyebrow">Style AI</div>
      <h1 style={{ marginTop: 6 }}>Colour studio</h1>
      <StyleTabs on="palette" />
      <Seg
        options={['studio', 'seasons', 'personal'] as const}
        value={tab}
        onChange={setTab}
        labels={{ studio: 'Palette studio', seasons: 'Seasonal palettes', personal: 'My colour profile' }}
      />

      {tab === 'studio' && (
        <>
          <div className="grid-2" style={{ marginTop: 22, alignItems: 'center' }}>
            <div className="wheel-wrap">
              <Wheel value={base} onPick={setBase} />
            </div>
            <div className="stack">
              <div className="eyebrow">Selected</div>
              <h2>{colorName(base)}</h2>
              <div className="row small muted">
                {base} · {t === 'neutral' ? 'Neutral' : t === 'warm' ? 'Warm' : 'Cool'} ·{' '}
                {toLch(base).L > 0.65 ? 'Light' : toLch(base).L < 0.4 ? 'Dark' : 'Mid'} value
              </div>
              <div className="row wrap">
                <label className="btn ghost sm" style={{ position: 'relative' }}>
                  Pick any colour
                  <input
                    type="color"
                    value={base.toLowerCase()}
                    onChange={(e) => setBase(e.target.value.toUpperCase())}
                    style={{ position: 'absolute', opacity: 0, inset: 0, cursor: 'pointer' }}
                  />
                </label>
                {items.length > 0 && (
                  <select
                    className="input"
                    style={{ width: 'auto', padding: '7px 12px', fontSize: 13 }}
                    value={item?.id ?? ''}
                    onChange={(e) => {
                      const it = items.find((i) => i.id === e.target.value);
                      if (it) {
                        setBase(it.colors[0].hex);
                        location.hash = `/palette?item=${it.id}`;
                      }
                    }}
                    aria-label="Choose a wardrobe item"
                  >
                    <option value="">From your wardrobe…</option>
                    {items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>
          {item && <ItemMatches item={item} base={base} />}
          <div className="grid-2 section">
            {pals.map((p) => (
              <PaletteCard key={p.kind} p={p} />
            ))}
          </div>
          <WarmCool base={base} />
          <Contrast base={base} />
        </>
      )}
      {tab === 'seasons' && (
        <div className="grid-2" style={{ marginTop: 22 }}>
          {SEASON_PALETTES.map((s) => (
            <div key={s.season} className="card flat stack">
              <h3>{s.title}</h3>
              <p className="small muted" style={{ margin: 0 }}>
                {s.description}
              </p>
              <PaletteCard p={{ name: 'Best colours', colors: s.best, note: '' }} />
              <PaletteCard p={{ name: 'Neutral foundation', colors: s.neutrals, note: '' }} />
              <div className="row small">
                <span className="muted">Harder:</span>
                {s.avoid.map((a) => (
                  <Swatch key={a} hex={a} title={colorName(a)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {tab === 'personal' && <PersonalColour />}
    </div>
  );
}

function ItemMatches({ item, base }: { item: ClothingItem; base: string }) {
  const w = useWardrobe();
  const ranked = w.feats
    .filter((f) => f.id !== item.id && f.slot !== item.category)
    .map((f) => ({ f, h: harmony(base, f.primary) }))
    .sort((a, b) => b.h.score - a.h.score);
  const best = ranked.slice(0, 8),
    worst = ranked.filter((r) => r.h.score < 0.62).slice(-4);
  // Difficult hues: the 60–95° "clash" zone either side
  const c = toLch(base);
  const difficult = [75, -75].map((d) => lchToHex({ L: 0.6, C: 0.13, h: (c.h + d + 360) % 360 }));
  return (
    <div className="section card">
      <div className="row" style={{ gap: 14 }}>
        <div className="thumb">
          <ItemImage item={item} />
        </div>
        <div>
          <div className="eyebrow">Best combinations for</div>
          <h3>{item.name}</h3>
        </div>
      </div>
      <div className="label" style={{ margin: '16px 0 8px' }}>
        From your wardrobe
      </div>
      <div className="row wrap">
        {best.map(({ f, h }) => (
          <a
            key={f.id}
            href={`#/item/${f.id}`}
            className="stack"
            style={{ width: 86, gap: 4, textDecoration: 'none' }}
          >
            <div className="thumb" style={{ width: 86, height: 100 }}>
              <ItemImage item={f.item} />
            </div>
            <span className="tiny">
              {HARMONY_LABEL[h.type]} · {Math.round(h.score * 100)}
            </span>
          </a>
        ))}
      </div>
      <div className="grid-2" style={{ marginTop: 16 }}>
        <div>
          <div className="label" style={{ marginBottom: 8 }}>
            Recommended neutral foundations
          </div>
          <div className="row">
            {bestNeutralsFor(base)
              .slice(0, 5)
              .map((n) => (
                <Swatch key={n} hex={n} lg title={colorName(n)} />
              ))}
          </div>
        </div>
        <div>
          <div className="label" style={{ marginBottom: 8 }}>
            Difficult to combine
          </div>
          <div className="row">
            {difficult.map((n) => (
              <Swatch key={n} hex={n} lg title={colorName(n)} />
            ))}
            {worst.map(({ f }) => (
              <Swatch key={f.id} hex={f.primary} lg title={f.item.name} />
            ))}
          </div>
        </div>
      </div>
      {worst.length > 0 && (
        <p className="small muted" style={{ marginBottom: 0 }}>
          Trickier with: {worst.map((x) => x.f.item.name).join(', ')}.
        </p>
      )}
    </div>
  );
}

function WarmCool({ base }: { base: string }) {
  const warm = ['#B5522B', '#C9A227', '#C19A6B', '#9C4532', '#6B6B3A', '#E57A2E'];
  const cool = ['#1F2A44', '#2A52BE', '#2A7B7B', '#5E3A7E', '#6B7178', '#9EC5E8'];
  const t = temperature(base);
  return (
    <div className="section card flat">
      <h3>Warm vs cool</h3>
      <p className="small muted">
        Warm colours lean yellow-red and advance; cool colours lean blue and recede. {colorName(base)} reads{' '}
        <strong>{t}</strong>
        {t === 'neutral'
          ? ' — it bridges both families.'
          : `, so it pairs most easily with other ${t} colours or neutrals.`}
      </p>
      <div className="grid-2">
        <div>
          <div className="label" style={{ marginBottom: 6 }}>
            Warm
          </div>
          <div className="palette" style={{ height: 56 }}>
            {warm.map((c) => (
              <div key={c} style={{ background: c }} title={colorName(c)} />
            ))}
          </div>
        </div>
        <div>
          <div className="label" style={{ marginBottom: 6 }}>
            Cool
          </div>
          <div className="palette" style={{ height: 56 }}>
            {cool.map((c) => (
              <div key={c} style={{ background: c }} title={colorName(c)} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Contrast({ base }: { base: string }) {
  const c = toLch(base);
  const steps = [0.18, 0.32, 0.48, 0.64, 0.8, 0.94].map((L) =>
    lchToHex({ L, C: Math.min(0.03, c.C), h: c.h }),
  );
  return (
    <div className="section card flat">
      <h3>Light vs dark contrast</h3>
      <p className="small muted">
        High value contrast is crisp and graphic; low contrast is soft and elongating. Tap a pairing below.
      </p>
      <div className="row wrap" style={{ gap: 10 }}>
        {steps.map((s) => {
          const v = valueContrast(base, s);
          return (
            <div key={s} style={{ width: 92 }} onClick={() => copy(s)}>
              <div style={{ height: 46, background: base, borderRadius: '10px 10px 0 0' }} />
              <div
                style={{
                  height: 46,
                  background: s,
                  borderRadius: '0 0 10px 10px',
                  border: '1px solid var(--line)',
                }}
              />
              <div className="tiny" style={{ marginTop: 4 }}>
                {v > 0.4 ? 'High' : v > 0.18 ? 'Medium' : 'Low'} · {Math.round(v * 100)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PersonalColour() {
  const profile = useStore((s) => s.profile);
  const [answers, setAnswers] = useState<Record<string, string>>(profile.colorProfile?.answers ?? {});
  const [skin, setSkin] = useState<string | undefined>(profile.colorProfile?.skinHex);
  const fileRef = useRef<HTMLInputElement>(null);
  const cp = profile.colorProfile;
  const advice = cp ? colorAdvice(cp) : null;
  const w = useWardrobe();

  const onSelfie = async (f: File) => {
    const bmp = await createImageBitmap(f);
    setSkin(await centerColor(bmp, bmp.width, bmp.height));
    toast('Skin tone sampled on-device — the photo is not stored');
  };
  const analyse = async () => {
    const res = analyseColor(answers, skin);
    await saveProfile({ ...profile, colorProfile: res });
    toast('Colour profile saved');
  };
  const inPalette = advice
    ? w.feats.filter((f) =>
        [...advice.best, ...advice.neutrals].some(
          (c) =>
            harmony(c, f.primary).type !== 'clash' &&
            hueDiff(toLch(c).h, f.lch.h) < 25 &&
            Math.abs(toLch(c).L - f.lch.L) < 0.2,
        ),
      )
    : [];

  return (
    <div className="grid-2" style={{ marginTop: 22, alignItems: 'start' }}>
      <div className="card flat stack" style={{ gap: 16 }}>
        <h3>Questionnaire</h3>
        {COLOR_QUESTIONS.map((q) => (
          <div key={q.key}>
            <div className="small" style={{ marginBottom: 6 }}>
              {q.q}
            </div>
            <div className="chips">
              {q.options.map((o) => (
                <button
                  key={o.value}
                  className={`chip sm ${answers[q.key] === o.value ? 'on' : ''}`}
                  onClick={() => setAnswers({ ...answers, [q.key]: o.value })}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        <div>
          <div className="small" style={{ marginBottom: 6 }}>
            Optional: a selfie in daylight, face centred. Analysed on this device and discarded.
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="user"
            hidden
            onChange={(e) => e.target.files?.[0] && onSelfie(e.target.files[0])}
          />
          <div className="row">
            <button className="btn ghost sm" onClick={() => fileRef.current?.click()}>
              Add selfie
            </button>
            {skin && (
              <>
                <Swatch hex={skin} lg />
                <span className="small muted">Sampled tone</span>
                <button className="link" onClick={() => setSkin(undefined)}>
                  remove
                </button>
              </>
            )}
          </div>
        </div>
        <button className="btn" disabled={Object.keys(answers).length < 4} onClick={analyse}>
          Analyse my colours
        </button>
        <span className="tiny muted">Answer at least four questions.</span>
      </div>
      {advice && cp ? (
        <div className="stack">
          <div className="card dark">
            <div className="eyebrow" style={{ color: '#c9bba8' }}>
              Your colour season
            </div>
            <h2 style={{ marginTop: 6, textTransform: 'capitalize' }}>{advice.palette.title}</h2>
            <p className="muted small">
              {advice.palette.description} Undertone: {cp.undertone}. Contrast: {cp.contrast}.
            </p>
          </div>
          <PaletteCard
            p={{
              name: 'Your best clothing colours',
              colors: advice.best,
              note: 'Wear these near your face.',
            }}
          />
          <PaletteCard
            p={{
              name: 'Colours that create contrast',
              colors: advice.contrast,
              note: `Matched to your ${cp.contrast} natural contrast.`,
            }}
          />
          <div className="card flat">
            <strong style={{ fontWeight: 500 }}>Colours that complement each other</strong>
            <div className="stack" style={{ marginTop: 10 }}>
              {advice.complements.map(([a, b], i) => (
                <div key={i} className="row">
                  <Swatch hex={a} lg />
                  <Swatch hex={b} lg />
                  <span className="small">
                    {colorName(a)} + {colorName(b).toLowerCase()}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <PaletteCard p={{ name: 'Recommended neutral foundations', colors: advice.neutrals, note: '' }} />
          <PaletteCard
            p={{
              name: 'Harder to wear',
              colors: advice.difficult,
              note: 'Keep these away from your face — trousers, shoes or accessories instead.',
            }}
          />
          {inPalette.length > 0 && (
            <div className="card flat">
              <strong style={{ fontWeight: 500 }}>Already in your wardrobe</strong>
              <div className="row wrap" style={{ marginTop: 10 }}>
                {inPalette.slice(0, 10).map((f) => (
                  <a
                    key={f.id}
                    href={`#/item/${f.id}`}
                    className="thumb sm"
                    title={`${f.item.name} · ${CATEGORY_LABEL[f.item.category]}`}
                  >
                    <ItemImage item={f.item} />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="card flat">
          <p className="muted" style={{ margin: 0 }}>
            Complete the questionnaire to see your best colours, contrast colours, harmonious pairs,
            hard-to-wear colours and recommended neutrals.
          </p>
        </div>
      )}
    </div>
  );
}
