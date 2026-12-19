import { useEffect, useState } from 'react';
import { useStore, updateSettings, loadSample, removeSample, resetLocal, getState } from '../data/store';
import { signIn, signOut, syncNow } from '../data/sync';
import { api } from '../data/api';
import {
  aiStatus,
  clearAICache,
  gate,
  listModels,
  refreshStatus,
  removeKey,
  saveKey,
  testConnection,
  updateAISettings,
  UNAVAILABLE_TEXT,
} from '../ai/gemini';
import { PageHead, Toggle, go, toast, Seg } from '../ui/kit';
import { LocationSheet } from '../ui/Location';
import { ConnectionCard } from './Connect';
import { runLocalMaintenance, storageSummary } from '../data/maintenance';
import { isNative } from '../data/api';
import { useLocationStatus } from '../data/location';

export function Settings() {
  const s = useStore((x) => x.settings);
  const items = useStore((x) => x.items);
  const [wx, setWx] = useState(false);
  const loc = useLocationStatus();
  const account = useStore((x) => x.account);
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <button className="link" onClick={() => go('/profile')}>
        ← Profile
      </button>
      <PageHead title="Settings" />
      <a href="#/settings/ai" className="card dark section row between" style={{ textDecoration: 'none' }}>
        <div>
          <div className="eyebrow" style={{ color: '#c9bba8' }}>
            AI & Intelligence
          </div>
          <h3 style={{ marginTop: 4 }}>Local engine · Gemini integration</h3>
        </div>
        <span>→</span>
      </a>
      <ConnectionCard />
      {!account.kind && !account.localMode && !isNative() && <AccountCard />}
      <div className="card flat section">
        <h3>Preferences</h3>
        <div className="setting">
          <span>Temperature</span>
          <Seg
            options={['C', 'F'] as const}
            value={s.weather.units}
            onChange={(v) => updateSettings({ weather: { ...s.weather, units: v } })}
            labels={{ C: '°C', F: '°F' }}
          />
        </div>
        <div className="setting">
          <span>Hemisphere (for seasons)</span>
          <Seg
            options={['north', 'south'] as const}
            value={s.hemisphere}
            onChange={(v) => updateSettings({ hemisphere: v })}
            labels={{ north: 'Northern', south: 'Southern' }}
          />
        </div>
        <div className="setting">
          <div>
            <div>Weather location</div>
            <div className="tiny muted">
              {s.weather.source === 'gps'
                ? `Your location${s.weather.label ? ` · ${s.weather.label}` : ''} · ${loc.permission === 'granted' ? 'allowed on every visit' : loc.permission === 'denied' ? 'blocked in browser' : 'asks each visit'}`
                : s.weather.label
                  ? `${s.weather.label} (chosen city)`
                  : 'Not set — using seasonal weather'}
            </div>
          </div>
          <button className="btn sm ghost" onClick={() => setWx(true)}>
            Change
          </button>
        </div>
      </div>
      <StorageCard />
      <DataCard hasSample={items.some((i) => i.source === 'sample')} />
      <div className="card flat section small muted">
        FITMIND is local-first: your wardrobe, photos, outfits and calendar live on this device and work
        offline. An account adds encrypted-in-transit sync and backup. No analytics, no ads, no third-party
        trackers.
      </div>
      <LocationSheet open={wx} onClose={() => setWx(false)} />
    </div>
  );
}

