// High-level AI features, each with a guaranteed local fallback. Callers get
// `source` so the UI can label results "On-device" vs "Gemini".

import { runAI, type Unavailable } from './gemini';
import { ask, photoFeedback, type GuideAnswer } from '../core/guide';
import { photoColors } from '../data/images';
import { SUBTYPES } from '../core/catalog';
import type { Recognition } from '../core/recognize';
import { CATEGORIES, type ClothingItem, type StyleProfile, type WearEvent } from '../core/types';
import { colorName } from '../core/color';

export type Source = 'local' | 'gemini';
export interface Sourced<T> {
  value: T;
  source: Source;
  note?: string;
  fallbackReason?: Unavailable;
}

/** Compact, non-identifying description of the wardrobe (no photos). */
export function wardrobeSummary(items: ClothingItem[]) {
  return items
    .filter((i) => !i.deleted)
    .map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      type: i.subtype,
      colour: colorName(i.colors[0]?.hex ?? '#888'),
      hex: i.colors[0]?.hex,
      pattern: i.pattern,
      material: i.material,
      fit: i.fit,
    }));
}

export interface GeminiRecognition {
  name: string;
  category: string;
  subtype: string;
  colors: string[];
  pattern: string;
  material: string;
  styles: string[];
  fit: string;
  seasons: string[];
}

/** Enhance a local recognition with Gemini. Returns null (keep local) if unavailable. */
export async function recognizeWithGemini(
  image: Blob,
): Promise<Sourced<GeminiRecognition> | { fallbackReason: Unavailable; message: string }> {
  const r = await runAI<GeminiRecognition>(
    'recognize',
    {
      categories: CATEGORIES,
      subtypes: SUBTYPES.map((s) => `${s.key} (${s.category})`),
    },
    {
      image,
      consent: {
        title: 'Analyse this photo with Gemini?',
        detail:
          'This one photo (resized) will be sent via your FITMIND server to Google Gemini to identify the garment. Nothing else from your wardrobe is sent.',
      },
    },
  );
  if (!r.ok) return { fallbackReason: r.reason, message: r.message };
  return {
    value: r.data,
    source: 'gemini',
    note: r.cached ? 'Cached result — no new request was made.' : undefined,
  };
}

