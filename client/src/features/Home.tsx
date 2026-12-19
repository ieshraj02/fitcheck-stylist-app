import { useMemo, useState } from 'react';
import { useStore, loadSample } from '../data/store';
import { useGenContext, useOutfitIndex, useSeason, useWardrobe } from '../data/engine';
import { generateDirections, canGenerate } from '../core/engine/generate';
import { untriedPairings, versatilityScore } from '../core/engine/insights';
import { challengesFor } from '../core/personal';
import { OCCASION_LABEL, type GenerateRequest, type Occasion, type Weather } from '../core/types';
import { OutfitBoard } from '../ui/Outfit';
import { MOOD_CARDS } from './Today';
import { ItemImage, go, Icon, toast } from '../ui/kit';
import { CONDITION_LABEL, fmtDeg, fmtTemp } from '../data/weather';
import { CrossCheckBadge, LocationNudge, LocationSheet } from '../ui/Location';

export function weatherAdvice(w: Weather): string {
  const t = w.feelsLikeC ?? w.tempC;
  const parts: string[] = [];
  if (t < 3) parts.push('Heavy coat, knit layer and boots');
  else if (t < 10) parts.push('A proper coat over a knit');
  else if (t < 16) parts.push('Light jacket or overshirt; layers you can remove');
  else if (t < 22) parts.push('Single layer, maybe a light overshirt');
  else if (t < 27) parts.push('Breathable fabrics — linen, cotton');
  else parts.push('As light as possible: linen, shorts if the occasion allows');
  if (w.dayMinC !== undefined && w.dayMaxC !== undefined && w.dayMaxC - w.dayMinC >= 7)
    parts.push(
      `it swings ${Math.round(w.dayMinC)}°→${Math.round(w.dayMaxC)}°, so wear a layer you can take off`,
    );
  if (w.condition === 'rain' || w.condition === 'storm')
    parts.push('leather or rubber soles, skip suede and canvas');
  else if ((w.rainChance ?? 0) >= 0.3)
    parts.push(`${Math.round((w.rainChance ?? 0) * 100)}% chance of showers`);
  if (w.condition === 'snow') parts.push('boots with grip');
  if (w.condition === 'clear' && t > 18) parts.push('sunglasses');
  return parts.join(' · ') + '.';
}

