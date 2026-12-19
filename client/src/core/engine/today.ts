// "What should I wear today?" — an endless, feedback-driven stylist session.
//
// Each call to nextLook() returns a look that has never been shown in this
// session, rotates away from the pieces you just saw, and honours everything
// you've said so far ("too formal", "not this colour", "not this piece"…).

import type { Direction, GeneratedOutfit, GenerateRequest, Slot, Steer } from '../types';
import { coreKey, finalize, search, type GenContext, type ScoreCache } from './generate';

export type Feedback =
  | { kind: 'another' }
  | { kind: 'too-formal' }
  | { kind: 'too-casual' }
  | { kind: 'too-warm' }
  | { kind: 'too-cold' }
  | { kind: 'bolder' }
  | { kind: 'safer' }
  | { kind: 'not-colour'; family: string }
  | { kind: 'not-piece'; id: string };

export interface TodaySession {
  shown: GeneratedOutfit[];
  steer: Steer;
  /** Human-readable list of what the user has asked for, shown as removable chips. */
  asks: { label: string; fb: Feedback }[];
  exhausted?: boolean;
  /** Feedback to acknowledge on the very next look. */
  pending?: Feedback;
}

export const newSession = (): TodaySession => ({ shown: [], steer: {}, asks: [] });

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const FEEDBACK_LABEL: Record<Feedback['kind'], string> = {
  another: 'Another',
  'too-formal': 'More relaxed',
  'too-casual': 'Dressier',
  'too-warm': 'Lighter layers',
  'too-cold': 'Warmer',
  bolder: 'Bolder',
  safer: 'Safer',
  'not-colour': 'No',
  'not-piece': 'Without',
};

/** Fold a piece of feedback into the session's steering. */
export function applyFeedback(s: TodaySession, fb: Feedback, names?: Record<string, string>): TodaySession {
  const st: Steer = { ...s.steer };
  let label: string | null = null;
  switch (fb.kind) {
    case 'another':
      return s;
    case 'too-formal':
      st.formalityShift = clamp((st.formalityShift ?? 0) - 0.6, -1.8, 1.8);
      label = 'More relaxed';
      break;
    case 'too-casual':
      st.formalityShift = clamp((st.formalityShift ?? 0) + 0.6, -1.8, 1.8);
      label = 'Dressier';
      break;
    case 'too-warm':
      st.warmthShift = clamp((st.warmthShift ?? 0) + 5, -15, 15);
      label = 'Lighter layers';
      break;
    case 'too-cold':
      st.warmthShift = clamp((st.warmthShift ?? 0) - 5, -15, 15);
      label = 'Warmer';
      break;
    case 'bolder':
      st.boldness = clamp((st.boldness ?? 0) + 0.5, -1, 1);
      label = 'Bolder';
      break;
    case 'safer':
      st.boldness = clamp((st.boldness ?? 0) - 0.5, -1, 1);
      label = 'Safer';
      break;
    case 'not-colour':
      st.avoidFamilies = [...new Set([...(st.avoidFamilies ?? []), fb.family])];
      label = `No ${fb.family}`;
      break;
    case 'not-piece':
      st.avoidIds = [...new Set([...(st.avoidIds ?? []), fb.id])];
      label = `Without ${names?.[fb.id] ?? 'that piece'}`;
      break;
  }
  // Opposites cancel instead of stacking chips ("Dressier" then "More relaxed")
  const opposite: Partial<Record<Feedback['kind'], Feedback['kind']>> = {
    'too-formal': 'too-casual',
    'too-casual': 'too-formal',
    'too-warm': 'too-cold',
    'too-cold': 'too-warm',
    bolder: 'safer',
    safer: 'bolder',
  };
  let asks = s.asks;
  const opp = opposite[fb.kind];
  if (opp && asks.some((a) => a.fb.kind === opp))
    asks = asks.filter((a, i) => !(a.fb.kind === opp && i === asks.findIndex((x) => x.fb.kind === opp)));
  else if (label)
    asks = [
      ...asks.filter((a) => a.label !== label || fb.kind === 'too-formal' || fb.kind === 'too-casual'),
      { label, fb },
    ];
  return { ...s, steer: st, asks, exhausted: false, pending: fb };
}

