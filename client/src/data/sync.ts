// Background synchronisation. The device is always the source of truth for
// the user; the server merges changes from every device.
//
// Conflict resolution:
//  • Records: last-writer-wins on `updatedAt`, ties broken by `deviceId` —
//    deterministic, so every device converges on the same value.
//  • Deletions are tombstones (deleted: true) and sync like any other edit.
//  • Wear history is append-only (one record per wear), so counts from two
//    devices add up instead of overwriting each other.
//  • Images are content-addressed (SHA-256), so they can never conflict.

import * as idb from './idb';
import { STORES, type SyncStore } from './idb';
import { api, ApiError, configureServer, isNative, serverConf } from './api';
import { registerPlugin } from '@capacitor/core';

/** Native certificate pinning (Android app only). */
const Pinning = registerPlugin<{ setPin(o: { host: string; pin: string }): Promise<void>; clear(): Promise<void> }>('Pinning');
import { applyManyToMemory, applyToMemory, getState, setAccount, setChangeHook } from './store';
import { setRemoteImageFetcher, type StoredImage } from './images';
import type { ClothingItem, SyncMeta } from '../core/types';

interface Change { store: SyncStore; rec: SyncMeta }

export function newer(a: SyncMeta, b: SyncMeta | undefined): boolean {
  if (!b) return true;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return (a.deviceId ?? '') > (b.deviceId ?? '');
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

export function scheduleSync(delay = 1500) {
  if (!getState().account.email) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delay);
}

export async function syncNow(): Promise<void> {
  const { account, online } = getState();
  if (!account.email || running || !online) return;
  running = true;
  await setAccount({ syncing: true, syncError: undefined });
  try {
    await pushImages();
    await push();
    await pull();
    await setAccount({ syncing: false, lastSync: Date.now(), serverReachable: true });
  } catch (e) {
    const err = e as ApiError;
    if (err.status === 401) await setAccount({ email: undefined, syncing: false, syncError: 'Signed out — sign in again to sync.' });
    else await setAccount({ syncing: false, syncError: err.code === 'offline' ? 'Offline — changes are saved on this device.' : err.message, serverReachable: err.code !== 'offline' });
  } finally {
    running = false;
  }
}

async function push() {
  const queued = await idb.keys('outbox');
  for (let i = 0; i < queued.length; i += 100) {
    const batch = queued.slice(i, i + 100) as string[];
    const changes: Change[] = [];
    for (const k of batch) {
      const [store, ...rest] = k.split(':');
      const rec = await idb.get<SyncMeta>(store as SyncStore, rest.join(':'));
      if (rec) changes.push({ store: store as SyncStore, rec });
    }
    const res = await api<{ conflicts: Change[] }>('/sync/push', { body: { deviceId: getState().deviceId, changes } });
    // Server had a newer version: adopt it.
    for (const c of res.conflicts) await applyRemote(c);
    for (const k of batch) await idb.del('outbox', k);
  }
}

async function pull() {
  let cursor = (await idb.get<number>('kv', 'syncCursor')) ?? 0;
  for (let guard = 0; guard < 50; guard++) {
    const res = await api<{ changes: Change[]; cursor: number; more: boolean }>(`/sync/pull?since=${cursor}`);
    const applied: Change[] = [];
    for (const c of res.changes) if (await applyRemote(c, false)) applied.push(c);
    applyManyToMemory(applied);
    cursor = res.cursor;
    await idb.put('kv', cursor, 'syncCursor');
    if (!res.more) break;
  }
}

async function applyRemote(c: Change, render = true): Promise<boolean> {
  if (!STORES.includes(c.store)) return false;
  const local = await idb.get<SyncMeta>(c.store, c.rec.id);
  if (!newer(c.rec, local)) return false;
  await idb.put(c.store, c.rec);
  if (render) applyToMemory(c.store, c.rec);
  return true;
}

async function pushImages() {
  const items = getState().items as ClothingItem[];
  const ids = new Set<string>();
  for (const i of items) { if (i.imageId) ids.add(i.imageId); if (i.originalImageId) ids.add(i.originalImageId); }
  for (const id of ids) {
    const img = await idb.get<StoredImage>('images', id);
    if (!img || img.uploaded) continue;
    await api(`/images/${id}`, { method: 'PUT', raw: img.blob, contentType: img.type || 'application/octet-stream', timeout: 60000 });
    await idb.put('images', { ...img, uploaded: true }, id);
  }
}

