// Runs the expensive outfit index off the main thread, so scrolling and
// tapping never stall while FITMIND recounts your outfits.
import { computeOutfitIndex } from '../core/engine/insights';
import type { ClothingItem, WearEvent } from '../core/types';

self.onmessage = (e: MessageEvent<{ id: number; items: ClothingItem[]; wears: WearEvent[] }>) => {
  const { id, items, wears } = e.data;
  (self as unknown as Worker).postMessage({ id, ...computeOutfitIndex(items, wears) });
};
