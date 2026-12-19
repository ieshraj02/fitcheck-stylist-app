import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { useStore } from './data/store';
import { registerConsentHandler, type ConsentRequest } from './ai/gemini';
import { Icon, Sheet, Toasts, routeParams, useRoute } from './ui/kit';
// The screens people open first load with the app…
import { Home } from './features/Home';
import { Today } from './features/Today';
import { Wardrobe } from './features/Wardrobe';

// …everything else loads the first time it's opened, so phones start faster.
function screen<P extends object>(load: () => Promise<Record<string, unknown>>, name: string) {
  return lazy(async () => ({ default: (await load())[name] as ComponentType<P> }));
}
const AddItems = screen(() => import('./features/ItemEditor'), 'AddItems');
const EditItem = screen<{ id: string }>(() => import('./features/ItemEditor'), 'EditItem');
const Generator = screen(() => import('./features/Style'), 'Generator');
const Guide = screen(() => import('./features/Style'), 'Guide');
const PaletteStudio = screen(() => import('./features/Palette'), 'PaletteStudio');
const Tools = screen(() => import('./features/Creative'), 'Tools');
const OneItem = screen(() => import('./features/Creative'), 'OneItem');
const Remix = screen(() => import('./features/Creative'), 'Remix');
const ColourCamera = screen(() => import('./features/Creative'), 'ColourCamera');
const Battle = screen(() => import('./features/Creative'), 'Battle');
const Challenges = screen(() => import('./features/Creative'), 'Challenges');
const Capsule = screen(() => import('./features/Creative'), 'Capsule');
const Insights = screen(() => import('./features/Insights'), 'Insights');
const Shopping = screen(() => import('./features/Insights'), 'Shopping');
const CalendarPage = screen(() => import('./features/Calendar'), 'CalendarPage');
const Packing = screen(() => import('./features/Calendar'), 'Packing');
const SavedOutfits = screen(() => import('./features/Calendar'), 'SavedOutfits');
const Profile = screen(() => import('./features/Profile'), 'Profile');
const Onboarding = screen(() => import('./features/Profile'), 'Onboarding');
const Settings = screen(() => import('./features/Settings'), 'Settings');
const AISettings = screen(() => import('./features/Settings'), 'AISettings');
const ConnectPage = screen(() => import('./features/Connect'), 'ConnectPage');
const PairPage = screen(() => import('./features/Connect'), 'PairPage');

function Router({ route }: { route: string }) {
  const path = route.split('?')[0];
  const item = routeParams(route, '/item/:id');
  if (item) return <EditItem id={item.id} />;
  switch (path) {
    case '/':
      return <Home />;
    case '/today':
      return <Today />;
    case '/wardrobe':
      return <Wardrobe />;
    case '/wardrobe/add':
      return <AddItems />;
    case '/style':
      return <Generator />;
    case '/guide':
      return <Guide />;
    case '/palette':
      return <PaletteStudio />;
    case '/tools':
      return <Tools />;
    case '/creative/one-item':
      return <OneItem />;
    case '/creative/remix':
      return <Remix />;
    case '/creative/camera':
      return <ColourCamera />;
    case '/creative/battle':
      return <Battle />;
    case '/creative/challenges':
      return <Challenges />;
    case '/creative/capsule':
      return <Capsule />;
    case '/insights':
      return <Insights />;
    case '/shopping':
      return <Shopping />;
    case '/calendar':
      return <CalendarPage />;
    case '/calendar/packing':
      return <Packing />;
    case '/outfits':
      return <SavedOutfits />;
    case '/profile':
      return <Profile />;
    case '/profile/onboarding':
      return <Onboarding />;
    case '/settings':
      return <Settings />;
    case '/settings/ai':
      return <AISettings />;
    case '/pair':
      return <PairPage />;
    case '/connect':
      return <ConnectPage />;
    default:
      return <Home />;
  }
}

const NAV: [string, string, keyof typeof Icon, string[]][] = [
  ['/', 'Home', 'home', ['/', '/today']],
  ['/wardrobe', 'Wardrobe', 'wardrobe', ['/wardrobe', '/item']],
  [
    '/style',
    'Style AI',
    'spark',
    ['/style', '/guide', '/palette', '/tools', '/creative', '/insights', '/shopping'],
  ],
  ['/calendar', 'Calendar', 'calendar', ['/calendar', '/outfits']],
  ['/profile', 'Profile', 'profile', ['/profile', '/settings', '/connect']],
];

function Consent() {
  const [req, setReq] = useState<(ConsentRequest & { resolve: (v: boolean) => void }) | null>(null);
  useEffect(() => registerConsentHandler((r) => new Promise((resolve) => setReq({ ...r, resolve }))), []);
  const answer = (v: boolean) => {
    req?.resolve(v);
    setReq(null);
  };
  return (
    <Sheet open={!!req} onClose={() => answer(false)} title={req?.title}>
      {req && (
        <div className="stack">
          <div className="notice gemini small">{req.detail}</div>
          {req.sendsImage && (
            <p className="small muted" style={{ margin: 0 }}>
              Images are only sent with your permission, one at a time. The result is cached so the same photo
              is never sent twice.
            </p>
          )}
          <div className="row">
            <button className="btn ghost" onClick={() => answer(false)}>
              Use on-device instead
            </button>
            <button className="btn" onClick={() => answer(true)}>
              Send to Gemini
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

export function App() {
  const route = useRoute();
  const ready = useStore((s) => s.ready);
  const online = useStore((s) => s.online);
  const account = useStore((s) => s.account);
  const path = route.split('?')[0];
  const active = (prefixes: string[]) =>
    prefixes.some((p) =>
      p === '/' ? path === '/' : path === p || path.startsWith(p + '/') || path.startsWith(p),
    );
  const fullscreen = path === '/profile/onboarding';
  if (!ready)
    return (
      <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
        <span className="brand">FITMIND</span>
      </div>
    );
  return (
    <div className="app">
      {!fullscreen && (
        <header className="topbar">
          <a href="#/" className="brand" aria-label="FITMIND home">
            FITMIND
          </a>
          <div className="status-pills">
            {!online && (
              <span
                className="pill warn"
                title="Everything keeps working; changes sync when you’re back online."
              >
                <span className="dot" />
                Offline
              </span>
            )}
            {account.email && online && (
              <span
                className={`pill ${account.syncError ? 'warn' : ''}`}
                title={account.syncError ?? 'Synced'}
              >
                <span className="dot" />
                {account.syncing ? 'Syncing' : account.syncError ? 'Sync paused' : 'Synced'}
              </span>
            )}
          </div>
        </header>
      )}
      <main key={path}>
        <Suspense
          fallback={
            <div className="page">
              <span className="spinner" />
            </div>
          }
        >
          <Router route={route} />
        </Suspense>
      </main>
      {!fullscreen && (
        <nav className="nav" aria-label="Main">
          <div className="nav-inner">
            {NAV.map(([href, label, icon, prefixes]) => (
              <a
                key={href}
                href={`#${href}`}
                className={active(prefixes) ? 'active' : ''}
                aria-current={active(prefixes) ? 'page' : undefined}
              >
                {Icon[icon]}
                <span>{label}</span>
              </a>
            ))}
          </div>
        </nav>
      )}
      <Consent />
      <Toasts />
    </div>
  );
}
