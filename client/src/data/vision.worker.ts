// Heavy image analysis off the main thread so the UI stays smooth.
import { autoCorrect, segment } from '../core/vision';
import { classify } from '../core/recognize';

self.onmessage = (e: MessageEvent<{ id: number; data: Uint8ClampedArray; width: number; height: number; name: string }>) => {
  const { id, data, width, height, name } = e.data;
  try {
    const c = autoCorrect({ data, width, height });
    const seg = segment(c.pixels);
    const rec = classify(c.pixels, seg.mask, name, seg.confidence);
    const px = c.pixels.data as Uint8ClampedArray;
    (self as unknown as Worker).postMessage({ id, ok: true, pixels: px, corrected: c.corrected, rec }, [px.buffer as ArrayBuffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String(err) });
  }
};
