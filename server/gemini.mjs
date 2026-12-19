// Server-side Gemini proxy. The user's key is decrypted only in memory, only
// for the duration of a request, and never sent back to the browser.
// Remove this file and its routes in app.mjs and the rest of FITMIND is unaffected.

import { createHash } from 'node:crypto';
import { encrypt, decrypt } from './security.mjs';

const BASE = () => process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = process.env.GEMINI_DEFAULT_MODEL || 'gemini-2.5-flash';
const today = () => new Date().toISOString().slice(0, 10);

export class GeminiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function aiRoutes({ db, master }) {
  const getCfg = (uid) => db.prepare('SELECT * FROM ai_config WHERE user_id = ?').get(uid);
  const ensureCfg = (uid) => {
    if (!getCfg(uid))
      db.prepare('INSERT INTO ai_config (user_id, model) VALUES (?, ?)').run(uid, DEFAULT_MODEL);
    return getCfg(uid);
  };
  const usage = (uid, day) =>
    db
      .prepare('SELECT requests, input_tokens, output_tokens FROM ai_usage WHERE user_id = ? AND day = ?')
      .get(uid, day) ?? { requests: 0, input_tokens: 0, output_tokens: 0 };
  const monthUsage = (uid) =>
    db
      .prepare(
        'SELECT COALESCE(SUM(requests),0) requests, COALESCE(SUM(input_tokens),0) input_tokens, COALESCE(SUM(output_tokens),0) output_tokens FROM ai_usage WHERE user_id = ? AND day LIKE ?',
      )
      .get(uid, `${today().slice(0, 7)}%`);
  const fmtUsage = (u) => ({
    requests: Number(u.requests),
    inputTokens: Number(u.input_tokens),
    outputTokens: Number(u.output_tokens),
  });

  const status = (uid) => {
    const c = ensureCfg(uid);
    return {
      configured: !!c.key_enc,
      enabled: !!c.enabled && !!c.key_enc,
      model: c.model || DEFAULT_MODEL,
      keyHint: c.key_hint || undefined,
      dailyLimit: c.daily_limit,
      today: fmtUsage(usage(uid, today())),
      month: fmtUsage(monthUsage(uid)),
      lastError: c.last_error || undefined,
      lastOkAt: c.last_ok_at || undefined,
    };
  };

  const keyFor = (uid) => {
    const c = getCfg(uid);
    if (!c?.key_enc) throw new GeminiError(400, 'not-configured', 'No Gemini API key configured');
    return decrypt(master, c.key_enc);
  };

