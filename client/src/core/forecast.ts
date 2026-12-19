// Forecast maths: normalise two independent free weather services, then
// cross-check them into the single "what to dress for" picture the stylist uses.

import type { Weather } from './types';

export interface HourPoint {
  t: number;
  tempC: number;
  feelsC?: number;
  rainProb?: number;
  rainMm?: number;
  condition: Weather['condition'];
}
export interface SourceForecast {
  source: string;
  nowTempC: number;
  nowFeelsC?: number;
  nowCondition: Weather['condition'];
  hours: HourPoint[];
}

// ---------------------------------------------------------------- Open-Meteo

export function omCondition(code: number): Weather['condition'] {
  if (code === 0 || code === 1) return 'clear';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloudy';
}

interface OMResponse {
  utc_offset_seconds?: number;
  current?: { temperature_2m: number; apparent_temperature?: number; weather_code?: number };
  hourly?: {
    time: string[];
    temperature_2m: number[];
    apparent_temperature?: number[];
    precipitation_probability?: (number | null)[];
    weather_code?: number[];
  };
}

/** Open-Meteo returns local times without an offset when timezone=auto. */
export function fromOpenMeteo(j: OMResponse): SourceForecast | null {
  if (!j?.current || !j.hourly?.time?.length) return null;
  const off = (j.utc_offset_seconds ?? 0) * 1000;
  const h = j.hourly;
  return {
    source: 'Open-Meteo',
    nowTempC: j.current.temperature_2m,
    nowFeelsC: j.current.apparent_temperature,
    nowCondition: omCondition(j.current.weather_code ?? 3),
    hours: h.time.map((t, i) => ({
      t: Date.parse(t.length === 16 ? `${t}:00Z` : `${t}Z`) - off,
      tempC: h.temperature_2m[i],
      feelsC: h.apparent_temperature?.[i],
      rainProb: h.precipitation_probability?.[i] ?? undefined,
      condition: omCondition(h.weather_code?.[i] ?? 3),
    })),
  };
}

// ---------------------------------------------------------------- MET Norway

export function metCondition(symbol = ''): Weather['condition'] {
  const s = symbol.replace(/_(day|night|polartwilight)$/, '');
  if (s.includes('thunder')) return 'storm';
  if (s.includes('snow') || s.includes('sleet')) return 'snow';
  if (s.includes('rain')) return 'rain';
  if (s === 'fog') return 'fog';
  if (s === 'clearsky' || s === 'fair') return 'clear';
  return 'cloudy';
}

export interface METResponse {
  properties?: {
    timeseries?: {
      time: string;
      data: {
        instant: { details: { air_temperature: number; wind_speed?: number } };
        next_1_hours?: { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } };
        next_6_hours?: { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } };
      };
    }[];
  };
}

export function fromMet(j: METResponse, now = Date.now()): SourceForecast | null {
  const ts = j?.properties?.timeseries;
  if (!ts?.length) return null;
  const hours: HourPoint[] = ts.map((p) => {
    const n1 = p.data.next_1_hours,
      n6 = p.data.next_6_hours;
    const mm =
      n1?.details?.precipitation_amount ??
      (n6?.details?.precipitation_amount !== undefined ? n6.details.precipitation_amount / 6 : undefined);
    return {
      t: Date.parse(p.time),
      tempC: p.data.instant.details.air_temperature,
      rainMm: mm,
      condition: metCondition(n1?.summary?.symbol_code ?? n6?.summary?.symbol_code),
    };
  });
  const cur = hours.reduce((best, x) => (Math.abs(x.t - now) < Math.abs(best.t - now) ? x : best), hours[0]);
  return { source: 'MET Norway', nowTempC: cur.tempC, nowCondition: cur.condition, hours };
}

// ---------------------------------------------------------------- cross-check

export interface CrossChecked {
  today: Weather;
  tomorrow?: Weather;
}

const SEVERITY: Weather['condition'][] = ['clear', 'cloudy', 'fog', 'rain', 'snow', 'storm'];

/** Local-time window helper: [startHour, endHour) on the day `dayOffset` from now. */
function windowFor(
  now: number,
  tzOffsetMin: number,
  dayOffset: number,
  startH: number,
  endH: number,
): [number, number] {
  const local = new Date(now - tzOffsetMin * 60000);
  const d0 = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + tzOffsetMin * 60000;
  return [d0 + dayOffset * 86400000 + startH * 3600000, d0 + dayOffset * 86400000 + endH * 3600000];
}

interface Summary {
  source: string;
  nowC: number;
  minC: number;
  maxC: number;
  feelsMean: number;
  rain: number;
  worst: Weather['condition'];
}

