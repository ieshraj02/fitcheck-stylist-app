// React glue for the local engine: the shared wardrobe, the outfit index
// (computed in a background worker) and the context every feature uses.

import { useMemo, useSyncExternalStore } from 'react';
import { getState, subscribe, useStore } from './store';
import { buildWardrobe, outfitKey, type GenContext } from '../core/engine/generate';
import { computeOutfitIndex, type OutfitIndex } from '../core/engine/insights';
import { seasonFromDate } from '../core/engine/features';
import type { ClothingItem, Season, Weather, WearEvent } from '../core/types';

export function useWardrobe() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  return useMemo(() => buildWardrobe(items, wears), [items, wears]);
}

// ---------------------------------------------------------------------------
// Outfit index: one shared result for every screen, recomputed in a worker
// shortly after the wardrobe changes. Screens show the last result meanwhile.
// ---------------------------------------------------------------------------

interface IndexResult { index: OutfitIndex; versatility: Record<string, number>; ready: boolean }

let result: IndexResult = { index: { count: 0, perItem: {}, sampled: false, top: [] }, versatility: {}, ready: false };
const listeners = new Set<() => void>();
let lastInput: { items: ClothingItem[]; wears: WearEvent[] } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let worker: Worker | null | undefined;
let jobId = 0;

/**
 * Versatility only feeds the "Versatility" score bar, never which looks are
 * chosen. It's kept in one stable object updated in place, so a finished index
 * doesn't make every screen regenerate its outfits.
 */
const liveVersatility: Record<string, number> = {};

function publish(next: Omit<IndexResult, 'ready'>) {
  for (const k of Object.keys(liveVersatility)) delete liveVersatility[k];
  Object.assign(liveVersatility, next.versatility);
  result = { ...next, ready: true };
  listeners.forEach((l) => l());
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { if (e.data.id === jobId) publish(e.data); };
    worker.onerror = () => { worker = null; };
  } catch { worker = null; }
  return worker;
}

/** Recompute when items/wears actually changed (same arrays → nothing to do). */
function scheduleIndex() {
  const { items, wears } = getState();
  if (lastInput && lastInput.items === items && lastInput.wears === wears) return;
  lastInput = { items, wears };
  clearTimeout(timer);
  // Small delay: a sync or batch of edits produces many changes in a row
  timer = setTimeout(() => {
    const w = getWorker();
    jobId++;
    if (w) w.postMessage({ id: jobId, items, wears });
    else publish(computeOutfitIndex(items, wears)); // no worker support: compute here
  }, result.ready ? 400 : 0);
}

subscribe(scheduleIndex);

export function useOutfitIndex(): IndexResult {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); scheduleIndex(); return () => listeners.delete(cb); },
    () => result,
    () => result,
  );
}

// ---------------------------------------------------------------------------

export function useSeason(): Season {
  const hemi = useStore((s) => s.settings.hemisphere);
  return seasonFromDate(new Date(), hemi === 'south');
}

export function useGenContext(): GenContext {
  const wardrobe = useWardrobe();
  const profile = useStore((s) => s.profile);
  const calendar = useStore((s) => s.calendar);
  const wears = useStore((s) => s.wears);
  return useMemo(() => {
    // Outfits worn or planned in the last 10 days are de-prioritised (no repeats)
    const cutoff = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
    const recentKeys = new Set<string>();
    for (const c of calendar) if (c.date >= cutoff && c.outfit) recentKeys.add(outfitKey(c.outfit));
    for (const w of wears) if (w.date >= cutoff) {
      const items: Record<string, string> = {};
      for (const id of w.itemIds) { const f = wardrobe.byId.get(id); if (f) items[f.slot] = id; }
      recentKeys.add(outfitKey({ items }));
    }
    scheduleIndex();
    return { wardrobe, profile, versatility: liveVersatility, recentKeys };
  }, [wardrobe, profile, calendar, wears]);
}

export function useWeatherOrSeason(): Weather | undefined {
  return useStore((s) => s.weather);
}