  async function call(path, key, body) {
    let res;
    try {
      res = await fetch(`${BASE()}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-goog-api-key': key, ...(body && { 'Content-Type': 'application/json' }) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(55000),
      });
    } catch (e) {
      throw new GeminiError(
        502,
        'unreachable',
        `Could not reach Gemini (${e.name === 'TimeoutError' ? 'timeout' : 'network error'})`,
      );
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || `Gemini error ${res.status}`;
      const st = json?.error?.status;
      if (res.status === 429 || st === 'RESOURCE_EXHAUSTED')
        throw new GeminiError(429, 'quota', 'Gemini quota exhausted or rate-limited');
      if (res.status === 400 && /api key/i.test(msg))
        throw new GeminiError(400, 'invalid-key', 'The API key was rejected by Google');
      if (res.status === 403)
        throw new GeminiError(403, 'invalid-key', 'The API key does not have access to this model');
      if (res.status === 404)
        throw new GeminiError(404, 'model', 'Model not found — pick another in settings');
      throw new GeminiError(502, 'upstream', msg.slice(0, 200));
    }
    return json;
  }

  async function listModels(key) {
    const json = await call('/models?pageSize=200', key);
    return (json.models ?? [])
      .filter(
        (m) =>
          m.name?.startsWith('models/gemini') &&
          (m.supportedGenerationMethods ?? []).includes('generateContent'),
      )
      .filter((m) => !/embedding|aqa|tts|image-generation|live/.test(m.name))
      .map((m) => ({
        id: m.name.replace('models/', ''),
        label: m.displayName || m.name.replace('models/', ''),
      }));
  }

  // ---------------------------------------------------------------- handlers
  return {
    status: ({ uid }) => status(uid),

    async saveKey({ uid, body }) {
      const key = String(body?.key ?? '').trim();
      if (!/^[A-Za-z0-9_\-]{20,200}$/.test(key))
        throw new GeminiError(400, 'bad-key', 'That does not look like a Gemini API key');
      ensureCfg(uid);
      db.prepare('UPDATE ai_config SET key_enc = ?, key_hint = ?, last_error = NULL WHERE user_id = ?').run(
        encrypt(master, key),
        `…${key.slice(-4)}`,
        uid,
      );
      return status(uid);
    },

    removeKey({ uid }) {
      ensureCfg(uid);
      db.prepare('UPDATE ai_config SET key_enc = NULL, key_hint = NULL, enabled = 0 WHERE user_id = ?').run(
        uid,
      );
      db.prepare('DELETE FROM ai_cache WHERE user_id = ?').run(uid);
      return status(uid);
    },

    updateSettings({ uid, body }) {
      const c = ensureCfg(uid);
      const enabled = body.enabled === undefined ? c.enabled : body.enabled ? 1 : 0;
      if (enabled && !c.key_enc)
        throw new GeminiError(400, 'not-configured', 'Add an API key before enabling Gemini');
      const model =
        typeof body.model === 'string' && /^[a-z0-9.\-]{3,80}$/.test(body.model) ? body.model : c.model;
      const limit = Number.isInteger(body.dailyLimit)
        ? Math.max(0, Math.min(1000, body.dailyLimit))
        : c.daily_limit;
      db.prepare('UPDATE ai_config SET enabled = ?, model = ?, daily_limit = ? WHERE user_id = ?').run(
        enabled,
        model,
        limit,
        uid,
      );
      return status(uid);
    },

    async test({ uid }) {
      const key = keyFor(uid);
      try {
        const models = await listModels(key); // no tokens consumed
        db.prepare('UPDATE ai_config SET last_error = NULL, last_ok_at = ? WHERE user_id = ?').run(
          Date.now(),
          uid,
        );
        return {
          ok: true,
          message: `Connected. ${models.length} Gemini models available.`,
          models: models.map((m) => m.id),
        };
      } catch (e) {
        db.prepare('UPDATE ai_config SET last_error = ? WHERE user_id = ?').run(e.message, uid);
        return { ok: false, message: e.message };
      }
    },

    async models({ uid }) {
      return { models: await listModels(keyFor(uid)) };
    },

    async run({ uid, body }) {
      const c = ensureCfg(uid);
      if (!c.key_enc) throw new GeminiError(400, 'not-configured', 'No Gemini API key configured');
      if (!c.enabled) throw new GeminiError(400, 'disabled', 'Gemini is disabled');
      const task = String(body?.task ?? '');
      const prompt = PROMPTS[task];
      if (!prompt) throw new GeminiError(400, 'bad-task', 'Unknown task');
      const input = body.input ?? {};
      const image = body.image;
      if (
        image &&
        (!/^image\/(jpeg|png|webp)$/.test(image.mime) ||
          typeof image.data !== 'string' ||
          image.data.length > 4_000_000)
      ) {
        throw new GeminiError(400, 'bad-image', 'Unsupported image');
      }
      const model = c.model || DEFAULT_MODEL;
      const cacheKey = createHash('sha256')
        .update(JSON.stringify({ task, input, img: image?.hash ?? null, model }))
        .digest('hex');
      const hit = db
        .prepare('SELECT response FROM ai_cache WHERE user_id = ? AND key = ?')
        .get(uid, cacheKey);
      if (hit) return { data: JSON.parse(hit.response), cached: true };

      const u = usage(uid, today());
      if (u.requests >= c.daily_limit)
        throw new GeminiError(429, 'limit', 'Daily Gemini limit reached (set in FITMIND settings)');

      const parts = [{ text: prompt.user(input) }];
      if (image) parts.push({ inline_data: { mime_type: image.mime, data: image.data } });
      const reqBody = {
        systemInstruction: { parts: [{ text: SYSTEM + '\n' + prompt.system }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: prompt.temperature ?? 0.4,
          maxOutputTokens: 2048,
        },
      };
      let json;
      try {
        json = await call(
          `/models/${encodeURIComponent(model)}:generateContent`,
          decrypt(master, c.key_enc),
          reqBody,
        );
      } catch (e) {
        db.prepare('UPDATE ai_config SET last_error = ? WHERE user_id = ?').run(e.message, uid);
        throw e;
      }
      const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
      const meta = json.usageMetadata ?? {};
      db.prepare(
        `INSERT INTO ai_usage (user_id, day, requests, input_tokens, output_tokens) VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(user_id, day) DO UPDATE SET requests = requests + 1, input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens`,
      ).run(uid, today(), meta.promptTokenCount ?? 0, meta.candidatesTokenCount ?? 0);
      let data;
      try {
        data = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      } catch {
        throw new GeminiError(502, 'bad-response', 'Gemini returned an unreadable response');
      }
      db.prepare('UPDATE ai_config SET last_error = NULL, last_ok_at = ? WHERE user_id = ?').run(
        Date.now(),
        uid,
      );
      db.prepare(
        'INSERT OR REPLACE INTO ai_cache (user_id, key, response, created_at) VALUES (?, ?, ?, ?)',
      ).run(uid, cacheKey, JSON.stringify(data), Date.now());
      return {
        data,
        cached: false,
        usage: {
          requests: 1,
          inputTokens: meta.promptTokenCount ?? 0,
          outputTokens: meta.candidatesTokenCount ?? 0,
        },
      };
    },
  };
}

const SYSTEM = `You are FITMIND's stylist. Be direct, specific and practical — never generic.
Only ever recommend clothing the user owns, referring to items by the exact ids provided. Never invent items.
Always answer with valid JSON matching the requested shape.`;

const PROMPTS = {
  recognize: {
    temperature: 0.1,
    system: 'Identify the single main garment in the photo.',
    user: (i) =>
      `Return JSON: {"name": short descriptive name (e.g. "Navy merino crewneck"), "category": one of ${JSON.stringify(i.categories ?? [])}, "subtype": the best key from this list: ${JSON.stringify(i.subtypes ?? [])} (key only), "colors": up to 3 hex codes, dominant first, "pattern": solid|striped|checked|printed|textured, "material": one lowercase word, "styles": up to 4 of old-money, quiet-luxury, minimalist, streetwear, smart-casual, clean-fit, korean, dark-academia, classic-menswear, sporty, contemporary-luxury, casual, formal, "fit": slim|regular|relaxed|oversized, "seasons": subset of spring, summer, autumn, winter}`,
  },
  'outfit-feedback': {
    system:
      'Give outfit feedback like a candid personal stylist: colour, proportion, fit, footwear, and one concrete improvement.',
    user: (i) =>
      `Question: ${String(i.question ?? '').slice(0, 500)}\nReturn JSON: {"feedback": 3-6 sentences}`,
  },
  chat: {
    system:
      'Answer the styling question using the wardrobe list. Mention item names; include their ids in itemIds.',
    user: (i) =>
      `Wardrobe: ${JSON.stringify(i.wardrobe ?? []).slice(0, 30000)}\nProfile: ${JSON.stringify(i.profile ?? {})}\nQuestion: ${String(i.question ?? '').slice(0, 800)}\nReturn JSON: {"answer": direct answer under 120 words, "itemIds": [ids of owned items you reference]}`,
  },
  explain: {
    system: 'Explain why an outfit works, citing colour theory, proportion and the occasion.',
    user: (i) =>
      `Occasion: ${i.occasion}\nItems: ${JSON.stringify(i.items ?? [])}\nLocal engine notes: ${JSON.stringify(i.localReasons ?? [])}\nReturn JSON: {"explanation": 2-4 sentences, specific to these pieces}`,
  },
  'style-request': {
    temperature: 0.8,
    system: 'Build up to 3 unexpected but intentional outfits from ONLY the listed items for the request.',
    user: (i) =>
      `Request: ${String(i.request ?? '').slice(0, 500)}\nWardrobe: ${JSON.stringify(i.wardrobe ?? []).slice(0, 30000)}\nReturn JSON: {"outfits": [{"itemIds": [owned ids], "why": one or two sentences}]}`,
  },
};
