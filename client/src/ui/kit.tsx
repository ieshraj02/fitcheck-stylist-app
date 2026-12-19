import { memo, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { cachedImageURL, imageURL } from '../data/images';
import type { ClothingItem } from '../core/types';

// ---------------------------------------------------------------- router
const getHash = () => (typeof location === 'undefined' ? '/' : location.hash.replace(/^#/, '') || '/');
export function useRoute(): string {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener('hashchange', cb);
      return () => window.removeEventListener('hashchange', cb);
    },
    getHash,
    () => '/',
  );
}
export function go(path: string) {
  location.hash = path;
  window.scrollTo({ top: 0 });
}
export function routeParams(route: string, pattern: string): Record<string, string> | null {
  const [path, query = ''] = route.split('?');
  const a = path.split('/').filter(Boolean),
    b = pattern.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < b.length; i++) {
    if (b[i].startsWith(':')) out[b[i].slice(1)] = decodeURIComponent(a[i]);
    else if (a[i] !== b[i]) return null;
  }
  new URLSearchParams(query).forEach((v, k) => (out[k] = v));
  return out;
}

// ---------------------------------------------------------------- toast
let toastMsg = '';
const toastSubs = new Set<() => void>();
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  toastMsg = msg;
  toastSubs.forEach((f) => f());
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMsg = '';
    toastSubs.forEach((f) => f());
  }, 2600);
}
export function Toasts() {
  const m = useSyncExternalStore(
    (cb) => {
      toastSubs.add(cb);
      return () => toastSubs.delete(cb);
    },
    () => toastMsg,
  );
  return m ? (
    <div className="toast" role="status">
      {m}
    </div>
  ) : null;
}

// ---------------------------------------------------------------- images
export const ItemImage = memo(function ItemImage({ item, alt }: { item?: ClothingItem; alt?: string }) {
  const [url, setUrl] = useState<string | undefined>(cachedImageURL(item?.imageId));
  useEffect(() => {
    let live = true;
    if (item?.imageId) imageURL(item.imageId).then((u) => live && setUrl(u));
    else setUrl(undefined);
    return () => {
      live = false;
    };
  }, [item?.imageId]);
  if (!item) return null;
  if (!url) return <ColorBlock hex={item.colors[0]?.hex ?? '#ccc'} />;
  return <img src={url} alt={alt ?? item.name} loading="lazy" draggable={false} />;
});

function ColorBlock({ hex }: { hex: string }) {
  return (
    <div
      style={{
        width: '62%',
        aspectRatio: '1',
        borderRadius: 12,
        background: hex,
        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.06)',
      }}
    />
  );
}

// ---------------------------------------------------------------- bits
export function Sheet({
  open,
  onClose,
  children,
  title,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="scrim" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <div className="row between" style={{ marginBottom: 14 }}>
            <h3>{title}</h3>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              {Icon.close}
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Toggle({
  on,
  onChange,
  disabled,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`toggle ${on ? 'on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}

export function Chips<T extends string>({
  options,
  value,
  onChange,
  labels,
  multi,
  scroll,
  small,
}: {
  options: readonly T[];
  value: T | T[];
  onChange: (v: T | T[]) => void;
  labels?: Partial<Record<T, string>>;
  multi?: boolean;
  scroll?: boolean;
  small?: boolean;
}) {
  const sel = Array.isArray(value) ? value : [value];
  return (
    <div className={`chips ${scroll ? 'scroll' : ''}`}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          className={`chip ${small ? 'sm' : ''} ${sel.includes(o) ? 'on' : ''}`}
          aria-pressed={sel.includes(o)}
          onClick={() =>
            multi ? onChange(sel.includes(o) ? sel.filter((x) => x !== o) : [...sel, o]) : onChange(o)
          }
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

export function Seg<T extends string>({
  options,
  value,
  onChange,
  labels,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labels?: Partial<Record<T, string>>;
}) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button
          key={o}
          role="tab"
          aria-selected={o === value}
          className={o === value ? 'on' : ''}
          onClick={() => onChange(o)}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

export function SourceBadge({ source }: { source: 'local' | 'gemini' }) {
  return source === 'gemini' ? (
    <span className="badge-gemini">✦ Gemini</span>
  ) : (
    <span className="badge-local">On-device</span>
  );
}

export function Swatch({ hex, lg, title }: { hex: string; lg?: boolean; title?: string }) {
  return <span className={`swatch ${lg ? 'lg' : ''}`} style={{ background: hex }} title={title ?? hex} />;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      <div className="muted" style={{ maxWidth: 420, margin: '0 auto' }}>
        {children}
      </div>
    </div>
  );
}

export function PageHead({
  eyebrow,
  title,
  lede,
  right,
}: {
  eyebrow?: string;
  title: ReactNode;
  lede?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="row between" style={{ alignItems: 'flex-end', gap: 16 }}>
      <div>
        {eyebrow && (
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            {eyebrow}
          </div>
        )}
        <h1>{title}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {right}
    </div>
  );
}

export const today = (d = new Date()) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return today(d);
};
export const money = (n?: number) =>
  n === undefined
    ? '—'
    : new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: n < 10 ? 2 : 0,
      }).format(n);

const svg = (d: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {d}
  </svg>
);
export const Icon = {
  home: svg(
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
    </>,
  ),
  wardrobe: svg(
    <>
      <path d="M12 5a2 2 0 1 1 2 2c-1 0-2 .6-2 1.6V9" />
      <path d="M12 9 3 16.5a1 1 0 0 0 .6 1.8h16.8a1 1 0 0 0 .6-1.8Z" />
    </>,
  ),
  spark: svg(
    <>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4" />
      <path d="m6.5 6.5 2 2M15.5 15.5l2 2M6.5 17.5l2-2M15.5 8.5l2-2" />
    </>,
  ),
  calendar: svg(
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>,
  ),
  profile: svg(
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M4.5 20.5c1.4-3.6 4.2-5.5 7.5-5.5s6.1 1.9 7.5 5.5" />
    </>,
  ),
  plus: svg(<path d="M12 5v14M5 12h14" />),
  close: svg(<path d="M6 6l12 12M18 6 6 18" />),
  heart: svg(
    <path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10C19.5 15.4 12 20 12 20Z" />,
  ),
  heartFill: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10C19.5 15.4 12 20 12 20Z" />
    </svg>
  ),
  camera: svg(
    <>
      <path d="M4 8h3l2-2.5h6L17 8h3v11H4Z" />
      <circle cx="12" cy="13" r="3.5" />
    </>,
  ),
  search: svg(
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.5-4.5" />
    </>,
  ),
  refresh: svg(
    <>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 5v6h-6" />
    </>,
  ),
  back: svg(<path d="M15 5 8 12l7 7" />),
  settings: svg(
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 7.5 19.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 14H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 7.5l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 10 3.6V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.6 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3Z" />
    </>,
  ),
  sun: svg(
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>,
  ),
  check: svg(<path d="m5 12.5 4.5 4.5L19 7.5" />),
  bookmark: svg(<path d="M6 3.5h12v17l-6-4-6 4Z" />),
  swap: svg(
    <>
      <path d="M7 7h12l-3-3M17 17H5l3 3" />
    </>,
  ),
};