export function mergeGemini(local: Recognition, g: GeminiRecognition): Partial<ClothingItem> {
  const sub = SUBTYPES.find((s) => s.key === g.subtype);
  const cat = (CATEGORIES as string[]).includes(g.category)
    ? (g.category as ClothingItem['category'])
    : local.category;
  return {
    name: g.name || local.name,
    category: sub?.category ?? cat,
    subtype: sub?.key ?? local.subtype,
    // Keep pixel-measured colours (more accurate than a model's words); use Gemini hexes only if valid and local failed.
    colors: local.colors.length
      ? local.colors
      : (g.colors ?? [])
          .filter((h) => /^#[0-9a-f]{6}$/i.test(h))
          .map((hex, i) => ({
            hex: hex.toUpperCase(),
            share: i === 0 ? 0.7 : 0.3 / Math.max(1, g.colors.length - 1),
          })),
    pattern:
      (['solid', 'striped', 'checked', 'printed', 'textured'] as const).find((p) => p === g.pattern) ??
      local.pattern,
    material: g.material?.toLowerCase() || local.material,
    fit: (['slim', 'regular', 'relaxed', 'oversized'] as const).find((f) => f === g.fit) ?? local.fit,
    styles: (g.styles?.length ? g.styles : local.styles) as ClothingItem['styles'],
    seasons:
      (g.seasons?.filter((s) =>
        ['spring', 'summer', 'autumn', 'winter'].includes(s),
      ) as ClothingItem['seasons']) ?? local.seasons,
    source: 'gemini',
  };
}

interface Ctx {
  items: ClothingItem[];
  wears: WearEvent[];
  profile?: StyleProfile;
}

/** Fashion guide: local answer first; Gemini only if asked and the local guide didn't understand. */
export async function guideAnswer(
  question: string,
  ctx: Ctx,
  preferGemini: boolean,
): Promise<Sourced<GuideAnswer>> {
  const local = ask(question, ctx);
  if (!preferGemini && local.understood) return { value: local, source: 'local' };
  const r = await runAI<{ answer: string; itemIds?: string[] }>(
    'chat',
    {
      question,
      wardrobe: wardrobeSummary(ctx.items),
      profile: ctx.profile
        ? {
            aesthetics: ctx.profile.aesthetics,
            desiredLook: ctx.profile.desiredLook,
            budget: ctx.profile.budget,
          }
        : undefined,
    },
    {
      consent: {
        title: 'Ask Gemini?',
        detail:
          'Your question and a text list of your wardrobe (names, types, colours — no photos) will be sent to Google Gemini via your FITMIND server.',
      },
    },
  );
  if (!r.ok)
    return {
      value: local,
      source: 'local',
      fallbackReason: r.reason,
      note: local.understood ? undefined : r.message,
    };
  // Only surface item ids the user actually owns
  const owned = new Set(ctx.items.map((i) => i.id));
  return {
    value: {
      text: r.data.answer,
      items: (r.data.itemIds ?? []).filter((id) => owned.has(id)),
      understood: true,
    },
    source: 'gemini',
    note: r.cached ? 'Cached answer' : undefined,
  };
}

export async function outfitPhotoFeedback(
  image: Blob,
  question: string,
  useGemini: boolean,
): Promise<Sourced<string>> {
  const localText = photoFeedback(await photoColors(image));
  if (!useGemini) return { value: localText, source: 'local' };
  const r = await runAI<{ feedback: string }>(
    'outfit-feedback',
    { question: question || 'How does this outfit look? Be direct and practical.' },
    {
      image,
      consent: {
        title: 'Send this outfit photo to Gemini?',
        detail:
          'The photo (resized) and your question will be sent to Google Gemini via your FITMIND server for feedback.',
      },
    },
  );
  if (!r.ok) return { value: localText, source: 'local', fallbackReason: r.reason, note: r.message };
  return { value: r.data.feedback, source: 'gemini' };
}

export async function explainWithGemini(
  outfitItems: ClothingItem[],
  occasion: string,
  localReasons: string[],
): Promise<Sourced<string> | null> {
  const r = await runAI<{ explanation: string }>(
    'explain',
    {
      occasion,
      items: wardrobeSummary(outfitItems),
      localReasons,
    },
    {
      consent: {
        title: 'Ask Gemini to explain this outfit?',
        detail: 'A text description of these pieces (no photos) will be sent to Google Gemini.',
      },
    },
  );
  if (!r.ok) return null;
  return { value: r.data.explanation, source: 'gemini' };
}

/** Natural-language styling request → outfit built ONLY from owned item ids. */
export async function styleRequest(
  request: string,
  items: ClothingItem[],
): Promise<
  | { ok: true; outfits: { itemIds: string[]; why: string }[] }
  | { ok: false; reason: Unavailable; message: string }
> {
  const r = await runAI<{ outfits: { itemIds: string[]; why: string }[] }>(
    'style-request',
    { request, wardrobe: wardrobeSummary(items) },
    {
      consent: {
        title: 'Ask Gemini for unconventional ideas?',
        detail: 'Your request and a text list of your wardrobe (no photos) will be sent to Google Gemini.',
      },
    },
  );
  if (!r.ok) return r;
  const owned = new Map(items.map((i) => [i.id, i]));
  const outfits = (r.data.outfits ?? [])
    .map((o) => ({ itemIds: (o.itemIds ?? []).filter((id) => owned.has(id)), why: o.why }))
    .filter((o) => o.itemIds.length >= 2);
  return { ok: true, outfits };
}
