// Connecting a phone to the PC that runs FITMIND.
//   PC  → "Use on your phone": a one-time QR code, live device list, revoke.
//   Phone (browser) → the QR opens /pair: use here, or get the Android app.
//   Phone (Android app) → scan the QR in-app; the PC's certificate gets pinned.

import { useEffect, useRef, useState } from 'react';
import { useStore } from '../data/store';
import { api, isNative } from '../data/api';
import { pairWith, parsePairLink, signOut, type PairTarget } from '../data/sync';
import { Icon, PageHead, go, routeParams, toast, useRoute } from '../ui/kit';

interface PairCode {
  code: string;
  expiresAt: number;
  urls: string[];
  qr: string | null;
  pcName: string;
  apk: boolean;
}
interface Device {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
}

export function ConnectPhonePanel({ compact }: { compact?: boolean }) {
  const [pc, setPc] = useState<PairCode | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [now, setNow] = useState(Date.now());
  const [err, setErr] = useState<string>();
  const known = useRef<Set<string> | null>(null);

  const fresh = async () => {
    try {
      setPc(await api<PairCode>('/local/pair-code', { method: 'POST', body: {} }));
      setErr(undefined);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const loadDevices = async () => {
    try {
      const r = await api<{ devices: Device[] }>('/local/devices');
      if (known.current) {
        const added = r.devices.filter((d) => !known.current!.has(d.id));
        if (added.length) {
          toast(`✓ ${added[0].name} connected`);
          void fresh();
        }
      }
      known.current = new Set(r.devices.map((d) => d.id));
      setDevices(r.devices);
    } catch {
      /* offline */
    }
  };
  useEffect(() => {
    void fresh();
    void loadDevices();
  }, []);
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      void loadDevices();
    }, 3000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (pc && now > pc.expiresAt) void fresh();
  }, [now, pc]);

  const left = pc ? Math.max(0, Math.round((pc.expiresAt - now) / 1000)) : 0;
  return (
    <div className="card connect-card">
      <div className="eyebrow">Use FITMIND on your phone</div>
      <div className="connect-grid">
        <div className="qr-box" aria-label="Pairing QR code">
          {pc?.qr ? (
            <div dangerouslySetInnerHTML={{ __html: pc.qr }} />
          ) : (
            <div className="muted small" style={{ padding: 30, textAlign: 'center' }}>
              {err ??
                (pc && !pc.urls.length
                  ? 'This PC isn’t on a network. Connect it to Wi-Fi first.'
                  : 'Preparing…')}
            </div>
          )}
        </div>
        <div className="stack" style={{ gap: 10 }}>
          <ol className="small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            <li>
              Make sure your phone is on the <strong>same Wi-Fi</strong> as this PC.
            </li>
            <li>Scan this code with your phone’s camera.</li>
            <li>
              Choose <strong>Install the Android app</strong> (best for photos and offline), or use it in the
              browser.
            </li>
            <li>
              If the phone warns the connection “isn’t private”, that’s this PC’s own certificate — continue.
            </li>
          </ol>
          {pc && (
            <div className="tiny muted">
              Code <strong style={{ letterSpacing: '0.12em', color: 'var(--ink)' }}>{pc.code}</strong> · works
              once · {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left
            </div>
          )}
          <div className="row wrap">
            <button className="btn sm ghost" onClick={fresh}>
              {Icon.refresh} New code
            </button>
            {pc?.urls[0] && (
              <button
                className="btn sm ghost"
                onClick={() =>
                  navigator.clipboard
                    ?.writeText(pc.urls[0])
                    .then(() => toast('Link copied — paste it into the app on your phone'))
                }
              >
                Copy link
              </button>
            )}
          </div>
          {pc && !pc.apk && !compact && (
            <div className="tiny muted">
              The Android app file isn’t on this PC yet — see the README (“Build the Android app”). The
              browser option works meanwhile.
            </div>
          )}
        </div>
      </div>
      {!compact && (
        <div style={{ marginTop: 16 }}>
          <div className="label" style={{ marginBottom: 6 }}>
            Connected devices
          </div>
          {devices.length ? (
            devices.map((d) => (
              <div key={d.id} className="list-row">
                <span style={{ flex: 1 }} className="small">
                  {d.name}
                  <span className="tiny muted"> · last seen {timeAgo(d.lastSeen)}</span>
                </span>
                <button
                  className="btn sm danger"
                  onClick={async () => {
                    if (confirm(`Disconnect ${d.name}? It will need a new QR code to reconnect.`)) {
                      await api(`/local/devices/${d.id}`, { method: 'DELETE' });
                      void loadDevices();
                      toast('Disconnected');
                    }
                  }}
                >
                  Disconnect
                </button>
              </div>
            ))
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              No phones yet.
            </p>
          )}
          <p className="tiny muted" style={{ marginBottom: 0 }}>
            Your wardrobe, photos and API key stay on this PC and your phone. Phones connect only with a code
            shown here, over an encrypted connection, and you can disconnect them any time.
          </p>
        </div>
      )}
    </div>
  );
}

