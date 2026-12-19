import { useState } from 'react';
import { useStore, saveProfile } from '../data/store';
import { seedWeights } from '../core/personal';
import { colorName, NAMED_COLORS, SEASON_PALETTES } from '../core/color';
import {
  AESTHETIC_LABEL,
  MOOD_LABEL,
  OCCASION_LABEL,
  type Aesthetic,
  type Fit,
  type Mood,
  type Occasion,
  type StyleProfile,
} from '../core/types';
import { Chips, PageHead, Swatch, go, toast, Icon } from '../ui/kit';

const AESTHETICS: Aesthetic[] = [
  'old-money',
  'quiet-luxury',
  'minimalist',
  'streetwear',
  'smart-casual',
  'clean-fit',
  'korean',
  'dark-academia',
  'classic-menswear',
  'sporty',
  'contemporary-luxury',
];
const AESTHETIC_HINT: Partial<Record<Aesthetic, string>> = {
  'old-money': 'Polos, knitwear, loafers, tailored chinos',
  'quiet-luxury': 'Unbranded, tonal, exceptional fabrics',
  minimalist: 'Clean lines, few colours, no logos',
  streetwear: 'Graphic, oversized, sneakers',
  'smart-casual': 'Blazers with denim, polished but easy',
  'clean-fit': 'Neat basics, crisp sneakers',
  korean: 'Layered, relaxed tailoring, soft palettes',
  'dark-academia': 'Tweed, turtlenecks, browns and greens',
  'classic-menswear': 'Tailoring, leather shoes, timeless rules',
  sporty: 'Athletic, technical, comfortable',
  'contemporary-luxury': 'Modern designer cuts, sharp silhouettes',
};
const PICK_COLORS = NAMED_COLORS.filter(([n]) =>
  [
    'Black',
    'Charcoal',
    'Grey',
    'White',
    'Cream',
    'Beige',
    'Camel',
    'Brown',
    'Olive',
    'Sage',
    'Forest green',
    'Navy',
    'Mid denim',
    'Sky blue',
    'Cobalt',
    'Teal',
    'Burgundy',
    'Red',
    'Rust',
    'Mustard',
    'Blush',
    'Pink',
    'Lavender',
    'Purple',
  ].includes(n),
);

