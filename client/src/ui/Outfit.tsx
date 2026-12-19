import { memo, useState } from 'react';
import { useStore, saveOutfit, logWear, saveCalendar, feedback, uid } from '../data/store';
import { useGenContext } from '../data/engine';
import { swapPiece } from '../core/engine/generate';
import {
  CATEGORY_LABEL,
  OCCASION_LABEL,
  type ClothingItem,
  type GenerateRequest,
  type GeneratedOutfit,
  type Outfit,
  type ScoreBreakdown,
  type Slot,
} from '../core/types';
import { ItemImage, Icon, SourceBadge, today, toast, addDays, Sheet } from './kit';
import { geminiReady } from '../ai/gemini';
import { explainWithGemini } from '../ai/tasks';

const ORDER: Slot[] = ['outerwear', 'top', 'onepiece', 'bottom', 'shoes', 'accessory', 'bag'];

/** Memoised: lists of earlier looks don't redraw when a new look arrives. */
export const OutfitBoard = memo(function OutfitBoard({
  outfit,
  onSlot,
  compact,
}: {
  outfit: Outfit;
  onSlot?: (s: Slot) => void;
  compact?: boolean;
}) {
  const items = useStore((s) => s.items);
  const byId = new Map(items.map((i) => [i.id, i]));
  const slots = ORDER.filter((s) => outfit.items[s]);
  return (
    <div
      className={`board ${compact ? 'compact' : ''} ${!compact && !outfit.items.outerwear ? 'no-outer' : ''} ${!compact && !outfit.items.accessory && !outfit.items.bag ? 'no-side' : ''}`}
    >
      {slots.map((s) => {
        const it = outfit.items[s] ? byId.get(outfit.items[s]!) : undefined;
        if (!it) return null;
        return (
          <button
            key={s}
            className={`slot s-${s}`}
            onClick={() => onSlot?.(s)}
            aria-label={onSlot ? `Swap ${it.name}` : it.name}
            title={onSlot ? `Tap to swap the ${s}` : it.name}
            style={{ cursor: onSlot ? 'pointer' : 'default' }}
          >
            <ItemImage item={it} />
            {!compact && (
              <span className="slot-label">{onSlot ? `Swap ${s}` : CATEGORY_LABEL[it.category]}</span>
            )}
          </button>
        );
      })}
    </div>
  );
});

export function ScoreRing({ v }: { v: number }) {
  return (
    <div className="score-ring" style={{ ['--v' as string]: v }} aria-label={`Outfit score ${v} out of 100`}>
      <span>{v}</span>
    </div>
  );
}

export function ScoreBars({ score }: { score: ScoreBreakdown }) {
  const rows: [string, number][] = [
    ['Colour', score.color],
    ['Proportion', score.proportion],
    ['Occasion', score.occasion],
    ['Weather', score.weather],
    ['Versatility', score.versatility],
    ['Personal fit', score.personal],
  ];
  return (
    <div className="bars">
      {rows.map(([k, v]) => [
        <span key={k + 'l'} className="muted">
          {k}
        </span>,
        <div key={k + 'b'} className="bar">
          <i style={{ width: `${v}%` }} />
        </div>,
        <span key={k + 'v'} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {v}
        </span>,
      ])}
    </div>
  );
}

const DIR_TITLE = { safe: 'Safe', elevated: 'Elevated', experimental: 'Experimental' } as const;
const DIR_NOTE = {
  safe: 'Classic and hard to get wrong.',
  elevated: 'More considered — depth, texture, finish.',
  experimental: 'Unexpected, but intentional.',
} as const;