function timeAgo(t: number) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 2) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** /pair — where the QR code lands in a phone's browser (or the app, via a pasted link). */
export function PairPage() {
  const params = routeParams(useRoute(), '/pair') ?? {};
  const account = useStore((s) => s.account);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const target: PairTarget | null = params.code ? { code: params.code, pin: params.pin } : null;

  if (account.kind === 'owner') {
    return (
      <div className="page">
        <PageHead
          eyebrow="Connect a phone"
          title="This is the PC"
          lede="Scan this code with your phone instead."
        />
        <div className="section">
          <ConnectPhonePanel />
        </div>
      </div>
    );
  }
  if (account.kind === 'device') {
    return (
      <div className="page">
        <PageHead
          eyebrow="Connected"
          title={`Linked to ${account.pcName ?? 'your PC'}`}
          lede="Your wardrobe syncs with your PC automatically."
        />
        <button className="btn section" onClick={() => go('/')}>
          Open FITMIND
        </button>
      </div>
    );
  }
  const useHere = async () => {
    if (!target) return;
    setBusy(true);
    setErr(undefined);
    try {
      const r = await pairWith(target);
      toast(`Connected to ${r.pcName}`);
      go('/');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page" style={{ maxWidth: 640 }}>
      <div className="eyebrow">Connect to your PC</div>
      <h1 style={{ marginTop: 8 }}>How do you want to use FITMIND on this phone?</h1>
      {!target ? (
        <p className="lede">This link is missing its code. Show a new QR code on your PC.</p>
      ) : (
        <div className="stack section" style={{ gap: 14 }}>
          {!isNative() && (
            <a className="card connect-option" href="./download/fitmind.apk" download>
              <div className="row between">
                <h3>Install the Android app</h3>
                <span className="pill">
                  <span className="dot" />
                  Recommended
                </span>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                Works offline, best camera, and connects securely to this PC. After installing, open it, tap{' '}
                <strong>Connect to your PC</strong> and scan the same QR code (it stays valid for 10 minutes).
              </p>
              <span className="small">Download FITMIND.apk →</span>
            </a>
          )}
          <div className="card connect-option">
            <h3>{isNative() ? 'Connect this app' : 'Use it in this browser'}</h3>
            <p className="small muted" style={{ margin: 0 }}>
              Your wardrobe syncs with your PC.{' '}
              {isNative() ? '' : 'Tip: add it to your home screen from the browser menu.'}
            </p>
            <button className="btn" onClick={useHere} disabled={busy}>
              {busy ? <span className="spinner" /> : null} Connect
            </button>
            {err && (
              <div className="notice warn small">
                <span>{err}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** In-app QR scanner (Android app, or any browser) for pairing links. */
export function ScanToConnect({ onDone }: { onDone?: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const stream = useRef<MediaStream | null>(null);
  const handled = useRef(false);

  const finish = async (text: string) => {
    const t = parsePairLink(text);
    if (!t) {
      setMsg(
        'That isn’t a FITMIND pairing code. Show the QR code from your PC (Settings → Use on your phone).',
      );
      handled.current = false;
      return;
    }
    stop();
    setBusy(true);
    setMsg(undefined);
    try {
      const r = await pairWith(t);
      toast(`Connected to ${r.pcName}`);
      onDone?.();
      go('/');
    } catch (e) {
      setMsg(`${(e as Error).message} Make sure your phone is on the same Wi-Fi as the PC.`);
      handled.current = false;
    } finally {
      setBusy(false);
    }
  };

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setActive(false);
  };
  useEffect(() => stop, []);

  const start = async () => {
    setMsg(undefined);
    handled.current = false;
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      setActive(true);
      requestAnimationFrame(async () => {
        const v = video.current!;
        v.srcObject = stream.current;
        await v.play().catch(() => undefined);
        const Detector = (
          window as unknown as {
            BarcodeDetector?: new (o: { formats: string[] }) => {
              detect(s: CanvasImageSource): Promise<{ rawValue: string }[]>;
            };
          }
        ).BarcodeDetector;
        const detector = Detector ? new Detector({ formats: ['qr_code'] }) : null;
        const jsQR = detector ? null : (await import('jsqr')).default;
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        const loop = async () => {
          if (!stream.current || handled.current) return;
          if (v.videoWidth) {
            try {
              let text: string | undefined;
              if (detector) text = (await detector.detect(v))[0]?.rawValue;
              else if (jsQR) {
                const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
                c.width = Math.round(v.videoWidth * k);
                c.height = Math.round(v.videoHeight * k);
                ctx.drawImage(v, 0, 0, c.width, c.height);
                const d = ctx.getImageData(0, 0, c.width, c.height);
                text = jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' })?.data;
              }
              if (text && !handled.current) {
                handled.current = true;
                void finish(text);
                return;
              }
            } catch {
              /* keep scanning */
            }
          }
          setTimeout(loop, 160);
        };
        void loop();
      });
    } catch {
      setMsg('Camera unavailable — paste the link from your PC instead.');
    }
  };

  return (
    <div className="stack" style={{ gap: 12 }}>
      {active ? (
        <div className="camera" style={{ maxHeight: '55dvh' }}>
          <video ref={video} playsInline muted />
          <div className="reticle" style={{ width: '58%', borderRadius: 18 }} />
        </div>
      ) : (
        <button className="btn" onClick={start} disabled={busy}>
          {busy ? <span className="spinner" /> : Icon.camera} Scan the QR code on your PC
        </button>
      )}
      {active && (
        <button className="btn ghost" onClick={stop}>
          Stop camera
        </button>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void finish(paste);
        }}
      >
        <input
          className="input"
          placeholder="…or paste the link from your PC"
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
        />
        <button className="btn ghost" disabled={!paste || busy}>
          Connect
        </button>
      </form>
      {msg && (
        <div className="notice warn small">
          <span>{msg}</span>
        </div>
      )}
      <p className="tiny muted" style={{ margin: 0 }}>
        On your PC, run FITMIND and open <strong>Settings → Use on your phone</strong>, or look at the
        terminal window. Both show the QR code. The phone and PC must be on the same Wi-Fi.
      </p>
    </div>
  );
}

/** Connection card for Settings, adapting to where FITMIND is running. */
export function ConnectionCard() {
  const account = useStore((s) => s.account);
  if (account.kind === 'owner')
    return (
      <div className="section">
        <ConnectPhonePanel />
      </div>
    );
  if (account.kind === 'device') {
    return (
      <div className="card flat section">
        <h3>Your PC</h3>
        <div className="setting">
          <div>
            <div>
              Connected to <strong>{account.pcName}</strong>
            </div>
            <div className="tiny muted">
              {account.syncing
                ? 'Syncing…'
                : (account.syncError ??
                  (account.lastSync
                    ? `Last synced ${new Date(account.lastSync).toLocaleString()}`
                    : 'Syncs when you’re on the same Wi-Fi as your PC'))}
            </div>
          </div>
        </div>
        <button
          className="btn sm danger"
          onClick={async () => {
            if (confirm('Disconnect this phone from your PC? Everything stays on this phone.')) {
              await signOut();
              toast('Disconnected');
            }
          }}
        >
          Disconnect
        </button>
      </div>
    );
  }
  if (isNative() || account.localMode) {
    return (
      <div className="card flat section stack">
        <h3>Connect to your PC</h3>
        <p className="small muted" style={{ margin: 0 }}>
          Optional. Pair with the PC running FITMIND to sync your wardrobe, back up photos, and use your
          Gemini key and both weather sources. Everything already works on this phone without it.
        </p>
        {account.syncError && (
          <div className="notice warn small">
            <span>{account.syncError}</span>
          </div>
        )}
        <ScanToConnect />
      </div>
    );
  }
  return null;
}

export function ConnectPage() {
  const account = useStore((s) => s.account);
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <button className="link" onClick={() => go('/settings')}>
        ← Settings
      </button>
      <PageHead title={account.kind === 'owner' ? 'Use on your phone' : 'Connect to your PC'} />
      {account.kind === 'owner' ? (
        <div className="section">
          <ConnectPhonePanel />
        </div>
      ) : (
        <ConnectionCard />
      )}
    </div>
  );
}