function AccountCard() {
  const account = useStore((x) => x.account);
  const online = useStore((x) => x.online);
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const submit = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      await signIn(email, pw, mode);
      await refreshStatus();
      toast(mode === 'register' ? 'Account created — syncing' : 'Signed in — syncing');
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  if (account.email) {
    return (
      <div className="card flat section">
        <h3>Account & sync</h3>
        <div className="setting">
          <div>
            <div>{account.email}</div>
            <div className="tiny muted">
              {account.syncing
                ? 'Syncing…'
                : (account.syncError ??
                  (account.lastSync
                    ? `Last synced ${new Date(account.lastSync).toLocaleString()}`
                    : 'Not synced yet'))}
            </div>
          </div>
          <button className="btn sm ghost" disabled={!online || account.syncing} onClick={() => syncNow()}>
            Sync now
          </button>
        </div>
        <div className="setting">
          <span className="small muted">
            Conflicts resolve automatically: the most recent edit wins; wear history merges.
          </span>
        </div>
        <div className="row wrap" style={{ marginTop: 10 }}>
          <button
            className="btn sm ghost"
            onClick={async () => {
              await signOut();
              toast('Signed out — your data stays on this device');
            }}
          >
            Sign out
          </button>
          <button
            className="btn sm danger"
            onClick={async () => {
              if (
                confirm(
                  'Delete your FITMIND account and all synced data on the server? Data on this device is kept.',
                )
              ) {
                await api('/auth/account', { method: 'DELETE' });
                await signOut();
                toast('Account deleted');
              }
            }}
          >
            Delete account
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="card flat section stack">
      <div className="row between">
        <h3>Account & sync</h3>
        <Seg
          options={['register', 'login'] as const}
          value={mode}
          onChange={setMode}
          labels={{ register: 'Create', login: 'Sign in' }}
        />
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Optional. Back up your wardrobe and sync between devices. Required only for Gemini (so your API key is
        stored on the server, never in the browser).
      </p>
      <input
        className="input"
        type="email"
        autoComplete="email"
        placeholder="Email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        className="input"
        type="password"
        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
        placeholder="Password (8+ characters)"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
      {err && <div className="notice warn small">{err}</div>}
      <button className="btn" disabled={busy || !online || !email || pw.length < 8} onClick={submit}>
        {busy ? <span className="spinner" /> : mode === 'register' ? 'Create account' : 'Sign in'}
      </button>
      {!online && <span className="tiny muted">You’re offline — everything still works locally.</span>}
    </div>
  );
}

function StorageCard() {
  const [sum, setSum] = useState<Awaited<ReturnType<typeof storageSummary>> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => storageSummary().then(setSum);
  useEffect(() => {
    void load();
  }, []);
  const mb = (b?: number) =>
    b === undefined
      ? '—'
      : b < 1048576
        ? `${Math.max(1, Math.round(b / 1024))} KB`
        : `${(b / 1048576).toFixed(1)} MB`;
  return (
    <div className="card flat section">
      <h3>Storage</h3>
      <div className="setting">
        <div>
          <div>On this device</div>
          <div className="tiny muted">
            {sum
              ? `${mb(sum.usage)} used · ${sum.photos} photos (${mb(sum.photoBytes)}) · ${sum.aiCached} cached AI answers`
              : 'Measuring…'}
          </div>
        </div>
      </div>
      <div className="setting">
        <div>
          <div>Automatic clean-up</div>
          <div className="tiny muted">
            Once a day FITMIND removes photos nothing uses any more, AI answers older than 30 days and old
            sync leftovers. Your wardrobe and history are never touched.
          </div>
        </div>
        <button
          className="btn sm ghost"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const s = await runLocalMaintenance(Date.now(), { imageGraceMs: 10 * 60000 });
            setBusy(false);
            void load();
            const n = s.images + s.aiCache + s.tombstones + s.outbox;
            toast(
              n
                ? `Cleaned up ${s.images} unused photos (${mb(s.imageBytes)}), ${s.aiCache} old AI answers, ${s.tombstones + s.outbox} sync leftovers`
                : 'Already tidy — nothing to remove',
            );
          }}
        >
          {busy ? <span className="spinner" /> : 'Clean up now'}
        </button>
      </div>
    </div>
  );
}

