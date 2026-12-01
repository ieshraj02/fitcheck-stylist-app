// React glue for the local engine: memoised wardrobe, versatility index and
// a GenContext every feature can share.

import { useMemo } from 'react';
import { useStore } from './store';
import { buildWardrobe, outfitKey, type GenContext } from '../core/engine/generate';
import { indexOutfits, versatilityMap } from '../core/engine/insights';
import { seasonFromDate } from '../core/engine/features';
import type { Season, Weather } from '../core/types';

export function useWardrobe() {
  const items = useStore((s) => s.items);
  const wears = useStore((s) => s.wears);
  return useMemo(() => buildWardrobe(items, wears), [items, wears]);
}

export function useOutfitIndex() {
  const w = useWardrobe();
  return useMemo(() => {
    const index = indexOutfits(w);
    return { index, versatility: versatilityMap(index, w) };
  }, [w]);
}

export function useSeason(): Season {
  const hemi = useStore((s) => s.settings.hemisphere);
  return seasonFromDate(new Date(), hemi === 'south');
}

export function useGenContext(): GenContext {
  const wardrobe = useWardrobe();
  const profile = useStore((s) => s.profile);
  const calendar = useStore((s) => s.calendar);
  const wears = useStore((s) => s.wears);
  const { versatility } = useOutfitIndex();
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
    return { wardrobe, profile, versatility, recentKeys };
  }, [wardrobe, profile, versatility, calendar, wears]);
}

export function useWeatherOrSeason(): Weather | undefined {
  return useStore((s) => s.weather);
}
