// The app's reactive state. Reads come from memory; every write goes to
// IndexedDB first, is queued in the outbox for sync, and is broadcast to other
// open tabs — so the wardrobe updates in real time everywhere.

import { useSyncExternalStore } from 'react';
import * as idb from './idb';
import type { SyncStore } from './idb';
import type {
  CalendarEntry, ChallengeState, ClothingItem, SavedOutfit, StyleProfile, SyncMeta, Trip, Weather, WearEvent,
} from '../core/types';
import { emptyProfile, learn, type Signal } from '../core/personal';
import { sampleWardrobe } from '../core/sample';
import { putImageBlob } from './images';

export interface Settings {
  ai: { localOnly: boolean; wifiOnly: boolean; askBefore: boolean; dailyLimit: number };
  weather: { lat?: number; lon?: number; label?: string; units: 'C' | 'F'; source?: 'gps' | 'city' | 'manual'; accuracy?: number };
  hemisphere: 'north' | 'south';
}

export const DEFAULT_SETTINGS: Settings = {
  ai: { localOnly: false, wifiOnly: false, askBefore: true, dailyLimit: 50 },
  weather: { units: 'C' },
  hemisphere: 'north',
};

export interface Account {
  email?: string; lastSync?: number; syncing?: boolean; syncError?: string; serverReachable?: boolean;
  /** owner = this PC itself; device = a phone paired with the PC; account = email login */
  kind?: 'owner' | 'device' | 'account'; pcName?: string; deviceName?: string; localMode?: boolean;
}

export interface State {
  ready: boolean;
  deviceId: string;
  items: ClothingItem[];
  outfits: SavedOutfit[];
  calendar: CalendarEntry[];
  wears: WearEvent[];
  trips: Trip[];
  challenges: ChallengeState[];
  profile: StyleProfile;
  settings: Settings;
  account: Account;
  weather?: Weather;
  online: boolean;
}

let state: State = {
  ready: false, deviceId: '', items: [], outfits: [], calendar: [], wears: [], trips: [], challenges: [],
  profile: emptyProfile(), settings: DEFAULT_SETTINGS, account: {}, online: typeof navigator === 'undefined' ? true : navigator.onLine,
};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const getState = () => state;
export function setState(patch: Partial<State>) { state = { ...state, ...patch }; emit(); }
export function subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); }

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('fitmind') : null;
let onLocalChange: (() => void) | null = null;
/** Sync module registers here to be poked after local writes. */
export function setChangeHook(fn: () => void) { onLocalChange = fn; }

const STORE_KEY: Record<SyncStore, keyof State> = {
  items: 'items', outfits: 'outfits', calendar: 'calendar', wears: 'wears', trips: 'trips', challenges: 'challenges', profile: 'profile',
};

/** Write a synced record locally and queue it for the server. */
export async function write<T extends SyncMeta>(store: SyncStore, rec: T, opts: { fromRemote?: boolean } = {}): Promise<T> {
  const r = opts.fromRemote ? rec : { ...rec, updatedAt: Date.now(), deviceId: state.deviceId };
  await idb.put(store, r);
  if (!opts.fromRemote) await idb.put('outbox', { store, id: r.id }, `${store}:${r.id}`);
  applyToMemory(store, r);
  if (!opts.fromRemote) {
    channel?.postMessage({ store, id: r.id });
    onLocalChange?.();
  }
  return r;
}

/** Apply many synced records with a single state update (no render storm during sync). */
export function applyManyToMemory(changes: { store: SyncStore; rec: SyncMeta }[]) {
  if (!changes.length) return;
  const patch: Partial<State> = {};
  const lists = new Map<keyof State, Map<string, SyncMeta>>();
  for (const { store, rec } of changes) {
    if (store === 'profile') { patch.profile = rec as StyleProfile; continue; }
    const key = STORE_KEY[store];
    if (!lists.has(key)) lists.set(key, new Map((state[key] as SyncMeta[]).map((x) => [x.id, x])));
    const m = lists.get(key)!;
    if (rec.deleted) m.delete(rec.id); else m.set(rec.id, rec);
  }
  for (const [key, m] of lists) (patch as Record<string, unknown>)[key] = [...m.values()];
  setState(patch);
}

export function applyToMemory(store: SyncStore, rec: SyncMeta) {
  if (store === 'profile') { setState({ profile: rec as StyleProfile }); return; }
  const key = STORE_KEY[store];
  const list = (state[key] as SyncMeta[]).filter((x) => x.id !== rec.id);
  if (!rec.deleted) list.push(rec);
  setState({ [key]: list } as Partial<State>);
}

