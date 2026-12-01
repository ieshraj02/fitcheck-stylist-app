import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import * as idb from '../data/idb';
import { runLocalMaintenance } from '../data/maintenance';

const DAY = 86400000;
it('deletes useless cache and never user data', async () => {
  const now = Date.now();
  const blob = (n: number) => new Blob(['x'.repeat(n)]);
  await idb.put('items', { id: 'live', updatedAt: now, imageId: 'img-live', originalImageId: 'img-orig' });
  await idb.put('items', { id: 'gone', updatedAt: now - 90 * DAY, deleted: true, imageId: 'img-of-deleted' });
  await idb.put('items', { id: 'recently-gone', updatedAt: now - 5 * DAY, deleted: true });
  await idb.put('wears', { id: 'w1', updatedAt: now - 400 * DAY, itemIds: ['live'], date: '2025-10-01' });
  for (const [id, age] of [['img-live', 30], ['img-orig', 30], ['img-of-deleted', 30], ['img-draft', 0], ['img-replaced', 10]] as const) {
    await idb.put('images', { blob: blob(1000), type: 'image/webp', createdAt: now - age * DAY }, id);
  }
  await idb.put('aiCache', { data: 1, at: now - 40 * DAY }, 'old-answer');
  await idb.put('aiCache', { data: 1, at: now - DAY }, 'new-answer');
  await idb.put('outbox', { store: 'items', id: 'missing' }, 'items:missing');
  await idb.put('outbox', { store: 'items', id: 'live' }, 'items:live');

  const s = await runLocalMaintenance(now);
  expect(s.images).toBe(2);                     // deleted item's photo + replaced photo
  expect(s.imageBytes).toBe(2000);
  expect(await idb.get('images', 'img-live')).toBeTruthy();
  expect(await idb.get('images', 'img-orig')).toBeTruthy();   // original kept for re-editing
  expect(await idb.get('images', 'img-draft')).toBeTruthy();  // a photo still being reviewed
  expect(s.aiCache).toBe(1);
  expect(await idb.get('aiCache', 'new-answer')).toBeTruthy();
  expect(s.tombstones).toBe(1);
  expect(await idb.get('items', 'recently-gone')).toBeTruthy(); // may not have reached other devices yet
  expect(await idb.get('items', 'live')).toBeTruthy();
  expect(await idb.get('wears', 'w1')).toBeTruthy();            // history is user data
  expect(s.outbox).toBe(1);
  expect(await idb.get('outbox', 'items:live')).toBeTruthy();
});
