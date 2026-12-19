import { useState } from 'react';
import { useStore, setWeather } from '../data/store';
import {
  dismissNudge,
  enableHelp,
  requestLocation,
  useDeviceLocation,
  useLocationStatus,
} from '../data/location';
import { CONDITION_LABEL, fmtDeg, fmtTemp, searchCity, setCity } from '../data/weather';
import type { Weather } from '../core/types';
import { Icon, Sheet, toast } from './kit';
import { isNative } from '../data/api';

/** Explains why, recommends "always", then (and only then) triggers the browser prompt. */
export function LocationSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const st = useLocationStatus();
  const wx = useStore((s) => s.settings.weather);
  const weather = useStore((s) => s.weather);
  const online = useStore((s) => s.online);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ name: string; lat: number; lon: number }[]>([]);
  const [manual, setManual] = useState<{ t: string; c: Weather['condition'] }>({ t: '15', c: 'cloudy' });
  const [showHelp, setShowHelp] = useState(false);
  const help = enableHelp();
  const usingGps = wx.source === 'gps' && wx.lat !== undefined;

  const allow = async () => {
    const ok = await requestLocation();
    if (ok) {
      toast('Location on — today’s forecast is cross-checked');
      onClose();
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Weather for your outfits">
      <div className="stack" style={{ gap: 14 }}>
        {weather?.source === 'live' && <ForecastSummary w={weather} />}

        {usingGps && st.permission !== 'denied' ? (
          <div className="notice">
            <span>
              📍 Using your location{wx.label ? ` · ${wx.label}` : ''}
              {wx.accuracy
                ? ` (±${wx.accuracy < 1000 ? `${wx.accuracy} m` : `${Math.round(wx.accuracy / 1000)} km`})`
                : ''}
              .{' '}
              {st.nudge === 'once'
                ? 'You allowed it just once last time.'
                : st.permission === 'granted'
                  ? 'Updates automatically.'
                  : ''}
            </span>
          </div>
        ) : wx.source === 'city' && wx.label ? (
          <div className="notice">
            <span>
              Weather for <strong>{wx.label}</strong> (chosen city).
            </span>
          </div>
        ) : null}

        {st.permission === 'denied' ? (
          <div className="card flat stack" style={{ gap: 8 }}>
            <strong style={{ fontWeight: 500 }}>Location is blocked for FITMIND</strong>
            <p className="small muted" style={{ margin: 0 }}>
              That’s fine — search a city below. To use your location instead:
            </p>
            <div className="small">
              <div style={{ fontWeight: 500, marginBottom: 4 }}>{help.title}</div>
              <ol style={{ margin: 0, paddingLeft: 18 }}>
                {help.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            <button className="btn sm ghost" onClick={allow} disabled={st.busy}>
              I’ve turned it on — try again
            </button>
          </div>
        ) : (
          !(usingGps && st.permission === 'granted') && (
            <div className="card flat stack" style={{ gap: 10 }}>
              <p className="small" style={{ margin: 0 }}>
                FITMIND uses your location to check{' '}
                <strong>today’s forecast from two free weather services</strong> (Open-Meteo and MET Norway)
                and cross-checks them, so your outfit matches the real day — the morning chill, the afternoon
                warmth and any rain.
              </p>
              <p className="tiny muted" style={{ margin: 0 }}>
                Your position is rounded to about 1 km before it leaves your phone and is never stored on a
                server.
              </p>
              <div className="notice small">
                <span>
                  {st.nudge === 'once' ? (
                    <>
                      Last time you chose <strong>“Allow this time”</strong>, so I have to ask again.{' '}
                    </>
                  ) : (
                    <>When your browser asks, </>
                  )}
                  choose <strong>{isNative() ? '“While using the app”' : '“Allow on every visit”'}</strong>
                  {isNative() ? (
                    ' (not “Only this time”)'
                  ) : (
                    <>
                      {' '}
                      (on iPhone: <strong>“Allow”</strong> / <strong>“While Using the App”</strong>)
                    </>
                  )}
                  . Then I can check the weather every morning without asking.
                </span>
              </div>
              <button
                className="btn"
                onClick={wx.source === 'city' ? () => useDeviceLocation() : allow}
                disabled={st.busy || !online}
              >
                {st.busy ? <span className="spinner" /> : '📍'}{' '}
                {usingGps ? 'Update my location' : 'Allow location'}
              </button>
              {st.error && (
                <div className="notice warn small">
                  <span>{st.error}</span>
                </div>
              )}
            </div>
          )
        )}

        {usingGps && st.permission === 'granted' && (
          <div className="row wrap">
            <button
              className="btn sm ghost"
              disabled={st.busy || !online}
              onClick={async () => {
                await requestLocation();
                toast('Weather updated');
              }}
            >
              {st.busy ? <span className="spinner" /> : Icon.refresh} Refresh
            </button>
          </div>
        )}

        <div>
          <div className="label" style={{ marginBottom: 6 }}>
            {usingGps ? 'Not right? Choose a city' : 'Or choose a city'}
          </div>
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (q) setResults(await searchCity(q).catch(() => []));
            }}
          >
            <input
              className="input"
              placeholder="Search a city"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <button className="btn ghost" disabled={!online || !q}>
              Search
            </button>
          </form>
          {results.map((r) => (
            <button
              key={r.name + r.lat}
              className="btn ghost block"
              style={{ marginTop: 6 }}
              onClick={async () => {
                try {
                  await setCity(r.lat, r.lon, r.name.split(',')[0]);
                  onClose();
                  toast(`Weather for ${r.name.split(',')[0]}`);
                } catch {
                  toast('Weather unavailable right now');
                }
              }}
            >
              {r.name}
            </button>
          ))}
        </div>

        <details>
          <summary className="small muted" style={{ cursor: 'pointer' }}>
            Enter the weather manually (works offline)
          </summary>
          <div className="row" style={{ marginTop: 10 }}>
            <input
              className="input"
              type="number"
              aria-label={`Temperature in ${wx.units === 'F' ? '°F' : '°C'}`}
              value={manual.t}
              onChange={(e) => setManual({ ...manual, t: e.target.value })}
              style={{ maxWidth: 90 }}
            />
            <select
              className="input"
              value={manual.c}
              onChange={(e) => setManual({ ...manual, c: e.target.value as Weather['condition'] })}
            >
              {(Object.keys(CONDITION_LABEL) as Weather['condition'][]).map((c) => (
                <option key={c} value={c}>
                  {CONDITION_LABEL[c]}
                </option>
              ))}
            </select>
            <button
              className="btn"
              onClick={async () => {
                const v = Number(manual.t);
                await setWeather({
                  tempC: wx.units === 'F' ? ((v - 32) * 5) / 9 : v,
                  precipitation: manual.c === 'rain' ? 1 : 0,
                  condition: manual.c,
                  source: 'manual',
                  fetchedAt: Date.now(),
                });
                onClose();
              }}
            >
              Set
            </button>
          </div>
        </details>
        {!showHelp && st.permission !== 'denied' && (
          <button className="link" onClick={() => setShowHelp(true)}>
            How do I make location “always allowed”?
          </button>
        )}
        <p className="tiny muted" style={{ margin: 0 }}>
          Weather data:{' '}
          <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
            Open-Meteo.com
          </a>{' '}
          and{' '}
          <a href="https://www.met.no/en" target="_blank" rel="noopener noreferrer">
            MET Norway
          </a>{' '}
          (CC BY 4.0). Place names ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
            OpenStreetMap contributors
          </a>
          .
        </p>
        {showHelp && st.permission !== 'denied' && (
          <div className="small">
            <div style={{ fontWeight: 500 }}>{help.title}</div>
            <ol style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {help.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** The two sources side by side and whether they agree. */
export function ForecastSummary({ w }: { w: Weather }) {
  const units = useStore((s) => s.settings.weather.units);
  return (
    <div className="card flat" style={{ padding: 14 }}>
      <div className="row between">
        <div>
          <div style={{ fontFamily: 'var(--serif)', fontSize: 30, lineHeight: 1 }}>
            {fmtTemp(w.tempC, units)}
          </div>
          <div className="small muted">
            {CONDITION_LABEL[w.condition]}
            {w.dayMinC !== undefined && w.dayMaxC !== undefined
              ? ` · ${fmtDeg(w.dayMinC, units)}–${fmtDeg(w.dayMaxC, units)} today`
              : ''}
            {w.rainChance !== undefined ? ` · ${Math.round(w.rainChance * 100)}% rain` : ''}
          </div>
        </div>
        <CrossCheckBadge w={w} />
      </div>
      {w.sources && w.sources.length > 0 && (
        <div className="row wrap tiny muted" style={{ marginTop: 10, gap: 12 }}>
          {w.sources.map((s) => (
            <span key={s.name}>
              {s.name}: {fmtDeg(s.tempC, units)}
              {s.maxC !== undefined ? ` (high ${fmtDeg(s.maxC, units)})` : ''}
            </span>
          ))}
        </div>
      )}
      {w.agreement === 'disagree' && (
        <div className="tiny" style={{ marginTop: 6, color: 'var(--warn)' }}>
          The services differ by {Math.round(w.disagreementC ?? 0)}° — I’m using the average and dressing you
          in layers.
        </div>
      )}
    </div>
  );
}

export function CrossCheckBadge({ w }: { w: Weather }) {
  if (w.source !== 'live' || !w.agreement) return null;
  if (w.agreement === 'agree')
    return (
      <span className="pill" title={w.sources?.map((s) => s.name).join(' + ')}>
        <span className="dot" />2 sources agree
      </span>
    );
  if (w.agreement === 'disagree')
    return (
      <span className="pill warn">
        <span className="dot" />
        Sources differ
      </span>
    );
  return (
    <span className="pill off" title="Only one weather service answered">
      <span className="dot" />1 source
    </span>
  );
}

/** Gentle, dismissible suggestion shown on Home. Never triggers the browser prompt by itself. */
export function LocationNudge({ onOpen }: { onOpen: () => void }) {
  const st = useLocationStatus();
  if (!st.nudge) return null;
  const copy = {
    ask: {
      title: 'Dress for today’s real weather',
      body: 'Share your location and I’ll cross-check two forecasts for where you are.',
      cta: 'Set up weather',
    },
    once: {
      title: 'Location was allowed just once',
      body: isNative()
        ? 'Choose “While using the app” next time and I’ll check the weather every morning, no asking.'
        : 'Choose “Allow on every visit” next time and I’ll check the weather every morning, no asking.',
      cta: 'Update weather now',
    },
    denied: {
      title: 'Location is blocked',
      body: 'Outfits are using a chosen city or seasonal weather. You can turn location on any time.',
      cta: 'Show me how',
    },
  }[st.nudge];
  return (
    <div className="nudge" role="status">
      <div style={{ flex: 1 }}>
        <div className="small" style={{ fontWeight: 600 }}>
          {copy.title}
        </div>
        <div className="tiny muted">{copy.body}</div>
      </div>
      <div className="stack" style={{ gap: 6, alignItems: 'flex-end' }}>
        <button className="btn sm" onClick={onOpen}>
          {copy.cta}
        </button>
        {st.nudge !== 'denied' && (
          <button className="link tiny" onClick={() => dismissNudge()}>
            Not now
          </button>
        )}
      </div>
    </div>
  );
}