export function OutfitCard({
  look,
  req,
  onChange,
  showDirection = true,
  source = 'local',
}: {
  look: GeneratedOutfit;
  req: GenerateRequest;
  onChange?: (o: GeneratedOutfit) => void;
  showDirection?: boolean;
  source?: 'local' | 'gemini';
}) {
  const ctx = useGenContext();
  const items = useStore((s) => s.items);
  const [seen, setSeen] = useState<Record<string, string[]>>({});
  const [saved, setSaved] = useState(false);
  const [sched, setSched] = useState(false);
  const [why, setWhy] = useState<{ text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pieces = Object.values(look.items)
    .map((id) => items.find((i) => i.id === id))
    .filter(Boolean) as ClothingItem[];

  const swap = (slot: Slot) => {
    if (!onChange) return;
    const cur = look.items[slot];
    const history = [...(seen[slot] ?? []), ...(cur ? [cur] : [])];
    let next = swapPiece(look, slot, req, ctx, history);
    if (!next) {
      // cycled through everything — start over
      next = swapPiece(look, slot, req, ctx, cur ? [cur] : []);
      setSeen({ ...seen, [slot]: [] });
      if (!next) {
        toast(`No other ${slot} in your wardrobe`);
        return;
      }
    } else setSeen({ ...seen, [slot]: history });
    onChange({ ...next, direction: look.direction });
  };

  const save = async () => {
    await saveOutfit({
      id: uid(),
      updatedAt: Date.now(),
      name: `${DIR_TITLE[look.direction]} ${OCCASION_LABEL[req.occasion].toLowerCase()} look`,
      items: look.items,
      direction: look.direction,
      occasion: req.occasion,
      favorite: false,
      createdAt: Date.now(),
      source,
    });
    await feedback(
      pieces.map((p) => p.id),
      'saved',
      look.direction,
    );
    setSaved(true);
    toast('Saved to your outfits');
  };
  const wear = async () => {
    await logWear(
      pieces.map((p) => p.id),
      today(),
    );
    toast('Logged as worn today');
  };
  const schedule = async (date: string) => {
    await saveCalendar({
      id: uid(),
      updatedAt: Date.now(),
      date,
      outfit: { items: look.items, direction: look.direction },
      occasion: req.occasion,
      worn: false,
    });
    setSched(false);
    toast(`Planned for ${new Date(date + 'T12:00').toLocaleDateString(undefined, { weekday: 'long' })}`);
  };
  const explain = async () => {
    setBusy(true);
    const r = await explainWithGemini(
      pieces,
      OCCASION_LABEL[req.occasion],
      look.reasons.map((x) => x.text),
    );
    setBusy(false);
    if (r) setWhy({ text: r.value });
    else toast('Gemini unavailable — showing the on-device explanation');
  };

  return (
    <article className="outfit card">
      {showDirection && (
        <div className="row between">
          <div>
            <div className="dir-label">{DIR_TITLE[look.direction]}</div>
            <div className="muted small">{DIR_NOTE[look.direction]}</div>
          </div>
          <ScoreRing v={look.score.total} />
        </div>
      )}
      <OutfitBoard outfit={look} onSlot={onChange ? swap : undefined} />
      {onChange && (
        <div className="row wrap tiny muted" style={{ marginTop: -6, gap: 10 }}>
          <span>Tap any piece to swap just that piece.</span>
          {(['outerwear', 'accessory', 'bag'] as Slot[])
            .filter((s) => !look.items[s] && ctx.wardrobe.bySlot[s].length)
            .map((s) => (
              <button key={s} className="link tiny" onClick={() => swap(s)}>
                + add {s}
              </button>
            ))}
        </div>
      )}
      <div>
        <div className="row between" style={{ marginBottom: 8 }}>
          <span className="eyebrow">Why it works</span>
          <SourceBadge source={why ? 'gemini' : source} />
        </div>
        {why ? (
          <p style={{ margin: 0, fontSize: 14 }}>{why.text}</p>
        ) : (
          <ul className="reasons">
            {look.reasons.slice(0, 5).map((r, i) => (
              <li key={i} className={r.kind === 'warning' ? 'warning' : ''}>
                {r.text}
              </li>
            ))}
          </ul>
        )}
      </div>
      <details>
        <summary className="small muted" style={{ cursor: 'pointer' }}>
          Outfit Score breakdown
        </summary>
        <div style={{ marginTop: 10 }}>
          <ScoreBars score={look.score} />
        </div>
      </details>
      <div className="row wrap">
        <button className="btn sm" onClick={save} disabled={saved}>
          {Icon.bookmark}
          {saved ? 'Saved' : 'Save'}
        </button>
        <button className="btn sm ghost" onClick={wear}>
          {Icon.check}Wear today
        </button>
        <button className="btn sm ghost" onClick={() => setSched(true)}>
          {Icon.calendar}Plan
        </button>
        <button
          className="icon-btn"
          aria-label="Like"
          title="More like this"
          onClick={() => {
            void feedback(
              pieces.map((p) => p.id),
              'liked',
              look.direction,
            );
            toast('Noted — your profile will learn from this');
          }}
        >
          {Icon.heart}
        </button>
        <button
          className="icon-btn"
          aria-label="Dislike"
          title="Less like this"
          onClick={() => {
            void feedback(
              pieces.map((p) => p.id),
              'disliked',
              look.direction,
            );
            toast('Noted — fewer looks like this');
          }}
        >
          {Icon.close}
        </button>
        {geminiReady() && !why && (
          <button className="btn sm ghost" onClick={explain} disabled={busy}>
            {busy ? <span className="spinner" /> : '✦'} Explain with Gemini
          </button>
        )}
      </div>
      <Sheet open={sched} onClose={() => setSched(false)} title="Plan this outfit">
        <div className="stack">
          {Array.from({ length: 7 }, (_, i) => addDays(today(), i)).map((d, i) => (
            <button key={d} className="btn ghost block" onClick={() => schedule(d)}>
              {i === 0
                ? 'Today'
                : i === 1
                  ? 'Tomorrow'
                  : new Date(d + 'T12:00').toLocaleDateString(undefined, {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'short',
                    })}
            </button>
          ))}
        </div>
      </Sheet>
    </article>
  );
}

/** Small read-only outfit row for lists (saved outfits, calendar). */
export function OutfitMini({
  outfit,
  title,
  sub,
  onClick,
}: {
  outfit: Outfit;
  title?: string;
  sub?: string;
  onClick?: () => void;
}) {
  return (
    <div
      className="card flat"
      style={{ padding: 10, cursor: onClick ? 'pointer' : undefined }}
      onClick={onClick}
    >
      <OutfitBoard outfit={outfit} compact />
      {title && <div style={{ marginTop: 8, fontSize: 13.5, fontWeight: 500 }}>{title}</div>}
      {sub && <div className="tiny muted">{sub}</div>}
    </div>
  );
}
