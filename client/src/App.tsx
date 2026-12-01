import { useEffect, useState } from 'react';
import { useStore } from './data/store';
import { registerConsentHandler, type ConsentRequest } from './ai/gemini';
import { Icon, Sheet, Toasts, routeParams, useRoute } from './ui/kit';
import { Home } from './features/Home';
import { Today } from './features/Today';
import { Wardrobe } from './features/Wardrobe';
import { AddItems, EditItem } from './features/ItemEditor';
import { Generator, Guide } from './features/Style';
import { PaletteStudio } from './features/Palette';
import { Tools, OneItem, Remix, ColourCamera, Battle, Challenges, Capsule } from './features/Creative';
import { Insights, Shopping } from './features/Insights';
import { CalendarPage, Packing, SavedOutfits } from './features/Calendar';
import { Profile, Onboarding } from './features/Profile';
import { Settings, AISettings } from './features/Settings';
import { ConnectPage, PairPage } from './features/Connect';

function Router({ route }: { route: string }) {
  const path = route.split('?')[0];
  const item = routeParams(route, '/item/:id');
  if (item) return <EditItem id={item.id} />;
  switch (path) {
    case '/': return <Home />;
    case '/today': return <Today />;
    case '/wardrobe': return <Wardrobe />;
    case '/wardrobe/add': return <AddItems />;
    case '/style': return <Generator />;
    case '/guide': return <Guide />;
    case '/palette': return <PaletteStudio />;
    case '/tools': return <Tools />;
    case '/creative/one-item': return <OneItem />;
    case '/creative/remix': return <Remix />;
    case '/creative/camera': return <ColourCamera />;
    case '/creative/battle': return <Battle />;
    case '/creative/challenges': return <Challenges />;
    case '/creative/capsule': return <Capsule />;
    case '/insights': return <Insights />;
    case '/shopping': return <Shopping />;
    case '/calendar': return <CalendarPage />;
    case '/calendar/packing': return <Packing />;
    case '/outfits': return <SavedOutfits />;
    case '/profile': return <Profile />;
    case '/profile/onboarding': return <Onboarding />;
    case '/settings': return <Settings />;
    case '/settings/ai': return <AISettings />;
    case '/pair': return <PairPage />;
    case '/connect': return <ConnectPage />;
    default: return <Home />;
  }
}

const NAV: [string, string, keyof typeof Icon, string[]][] = [
  ['/', 'Home', 'home', ['/', '/today']],
  ['/wardrobe', 'Wardrobe', 'wardrobe', ['/wardrobe', '/item']],
  ['/style', 'Style AI', 'spark', ['/style', '/guide', '/palette', '/tools', '/creative', '/insights', '/shopping']],
  ['/calendar', 'Calendar', 'calendar', ['/calendar', '/outfits']],
  ['/profile', 'Profile', 'profile', ['/profile', '/settings', '/connect']],
];

function Consent() {
  const [req, setReq] = useState<(ConsentRequest & { resolve: (v: boolean) => void }) | null>(null);
  useEffect(() => registerConsentHandler((r) => new Promise((resolve) => setReq({ ...r, resolve }))), []);
  const answer = (v: boolean) => { req?.resolve(v); setReq(null); };
  return (
    <Sheet open={!!req} onClose={() => answer(false)} title={req?.title}>
      {req && (
        <div className="stack">
          <div className="notice gemini small">{req.detail}</div>
          {req.sendsImage && <p className="small muted" style={{ margin: 0 }}>Images are only sent with your permission, one at a time. The result is cached so the same photo is never sent twice.</p>}
          <div className="row"><button className="btn ghost" onClick={() => answer(false)}>Use on-device instead</button><button className="btn" onClick={() => answer(true)}>Send to Gemini</button></div>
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
  const active = (prefixes: string[]) => prefixes.some((p) => (p === '/' ? path === '/' : path === p || path.startsWith(p + '/') || path.startsWith(p)));
  const fullscreen = path === '/profile/onboarding';
  if (!ready) return <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}><span className="brand">FITMIND</span></div>;
  return (
    <div className="app">
      {!fullscreen && (
        <header className="topbar">
          <a href="#/" className="brand" aria-label="FITMIND home">FITMIND</a>
          <div className="status-pills">
            {!online && <span className="pill warn" title="Everything keeps working; changes sync when you’re back online."><span className="dot" />Offline</span>}
            {account.email && online && <span className={`pill ${account.syncError ? 'warn' : ''}`} title={account.syncError ?? 'Synced'}><span className="dot" />{account.syncing ? 'Syncing' : account.syncError ? 'Sync paused' : 'Synced'}</span>}
          </div>
        </header>
      )}
      <main key={path}><Router route={route} /></main>
      {!fullscreen && (
        <nav className="nav" aria-label="Main">
          <div className="nav-inner">
            {NAV.map(([href, label, icon, prefixes]) => (
              <a key={href} href={`#${href}`} className={active(prefixes) ? 'active' : ''} aria-current={active(prefixes) ? 'page' : undefined}>{Icon[icon]}<span>{label}</span></a>
            ))}
          </div>
        </nav>
      )}
      <Consent />
      <Toasts />
    </div>
  );
}
