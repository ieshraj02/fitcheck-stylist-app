import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { init } from './data/store';
import { checkSession, startSync } from './data/sync';
import { refreshStatus } from './ai/gemini';
import { refreshWeatherIfStale } from './data/weather';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Local data first — the app is fully usable before (or without) any network.
init().then(async () => {
  startSync();
  void refreshWeatherIfStale();
  await checkSession();
  void refreshStatus();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => undefined));
}
