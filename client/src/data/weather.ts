// Weather Intelligence: two free forecast sources, cross-checked.
//   • Open-Meteo — called directly from the device (no key, CORS-enabled)
//   • MET Norway — via the FITMIND server (its terms require an app User-Agent)
// Coordinates are rounded to ~1 km before leaving the device. The last forecast
// is cached so the app keeps working offline; manual entry always works.

import { getState, setWeather, updateSettings } from './store';
import { api } from './api';
import { crossCheck, fromMet, fromOpenMeteo, roundCoord, type METResponse } from '../core/forecast';
import type { Weather } from '../core/types';

export interface Forecast { today: Weather; tomorrow?: Weather }

async function openMeteo(lat: number, lon: number) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${roundCoord(lat)}&longitude=${roundCoord(lon)}`
    + '&current=temperature_2m,apparent_temperature,precipitation,weather_code'
    + '&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code&timezone=auto&forecast_days=2';
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Open-Meteo unavailable');
  const j = await res.json();
  return { forecast: fromOpenMeteo(j), timezone: j.timezone as string | undefined };
}

async function metNorway(lat: number, lon: number) {
  const j = await api<METResponse>(`/weather/met?lat=${roundCoord(lat)}&lon=${roundCoord(lon)}`, { timeout: 12000 });
  return fromMet(j);
}

/** Friendly place name for coordinates (server proxy to OpenStreetMap). */
export async function placeName(lat: number, lon: number): Promise<string | undefined> {
  try {
    const r = await api<{ name: string }>(`/weather/place?lat=${roundCoord(lat)}&lon=${roundCoord(lon)}`, { timeout: 12000 });
    return r.name;
  } catch { return undefined; }
}

/** Fetch both sources in parallel and cross-check. One source is enough. */
export async function fetchForecast(lat: number, lon: number, label?: string): Promise<Forecast> {
  const [om, met] = await Promise.allSettled([openMeteo(lat, lon), metNorway(lat, lon)]);
  const omF = om.status === 'fulfilled' ? om.value.forecast : null;
  const metF = met.status === 'fulfilled' ? met.value : null;
  // If we have no place name, the forecast's timezone gives a reasonable one ("Europe/London" → "London")
  const tzName = om.status === 'fulfilled' ? om.value.timezone?.split('/').pop()?.replace(/_/g, ' ') : undefined;
  const r = crossCheck([omF, metF], { label: label ?? tzName });
  if (!r) throw new Error('Weather unavailable');
  await setWeather(r.today);
  if (r.tomorrow) localStorageSafe('fm-tomorrow', JSON.stringify(r.tomorrow));
  return r;
}

function localStorageSafe(k: string, v?: string) {
  try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* storage blocked */ }
  return null;
}

export function cachedTomorrow(): Weather | undefined {
  const s = localStorageSafe('fm-tomorrow');
  try { return s ? { ...JSON.parse(s), source: 'cached' } : undefined; } catch { return undefined; }
}

export async function searchCity(q: string): Promise<{ name: string; lat: number; lon: number }[]> {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json`, { signal: AbortSignal.timeout(8000) });
  const j = await res.json();
  return (j.results ?? []).map((r: { name: string; country?: string; admin1?: string; latitude: number; longitude: number }) => ({ name: [r.name, r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude }));
}

/** A chosen city (not GPS): stays fixed until the user changes it. */
export async function setCity(lat: number, lon: number, label: string) {
  await updateSettings({ weather: { ...getState().settings.weather, lat, lon, label, source: 'city', accuracy: undefined } });
  return fetchForecast(lat, lon, label);
}

/** Refresh if we have coordinates and the cache is older than `maxAgeMin`. */
export async function refreshWeatherIfStale(maxAgeMin = 45) {
  const { settings, weather, online } = getState();
  const { lat, lon, label } = settings.weather;
  if (lat === undefined || lon === undefined || !online) return;
  if (weather?.fetchedAt && weather.source !== 'manual' && Date.now() - weather.fetchedAt < maxAgeMin * 60000) return;
  try { await fetchForecast(lat, lon, label); } catch { /* keep cached */ }
}

export const fmtTemp = (c: number, units: 'C' | 'F') => units === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`;
export const fmtDeg = (c: number, units: 'C' | 'F') => units === 'F' ? `${Math.round(c * 9 / 5 + 32)}°` : `${Math.round(c)}°`;
export const CONDITION_LABEL: Record<Weather['condition'], string> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', snow: 'Snow', storm: 'Storms', fog: 'Fog' };
