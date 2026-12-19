import { describe, expect, it } from 'vitest';
import { crossCheck, distanceKm, fromMet, fromOpenMeteo, metCondition, roundCoord } from './forecast';
import { evaluate } from './engine/evaluate';
import { buildWardrobe, piecesOf } from './engine/generate';
import { sampleWardrobe } from './sample';

// A fixed "now": 2026-11-30 08:00 in London (UTC+0)
const NOW = Date.parse('2026-11-30T08:00:00Z');
const hoursFrom = (startIso: string, n: number) =>
  Array.from({ length: n }, (_, i) => new Date(Date.parse(startIso) + i * 3600000).toISOString());

function openMeteo(temps: (h: number) => number, rain: (h: number) => number = () => 5) {
  const t = hoursFrom('2026-11-30T00:00:00Z', 48).map((x) => x.slice(0, 16)); // local, no offset
  return {
    utc_offset_seconds: 0,
    current: { temperature_2m: temps(8), apparent_temperature: temps(8) - 2, weather_code: 3 },
    hourly: {
      time: t,
      temperature_2m: t.map((_, i) => temps(i % 24)),
      apparent_temperature: t.map((_, i) => temps(i % 24) - 2),
      precipitation_probability: t.map((_, i) => rain(i % 24)),
      weather_code: t.map(() => 3),
    },
  };
}
function met(temps: (h: number) => number, mm: (h: number) => number = () => 0, symbol = 'cloudy') {
  return {
    properties: {
      timeseries: hoursFrom('2026-11-30T00:00:00Z', 48).map((time, i) => ({
        time,
        data: {
          instant: { details: { air_temperature: temps(i % 24) } },
          next_1_hours: {
            summary: { symbol_code: mm(i % 24) > 0.3 ? 'rain' : symbol },
            details: { precipitation_amount: mm(i % 24) },
          },
        },
      })),
    },
  };
}
const curve = (min: number, max: number) => (h: number) =>
  min + (max - min) * Math.max(0, Math.sin(((h - 6) / 14) * Math.PI));

describe('forecast cross-check', () => {
  it('parses both services and agrees when they match', () => {
    const om = fromOpenMeteo(openMeteo(curve(6, 14)))!;
    const mt = fromMet(met(curve(6.5, 13.5)), NOW)!;
    expect(om.hours.length).toBe(48);
    expect(mt.nowTempC).toBeCloseTo(curve(6.5, 13.5)(8), 5);
    const r = crossCheck([om, mt], { now: NOW, tzOffsetMin: 0, label: 'London' })!;
    expect(r.today.agreement).toBe('agree');
    expect(r.today.sources!.map((s) => s.name)).toEqual(['Open-Meteo', 'MET Norway']);
    expect(r.today.dayMaxC!).toBeGreaterThan(13);
    expect(r.today.dayMinC!).toBeLessThan(9);
    expect(r.today.location).toBe('London');
    expect(r.tomorrow).toBeDefined();
  });

  it('flags disagreement between sources', () => {
    const r = crossCheck([fromOpenMeteo(openMeteo(curve(6, 14))), fromMet(met(curve(10, 20)), NOW)], {
      now: NOW,
      tzOffsetMin: 0,
    })!;
    expect(r.today.agreement).toBe('disagree');
    expect(r.today.disagreementC!).toBeGreaterThan(3);
  });

  it('rain if either source expects it; still works with one source', () => {
    const wet = crossCheck(
      [
        fromOpenMeteo(openMeteo(curve(8, 12), () => 10)),
        fromMet(
          met(curve(8, 12), (h) => (h >= 12 && h <= 16 ? 1.2 : 0)),
          NOW,
        ),
      ],
      { now: NOW, tzOffsetMin: 0 },
    )!;
    expect(wet.today.condition).toBe('rain');
    expect(wet.today.rainChance!).toBeGreaterThan(0.6);
    const solo = crossCheck([null, fromMet(met(curve(8, 12)), NOW)], { now: NOW, tzOffsetMin: 0 })!;
    expect(solo.today.agreement).toBe('single');
    expect(crossCheck([null, null])).toBeNull();
  });

  it('dresses for the hours ahead, not just this moment', () => {
    // 2°C at 8am, 15°C by afternoon
    const r = crossCheck([fromOpenMeteo(openMeteo(curve(2, 15)))], { now: NOW, tzOffsetMin: 0 })!;
    expect(r.today.feelsLikeC!).toBeGreaterThan(r.today.tempC - 2);
  });

  it('maps MET symbols and helpers', () => {
    expect(metCondition('lightrainshowers_day')).toBe('rain');
    expect(metCondition('clearsky_night')).toBe('clear');
    expect(metCondition('heavysnow')).toBe('snow');
    expect(metCondition('rainandthunder')).toBe('storm');
    expect(roundCoord(51.50735)).toBe(51.51);
    expect(Math.round(distanceKm({ lat: 51.5, lon: -0.12 }, { lat: 48.86, lon: 2.35 }))).toBeGreaterThan(330);
  });
});

describe('stylist uses the day range', () => {
  const s = sampleWardrobe(Date.parse('2026-11-30'));
  const W = buildWardrobe(s.items);
  const day = {
    tempC: 8,
    feelsLikeC: 11,
    dayMinC: 6,
    dayMaxC: 16,
    rainChance: 0.1,
    precipitation: 0.1,
    condition: 'cloudy' as const,
    source: 'live' as const,
  };
  it('praises a removable layer on a big-swing day', () => {
    const e = evaluate(
      piecesOf(
        {
          items: {
            top: 'sample-tee-white',
            bottom: 'sample-jeans-indigo',
            shoes: 'sample-sneaker-white',
            outerwear: 'sample-bomber-black',
          },
        },
        W,
      ),
      { occasion: 'everyday', moods: [], season: 'autumn', weather: day },
    );
    expect(e.reasons.map((r) => r.text).join(' ')).toMatch(/6° to 16°/);
  });
  it('warns about suede-ish shoes when showers are possible', () => {
    const items = s.items.map((i) => (i.id === 'sample-loafer-brown' ? { ...i, material: 'suede' } : i));
    const W2 = buildWardrobe(items);
    const e = evaluate(
      piecesOf(
        { items: { top: 'sample-knit-navy', bottom: 'sample-chinos-stone', shoes: 'sample-loafer-brown' } },
        W2,
      ),
      { occasion: 'everyday', moods: [], season: 'autumn', weather: { ...day, rainChance: 0.45 } },
    );
    expect(e.reasons.some((r) => /showers/.test(r.text))).toBe(true);
  });
});