function summarise(s: SourceForecast, from: number, to: number): Summary | null {
  const hs = s.hours.filter((h) => h.t >= from && h.t < to);
  if (!hs.length) return null;
  const temps = hs.map((h) => h.tempC);
  const feels = hs.map((h) => h.feelsC ?? h.tempC);
  // Rain chance: probability where the source gives it; otherwise from amounts
  const rainP = hs.map((h) =>
    h.rainProb !== undefined
      ? h.rainProb / 100
      : h.rainMm !== undefined
        ? h.rainMm >= 0.5
          ? 0.85
          : h.rainMm >= 0.1
            ? 0.5
            : 0
        : 0,
  );
  const wetHours = hs.filter(
    (h) => h.condition === 'rain' || h.condition === 'snow' || h.condition === 'storm',
  ).length;
  const worst = hs.reduce<Weather['condition']>(
    (w, h) =>
      SEVERITY.indexOf(h.condition) > SEVERITY.indexOf(w) && (h.condition !== 'rain' || wetHours >= 2)
        ? h.condition
        : w,
    'clear',
  );
  return {
    source: s.source,
    nowC: s.nowTempC,
    minC: Math.min(...temps),
    maxC: Math.max(...temps),
    feelsMean: feels.reduce((a, b) => a + b, 0) / feels.length,
    rain: Math.max(...rainP),
    worst,
  };
}

function combine(sums: Summary[], label: string | undefined, isToday: boolean): Weather {
  const mean = (f: (s: Summary) => number) => sums.reduce((a, s) => a + f(s), 0) / sums.length;
  const rainChance = Math.max(...sums.map((s) => s.rain));
  // Condition: most severe that any source agrees on (rain if either says it's likely)
  let condition = sums
    .map((s) => s.worst)
    .reduce((w, c) => (SEVERITY.indexOf(c) > SEVERITY.indexOf(w) ? c : w), 'clear' as Weather['condition']);
  if (condition === 'rain' && rainChance < 0.4) condition = 'cloudy';
  if (condition !== 'snow' && condition !== 'storm' && rainChance >= 0.55) condition = 'rain';
  let agreement: Weather['agreement'] = 'single';
  let diff = 0;
  if (sums.length >= 2) {
    diff = Math.max(
      Math.abs(sums[0].maxC - sums[1].maxC),
      Math.abs(sums[0].minC - sums[1].minC),
      isToday ? Math.abs(sums[0].nowC - sums[1].nowC) : 0,
    );
    agreement = diff <= 3 ? 'agree' : 'disagree';
  }
  return {
    tempC: isToday ? mean((s) => s.nowC) : mean((s) => (s.minC + s.maxC) / 2),
    // Dress for the hours ahead, not this instant
    feelsLikeC: mean((s) => s.feelsMean),
    dayMinC: mean((s) => s.minC),
    dayMaxC: mean((s) => s.maxC),
    rainChance,
    precipitation: rainChance,
    condition,
    location: label,
    source: 'live',
    fetchedAt: Date.now(),
    agreement,
    disagreementC: Math.round(diff * 10) / 10,
    sources: sums.map((s) => ({
      name: s.source,
      tempC: Math.round((isToday ? s.nowC : s.maxC) * 10) / 10,
      maxC: Math.round(s.maxC * 10) / 10,
      minC: Math.round(s.minC * 10) / 10,
    })),
  };
}

/**
 * Cross-check the sources for today (the next waking hours) and tomorrow
 * (08:00–20:00). Works with one source if the other is unavailable.
 */
export function crossCheck(
  sources: (SourceForecast | null)[],
  opts: { now?: number; tzOffsetMin?: number; label?: string } = {},
): CrossChecked | null {
  const now = opts.now ?? Date.now();
  const tz = opts.tzOffsetMin ?? new Date(now).getTimezoneOffset();
  const ok = sources.filter(Boolean) as SourceForecast[];
  if (!ok.length) return null;
  // Today: from now until 21:00 local (at least 6 hours ahead late in the day)
  const [, endToday] = windowFor(now, tz, 0, 0, 21);
  const todayEnd = Math.max(endToday, now + 6 * 3600000);
  const t = ok.map((s) => summarise(s, now - 3600000, todayEnd)).filter(Boolean) as Summary[];
  if (!t.length) return null;
  const [tf, tt] = windowFor(now, tz, 1, 8, 20);
  const m = ok.map((s) => summarise(s, tf, tt)).filter(Boolean) as Summary[];
  return {
    today: combine(t, opts.label, true),
    tomorrow: m.length ? combine(m, opts.label, false) : undefined,
  };
}

/** Great-circle distance in km (to notice when the user has moved). */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371,
    toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR,
    dLon = (b.lon - a.lon) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Round coordinates to ~1 km before they leave the device. */
export const roundCoord = (v: number) => Math.round(v * 100) / 100;
