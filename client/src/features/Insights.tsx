import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { useOutfitIndex, useWardrobe } from '../data/engine';
import {
  commonColorCombos,
  essentials,
  gapAnalysis,
  outfitDNA,
  untriedPairings,
  usage,
  versatilityScore,
} from '../core/engine/insights';
import { FAMILY_HEX } from '../core/color';
import { AESTHETIC_LABEL, type Aesthetic } from '../core/types';
import { OutfitBoard } from '../ui/Outfit';
import { Empty, ItemImage, Seg, Swatch, go, money } from '../ui/kit';

// Validated categorical palette (light surface #FFFDF8): blue, rust, teal, ochre.
const SERIES = ['#2F64A8', '#C0622B', '#00957A', '#B78A12'];

function HBars({
  rows,
  unit = '%',
}: {
  rows: { label: string; value: number; swatch?: string }[];
  unit?: string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 0.0001);
  return (
    <div className="stack" style={{ gap: 8 }}>
      {rows.map((r) => (
        <div key={r.label} title={`${r.label}: ${unit === '%' ? Math.round(r.value * 100) + '%' : r.value}`}>
          <div className="row between small" style={{ marginBottom: 3 }}>
            <span className="row" style={{ gap: 6, textTransform: 'capitalize' }}>
              {r.swatch && <Swatch hex={r.swatch} />}
              {r.label}
            </span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
              {unit === '%' ? `${Math.round(r.value * 100)}%` : r.value}
            </span>
          </div>
          <div className="bar" style={{ height: 6 }}>
            <i style={{ width: `${(r.value / max) * 100}%`, background: 'var(--taupe-deep)' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Insights() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  const [tab, setTab] = useState<'intelligence' | 'dna' | 'evolution'>('intelligence');
  if (!items.length)
    return (
      <div className="page">
        <Empty title="No wardrobe yet">Add pieces to see insights.</Empty>
      </div>
    );
  return (
    <div className="page">
      <button className="link" onClick={() => go('/tools')}>
        ← Creative tools
      </button>
      <div className="eyebrow" style={{ marginTop: 14 }}>
        Wardrobe intelligence
      </div>
      <h1 style={{ marginTop: 6 }}>How your wardrobe works</h1>
      <div style={{ marginTop: 18 }}>
        <Seg
          options={['intelligence', 'dna', 'evolution'] as const}
          value={tab}
          onChange={setTab}
          labels={{ intelligence: 'Intelligence', dna: 'Outfit DNA', evolution: 'Style evolution' }}
        />
      </div>
      {tab === 'intelligence' && <Intelligence />}
      {tab === 'dna' && <DNAView />}
      {tab === 'evolution' && <Evolution />}
      <p className="tiny muted section">
        Based on {items.length} pieces and {wears.length} logged wears. Computed on this device.
      </p>
    </div>
  );
}

function Intelligence() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  const profile = useStore((s) => s.profile);
  const w = useWardrobe();
  const { index } = useOutfitIndex();
  const u = useMemo(() => usage(items, wears), [items, wears]);
  const vs = useMemo(() => versatilityScore(w, index), [w, index]);
  const most = [...u].sort((a, b) => b.wears - a.wears).slice(0, 5);
  const least = [...u].sort((a, b) => a.wears - b.wears || a.item.createdAt - b.item.createdAt).slice(0, 5);
  const cpw = u.filter((r) => r.costPerWear !== undefined).sort((a, b) => a.costPerWear! - b.costPerWear!);
  const versatile = [...w.feats]
    .sort((a, b) => (index.perItem[b.id] ?? 0) - (index.perItem[a.id] ?? 0))
    .slice(0, 6);
  const combos = commonColorCombos(items, wears);
  const ess = essentials(w, profile);
  const untried = untriedPairings(index, wears, 3);

  const Row = ({ r, right }: { r: (typeof u)[number]; right: string }) => (
    <a href={`#/item/${r.item.id}`} className="list-row" style={{ textDecoration: 'none' }}>
      <div className="thumb sm">
        <ItemImage item={r.item} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="small" style={{ fontWeight: 500 }}>
          {r.item.name}
        </div>
        <div className="tiny muted">{r.lastWorn ? `Last worn ${r.lastWorn}` : 'Never worn'}</div>
      </div>
      <div className="small" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {right}
      </div>
    </a>
  );

  return (
    <div className="stack section" style={{ gap: 18 }}>
      <div className="card dark">
        <div className="row between wrap" style={{ gap: 18 }}>
          <div>
            <div className="eyebrow" style={{ color: '#c9bba8' }}>
              Versatility score
            </div>
            <div className="kpi" style={{ color: '#fbf7ef', fontSize: 64 }}>
              {vs.score}
              <span style={{ fontSize: 22 }}>/100</span>
            </div>
            <div className="muted small">
              {index.count}
              {index.sampled ? '+' : ''} outfits from your core pieces
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            {vs.parts.map((p) => (
              <div key={p.label} style={{ marginBottom: 8 }}>
                <div className="row between small">
                  <span className="muted">{p.label}</span>
                  <span>{p.value}</span>
                </div>
                <div className="bar" style={{ background: '#3a3835' }}>
                  <i style={{ width: `${p.value}%`, background: '#d9cdbb' }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="grid-2">
        <div className="card flat">
          <h3>Most worn</h3>
          {most.map((r) => (
            <Row key={r.item.id} r={r} right={`${r.wears}×`} />
          ))}
        </div>
        <div className="card flat">
          <h3>Least worn</h3>
          {least.map((r) => (
            <Row key={r.item.id} r={r} right={`${r.wears}×`} />
          ))}
          <button className="link" style={{ marginTop: 8 }} onClick={() => go('/creative/remix')}>
            Remix these →
          </button>
        </div>
        <div className="card flat">
          <h3>Cost per wear</h3>
          {cpw.length ? (
            <>
              {cpw.slice(0, 3).map((r) => (
                <Row key={r.item.id} r={r} right={money(r.costPerWear)} />
              ))}
              <div className="tiny muted" style={{ margin: '10px 0 4px' }}>
                Highest — wear these more
              </div>
              {cpw
                .slice(-2)
                .reverse()
                .map((r) => (
                  <Row key={r.item.id} r={r} right={money(r.costPerWear)} />
                ))}
            </>
          ) : (
            <p className="small muted">Add purchase prices to items to see cost per wear.</p>
          )}
        </div>
        <div className="card flat">
          <h3>Most versatile pieces</h3>
          <p className="tiny muted" style={{ margin: '0 0 6px' }}>
            The pieces that create the most outfits.
          </p>
          {versatile.map((f) => (
            <a key={f.id} href={`#/item/${f.id}`} className="list-row" style={{ textDecoration: 'none' }}>
              <div className="thumb sm">
                <ItemImage item={f.item} />
              </div>
              <div className="small" style={{ flex: 1 }}>
                {f.item.name}
              </div>
              <div className="small">{index.perItem[f.id] ?? 0} outfits</div>
            </a>
          ))}
        </div>
        <div className="card flat">
          <h3>Your colour combinations</h3>
          {combos.length ? (
            combos.map((c) => (
              <div key={c.a + c.b} className="list-row">
                <Swatch hex={FAMILY_HEX[c.a]} lg />
                <Swatch hex={FAMILY_HEX[c.b]} lg />
                <span className="small" style={{ flex: 1, textTransform: 'capitalize' }}>
                  {c.a} + {c.b}
                </span>
                <span className="small">{c.count}×</span>
              </div>
            ))
          ) : (
            <p className="small muted">Log what you wear to see patterns.</p>
          )}
        </div>
        <div className="card flat">
          <h3>Wardrobe essentials</h3>
          {ess.map((e) => (
            <div key={e.key} className="list-row">
              <span style={{ width: 20, color: e.owned ? 'var(--ok)' : 'var(--grey)' }}>
                {e.owned ? '✓' : '○'}
              </span>
              <span className="small" style={{ flex: 1, color: e.owned ? undefined : 'var(--muted)' }}>
                {e.label}
              </span>
              {!e.owned && <span className="tiny muted">missing</span>}
            </div>
          ))}
          <button className="link" style={{ marginTop: 8 }} onClick={() => go('/shopping')}>
            What to buy first →
          </button>
        </div>
      </div>
      {untried.length > 0 && (
        <div>
          <h3>Combinations you haven’t considered</h3>
          <p className="small muted" style={{ margin: '4px 0 12px' }}>
            High-scoring pairings from your wardrobe that you’ve never worn together.
          </p>
          <div className="grid-3">
            {untried.map((t, i) => (
              <div key={i} className="card flat">
                <OutfitBoard compact outfit={{ items: t.items }} />
                <div className="tiny muted" style={{ marginTop: 6 }}>
                  Score {t.score}/100
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DNAView() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  const dna = useMemo(() => outfitDNA(items, wears), [items, wears]);
  const lean = dna.formality < 2.3 ? 'relaxed' : dna.formality < 3.1 ? 'smart-casual' : 'tailored';
  const top = dna.colors.slice(0, 3).map((c) => c.family);
  return (
    <div className="stack section" style={{ gap: 18 }}>
      <div className="card">
        <div className="eyebrow">Your wardrobe’s colour signature</div>
        <h2 style={{ margin: '6px 0 14px', textTransform: 'capitalize' }}>{top.join(', ')}</h2>
        {/* Segmented bar: the segment colours ARE the data (garment colour families). */}
        <div
          className="row"
          style={{ gap: 2, height: 54, borderRadius: 12, overflow: 'hidden' }}
          role="img"
          aria-label={`Colour share: ${dna.colors.map((c) => `${c.family} ${Math.round(c.share * 100)}%`).join(', ')}`}
        >
          {dna.colors.map((c) => (
            <div
              key={c.family}
              title={`${c.family} · ${Math.round(c.share * 100)}%`}
              style={{ flex: c.share, background: c.hex, height: '100%', borderRadius: 4 }}
            />
          ))}
        </div>
        <div className="row wrap" style={{ marginTop: 12, gap: 14 }}>
          {dna.colors.map((c) => (
            <span key={c.family} className="row small" style={{ gap: 6, textTransform: 'capitalize' }}>
              <Swatch hex={c.hex} />
              {c.family} <span className="muted">{Math.round(c.share * 100)}%</span>
            </span>
          ))}
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Weighted by how often you wear each piece.
        </p>
      </div>
      <div className="grid-3">
        <div className="card flat">
          <h3>Silhouettes</h3>
          <div style={{ marginTop: 12 }}>
            <HBars rows={dna.fits.map((f) => ({ label: f.fit, value: f.share }))} />
          </div>
        </div>
        <div className="card flat">
          <h3>Aesthetics</h3>
          <div style={{ marginTop: 12 }}>
            <HBars
              rows={dna.aesthetics.map((a) => ({ label: AESTHETIC_LABEL[a.aesthetic], value: a.share }))}
            />
          </div>
        </div>
        <div className="card flat stack">
          <h3>Character</h3>
          <div>
            <div className="kpi">{dna.formality.toFixed(1)}</div>
            <div className="kpi-label">Average formality (1–5) · leans {lean}</div>
          </div>
          <HBars
            rows={[
              { label: 'Warm', value: dna.warmCool.warm },
              { label: 'Cool', value: dna.warmCool.cool },
              { label: 'Achromatic', value: dna.warmCool.neutral },
            ]}
          />
          <HBars
            rows={[
              { label: 'Light', value: dna.lightDark.light },
              { label: 'Mid', value: dna.lightDark.mid },
              { label: 'Dark', value: dna.lightDark.dark },
            ]}
          />
          <div className="small muted">{Math.round(dna.patternShare * 100)}% patterned</div>
        </div>
      </div>
    </div>
  );
}

function Evolution() {
  const history = useStore((s) => s.profile.history);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  if (history.length < 2)
    return (
      <div className="card flat section">
        <h3>Style evolution</h3>
        <p className="muted small">
          Your style profile learns every time you like, save or wear an outfit. Weekly snapshots appear here
          once there are at least two weeks of activity ({history.length} so far).
        </p>
      </div>
    );
  const totals = new Map<Aesthetic, number>();
  history.forEach((h) =>
    Object.entries(h.weights).forEach(([k, v]) =>
      totals.set(k as Aesthetic, (totals.get(k as Aesthetic) ?? 0) + (v ?? 0)),
    ),
  );
  const keys = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k]) => k);
  const W = 640,
    H = 240,
    P = { l: 36, r: 110, t: 14, b: 28 };
  const max = Math.max(0.1, ...history.flatMap((h) => keys.map((k) => h.weights[k] ?? 0)));
  const x = (i: number) => P.l + (i / (history.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  return (
    <div className="card section">
      <div className="row between">
        <h3>Aesthetic weight over time</h3>
        <button className="link" onClick={() => setTable(!table)}>
          {table ? 'Chart view' : 'Table view'}
        </button>
      </div>
      <div className="row wrap" style={{ gap: 14, margin: '10px 0' }}>
        {keys.map((k, i) => (
          <span key={k} className="row small" style={{ gap: 6 }}>
            <span style={{ width: 14, height: 2, background: SERIES[i], display: 'inline-block' }} />
            {AESTHETIC_LABEL[k]}
          </span>
        ))}
      </div>
      {table ? (
        <div style={{ overflowX: 'auto' }}>
          <table className="small" style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 6 }}>Week</th>
                {keys.map((k) => (
                  <th key={k} style={{ textAlign: 'right', padding: 6 }}>
                    {AESTHETIC_LABEL[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.week} style={{ borderTop: '1px solid var(--line)' }}>
                  <td style={{ padding: 6 }}>{h.week}</td>
                  {keys.map((k) => (
                    <td key={k} style={{ textAlign: 'right', padding: 6 }}>
                      {(h.weights[k] ?? 0).toFixed(2)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          role="img"
          aria-label="Line chart of aesthetic weights by week"
          onMouseLeave={() => setHover(null)}
        >
          {[0, 0.5, 1].map((f) => (
            <line
              key={f}
              x1={P.l}
              x2={W - P.r}
              y1={y(max * f)}
              y2={y(max * f)}
              stroke="var(--line)"
              strokeWidth="1"
            />
          ))}
          {history.map(
            (h, i) =>
              (i === 0 || i === history.length - 1 || history.length < 7) && (
                <text key={h.week} x={x(i)} y={H - 8} fontSize="10" textAnchor="middle" fill="var(--muted)">
                  {h.week.slice(5)}
                </text>
              ),
          )}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="var(--grey)" />}
          {keys.map((k, si) => {
            const pts = history.map((h, i) => [x(i), y(h.weights[k] ?? 0)] as const);
            const last = pts[pts.length - 1];
            return (
              <g key={k}>
                <path
                  d={pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ')}
                  fill="none"
                  stroke={SERIES[si]}
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                {hover !== null && (
                  <circle
                    cx={pts[hover][0]}
                    cy={pts[hover][1]}
                    r="4.5"
                    fill={SERIES[si]}
                    stroke="var(--card)"
                    strokeWidth="2"
                  />
                )}
                <text x={last[0] + 8} y={last[1] + 4} fontSize="11" fill="var(--charcoal)">
                  {AESTHETIC_LABEL[k]}
                </text>
              </g>
            );
          })}
          {history.map((_, i) => (
            <rect
              key={i}
              x={x(i) - (W - P.l - P.r) / (history.length - 1) / 2}
              y={P.t}
              width={(W - P.l - P.r) / (history.length - 1)}
              height={H - P.t - P.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onTouchStart={() => setHover(i)}
            />
          ))}
        </svg>
      )}
      {hover !== null && !table && (
        <div className="small" style={{ marginTop: 6 }}>
          <strong>Week of {history[hover].week}</strong> ·{' '}
          {keys
            .map((k) => `${AESTHETIC_LABEL[k]} ${(history[hover].weights[k] ?? 0).toFixed(2)}`)
            .join(' · ')}
        </div>
      )}
      <p className="small muted">
        Experimentation level now: {Math.round(history[history.length - 1].experimentation * 100)}% (started
        at {Math.round(history[0].experimentation * 100)}%).
      </p>
    </div>
  );
}

export function Shopping() {
  const w = useWardrobe();
  const profile = useStore((s) => s.profile);
  const gaps = useMemo(() => gapAnalysis(w, profile, 6), [w, profile]);
  const [first, ...rest] = gaps;
  return (
    <div className="page">
      <button className="link" onClick={() => go('/tools')}>
        ← Creative tools
      </button>
      <div className="eyebrow" style={{ marginTop: 14 }}>
        Smart shopping
      </div>
      <h1 style={{ marginTop: 6 }}>Buy less, wear more</h1>
      <p className="lede">
        Instead of random purchases, FITMIND simulates adding each wardrobe staple and counts the new outfits
        it would create with what you already own.
      </p>
      {!first ? (
        <Empty title="No clear gaps">Your wardrobe already covers the staples we test for.</Empty>
      ) : (
        <>
          <div className="card dark section">
            <div className="eyebrow" style={{ color: '#c9bba8' }}>
              Highest-impact purchase
            </div>
            <div className="row" style={{ gap: 18, marginTop: 10, alignItems: 'flex-start' }}>
              <div
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 16,
                  background: first.archetype.hex,
                  flex: 'none',
                  border: '1px solid #3a3835',
                }}
              />
              <div>
                <h2>{first.archetype.name}</h2>
                <p style={{ color: '#efe9df', margin: '8px 0' }}>
                  Adding {first.archetype.name.toLowerCase()} could create{' '}
                  <strong>{first.unlocks} additional outfit combinations</strong> with your existing wardrobe.
                </p>
                <p className="muted small" style={{ margin: 0 }}>
                  {first.reason} Typical {profile.budget} budget: {money(first.priceRange[0])}–
                  {money(first.priceRange[1])}.
                </p>
              </div>
            </div>
          </div>
          <h3 className="section">Next best</h3>
          <div className="grid-2" style={{ marginTop: 12 }}>
            {rest.map((g) => (
              <div
                key={g.archetype.key}
                className="card flat row"
                style={{ alignItems: 'flex-start', gap: 14 }}
              >
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    background: g.archetype.hex,
                    flex: 'none',
                    border: '1px solid var(--line)',
                  }}
                />
                <div style={{ flex: 1 }}>
                  <div className="row between">
                    <strong style={{ fontWeight: 500 }}>{g.archetype.name}</strong>
                    <span className="small">+{g.unlocks} outfits</span>
                  </div>
                  <div className="small muted">{g.reason}</div>
                  <div className="tiny muted" style={{ marginTop: 4 }}>
                    {money(g.priceRange[0])}–{money(g.priceRange[1])}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <p className="tiny muted section">
            Budget set to “{profile.budget}” in your style profile. FITMIND shows what to look for — it
            doesn’t link to shops or earn commission. All other features recommend only clothes you own.
          </p>
        </>
      )}
    </div>
  );
}
