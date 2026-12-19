import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { init } from './data/store';
import { checkSession, loadServerConf, startSync } from './data/sync';
import { refreshStatus } from './ai/gemini';
import { isNative } from './data/api';
import { protectUserData, scheduleMaintenance } from './data/maintenance';
import { initLocation } from './data/location';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Local data first — the app is fully usable before (or without) any network.
init().then(async () => {
  await loadServerConf();
  startSync();
  void scheduleMaintenance();
  void protectUserData();
  void initLocation();
  await checkSession();
  void refreshStatus();
});

// The Android app already contains every file; the service worker is for browsers.
if ('serviceWorker' in navigator && import.meta.env.PROD && !isNative()) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => undefined));
}
