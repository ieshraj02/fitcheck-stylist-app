// Password hashing, session tokens and encryption of stored API keys.
import {
  randomBytes,
  scrypt as _scrypt,
  timingSafeEqual,
  createHash,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const scrypt = promisify(_scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const buf = await scrypt(password.normalize('NFKC'), salt, 64, SCRYPT);
  return { hash: buf.toString('hex'), salt };
}

export async function verifyPassword(password, salt, expectedHex) {
  const { hash } = await hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex'),
    b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/**
 * Master key for encrypting users' Gemini keys at rest. Taken from
 * FITMIND_SECRET (64 hex chars) or generated once into data/secret.key (0600).
 */
export function loadMasterKey(dataDir) {
  if (process.env.FITMIND_SECRET) {
    const k = Buffer.from(process.env.FITMIND_SECRET, 'hex');
    if (k.length !== 32) throw new Error('FITMIND_SECRET must be 64 hex characters (32 bytes)');
    return k;
  }
  const file = join(dataDir, 'secret.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  return Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
}

export function encrypt(master, plaintext) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', master, iv);
  const enc = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

export function decrypt(master, payload) {
  const [iv, tag, enc] = payload.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = createDecipheriv('aes-256-gcm', master, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

/** Tiny fixed-window rate limiter (per process). */
export function rateLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || now - h.start > windowMs) {
      hits.set(key, { start: now, n: 1 });
      return true;
    }
    h.n++;
    return h.n <= max;
  };
}