export function startSync() {
  setChangeHook(() => scheduleSync());
  setRemoteImageFetcher(async (id) => (getState().account.email ? api<Blob>(`/images/${id}`) : undefined));
  window.addEventListener('online', () => scheduleSync(300));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(500); });
  setInterval(() => { if (document.visibilityState === 'visible') scheduleSync(0); }, 60000);
  scheduleSync(800);
}

async function queueEverything() {
  for (const s of STORES) {
    const recs = await idb.getAll<SyncMeta>(s);
    for (const r of recs) await idb.put('outbox', { store: s, id: r.id }, `${s}:${r.id}`);
  }
  await idb.put('kv', 0, 'syncCursor');
}

export async function signIn(email: string, password: string, mode: 'login' | 'register') {
  await api(`/auth/${mode}`, { body: { email, password } });
  // A new account on this device: queue everything local for upload.
  await queueEverything();
  await setAccount({ email: email.toLowerCase(), syncError: undefined });
  await syncNow();
}

export async function signOut() {
  const { token } = serverConf();
  if (token) {
    await api('/devices/self', { method: 'DELETE' }).catch(() => undefined);
    await forgetServer();
  } else await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
  await setAccount({ email: undefined, lastSync: undefined, kind: undefined, pcName: undefined, deviceName: undefined });
}

// ---------------------------------------------------------------------------
// Pairing this phone with a PC (QR code)
// ---------------------------------------------------------------------------

export interface PairTarget { origin?: string; code: string; pin?: string }

/** Parse a FITMIND pairing link: https://<pc>:8443/#/pair?code=XXXX&pin=YYYY */
export function parsePairLink(text: string): PairTarget | null {
  try {
    const u = new URL(text.trim());
    if (u.protocol !== 'https:') return null;
    const q = new URLSearchParams(u.hash.split('?')[1] ?? '');
    const code = q.get('code');
    if (!code || !/^[A-Za-z2-7]{8}$/.test(code)) return null;
    return { origin: u.origin, code, pin: q.get('pin') ?? undefined };
  } catch { return null; }
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : 'Browser';
  return isNative() ? `${kind} (app)` : kind;
}

export async function pairWith(t: PairTarget): Promise<{ pcName: string }> {
  if (t.origin && isNative()) {
    // Trust this PC's certificate — and only it — from now on (pinned natively)
    const host = new URL(t.origin).host;
    if (!t.pin) throw new ApiError(400, 'no-pin', 'This QR code is missing the security pin. Show a new one on your PC.');
    await Pinning.setPin({ host, pin: t.pin });
  }
  configureServer({ origin: t.origin && isNative() ? t.origin : undefined });
  const r = await api<{ token: string; pcName: string }>('/pair', { body: { code: t.code, deviceName: deviceName() } });
  const conf = { origin: isNative() ? t.origin : undefined, token: r.token, pin: t.pin, pcName: r.pcName };
  await idb.put('kv', conf, 'server');
  configureServer(conf);
  await queueEverything();
  await setAccount({ email: r.pcName, kind: 'device', pcName: r.pcName, deviceName: deviceName(), syncError: undefined });
  await syncNow();
  return { pcName: r.pcName };
}

async function forgetServer() {
  await idb.del('kv', 'server');
  configureServer({});
  if (isNative()) await Pinning.clear().catch(() => undefined);
}

export async function loadServerConf() {
  const c = await idb.get<{ origin?: string; token?: string }>('kv', 'server');
  if (c) configureServer(c);
}

export async function checkSession() {
  try {
    const me = await api<{ email: string | null; kind: 'owner' | 'device' | 'account' | null; pcName?: string; deviceName?: string; localMode?: boolean }>('/auth/me', { timeout: 5000 });
    const email = me.kind === 'owner' ? `This PC${me.pcName ? ` (${me.pcName})` : ''}` : me.kind === 'device' ? me.pcName : me.email;
    await setAccount({ email: email ?? undefined, kind: me.kind ?? undefined, pcName: me.pcName, deviceName: me.deviceName, localMode: !!me.localMode, serverReachable: true });
  } catch (e) {
    const err = e as ApiError;
    if (err.status === 401 && serverConf().token) {
      // The PC revoked this phone
      await forgetServer();
      await setAccount({ email: undefined, kind: undefined, syncError: 'This phone was disconnected from your PC. Scan a new QR code to reconnect.' });
      return;
    }
    await setAccount({ serverReachable: err.code !== 'offline' });
  }
}
