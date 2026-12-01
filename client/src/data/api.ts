// Fetch wrapper for the FITMIND server.
//
//  • In a browser served by the server: same-origin, plus a device token once
//    this phone is paired with a PC.
//  • In the Android app: talks to the paired PC (https://<pc-ip>:8443) with
//    the device token; the PC's certificate is pinned natively. Not paired →
//    there is no server, and every call cleanly reports "offline" so the app
//    falls back to on-device features.

import { Capacitor } from '@capacitor/core';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export const isNative = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };

interface ServerConf { origin?: string; token?: string }
let conf: ServerConf = {};
export function configureServer(c: ServerConf) { conf = { ...c, origin: c.origin?.replace(/\/+$/, '') }; }
export const serverConf = () => conf;
export const hasServer = () => !!conf.origin || !isNative();

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; raw?: BodyInit; contentType?: string; timeout?: number } = {}): Promise<T> {
  if (!hasServer()) throw new ApiError(0, 'offline', 'Not connected to a FITMIND PC');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout ?? 15000);
  try {
    const headers: Record<string, string> = { 'X-FitMind': '1' };
    if (conf.token) headers.Authorization = `Bearer ${conf.token}`;
    let body: BodyInit | undefined;
    if (opts.raw !== undefined) { body = opts.raw; headers['Content-Type'] = opts.contentType ?? 'application/octet-stream'; }
    else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
    const url = conf.origin ? `${conf.origin}/api${path}` : `./api${path}`;
    const res = await fetch(url, {
      method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: ctrl.signal,
      // Never send cookies cross-origin; the token is the only credential
      credentials: conf.origin ? 'omit' : 'same-origin', cache: 'no-store',
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok) {
      const j = ct.includes('json') ? await res.json().catch(() => ({})) : {};
      throw new ApiError(res.status, j.code ?? 'error', j.error ?? `Request failed (${res.status})`);
    }
    if (ct.includes('json')) return (await res.json()) as T;
    if (ct.includes('text/html')) throw new ApiError(0, 'offline', 'No FITMIND server here');
    return (await res.blob()) as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, 'offline', 'Server unreachable');
  } finally {
    clearTimeout(t);
  }
}