function DataCard({ hasSample }: { hasSample: boolean }) {
  const [busy, setBusy] = useState(false);
  const exportData = async () => {
    const st = getState();
    const blob = new Blob(
      [
        JSON.stringify(
          {
            version: 1,
            exportedAt: new Date().toISOString(),
            items: st.items,
            outfits: st.outfits,
            calendar: st.calendar,
            wears: st.wears,
            trips: st.trips,
            profile: st.profile,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fitmind-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  return (
    <div className="card flat section">
      <h3>Data</h3>
      <div className="setting">
        <div>
          <div>Sample wardrobe</div>
          <div className="tiny muted">Illustrated pieces to explore the app.</div>
        </div>
        {hasSample ? (
          <button
            className="btn sm ghost"
            onClick={async () => {
              await removeSample();
              toast('Sample removed');
            }}
          >
            Remove
          </button>
        ) : (
          <button
            className="btn sm ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await loadSample();
              setBusy(false);
              toast('Sample loaded');
            }}
          >
            Load
          </button>
        )}
      </div>
      <div className="setting">
        <div>
          <div>Export</div>
          <div className="tiny muted">Wardrobe data as JSON (photos stay on device).</div>
        </div>
        <button className="btn sm ghost" onClick={exportData}>
          Download
        </button>
      </div>
      <div className="setting">
        <div>
          <div>Erase this device</div>
          <div className="tiny muted">Removes all local data. Synced data on the server is not affected.</div>
        </div>
        <button
          className="btn sm danger"
          onClick={() => confirm('Erase all FITMIND data on this device?') && resetLocal()}
        >
          Erase
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings → AI & Intelligence → Gemini Integration
// ---------------------------------------------------------------------------

export function AISettings() {
  const settings = useStore((x) => x.settings);
  const account = useStore((x) => x.account);
  const online = useStore((x) => x.online);
  useStore((x) => x); // re-render when status refreshes
  const st = aiStatus();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  const [limit, setLimit] = useState<number | ''>('');
  const ai = settings.ai;
  const reason = gate();

  useEffect(() => {
    void refreshStatus();
  }, [account.email]);
  useEffect(() => {
    if (st) setLimit(st.dailyLimit);
  }, [st?.dailyLimit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (st?.configured && online)
      listModels()
        .then((r) => setModels(r.models))
        .catch(() => setModels([]));
  }, [st?.configured, online]);

  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(null);
  };
  const setAI = (patch: Partial<typeof ai>) => updateSettings({ ai: { ...ai, ...patch } });
  const statusLine = ai.localOnly
    ? ['off', 'Local-only mode — Gemini will never be contacted']
    : !account.email
      ? ['off', 'Not signed in']
      : !st
        ? ['warn', online ? 'Checking…' : 'Offline — status unknown']
        : !st.configured
          ? ['off', 'Not configured']
          : !st.enabled
            ? ['off', 'Configured, disabled']
            : st.lastError
              ? ['warn', `Last error: ${st.lastError}`]
              : reason
                ? ['warn', UNAVAILABLE_TEXT[reason]]
                : [
                    'on',
                    st.lastOkAt
                      ? `Connected · last success ${new Date(st.lastOkAt).toLocaleString()}`
                      : 'Enabled',
                  ];

  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <button className="link" onClick={() => go('/settings')}>
        ← Settings
      </button>
      <div className="eyebrow" style={{ marginTop: 14 }}>
        Settings
      </div>
      <h1 style={{ marginTop: 6 }}>AI & Intelligence</h1>

      <div className="card flat section">
        <h3>On-device engine</h3>
        <p className="small muted">
          Always on. Clothing recognition, background removal, colour analysis, outfit generation and scoring,
          the fashion guide, capsules and insights all run locally — free, private and offline. Results are
          labelled <span className="badge-local">On-device</span>.
        </p>
        <div className="setting">
          <div>
            <div>Local-only mode</div>
            <div className="tiny muted">Never contact Gemini, even if configured.</div>
          </div>
          <Toggle label="Local-only mode" on={ai.localOnly} onChange={(v) => setAI({ localOnly: v })} />
        </div>
      </div>

      <div className="card section" style={{ opacity: ai.localOnly ? 0.55 : 1 }}>
        <div className="row between">
          <h3>Gemini integration</h3>
          <span className="badge-gemini">✦ Optional</span>
        </div>
        <p className="small muted">
          Adds Gemini for harder cases: recognising unusual garments, outfit-photo feedback, free-form
          questions and unconventional ideas. It’s never required and never switched on automatically. If
          Gemini is off, unconfigured, offline, out of quota or erroring, FITMIND uses the on-device engine
          instead.
        </p>

        <div className="setting">
          <span>Connection status</span>
          <span className={`pill ${statusLine[0] === 'on' ? '' : statusLine[0]}`}>
            <span className="dot" />
            {statusLine[1]}
          </span>
        </div>

        {!account.email ? (
          <div className="notice small" style={{ marginTop: 10 }}>
            Sign in first. Your key is encrypted and stored on your FITMIND server, and requests go through it
            — the key is never kept in the browser or in the app bundle.{' '}
            <a href="#/settings">Sign in or create an account</a>
          </div>
        ) : (
          <>
            <div className="setting">
              <div>
                <div>Enable Gemini</div>
                <div className="tiny muted">
                  {st?.configured ? 'Uses your own key and quota.' : 'Add an API key first.'}
                </div>
              </div>
              <Toggle
                label="Enable Gemini"
                disabled={ai.localOnly || !st?.configured || busy !== null}
                on={!!st?.enabled}
                onChange={(v) => run('enable', () => updateAISettings({ enabled: v }))}
              />
            </div>

            <div style={{ padding: '14px 0', borderBottom: '1px solid var(--line)' }}>
              <div className="row between">
                <span>API key</span>
                {st?.keyHint && (
                  <span className="pill">
                    <span className="dot" />
                    Saved · ends {st.keyHint}
                  </span>
                )}
              </div>
              <p className="tiny muted" style={{ margin: '6px 0 10px' }}>
                Get a free key from Google AI Studio:{' '}
                <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">
                  aistudio.google.com/apikey
                </a>
                . Paste it here; it’s sent once over HTTPS to your server, encrypted at rest (AES-256-GCM) and
                never shown again.
              </p>
              <div className="row">
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={st?.configured ? 'Replace key…' : 'Paste your Gemini API key'}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  disabled={ai.localOnly}
                />
                <button
                  className="btn"
                  disabled={!key || busy !== null || ai.localOnly || !online}
                  onClick={() =>
                    run('save', async () => {
                      await saveKey(key);
                      setKey('');
                      toast('Key saved securely. Use “Test connection”, then enable.');
                    })
                  }
                >
                  {busy === 'save' ? <span className="spinner" /> : 'Save'}
                </button>
              </div>
            </div>

            <div className="setting">
              <div>
                <div>Test API connection</div>
                {test && (
                  <div
                    className={`tiny ${test.ok ? '' : ''}`}
                    style={{ color: test.ok ? 'var(--ok)' : 'var(--bad)' }}
                  >
                    {test.message}
                  </div>
                )}
                <div className="tiny muted">Lists available models — uses no tokens.</div>
              </div>
              <button
                className="btn sm ghost"
                disabled={!st?.configured || busy !== null || !online || ai.localOnly}
                onClick={() =>
                  run('test', async () => {
                    setTest(await testConnection());
                    await refreshStatus();
                  })
                }
              >
                {busy === 'test' ? <span className="spinner" /> : 'Test'}
              </button>
            </div>

            <div className="setting">
              <div>
                <div>Model</div>
                <div className="tiny muted">
                  Lighter “flash” models are cheaper and fast enough for styling.
                </div>
              </div>
              <select
                className="input"
                style={{ width: 'auto', maxWidth: 240 }}
                disabled={!st?.configured || ai.localOnly}
                value={st?.model ?? ''}
                onChange={(e) => run('model', () => updateAISettings({ model: e.target.value }))}
              >
                {[
                  ...new Map(
                    [...(st?.model ? [{ id: st.model, label: st.model }] : []), ...models].map((m) => [
                      m.id,
                      m,
                    ]),
                  ).values(),
                ].map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="setting">
              <div>
                <div>Usage</div>
                <div className="tiny muted">
                  Today: {st?.today.requests ?? 0} requests ·{' '}
                  {(st?.today.inputTokens ?? 0) + (st?.today.outputTokens ?? 0)} tokens
                  <br />
                  This month: {st?.month.requests ?? 0} requests ·{' '}
                  {(st?.month.inputTokens ?? 0).toLocaleString()} in /{' '}
                  {(st?.month.outputTokens ?? 0).toLocaleString()} out tokens
                </div>
                <div className="tiny muted">
                  Token counts are reported by Google. Pricing depends on your Google plan; the free tier
                  costs nothing.
                </div>
              </div>
            </div>

            <div className="setting">
              <div>
                <div>Daily request limit</div>
                <div className="tiny muted">
                  FITMIND stops calling Gemini after this many requests per day.
                </div>
              </div>
              <div className="row">
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={1000}
                  style={{ width: 90 }}
                  value={limit}
                  onChange={(e) => setLimit(e.target.value === '' ? '' : Number(e.target.value))}
                />
                <button
                  className="btn sm ghost"
                  disabled={limit === '' || limit === st?.dailyLimit || !st}
                  onClick={() => run('limit', () => updateAISettings({ dailyLimit: Number(limit) }))}
                >
                  Set
                </button>
              </div>
            </div>
          </>
        )}

        <div className="setting">
          <div>
            <div>Ask before using AI</div>
            <div className="tiny muted">
              Confirm every Gemini request. (Photos always require confirmation.)
            </div>
          </div>
          <Toggle label="Ask before using AI" on={ai.askBefore} onChange={(v) => setAI({ askBefore: v })} />
        </div>
        <div className="setting">
          <div>
            <div>Use AI only on Wi-Fi</div>
            <div className="tiny muted">
              Blocks Gemini when the browser reports mobile data or data-saver.
            </div>
          </div>
          <Toggle label="Wi-Fi only" on={ai.wifiOnly} onChange={(v) => setAI({ wifiOnly: v })} />
        </div>
        <div className="setting">
          <div>
            <div>Cached AI results</div>
            <div className="tiny muted">
              Repeated requests are answered from cache instead of calling Gemini again.
            </div>
          </div>
          <button
            className="btn sm ghost"
            onClick={async () => toast(`Cleared ${await clearAICache()} cached results`)}
          >
            Clear cache
          </button>
        </div>
        {st?.configured && (
          <div className="setting">
            <div>
              <div>Remove API key</div>
              <div className="tiny muted">
                Deletes the key and its server-side cache, and disables Gemini.
              </div>
            </div>
            <button
              className="btn sm danger"
              disabled={busy !== null || !online}
              onClick={() =>
                confirm('Remove your Gemini API key?') &&
                run('remove', async () => {
                  await removeKey();
                  setTest(null);
                  toast('Key removed');
                })
              }
            >
              Remove
            </button>
          </div>
        )}
      </div>

      <div className="card flat section small muted">
        <strong style={{ color: 'var(--charcoal)', fontWeight: 500 }}>What gets sent, and when.</strong>{' '}
        Nothing runs in the background. Gemini is only called when you tap an action marked ✦. Photos are sent
        one at a time, resized, and only after you confirm. Text questions include a plain list of your
        wardrobe (names, types, colours) — never your whole photo library. Results are marked{' '}
        <span className="badge-gemini">✦ Gemini</span>.
      </div>
    </div>
  );
}
