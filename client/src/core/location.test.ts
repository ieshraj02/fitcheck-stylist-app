import { describe, expect, it } from 'vitest';
import { nudgeFor } from '../data/location';

const base = { everGranted: false, hasLocation: false, dismissedUntil: 0, now: 1000 };

describe('location reminders', () => {
  it('first visit: suggests setting up weather (never auto-prompts)', async () => {
    expect(await nudgeFor('prompt', base)).toBe('ask');
  });
  it('allowed "on every visit": no reminder', async () => {
    expect(
      await nudgeFor('granted', { ...base, everGranted: true, source: 'gps', hasLocation: true }),
    ).toBeNull();
  });
  it('allowed "this time" only: reminds on the next visit', async () => {
    expect(await nudgeFor('prompt', { ...base, everGranted: true, source: 'gps', hasLocation: true })).toBe(
      'once',
    );
  });
  it('respects "Not now"', async () => {
    expect(
      await nudgeFor('prompt', {
        ...base,
        everGranted: true,
        source: 'gps',
        hasLocation: true,
        dismissedUntil: 5000,
      }),
    ).toBeNull();
  });
  it('blocked: explains how to enable', async () => {
    expect(await nudgeFor('denied', { ...base, everGranted: true, source: 'gps', hasLocation: true })).toBe(
      'denied',
    );
  });
  it('a chosen city is respected — no nagging', async () => {
    for (const p of ['prompt', 'denied', 'granted'] as const)
      expect(await nudgeFor(p, { ...base, source: 'city', hasLocation: true })).toBeNull();
  });
});
