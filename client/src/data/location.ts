// Location permission & GPS for weather.
//
// Browsers offer "Allow on every visit" / "Allow this time" (Safari: "Allow
// once"). A one-time grant looks like a fresh 'prompt' on the next visit, so we
// remember that the user granted before; if the permission is back to
// 'prompt', they chose "once" — and we remind them gently, never nag.
// We never trigger the browser prompt without explaining first.

import { useSyncExternalStore } from 'react';
import * as idb from './idb';
import { getState, updateSettings } from './store';
import { fetchForecast, placeName } from './weather';
import { distanceKm } from '../core/forecast';
import { isNative } from './api';
import { Geolocation } from '@capacitor/geolocation';

export type Permission = 'granted' | 'prompt' | 'denied' | 'unsupported';
/** What, if anything, to suggest to the user about location. */
export type Nudge = null | 'ask' | 'once' | 'denied';

export interface LocationStatus {
  permission: Permission;
  nudge: Nudge;
  busy: boolean;
  error?: string;
  /** Session-local: granted during this visit (we can't tell once vs always yet). */
  grantedThisVisit?: boolean;
}

let status: LocationStatus = { permission: 'unsupported', nudge: null, busy: false };
const subs = new Set<() => void>();
const set = (p: Partial<LocationStatus>) => { status = { ...status, ...p }; subs.forEach((f) => f()); };
export const getLocationStatus = () => status;
export function useLocationStatus(): LocationStatus {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => status, () => status);
}

export async function permissionState(): Promise<Permission> {
  if (isNative()) {
    // Android app: the OS permission ("While using the app" / "Only this time" / "Don't allow")
    try {
      const p = await Geolocation.checkPermissions();
      const st = p.coarseLocation ?? p.location;
      return st === 'granted' ? 'granted' : st === 'denied' ? 'denied' : 'prompt';
    } catch { return 'unsupported'; }
  }
  try {
    if (!('geolocation' in navigator)) return 'unsupported';
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    if (!p) return 'unsupported';
    p.onchange = () => { void evaluate(p.state as Permission); };
    return p.state as Permission;
  } catch { return 'unsupported'; }
}

async function everGranted(): Promise<boolean> { return !!(await idb.get<boolean>('kv', 'locEverGranted')); }
async function dismissedUntil(): Promise<number> { return (await idb.get<number>('kv', 'locNudgeDismissed')) ?? 0; }

/** Decide which suggestion (if any) to show for the current permission state. */
export async function nudgeFor(permission: Permission, opts: { everGranted: boolean; source?: 'gps' | 'city' | 'manual'; hasLocation: boolean; dismissedUntil: number; now?: number }): Promise<Nudge> {
  const now = opts.now ?? Date.now();
  if (opts.source === 'city') return null; // they chose a city on purpose
  if (permission === 'granted') return null;
  if (permission === 'denied') return opts.everGranted || !opts.hasLocation ? 'denied' : null;
  if (opts.dismissedUntil > now) return null;
  if (permission === 'prompt') {
    if (opts.everGranted && opts.source === 'gps') return 'once';
    if (!opts.hasLocation) return 'ask';
  }
  return null;
}

async function evaluate(permission?: Permission) {
  const perm = permission ?? (await permissionState());
  const w = getState().settings.weather;
  const nudge = status.grantedThisVisit && perm !== 'denied' ? null : await nudgeFor(perm, {
    everGranted: await everGranted(), source: w.source, hasLocation: w.lat !== undefined, dismissedUntil: await dismissedUntil(),
  });
  set({ permission: perm, nudge });
  return perm;
}

async function position(timeout = 12000): Promise<{ coords: { latitude: number; longitude: number; accuracy: number } }> {
  if (isNative()) {
    try {
      const perm = await Geolocation.checkPermissions();
      if ((perm.coarseLocation ?? perm.location) !== 'granted') {
        const r = await Geolocation.requestPermissions({ permissions: ['coarseLocation'] });
        if ((r.coarseLocation ?? r.location) !== 'granted') throw Object.assign(new Error('denied'), { code: 1 });
      }
      return await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout, maximumAge: 10 * 60000 });
    } catch (e) {
      const msg = String((e as Error).message ?? '');
      throw Object.assign(new Error(msg), { code: (e as { code?: number }).code === 1 || /denied|permission/i.test(msg) ? 1 : 2 });
    }
  }
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: false, timeout, maximumAge: 10 * 60000 }));
}

/**
 * Ask the browser for the location (call only after explaining why).
 * Saves the position, names the place, and fetches the cross-checked forecast.
 */
