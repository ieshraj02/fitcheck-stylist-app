// Housekeeping: delete what has become useless so the server stays lean.
// Runs shortly after start and every 6 hours. Never touches live user data.

import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const DAY = 86400000;

export function runMaintenance({ db, dataDir, now = Date.now() }) {
  const stats = {
    sessions: 0,
    pairCodes: 0,
    aiCache: 0,
    aiUsage: 0,
    tombstones: 0,
    staleDevices: 0,
    images: 0,
    imageBytes: 0,
    strayFiles: 0,
  };
  const run = (sql, ...args) => Number(db.prepare(sql).run(...args).changes ?? 0);

  stats.sessions = run('DELETE FROM sessions WHERE expires_at < ?', now);
  stats.pairCodes = run('DELETE FROM pair_codes WHERE expires_at < ?', now);
  // AI answers are cached to avoid paying twice; after 30 days they're just clutter
  stats.aiCache = run('DELETE FROM ai_cache WHERE created_at < ?', now - 30 * DAY);
  stats.aiUsage = run(
    'DELETE FROM ai_usage WHERE day < ?',
    new Date(now - 400 * DAY).toISOString().slice(0, 10),
  );
  // Deletion markers only need to live long enough for every device to sync them
  stats.tombstones = run(
    "DELETE FROM records WHERE json_extract(data, '$.deleted') = 1 AND updated_at < ?",
    now - 90 * DAY,
  );
  // Phones not seen for a year lose their access token (security hygiene)
  stats.staleDevices = run('DELETE FROM devices WHERE last_seen < ?', now - 365 * DAY);

  // Photos nobody references any more (item deleted, photo replaced) — after a 7-day grace period
  const imagesDir = join(dataDir, 'images');
  const users = db
    .prepare('SELECT DISTINCT user_id FROM images')
    .all()
    .map((r) => r.user_id);
  for (const uid of users) {
    const referenced = new Set();
    for (const r of db.prepare("SELECT data FROM records WHERE user_id = ? AND store = 'items'").all(uid)) {
      const rec = JSON.parse(r.data);
      if (rec.deleted) continue;
      if (rec.imageId) referenced.add(rec.imageId);
      if (rec.originalImageId) referenced.add(rec.originalImageId);
    }
    for (const img of db.prepare('SELECT hash, size, created_at FROM images WHERE user_id = ?').all(uid)) {
      if (referenced.has(img.hash) || img.created_at > now - 7 * DAY) continue;
      const file = join(imagesDir, uid, img.hash);
      try {
        if (existsSync(file)) unlinkSync(file);
      } catch {
        continue;
      }
      db.prepare('DELETE FROM images WHERE user_id = ? AND hash = ?').run(uid, img.hash);
      stats.images++;
      stats.imageBytes += img.size;
    }
  }
  // Files on disk with no database row (e.g. an interrupted upload)
  if (existsSync(imagesDir)) {
    const known = db.prepare('SELECT user_id, hash FROM images');
    const set = new Set(known.all().map((r) => `${r.user_id}/${r.hash}`));
    for (const uid of readdirSync(imagesDir)) {
      const dir = join(imagesDir, uid);
      if (!statSync(dir).isDirectory()) continue;
      for (const f of readdirSync(dir)) {
        if (set.has(`${uid}/${f}`)) continue;
        const p = join(dir, f);
        if (statSync(p).mtimeMs < now - DAY) {
          try {
            unlinkSync(p);
            stats.strayFiles++;
          } catch {
            /* in use */
          }
        }
      }
    }
  }

  // Reclaim disk space at most once a week
  const last = Number(db.prepare("SELECT value FROM meta WHERE key = 'last_vacuum'").get()?.value ?? 0);
  if (now - last > 7 * DAY) {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;');
    } catch {
      /* busy — next time */
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('last_vacuum', ?)").run(String(now));
  }
  return stats;
}

export function startMaintenance({ db, dataDir }) {
  const tick = () => {
    try {
      const s = runMaintenance({ db, dataDir });
      const removed = Object.values(s).reduce((a, b) => a + b, 0) - s.imageBytes;
      if (removed > 0)
        console.log(
          `  [cleanup] removed ${s.images} unused photos (${(s.imageBytes / 1048576).toFixed(1)} MB), ${s.aiCache} old AI answers, ${s.sessions + s.pairCodes} expired logins/codes, ${s.tombstones} old deletion markers`,
        );
    } catch (e) {
      console.error('  [cleanup] failed:', e.message);
    }
  };
  setTimeout(tick, 30000).unref();
  setInterval(tick, 6 * 3600000).unref();
}
