// Weather Intelligence. Uses Open-Meteo (free, no API key) only when the user
// chooses a location; the last forecast is cached for offline use and manual
// entry is always available.

import { getState, setWeather, updateSettings } from './store';
import type { Weather } from '../core/types';

export interface Forecast { today: Weather; tomorrow?: Weather }

function condition(code: number): Weather['condition'] {
  if (code === 0 || code === 1) return 'clear';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloudy';
}

export async function fetchForecast(lat: number, lon: number, label?: string): Promise<Forecast> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&timezone=auto&forecast_days=2`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Weather unavailable');
  const j = await res.json();
  const today: Weather = {
    tempC: j.current.temperature_2m, feelsLikeC: j.current.apparent_temperature, precipitation: j.current.precipitation,
    wind: j.current.wind_speed_10m, condition: condition(j.current.weather_code), location: label, source: 'live', fetchedAt: Date.now(),
  };
  const tomorrow: Weather | undefined = j.daily?.temperature_2m_max?.[1] !== undefined ? {
    tempC: (j.daily.temperature_2m_max[1] * 2 + j.daily.temperature_2m_min[1]) / 3,
    precipitation: (j.daily.precipitation_probability_max?.[1] ?? 0) / 100,
    condition: condition(j.daily.weather_code[1]), location: label, source: 'live', fetchedAt: Date.now(),
  } : undefined;
  await setWeather(today);
  if (tomorrow) localStorageSafe('fm-tomorrow', JSON.stringify(tomorrow));
  return { today, tomorrow };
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

export function getMyLocation(): Promise<{ lat: number; lon: number }> {
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }), rej, { timeout: 10000, maximumAge: 3600000 }));
}

export async function setLocation(lat: number, lon: number, label?: string) {
  await updateSettings({ weather: { ...getState().settings.weather, lat, lon, label } });
  return fetchForecast(lat, lon, label);
}

/** Refresh if we have a saved location and the cache is older than 45 minutes. */
export async function refreshWeatherIfStale() {
  const { settings, weather, online } = getState();
  const { lat, lon, label } = settings.weather;
  if (lat === undefined || lon === undefined || !online) return;
  if (weather?.fetchedAt && Date.now() - weather.fetchedAt < 45 * 60000) return;
  try { await fetchForecast(lat, lon, label); } catch { /* keep cached */ }
}

export const fmtTemp = (c: number, units: 'C' | 'F') => units === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`;
export const CONDITION_LABEL: Record<Weather['condition'], string> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', snow: 'Snow', storm: 'Storms', fog: 'Fog' };