export async function requestLocation(): Promise<boolean> {
  set({ busy: true, error: undefined });
  try {
    const p = await position();
    await idb.put('kv', true, 'locEverGranted');
    set({ grantedThisVisit: true });
    await applyFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, true);
    await evaluate();
    return true;
  } catch (e) {
    const err = e as { code?: number };
    if (err?.code === 1) { set({ permission: 'denied', nudge: 'denied', error: undefined }); }
    else set({ error: err?.code === 3 ? 'Took too long to find you — try again, or search a city.' : 'Couldn’t get your location — try again, or search a city.' });
    return false;
  } finally { set({ busy: false }); }
}

async function applyFix(lat: number, lon: number, accuracy: number, forceName = false) {
  const w = getState().settings.weather;
  const moved = w.lat === undefined || w.lon === undefined || distanceKm({ lat, lon }, { lat: w.lat, lon: w.lon }) > 3;
  let label = w.source === 'gps' && !moved ? w.label : undefined;
  if (!label || forceName) label = (await placeName(lat, lon)) ?? label;
  await updateSettings({ weather: { ...w, lat, lon, label, accuracy: Math.round(accuracy), source: 'gps' } });
  try { await fetchForecast(lat, lon, label); } catch { /* keep cached */ }
}

/** On app start: silent refresh if allowed "always"; otherwise just decide the nudge. */
export async function initLocation() {
  const perm = await evaluate();
  const w = getState().settings.weather;
  if (perm === 'granted' && w.source !== 'city' && getState().online) {
    // Allowed on every visit: update quietly (no prompt appears)
    try { const p = await position(8000); await applyFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy); return; } catch { /* fall through to cached coords */ }
  }
  if (w.lat !== undefined && w.lon !== undefined && getState().online) {
    const stale = !getState().weather?.fetchedAt || Date.now() - getState().weather!.fetchedAt! > 45 * 60000;
    if (stale) { try { await fetchForecast(w.lat, w.lon, w.label); } catch { /* cached */ } }
  }
}

/** "Not now": hide the ask/once suggestion for a few days. */
export async function dismissNudge(days = 3) {
  await idb.put('kv', Date.now() + days * 86400000, 'locNudgeDismissed');
  set({ nudge: status.nudge === 'denied' ? 'denied' : null });
}

/** Switch back from a chosen city to following the device location. */
export async function useDeviceLocation() {
  await updateSettings({ weather: { ...getState().settings.weather, source: 'gps' } });
  return requestLocation();
}

/** Platform-specific help for turning location on "always". */
export function enableHelp(): { title: string; steps: string[] } {
  if (isNative() && /iPhone|iPad|iPod/.test(navigator.userAgent))
    return { title: 'In the FITMIND app', steps: ['Open Settings → Apps → FITMIND → Location', 'Choose “While Using the App”', 'Precise Location can stay off — approximate is enough'] };
  if (isNative()) return { title: 'In the FITMIND app', steps: ['Open your phone’s Settings → Apps → FITMIND', 'Tap Permissions → Location', 'Choose “Allow only while using the app” (approximate is fine)'] };
  const ua = navigator.userAgent;
  const standalone = matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone;
  if (/iPhone|iPad|iPod/.test(ua)) {
    return standalone
      ? { title: 'On iPhone (installed app)', steps: ['Open Settings → Privacy & Security → Location Services', 'Turn Location Services on, then tap Safari Websites', 'Choose “While Using the App”'] }
      : { title: 'On iPhone (Safari)', steps: ['Tap “aA” in the address bar → Website Settings', 'Set Location to “Allow”', 'Or: Settings → Apps → Safari → Location → “Allow”'] };
  }
  if (/Android/.test(ua)) return { title: 'On Android (Chrome)', steps: ['Tap the icon left of the address (ⓘ or the lock)', 'Tap Permissions → Location', 'Choose “Allow”, and make sure phone Location is on'] };
  if (/Firefox/.test(ua)) return { title: 'In Firefox', steps: ['Click the lock left of the address', 'Clear the blocked Location permission', 'Reload, tap “Allow location”, and tick “Remember this decision”'] };
  if (/Safari/.test(ua) && !/Chrome/.test(ua)) return { title: 'In Safari (Mac)', steps: ['Safari → Settings → Websites → Location', 'Set this site to “Allow”'] };
  return { title: 'In Chrome or Edge', steps: ['Click the icon left of the address (the tune/lock icon)', 'Set Location to “Allow”', 'Reload the page'] };
}
