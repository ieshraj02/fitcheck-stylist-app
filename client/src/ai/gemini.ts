// Optional Gemini integration. This module is the only place the client talks
// about Gemini, and it only talks to *our* server — the API key never reaches
// the browser. Delete this folder and the server route and the app still works:
// every caller handles `{ ok: false }` by using the local engine.

import { api, ApiError } from '../data/api';
import * as idb from '../data/idb';
import { getState, setState } from '../data/store';
import { blobToBase64, decode, sha256 } from '../data/images';

export interface AIUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}
export interface AIStatus {
  configured: boolean;
  enabled: boolean;
  model: string;
  keyHint?: string;
  dailyLimit: number;
  today: AIUsage;
  month: AIUsage;
  lastError?: string;
  lastOkAt?: number;
}

export type Unavailable =
  | 'local-only'
  | 'disabled'
  | 'not-configured'
  | 'signed-out'
  | 'offline'
  | 'wifi-only'
  | 'limit'
  | 'declined'
  | 'quota'
  | 'error';

export const UNAVAILABLE_TEXT: Record<Unavailable, string> = {
  'local-only': 'Local-only mode is on.',
  disabled: 'Gemini is turned off.',
  'not-configured': 'No Gemini API key is configured.',
  'signed-out': 'Sign in to use Gemini (your key is stored on your FITMIND server, never in the browser).',
  offline: 'You’re offline.',
  'wifi-only': 'Gemini is set to Wi-Fi only and you appear to be on mobile data.',
  limit: 'You’ve reached your daily Gemini limit.',
  declined: 'You chose not to send this to Gemini.',
  quota: 'Gemini reports the quota is exhausted.',
  error: 'Gemini is unavailable right now.',
};

export type AIResult<T> =
  { ok: true; data: T; cached: boolean } | { ok: false; reason: Unavailable; message: string };

let status: AIStatus | null = null;
export function aiStatus() {
  return status;
}

export async function refreshStatus(): Promise<AIStatus | null> {
  if (!getState().account.email) {
    status = null;
    setState({});
    return null;
  }
  try {
    status = await api<AIStatus>('/ai/status', { timeout: 6000 });
  } catch {
    /* keep last known status when offline */
  }
  setState({});
  return status;
}

// ----- consent ------------------------------------------------------------

export interface ConsentRequest {
  title: string;
  detail: string;
  sendsImage: boolean;
}
type ConsentFn = (r: ConsentRequest) => Promise<boolean>;
let consentFn: ConsentFn = async () => false;
export function registerConsentHandler(fn: ConsentFn) {
  consentFn = fn;
}

function connectionIsCellular(): boolean {
  const c = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection;
  return c?.type === 'cellular' || !!c?.saveData;
}

/** Why Gemini can't be used right now, or null if it can. Never makes a network call. */
export function gate(): Unavailable | null {
  const s = getState();
  if (s.settings.ai.localOnly) return 'local-only';
  if (!s.account.email) return 'signed-out';
  if (!s.online) return 'offline';
  if (!status?.configured) return 'not-configured';
  if (!status.enabled) return 'disabled';
  if (s.settings.ai.wifiOnly && connectionIsCellular()) return 'wifi-only';
  if (status.today.requests >= status.dailyLimit) return 'limit';
  return null;
}

export const geminiReady = () => gate() === null;

export type Task = 'recognize' | 'outfit-feedback' | 'chat' | 'explain' | 'style-request';

/** Rasterise (SVG → JPEG) and shrink an image so we send as little as possible. */
async function prepareImage(blob: Blob): Promise<{ data: string; mime: string; hash: string }> {
  const { canvas } = await decode(blob, 768);
  const jpeg: Blob = await new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.85),
  );
  const buf = await jpeg.arrayBuffer();
  return { data: await blobToBase64(jpeg), mime: 'image/jpeg', hash: await sha256(buf) };
}

/**
 * Run one Gemini task through the server proxy.
 * - Checks every gate first (no request if any fails).
 * - Asks for consent when the user wants to be asked, and ALWAYS before sending an image.
 * - Caches results by (task, input, image hash) so the same request is never paid for twice.
 */
export async function runAI<T>(
  task: Task,
  input: Record<string, unknown>,
  opts: { image?: Blob; consent: Omit<ConsentRequest, 'sendsImage'> },
): Promise<AIResult<T>> {
  const g = gate();
  if (g) return { ok: false, reason: g, message: UNAVAILABLE_TEXT[g] };

  const img = opts.image ? await prepareImage(opts.image) : undefined;
  const cacheKey = await sha256(
    new TextEncoder().encode(JSON.stringify({ task, input, img: img?.hash, model: status?.model })),
  );
  const cached = await idb.get<{ data: T; at: number }>('aiCache', cacheKey);
  if (cached) return { ok: true, data: cached.data, cached: true };

  if (opts.image || getState().settings.ai.askBefore) {
    const yes = await consentFn({ ...opts.consent, sendsImage: !!opts.image });
    if (!yes) return { ok: false, reason: 'declined', message: UNAVAILABLE_TEXT.declined };
  }

  try {
    const res = await api<{ data: T; usage?: AIUsage }>('/ai/run', {
      body: { task, input, image: img ? { data: img.data, mime: img.mime, hash: img.hash } : undefined },
      timeout: 60000,
    });
    await idb.put('aiCache', { data: res.data, at: Date.now() }, cacheKey);
    void refreshStatus();
    return { ok: true, data: res.data, cached: false };
  } catch (e) {
    const err = e as ApiError;
    void refreshStatus();
    const reason: Unavailable =
      err.code === 'offline'
        ? 'offline'
        : err.code === 'quota'
          ? 'quota'
          : err.code === 'limit'
            ? 'limit'
            : err.code === 'not-configured'
              ? 'not-configured'
              : 'error';
    return {
      ok: false,
      reason,
      message: reason === 'error' ? `${UNAVAILABLE_TEXT.error} ${err.message}` : UNAVAILABLE_TEXT[reason],
    };
  }
}

// ----- settings calls -------------------------------------------------------

export const saveKey = (key: string) =>
  api<AIStatus>('/ai/key', { method: 'PUT', body: { key } }).then((s) => {
    status = s;
    setState({});
    return s;
  });
export const removeKey = () =>
  api<AIStatus>('/ai/key', { method: 'DELETE' }).then((s) => {
    status = s;
    setState({});
    return s;
  });
export const testConnection = () =>
  api<{ ok: boolean; message: string; models?: string[] }>('/ai/test', {
    method: 'POST',
    body: {},
    timeout: 20000,
  });
export const listModels = () =>
  api<{ models: { id: string; label: string }[] }>('/ai/models', { timeout: 15000 });
export const updateAISettings = (patch: Partial<Pick<AIStatus, 'enabled' | 'model' | 'dailyLimit'>>) =>
  api<AIStatus>('/ai/settings', { method: 'PUT', body: patch }).then((s) => {
    status = s;
    setState({});
    return s;
  });
export async function clearAICache() {
  const ks = await idb.keys('aiCache');
  for (const k of ks) await idb.del('aiCache', k);
  return ks.length;
}
