// Touch-up editor for clothing photos. Auto cut-out first; then one tap on a
// leftover patch removes it (or brings back a missing part), a brush handles
// fine edges, and the result is previewed exactly as it will be saved.

import { useEffect, useRef, useState } from 'react';
import { magicWand, paintMask, rotate90 } from '../core/vision';
import { renderProduct, type StudioState } from '../data/studio';
import { Icon } from './kit';

type Tool = 'tap-remove' | 'tap-keep' | 'brush-remove' | 'brush-keep';

const TOOL_LABEL: Record<Tool, string> = {
  'tap-remove': 'Tap to remove',
  'tap-keep': 'Tap to keep',
  'brush-remove': 'Erase',
  'brush-keep': 'Restore',
};

export function PhotoStudio({
  initial,
  onDone,
  onCancel,
}: {
  initial: StudioState;
  onDone: (s: StudioState) => void;
  onCancel: () => void;
}) {
  const [s, setS] = useState<StudioState>(() => ({ ...initial, mask: initial.mask.slice() }));
  const [tool, setTool] = useState<Tool>('tap-remove');
  const [brush, setBrush] = useState(3); // % of image width
  const [tol, setTol] = useState(8); // ×0.01 OKLab
  const [undo, setUndo] = useState<Uint8Array[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef(0);

  const { width: w, height: h } = s.pixels;

  const draw = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvas.current;
      if (!c) return;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(w, h);
      const d = s.pixels.data,
        m = s.mask,
        o = img.data;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x,
            p = i * 4;
          if (s.keepBackground || m[i]) {
            o[p] = d[p];
            o[p + 1] = d[p + 1];
            o[p + 2] = d[p + 2];
          } else {
            // Removed area: faint original over a checkerboard, so it can be tapped back
            const chk = ((x >> 4) + (y >> 4)) & 1 ? 238 : 226;
            o[p] = chk * 0.72 + d[p] * 0.28;
            o[p + 1] = chk * 0.72 + d[p + 1] * 0.28;
            o[p + 2] = chk * 0.72 + d[p + 2] * 0.28;
          }
          o[p + 3] = 255;
        }
      ctx.putImageData(img, 0, 0);
    });
  };
  useEffect(draw); // redraw on every state change

  const toImg = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * w, y: ((e.clientY - r.top) / r.height) * h };
  };
  const pushUndo = () => setUndo((u) => [...u.slice(-14), s.mask.slice()]);

  const onDown = (e: React.PointerEvent) => {
    if (s.keepBackground) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toImg(e);
    pushUndo();
    if (tool === 'tap-remove' || tool === 'tap-keep') {
      const mask = s.mask.slice();
      magicWand(s.pixels, mask, p.x, p.y, tool === 'tap-keep' ? 1 : 0, tol / 100);
      setS({ ...s, mask });
    } else {
      drawing.current = p;
      paintMask(s.mask, w, h, p.x, p.y, (brush / 100) * w, tool === 'brush-keep' ? 1 : 0);
      draw();
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const p = toImg(e),
      q = drawing.current;
    const r = (brush / 100) * w;
    const steps = Math.max(1, Math.ceil(Math.hypot(p.x - q.x, p.y - q.y) / (r / 2)));
    for (let k = 1; k <= steps; k++)
      paintMask(
        s.mask,
        w,
        h,
        q.x + ((p.x - q.x) * k) / steps,
        q.y + ((p.y - q.y) * k) / steps,
        r,
        tool === 'brush-keep' ? 1 : 0,
      );
    drawing.current = p;
    draw();
  };
  const onUp = () => {
    if (drawing.current) {
      drawing.current = null;
      setS({ ...s, mask: s.mask.slice() });
    }
  };

  const showPreview = async () => {
    const blob = await renderProduct(s);
    setPreview(URL.createObjectURL(blob));
  };
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  return (
    <div className="studio" role="dialog" aria-label="Touch up photo">
      <div className="studio-bar">
        <button className="btn sm ghost" onClick={onCancel}>
          Cancel
        </button>
        <strong style={{ fontWeight: 500 }}>Touch up</strong>
        <button className="btn sm" onClick={() => onDone(s)}>
          Done
        </button>
      </div>

      <div className="studio-stage">
        {preview ? (
          <img src={preview} alt="Final product image" className="studio-canvas" />
        ) : (
          <canvas
            ref={canvas}
            className="studio-canvas"
            style={{ cursor: tool.startsWith('tap') ? 'crosshair' : 'cell', touchAction: 'none' }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            aria-label="Photo — tap areas to remove or keep"
          />
        )}
      </div>

      <div className="studio-tools">
        <div className="seg" style={{ width: '100%', justifyContent: 'space-between' }}>
          <button className={!preview ? 'on' : ''} onClick={() => setPreview(null)}>
            Edit
          </button>
          <button className={preview ? 'on' : ''} onClick={showPreview}>
            Preview result
          </button>
        </div>
        {!preview && !s.keepBackground && (
          <>
            <div className="chips" style={{ justifyContent: 'center' }}>
              {(Object.keys(TOOL_LABEL) as Tool[]).map((t) => (
                <button key={t} className={`chip sm ${tool === t ? 'on' : ''}`} onClick={() => setTool(t)}>
                  {TOOL_LABEL[t]}
                </button>
              ))}
            </div>
            {tool.startsWith('tap') ? (
              <label className="row small" style={{ gap: 10 }}>
                Sensitivity
                <input
                  type="range"
                  min={3}
                  max={18}
                  value={tol}
                  onChange={(e) => setTol(Number(e.target.value))}
                  style={{ flex: 1 }}
                />
              </label>
            ) : (
              <label className="row small" style={{ gap: 10 }}>
                Brush size
                <input
                  type="range"
                  min={1}
                  max={8}
                  value={brush}
                  onChange={(e) => setBrush(Number(e.target.value))}
                  style={{ flex: 1 }}
                />
              </label>
            )}
            <div className="tiny muted" style={{ textAlign: 'center' }}>
              {tool === 'tap-remove'
                ? 'Tap a leftover patch of floor, wall or shadow to remove it.'
                : tool === 'tap-keep'
                  ? 'Tap a faded part of the garment to bring it back.'
                  : 'Drag to paint the edge by hand.'}
            </div>
          </>
        )}
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <button
            className="btn sm ghost"
            disabled={!undo.length}
            onClick={() => {
              const prev = undo[undo.length - 1];
              setUndo(undo.slice(0, -1));
              setS({ ...s, mask: prev });
              setPreview(null);
            }}
          >
            Undo
          </button>
          <button
            className="btn sm ghost"
            onClick={() => {
              const r = rotate90(s.pixels, s.mask);
              const a = rotate90(s.pixels, s.autoMask);
              setS({ ...s, pixels: r.pixels, mask: r.mask, autoMask: a.mask });
              setUndo([]);
              setPreview(null);
            }}
          >
            {Icon.refresh} Rotate
          </button>
          <button
            className="btn sm ghost"
            onClick={() => {
              pushUndo();
              setS({ ...s, mask: s.autoMask.slice(), keepBackground: false });
              setPreview(null);
            }}
          >
            Reset
          </button>
          <button
            className={`btn sm ${s.keepBackground ? '' : 'ghost'}`}
            onClick={() => {
              setS({ ...s, keepBackground: !s.keepBackground });
              setPreview(null);
            }}
          >
            {s.keepBackground ? 'Keeping background' : 'Keep original background'}
          </button>
        </div>
      </div>
    </div>
  );
}