export function Home() {
  const items = useStore((s) => s.items);
  const profile = useStore((s) => s.profile);
  const weather = useStore((s) => s.weather);
  const units = useStore((s) => s.settings.weather.units);
  const wears = useStore((s) => s.wears);
  const account = useStore((s) => s.account);
  const ctx = useGenContext();
  const w = useWardrobe();
  const season = useSeason();
  const { index } = useOutfitIndex();
  const seed = 1;
  const [wxOpen, setWxOpen] = useState(false);
  const occasion: Occasion = profile.lifestyle?.[0] ?? 'everyday';
  const req: GenerateRequest = { occasion, moods: profile.desiredLook ?? [], weather, season, seed };
  const looks = useMemo(
    () => (canGenerate(w).ok ? generateDirections(req, ctx) : []),
    [w, ctx, seed, weather, occasion, season],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const look = looks[0];
  const recent = [...items].sort((a, b) => b.createdAt - a.createdAt).slice(0, 10);
  const vs = useMemo(() => versatilityScore(w, index), [w, index]);
  const untried = useMemo(() => untriedPairings(index, wears, 1)[0], [index, wears]);
  const weekly = challengesFor()[1];
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  if (!items.length) return <Welcome />;

  return (
    <div className="page">
      <div className="eyebrow">
        {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
      </div>
      <h1 style={{ marginTop: 6 }}>
        {greet}
        {profile.name ? `, ${profile.name}` : ''}.
      </h1>

      <button
        className="card flat weather-card"
        onClick={() => setWxOpen(true)}
        aria-label="Weather settings"
      >
        <div style={{ width: 36, color: 'var(--taupe-deep)', flex: 'none' }}>{Icon.sun}</div>
        {weather ? (
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <strong style={{ fontFamily: 'var(--serif)', fontSize: 26, fontWeight: 400, lineHeight: 1 }}>
                {fmtTemp(weather.tempC, units)}
              </strong>
              {weather.dayMinC !== undefined && weather.dayMaxC !== undefined && (
                <span className="small">
                  {fmtDeg(weather.dayMinC, units)}–{fmtDeg(weather.dayMaxC, units)}
                </span>
              )}
              <span className="muted small">
                {CONDITION_LABEL[weather.condition]}
                {weather.location ? ` · ${weather.location}` : ''}
                {weather.source === 'cached'
                  ? ' · last known'
                  : weather.source === 'manual'
                    ? ' · manual'
                    : ''}
              </span>
              <CrossCheckBadge w={weather} />
            </div>
            <div className="small" style={{ marginTop: 4 }}>
              {weatherAdvice(weather)}
            </div>
          </div>
        ) : (
          <div style={{ flex: 1 }}>
            <strong>Add weather</strong>
            <div className="small muted">
              Outfits will match the real day. Using typical {season} weather until then.
            </div>
          </div>
        )}
      </button>
      <LocationNudge onOpen={() => setWxOpen(true)} />
      {account.kind === 'owner' && (
        <button
          className="nudge"
          style={{ width: '100%', textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}
          onClick={() => go('/connect')}
        >
          <div style={{ flex: 1 }}>
            <div className="small" style={{ fontWeight: 600 }}>
              📱 Use FITMIND on your phone
            </div>
            <div className="tiny muted">
              Scan a QR code to photograph clothes and pick outfits from your phone. Everything stays on this
              PC.
            </div>
          </div>
          <span className="btn sm">Show QR</span>
        </button>
      )}

      <section className="hero-today">
        <div className="eyebrow" style={{ color: '#c9bba8' }}>
          Your stylist
        </div>
        <h2 style={{ marginTop: 6 }}>What should I wear today?</h2>
        <p className="small" style={{ color: '#b9b1a4', margin: '6px 0 14px' }}>
          Pick a mood. Don’t like the look? I’ll keep coming up with more.
        </p>
        <div className="chips">
          {MOOD_CARDS.filter((m) => m.mood !== 'surprise').map((m) => (
            <button key={m.mood} className="chip sm" onClick={() => go(`/today?mood=${m.mood}`)}>
              {m.title}
            </button>
          ))}
        </div>
        <div className="row wrap" style={{ marginTop: 16 }}>
          <button className="btn light" onClick={() => go('/today?mood=surprise')}>
            Just pick for me
          </button>
          <button
            className="btn ghost"
            style={{ color: '#efe9df', borderColor: '#4a4743' }}
            onClick={() => go('/today')}
          >
            Choose mood & occasion
          </button>
        </div>
        {look && (
          <button
            onClick={() => go('/today?mood=surprise')}
            style={{ all: 'unset', cursor: 'pointer', display: 'block', marginTop: 18 }}
            aria-label="Open today’s first idea"
          >
            <div className="tiny" style={{ color: '#b9b1a4', marginBottom: 6 }}>
              First idea for {OCCASION_LABEL[occasion].toLowerCase()} · {look.score.total}/100
            </div>
            <OutfitBoard compact outfit={look} />
          </button>
        )}
        {!look && (
          <div style={{ marginTop: 14 }}>
            <MissingBasics />
          </div>
        )}
      </section>

      <section className="section">
        <div className="eyebrow" style={{ marginBottom: 10 }}>
          Quick outfit
        </div>
        <div className="chips scroll">
          {(
            [
              'work',
              'date',
              'university',
              'party',
              'casual',
              'gym',
              'wedding',
              'formal',
              'holiday',
            ] as Occasion[]
          ).map((o) => (
            <button key={o} className="chip" onClick={() => go(`/style?occasion=${o}`)}>
              {OCCASION_LABEL[o]}
            </button>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h3>Recently added</h3>
          <button className="link" onClick={() => go('/wardrobe')}>
            Wardrobe
          </button>
        </div>
        <div className="scroller">
          <button
            className="tile"
            style={{ width: 120, border: '1px dashed var(--grey)', background: 'transparent' }}
            onClick={() => go('/wardrobe/add')}
          >
            <div
              className="ph"
              style={{ background: 'transparent', flexDirection: 'column', gap: 6, color: 'var(--muted)' }}
            >
              {Icon.camera}
              <span className="small">Add piece</span>
            </div>
          </button>
          {recent.map((i) => (
            <a key={i.id} className="tile" style={{ width: 120 }} href={`#/item/${i.id}`}>
              <div className="ph">
                <ItemImage item={i} />
              </div>
              <div className="meta">
                <div className="name">{i.name}</div>
              </div>
            </a>
          ))}
        </div>
      </section>

      <section className="section grid-2">
        <div className="card dark">
          <div className="eyebrow" style={{ color: '#c9bba8' }}>
            Weekly inspiration · Style challenge
          </div>
          <h3 style={{ marginTop: 8 }}>{weekly.title}</h3>
          <p className="muted small" style={{ margin: '6px 0 14px' }}>
            {weekly.brief}
          </p>
          <button className="btn light sm" onClick={() => go('/creative/challenges')}>
            Take the challenge
          </button>
        </div>
        {untried && (
          <div className="card">
            <div className="eyebrow">A pairing you haven’t tried</div>
            <div style={{ marginTop: 10 }}>
              <OutfitBoard compact outfit={{ items: untried.items }} />
            </div>
            <div className="small muted" style={{ marginTop: 8 }}>
              Scores {untried.score}/100 and you’ve never worn it together.
            </div>
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h3>Wardrobe insights</h3>
          <button className="link" onClick={() => go('/insights')}>
            All insights
          </button>
        </div>
        <div className="grid-3">
          <div className="card flat">
            <div className="kpi">{vs.score}</div>
            <div className="kpi-label">Versatility score</div>
          </div>
          <div className="card flat">
            <div className="kpi">
              {index.count}
              {index.sampled ? '+' : ''}
            </div>
            <div className="kpi-label">Outfits possible from {items.length} pieces</div>
          </div>
          <div className="card flat" onClick={() => go('/shopping')} style={{ cursor: 'pointer' }}>
            <div className="kpi" style={{ fontSize: 22, lineHeight: 1.15 }}>
              What to buy next →
            </div>
            <div className="kpi-label">The one piece that unlocks the most outfits</div>
          </div>
        </div>
      </section>

      <LocationSheet open={wxOpen} onClose={() => setWxOpen(false)} />
    </div>
  );
}

function MissingBasics() {
  const w = useWardrobe();
  const { missing } = canGenerate(w);
  return (
    <div className="card flat">
      <p style={{ margin: 0 }}>To build complete outfits I need {missing.join(' and ')}.</p>
      <button className="btn sm" style={{ marginTop: 12 }} onClick={() => go('/wardrobe/add')}>
        Add a piece
      </button>
    </div>
  );
}

function Welcome() {
  const [busy, setBusy] = useState(false);
  const onboarded = useStore((s) => s.profile.onboarded);
  return (
    <div className="page">
      <div className="eyebrow">Your personal stylist</div>
      <h1 style={{ marginTop: 10, maxWidth: 640 }}>
        Dress better with the clothes you <span className="italic">already own.</span>
      </h1>
      <p className="lede">
        Photograph your wardrobe. FITMIND organises it, reads its colours, and styles complete outfits — on
        your device, with or without the internet.
      </p>
      <div className="grid" style={{ marginTop: 28, maxWidth: 480 }}>
        <button className="btn" onClick={() => go('/wardrobe/add')}>
          {Icon.camera} Photograph your first piece
        </button>
        {!onboarded && (
          <button className="btn ghost" onClick={() => go('/profile/onboarding')}>
            Set up your style profile
          </button>
        )}
        <button
          className="btn ghost"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await loadSample();
            setBusy(false);
            toast('Sample wardrobe loaded — remove it any time in Settings');
          }}
        >
          {busy ? <span className="spinner" /> : null} Explore with a sample wardrobe
        </button>
      </div>
      <div className="grid-3" style={{ marginTop: 40 }}>
        {[
          ['Digital closet', 'Background removal, colour and pattern detection, all on-device.'],
          ['Personal stylist', 'Safe, Elevated and Experimental looks — with the reasons they work.'],
          ['Colour consultant', 'Palette studio and a personal colour profile.'],
        ].map(([t, d]) => (
          <div key={t} className="card flat">
            <h3>{t}</h3>
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              {d}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