/** Remove one ask (the user tapped × on its chip) and rebuild steering from the rest. */
export function removeAsk(s: TodaySession, index: number): TodaySession {
  const kept = s.asks.filter((_, i) => i !== index);
  let out: TodaySession = { ...s, steer: { avoidCoreKeys: s.steer.avoidCoreKeys }, asks: [] };
  for (const a of kept) out = applyFeedback(out, a.fb);
  out.asks = kept;
  return { ...out, exhausted: false };
}

function directionFor(s: TodaySession): Direction {
  const b = s.steer.boldness ?? 0;
  if (b <= -0.4) return 'safe';
  if (b >= 0.4) return 'experimental';
  // Alternate so "another" explores rather than serving near-clones
  return (['safe', 'elevated', 'safe', 'experimental', 'elevated'] as Direction[])[s.shown.length % 5];
}

/** Pieces from the last few looks are penalised so each new look feels genuinely new. */
function rotation(s: TodaySession): Record<string, number> {
  const pen: Record<string, number> = {};
  const weights = [0.16, 0.09, 0.05];
  s.shown
    .slice(-3)
    .reverse()
    .forEach((look, i) => {
      for (const [slot, id] of Object.entries(look.items) as [Slot, string][]) {
        if (!id) continue;
        const k = slot === 'accessory' || slot === 'bag' ? 0.3 : slot === 'outerwear' ? 0.6 : 1;
        pen[id] = (pen[id] ?? 0) + weights[i] * k;
      }
    });
  return pen;
}

/**
 * The next look for this session, or null when every reasonable combination
 * for the current settings has been shown.
 */
export function nextLook(
  req: GenerateRequest,
  ctx: GenContext,
  s: TodaySession,
): { look: GeneratedOutfit | null; session: TodaySession } {
  const seen = new Set(s.shown.map((l) => coreKey(l)));
  const first = directionFor(s);
  const dirs: Direction[] = [
    first,
    ...(['safe', 'elevated', 'experimental'] as Direction[]).filter((d) => d !== first),
  ];
  const beam = Math.min(200, 40 + s.shown.length * 6);
  // Strict first (no stylist warnings like "shorts at 12°C"), then progressively relaxed
  const attempts: { steer: Steer; min: number; allowWarnings: boolean }[] = [
    { steer: { ...s.steer, penalize: rotation(s) }, min: 62, allowWarnings: false },
    { steer: { ...s.steer }, min: 62, allowWarnings: false },
    { steer: { ...s.steer }, min: 55, allowWarnings: true },
  ];
  // Rotation penalties don't change an outfit's score, so every attempt can share scores
  const scores: ScoreCache = new Map();
  for (const at of attempts) {
    for (const dir of dirs) {
      const r: GenerateRequest = { ...req, steer: at.steer, seed: (req.seed ?? 1) + s.shown.length * 31 };
      for (const cand of search(r, ctx, dir, beam, scores)) {
        const k = coreKey({
          items: Object.fromEntries(Object.entries(cand.p).map(([sl, f]) => [sl, f!.id])),
        });
        if (seen.has(k)) continue;
        const look = finalize(cand.p, dir, r, ctx);
        if (look.score.total < at.min && s.shown.length > 0) continue;
        if (!at.allowWarnings && look.reasons.some((x) => x.kind === 'warning' && !x.mild)) continue;
        const noted = { ...look, reasons: [...noteFor(s.pending), ...look.reasons] };
        return { look: noted, session: { ...s, shown: [...s.shown, noted], pending: undefined } };
      }
    }
  }
  return { look: null, session: { ...s, exhausted: true } };
}

function noteFor(fb?: Feedback) {
  if (!fb) return [];
  const text: Partial<Record<Feedback['kind'], string>> = {
    'too-formal': 'Dialled down — easier, more relaxed pieces.',
    'too-casual': 'Dressed up — sharper pieces than the last look.',
    'too-warm': 'Lighter layers this time.',
    'too-cold': 'Warmer layers this time.',
    bolder: 'Pushed further — a less expected combination.',
    safer: 'Back to classic, easy-to-wear pairings.',
    'not-colour': `No ${fb.kind === 'not-colour' ? fb.family : ''} anywhere in this look.`,
    'not-piece': 'Built without the piece you skipped.',
  };
  const t = text[fb.kind];
  return t ? [{ kind: 'personal' as const, text: t }] : [];
}