/** Soft delete (tombstone) so the deletion syncs to other devices. */
export async function remove(store: SyncStore, id: string) {
  const key = STORE_KEY[store];
  const cur = (state[key] as SyncMeta[]).find((x) => x.id === id);
  if (!cur) return;
  await write(store, { ...cur, deleted: true });
}

channel?.addEventListener('message', async (e: MessageEvent<{ store: SyncStore; id: string }>) => {
  const rec = await idb.get<SyncMeta>(e.data.store, e.data.id);
  if (rec) applyToMemory(e.data.store, rec);
});

export async function init() {
  let deviceId = await idb.get<string>('kv', 'deviceId');
  if (!deviceId) { deviceId = uid(); await idb.put('kv', deviceId, 'deviceId'); }
  const [items, outfits, calendar, wears, trips, challenges, profiles] = await Promise.all([
    idb.getAll<ClothingItem>('items'), idb.getAll<SavedOutfit>('outfits'), idb.getAll<CalendarEntry>('calendar'),
    idb.getAll<WearEvent>('wears'), idb.getAll<Trip>('trips'), idb.getAll<ChallengeState>('challenges'), idb.getAll<StyleProfile>('profile'),
  ]);
  const settings = { ...DEFAULT_SETTINGS, ...((await idb.get<Settings>('kv', 'settings')) ?? {}) };
  settings.ai = { ...DEFAULT_SETTINGS.ai, ...settings.ai };
  const account = (await idb.get<Account>('kv', 'account')) ?? {};
  const weather = await idb.get<Weather>('kv', 'weather');
  const live = <T extends SyncMeta>(xs: T[]) => xs.filter((x) => !x.deleted);
  const profile = profiles.find((p) => p.id === 'profile');
  setState({
    ready: true, deviceId, items: live(items), outfits: live(outfits), calendar: live(calendar), wears: live(wears),
    trips: live(trips), challenges: live(challenges), profile: profile ? { ...emptyProfile(), ...profile } : emptyProfile(),
    settings, account: { ...account, syncing: false }, weather: weather ? { ...weather, source: 'cached' } : undefined,
  });
  window.addEventListener('online', () => setState({ online: true }));
  window.addEventListener('offline', () => setState({ online: false }));
}

// ------------------------------- actions ----------------------------------

export const saveItem = (i: ClothingItem) => write('items', i);
export const removeItem = (id: string) => remove('items', id);
export const saveOutfit = (o: SavedOutfit) => write('outfits', o);
export const removeOutfit = (id: string) => remove('outfits', id);
export const saveCalendar = (c: CalendarEntry) => write('calendar', c);
export const removeCalendar = (id: string) => remove('calendar', id);
export const saveTrip = (t: Trip) => write('trips', t);
export const removeTrip = (id: string) => remove('trips', id);
export const saveChallenge = (c: ChallengeState) => write('challenges', c);
export const saveProfile = (p: StyleProfile) => write('profile', { ...p, id: 'profile' });

export async function logWear(itemIds: string[], date: string, outfitId?: string) {
  const ev = await write('wears', { id: uid(), updatedAt: Date.now(), itemIds, date, outfitId } as WearEvent);
  await feedback(itemIds, 'worn');
  return ev;
}
export const removeWear = (id: string) => remove('wears', id);

/** Learning loop: interactions shape the style profile. */
export async function feedback(itemIds: string[], signal: Signal, direction?: 'safe' | 'elevated' | 'experimental') {
  const items = state.items.filter((i) => itemIds.includes(i.id));
  if (!items.length) return;
  await saveProfile(learn(state.profile, items, signal, direction));
}

export async function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  await idb.put('kv', settings, 'settings');
  setState({ settings });
}

export async function setAccount(patch: Partial<Account>) {
  const account = { ...state.account, ...patch };
  const { syncing: _s, ...persist } = account;
  await idb.put('kv', persist, 'account');
  setState({ account });
}

export async function setWeather(w: Weather) {
  await idb.put('kv', w, 'weather');
  setState({ weather: w });
}

export async function loadSample() {
  const s = sampleWardrobe();
  for (const item of s.items) {
    const blob = new Blob([s.svgs[item.id]], { type: 'image/svg+xml' });
    const imageId = await putImageBlob(blob);
    await write('items', { ...item, imageId });
  }
  for (const w of s.wears) await write('wears', w);
}

export async function removeSample() {
  for (const i of state.items.filter((x) => x.source === 'sample')) await remove('items', i.id);
  for (const w of state.wears.filter((x) => x.id.startsWith('sample-'))) await remove('wears', w.id);
}

export async function resetLocal() {
  await idb.clearAll();
  location.reload();
}
