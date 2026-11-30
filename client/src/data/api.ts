// Thin fetch wrapper for the FITMIND server. All calls are same-origin with an
// httpOnly session cookie; the custom header blocks cross-site form posts.

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; raw?: BodyInit; contentType?: string; timeout?: number } = {}): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout ?? 15000);
  try {
    const headers: Record<string, string> = { 'X-FitMind': '1' };
    let body: BodyInit | undefined;
    if (opts.raw !== undefined) { body = opts.raw; headers['Content-Type'] = opts.contentType ?? 'application/octet-stream'; }
    else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
    const res = await fetch(`./api${path}`, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, credentials: 'same-origin', signal: ctrl.signal });
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok) {
      const j = ct.includes('json') ? await res.json().catch(() => ({})) : {};
      throw new ApiError(res.status, j.code ?? 'error', j.error ?? `Request failed (${res.status})`);
    }
    if (ct.includes('json')) return (await res.json()) as T;
    return (await res.blob()) as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, 'offline', 'Server unreachable');
  } finally {
    clearTimeout(t);
  }
}