export function Profile() {
  const p = useStore((s) => s.profile);
  const items = useStore((s) => s.items);
  const outfits = useStore((s) => s.outfits);
  const account = useStore((s) => s.account);
  const season = p.colorProfile && SEASON_PALETTES.find((s) => s.season === p.colorProfile!.season);
  const weights = Object.entries(p.aestheticWeights)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .slice(0, 5);
  const maxW = Math.max(0.01, ...weights.map(([, v]) => v ?? 0));
  return (
    <div className="page">
      <PageHead
        eyebrow="Profile"
        title={p.name || 'Your style'}
        right={
          <button className="icon-btn" aria-label="Settings" onClick={() => go('/settings')}>
            {Icon.settings}
          </button>
        }
      />
      {!p.onboarded && (
        <div className="card dark section">
          <h3>Teach FITMIND your taste</h3>
          <p className="muted small">
            Two minutes. Your answers shape every recommendation and keep improving as you use the app.
          </p>
          <button className="btn light" onClick={() => go('/profile/onboarding')}>
            Start style profile
          </button>
        </div>
      )}
      <div className="grid-2 section">
        <div className="card flat">
          <div className="row between">
            <h3>Style identity</h3>
            <button className="link" onClick={() => go('/profile/onboarding')}>
              Edit
            </button>
          </div>
          {weights.length ? (
            <div className="stack" style={{ marginTop: 12, gap: 8 }}>
              {weights.map(([k, v]) => (
                <div key={k}>
                  <div className="row between small">
                    <span>{AESTHETIC_LABEL[k as Aesthetic]}</span>
                    <span className="muted">{Math.round(((v ?? 0) / maxW) * 100)}</span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${((v ?? 0) / maxW) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="small muted">Not set yet.</p>
          )}
          <p className="tiny muted" style={{ marginBottom: 0 }}>
            Learned from {p.feedback.liked} likes, {p.feedback.saved} saves and {p.feedback.worn} wears.
          </p>
        </div>
        <div className="card flat">
          <div className="row between">
            <h3>Colour profile</h3>
            <button className="link" onClick={() => go('/palette?tab=personal')}>
              {season ? 'Edit' : 'Create'}
            </button>
          </div>
          {season ? (
            <>
              <p className="small" style={{ margin: '8px 0' }}>
                {season.title}
              </p>
              <div className="row">
                {season.best.slice(0, 7).map((c) => (
                  <Swatch key={c} hex={c} lg title={colorName(c)} />
                ))}
              </div>
            </>
          ) : (
            <p className="small muted">
              Find your most flattering colours with a short questionnaire and an optional selfie.
            </p>
          )}
          {p.favoriteColors.length > 0 && (
            <>
              <div className="label" style={{ margin: '14px 0 6px' }}>
                Favourite colours
              </div>
              <div className="row">
                {p.favoriteColors.map((c) => (
                  <Swatch key={c} hex={c} lg title={colorName(c)} />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="grid-3 section">
        <a href="#/outfits" className="card flat tool-card">
          <div className="kpi">{outfits.length}</div>
          <span className="small muted">Saved outfits →</span>
        </a>
        <a href="#/insights" className="card flat tool-card">
          <div className="kpi">{items.length}</div>
          <span className="small muted">Pieces · Outfit DNA & evolution →</span>
        </a>
        <a href="#/settings/ai" className="card flat tool-card">
          <h3>AI & Intelligence</h3>
          <span className="small muted">Local engine · optional Gemini →</span>
        </a>
      </div>
      <div className="card flat section row between">
        <div>
          <div className="small" style={{ fontWeight: 500 }}>
            {account.email ? `Signed in as ${account.email}` : 'Using FITMIND on this device only'}
          </div>
          <div className="tiny muted">
            {account.email
              ? account.lastSync
                ? `Last synced ${new Date(account.lastSync).toLocaleString()}`
                : 'Not synced yet'
              : 'Create an account to back up and sync across devices.'}
          </div>
        </div>
        <button className="btn sm ghost" onClick={() => go('/settings')}>
          {account.email ? 'Account' : 'Sign in'}
        </button>
      </div>
    </div>
  );
}

export function Onboarding() {
  const existing = useStore((s) => s.profile);
  const [p, setP] = useState<StyleProfile>(existing);
  const [step, setStep] = useState(0);
  const set = <K extends keyof StyleProfile>(k: K, v: StyleProfile[K]) => setP((x) => ({ ...x, [k]: v }));
  const toggleColor = (key: 'favoriteColors' | 'avoidColors', hex: string) =>
    set(key, p[key].includes(hex) ? p[key].filter((c) => c !== hex) : [...p[key], hex]);

  const steps: { title: string; sub?: string; body: React.ReactNode; ok?: boolean }[] = [
    {
      title: 'What should we call you?',
      sub: 'Optional.',
      body: (
        <input
          className="input"
          value={p.name ?? ''}
          onChange={(e) => set('name', e.target.value)}
          placeholder="First name"
          autoFocus
        />
      ),
    },
    {
      title: 'Which aesthetics feel like you?',
      sub: 'Choose as many as you like — order matters, pick your strongest first.',
      ok: p.aesthetics.length > 0,
      body: (
        <div className="grid-2">
          {AESTHETICS.map((a) => {
            const on = p.aesthetics.includes(a);
            return (
              <button
                key={a}
                className="card flat"
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  borderColor: on ? 'var(--ink)' : undefined,
                  background: on ? 'var(--paper)' : undefined,
                  padding: 14,
                }}
                onClick={() =>
                  set('aesthetics', on ? p.aesthetics.filter((x) => x !== a) : [...p.aesthetics, a])
                }
                aria-pressed={on}
              >
                <div className="row between">
                  <strong style={{ fontWeight: 500 }}>{AESTHETIC_LABEL[a]}</strong>
                  {on && <span>{p.aesthetics.indexOf(a) + 1}</span>}
                </div>
                <div className="tiny muted">{AESTHETIC_HINT[a]}</div>
              </button>
            );
          })}
        </div>
      ),
    },
    {
      title: 'Colours you love — and avoid',
      sub: 'Tap once for favourite, use the second row for colours you never wear.',
      body: (
        <div className="stack">
          <div className="label">Favourites</div>
          <div className="row wrap">
            {PICK_COLORS.map(([n, h]) => (
              <button
                key={n}
                title={n}
                aria-pressed={p.favoriteColors.includes(h)}
                onClick={() => toggleColor('favoriteColors', h)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: h,
                  border: p.favoriteColors.includes(h) ? '3px solid var(--ink)' : '1px solid var(--line)',
                  cursor: 'pointer',
                }}
              />
            ))}
          </div>
          <div className="label" style={{ marginTop: 12 }}>
            Avoid
          </div>
          <div className="row wrap">
            {PICK_COLORS.map(([n, h]) => (
              <button
                key={n}
                title={n}
                aria-pressed={p.avoidColors.includes(h)}
                onClick={() => toggleColor('avoidColors', h)}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: h,
                  border: p.avoidColors.includes(h) ? '3px solid var(--bad)' : '1px solid var(--line)',
                  cursor: 'pointer',
                  opacity: 0.9,
                }}
              />
            ))}
          </div>
        </div>
      ),
    },
    {
      title: 'How do you like clothes to fit?',
      body: (
        <Chips
          options={['slim', 'regular', 'relaxed', 'oversized', 'mixed'] as const}
          value={p.fitPreference}
          onChange={(v) => set('fitPreference', v as Fit | 'mixed')}
          labels={{
            slim: 'Slim',
            regular: 'Regular',
            relaxed: 'Relaxed',
            oversized: 'Oversized',
            mixed: 'Depends on the piece',
          }}
        />
      ),
    },
    {
      title: 'How do you want to come across?',
      sub: 'Pick up to three. Who inspires you?',
      body: (
        <div className="stack">
          <Chips
            multi
            options={Object.keys(MOOD_LABEL) as Mood[]}
            labels={MOOD_LABEL}
            value={p.desiredLook}
            onChange={(v) => set('desiredLook', (v as Mood[]).slice(0, 3))}
          />
          <textarea
            className="input"
            placeholder="Fashion inspirations — people, films, brands, cities…"
            value={p.inspirations}
            onChange={(e) => set('inspirations', e.target.value)}
          />
        </div>
      ),
    },
    {
      title: 'Your life and budget',
      sub: 'What do you dress for most often? (first = default for “today’s outfit”)',
      body: (
        <div className="stack">
          <Chips
            multi
            options={
              [
                'everyday',
                'university',
                'work',
                'casual',
                'date',
                'party',
                'gym',
                'formal',
                'holiday',
                'wedding',
              ] as Occasion[]
            }
            labels={OCCASION_LABEL}
            value={p.lifestyle}
            onChange={(v) => set('lifestyle', v as Occasion[])}
          />
          <div className="label" style={{ marginTop: 10 }}>
            Typical budget per piece
          </div>
          <Chips
            options={['low', 'mid', 'high', 'luxury'] as const}
            value={p.budget}
            onChange={(v) => set('budget', v as StyleProfile['budget'])}
            labels={{ low: 'Budget', mid: 'Mid-range', high: 'Premium', luxury: 'Luxury' }}
          />
        </div>
      ),
    },
    {
      title: 'How experimental are you?',
      body: (
        <div className="stack">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={p.experimentation}
            onChange={(e) => set('experimentation', Number(e.target.value))}
            aria-label="Experimentation"
          />
          <div className="row between small muted">
            <span>Classic, always safe</span>
            <span>Bold, push me</span>
          </div>
        </div>
      ),
    },
  ];
  const s = steps[step];
  const finish = async () => {
    const weights = {
      ...seedWeights(p.aesthetics),
      ...Object.fromEntries(
        Object.entries(existing.aestheticWeights)
          .filter(([k]) => !p.aesthetics.includes(k as Aesthetic))
          .map(([k, v]) => [k, (v ?? 0) * 0.5]),
      ),
    };
    await saveProfile({
      ...p,
      aestheticWeights: existing.onboarded
        ? {
            ...weights,
            ...Object.fromEntries(
              p.aesthetics.map((a) => [a, Math.max(existing.aestheticWeights[a] ?? 0, weights[a] ?? 0)]),
            ),
          }
        : seedWeights(p.aesthetics),
      onboarded: true,
      lifestyle: p.lifestyle.length ? p.lifestyle : ['everyday'],
    });
    toast('Style profile saved');
    go('/');
  };
  return (
    <div className="page" style={{ maxWidth: 720 }}>
      <div className="row between">
        <span className="eyebrow">
          Style profile · {step + 1} of {steps.length}
        </span>
        <button className="link" onClick={() => go('/profile')}>
          Close
        </button>
      </div>
      <div className="bar" style={{ margin: '12px 0 28px' }}>
        <i style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
      </div>
      <h1 key={step}>{s.title}</h1>
      {s.sub && <p className="lede">{s.sub}</p>}
      <div style={{ marginTop: 24 }} key={`b${step}`}>
        {s.body}
      </div>
      <div className="row" style={{ marginTop: 30 }}>
        {step > 0 && (
          <button className="btn ghost" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {step < steps.length - 1 ? (
          <button className="btn" disabled={s.ok === false} onClick={() => setStep(step + 1)}>
            Continue
          </button>
        ) : (
          <button className="btn" onClick={finish}>
            Finish
          </button>
        )}
      </div>
    </div>
  );
}
