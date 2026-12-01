// On-device housekeeping: delete cache that has become useless so the app
// stays fast and small. Never touches your wardrobe, outfits or history.

import * as idb from './idb';
import { STORES } from './idb';
import { forgetImageURL, type StoredImage } from './images';
import type { ClothingItem, SyncMeta } from '../core/types';

const DAY = 86400000;

export interface CleanupStats { images: number; imageBytes: number; aiCache: number; tombstones: number; outbox: number }

export async function runLocalMaintenance(now = Date.now(), opts: { imageGraceMs?: number } = {}): Promise<CleanupStats> {
  const stats: CleanupStats = { images: 0, imageBytes: 0, aiCache: 0, tombstones: 0, outbox: 0 };
  const grace = opts.imageGraceMs ?? DAY;

  // 1. Photos no item refers to (deleted items, replaced or re-edited photos)
  const items = await idb.getAll<ClothingItem>('items');
  const referenced = new Set<string>();
  for (const i of items) {
    if (i.deleted) continue;
    if (i.imageId) referenced.add(i.imageId);
    if (i.originalImageId) referenced.add(i.originalImageId);
  }
  for (const key of await idb.keys('images')) {
    const id = String(key);
    if (referenced.has(id)) continue;
    const img = await idb.get<StoredImage>('images', id);
    if (!img || now - (img.createdAt ?? 0) < grace) continue; // a photo still being reviewed
    stats.imageBytes += img.blob?.size ?? 0;
    await idb.del('images', id);
    forgetImageURL(id);
    stats.images++;
  }

  // 2. Cached AI answers: older than 30 days, and never more than 300
  const aiKeys = await idb.keys('aiCache');
  const entries: { k: IDBValidKey; at: number }[] = [];
  for (const k of aiKeys) {
    const v = await idb.get<{ at?: number }>('aiCache', k);
    entries.push({ k, at: v?.at ?? 0 });
  }
  entries.sort((a, b) => b.at - a.at);
  for (let i = 0; i < entries.length; i++) {
    if (i >= 300 || now - entries[i].at > 30 * DAY) { await idb.del('aiCache', entries[i].k); stats.aiCache++; }
  }

  // 3. Deletion markers that have synced and are old enough to have reached every device
  const queued = new Set((await idb.keys('outbox')).map(String));
  for (const s of STORES) {
    for (const r of await idb.getAll<SyncMeta>(s)) {
      if (r.deleted && now - r.updatedAt > 60 * DAY && !queued.has(`${s}:${r.id}`)) { await idb.del(s, r.id); stats.tombstones++; }
    }
  }

  // 4. Upload-queue entries whose record no longer exists
  for (const k of queued) {
    const [s, ...rest] = k.split(':');
    if (!(STORES as readonly string[]).includes(s) || !(await idb.get(s as (typeof STORES)[number], rest.join(':')))) { await idb.del('outbox', k); stats.outbox++; }
  }

  // 5. Stale forecast copy
  try {
    const t = localStorage.getItem('fm-tomorrow');
    if (t && now - (JSON.parse(t).fetchedAt ?? 0) > 2 * DAY) localStorage.removeItem('fm-tomorrow');
  } catch { /* storage blocked */ }

  await idb.put('kv', now, 'lastMaintenance');
  return stats;
}

/** Once a day, when the device is idle. */
export async function scheduleMaintenance() {
  const last = (await idb.get<number>('kv', 'lastMaintenance')) ?? 0;
  if (Date.now() - last < DAY) return;
  const go = () => { void runLocalMaintenance(); };
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  setTimeout(() => (ric ? ric(go, { timeout: 30000 }) : go()), 20000);
}

/** Ask the browser not to evict the wardrobe under storage pressure. */
export async function protectUserData() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* not supported */ }
}

export async function storageSummary() {
  let usage: number | undefined, quota: number | undefined;
  try { const e = await navigator.storage?.estimate(); usage = e?.usage; quota = e?.quota; } catch { /* unsupported */ }
  let photos = 0, photoBytes = 0;
  for (const k of await idb.keys('images')) { const img = await idb.get<StoredImage>('images', k); photos++; photoBytes += img?.blob?.size ?? 0; }
  return { usage, quota, photos, photoBytes, aiCached: (await idb.keys('aiCache')).length };
}
