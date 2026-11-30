// Minimal promise wrapper over IndexedDB. Everything FITMIND knows lives here
// first; the server is only a sync target.

export const STORES = ['items', 'outfits', 'calendar', 'wears', 'trips', 'challenges', 'profile'] as const;
export type SyncStore = (typeof STORES)[number];
type AnyStore = SyncStore | 'kv' | 'images' | 'outbox' | 'aiCache';

const DB_NAME = 'fitmind';
const VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      for (const s of ['kv', 'images', 'outbox', 'aiCache']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

const wrap = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function getAll<T>(store: AnyStore): Promise<T[]> {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAll()) as Promise<T[]>;
}

export async function get<T>(store: AnyStore, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
}

export async function put(store: AnyStore, value: unknown, key?: IDBValidKey): Promise<void> {
  const db = await openDB();
  await wrap(db.transaction(store, 'readwrite').objectStore(store).put(value, key));
}

export async function putMany(store: AnyStore, values: unknown[]): Promise<void> {
  if (!values.length) return;
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const v of values) os.put(v);
  await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}

export async function del(store: AnyStore, key: IDBValidKey): Promise<void> {
  const db = await openDB();
  await wrap(db.transaction(store, 'readwrite').objectStore(store).delete(key));
}

export async function keys(store: AnyStore): Promise<IDBValidKey[]> {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAllKeys());
}

export async function clearAll(): Promise<void> {
  const db = await openDB();
  for (const s of db.objectStoreNames) await wrap(db.transaction(s, 'readwrite').objectStore(s).clear());
}
