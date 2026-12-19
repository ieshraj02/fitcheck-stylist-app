// Weather & place proxies. Both providers are free but ask apps to identify
// themselves with a User-Agent (which browsers can't set) and to cache —
// so these calls go through the FITMIND server.
//
// Privacy: coordinates are rounded to 2 decimals (~1 km) here as well as on
// the client, and no user or account identifiers are ever sent upstream.
//
//  • MET Norway locationforecast (https://api.met.no/doc/TermsOfService):
//    identify with UA, honour Expires / If-Modified-Since, ≤ 4 decimals.
//  • OpenStreetMap Nominatim reverse (https://operations.osmfoundation.org/policies/nominatim/):
//    identify with UA, max 1 request/second, cache results.

const MET = () => process.env.MET_BASE_URL || 'https://api.met.no/weatherapi/locationforecast/2.0';
const NOMINATIM = () => process.env.NOMINATIM_BASE_URL || 'https://nominatim.openstreetmap.org';
// Operators should set FITMIND_CONTACT (a website or ops email) per the providers' terms.
const UA = () =>
  `FITMIND/0.3 ${process.env.FITMIND_CONTACT ? `(${process.env.FITMIND_CONTACT})` : '(self-hosted wardrobe app)'}`;

export class WeatherError extends Error {
  constructor(status, code, msg) {
    super(msg);
    this.status = status;
    this.code = code;
  }
}

export function parseCoords(url) {
  const lat = Number(url.searchParams.get('lat')),
    lon = Number(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    throw new WeatherError(400, 'coords', 'Invalid coordinates');
  return { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
}

export function weatherRoutes() {
  const metCache = new Map(); // key -> { body, expires, lastModified }
  const placeCache = new Map(); // key -> { body, at }
  let lastNominatim = 0;

  async function met({ lat, lon }) {
    const key = `${lat},${lon}`;
    const hit = metCache.get(key);
    if (hit && hit.expires > Date.now()) return { ...hit.body, cached: true };
    const headers = { 'User-Agent': UA(), Accept: 'application/json' };
    if (hit?.lastModified) headers['If-Modified-Since'] = hit.lastModified;
    let res;
    try {
      res = await fetch(`${MET()}/compact?lat=${lat}&lon=${lon}`, {
        headers,
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      if (hit) return { ...hit.body, cached: true };
      throw new WeatherError(502, 'unreachable', 'MET Norway unreachable');
    }
    if (res.status === 304 && hit) {
      hit.expires = expiresFrom(res);
      return { ...hit.body, cached: true };
    }
    if (!res.ok) {
      if (hit) return { ...hit.body, cached: true };
      throw new WeatherError(502, 'upstream', `MET Norway error ${res.status}`);
    }
    const j = await res.json();
    // Pass on only what the client needs (next 48 hours)
    const ts = (j?.properties?.timeseries ?? [])
      .slice(0, 60)
      .map((p) => ({
        time: p.time,
        data: {
          instant: {
            details: {
              air_temperature: p.data?.instant?.details?.air_temperature,
              wind_speed: p.data?.instant?.details?.wind_speed,
            },
          },
          next_1_hours: p.data?.next_1_hours
            ? {
                summary: { symbol_code: p.data.next_1_hours.summary?.symbol_code },
                details: { precipitation_amount: p.data.next_1_hours.details?.precipitation_amount },
              }
            : undefined,
          next_6_hours: p.data?.next_6_hours
            ? {
                summary: { symbol_code: p.data.next_6_hours.summary?.symbol_code },
                details: { precipitation_amount: p.data.next_6_hours.details?.precipitation_amount },
              }
            : undefined,
        },
      }))
      .filter((p) => typeof p.data.instant.details.air_temperature === 'number');
    const body = { properties: { timeseries: ts } };
    metCache.set(key, {
      body,
      expires: expiresFrom(res),
      lastModified: res.headers.get('last-modified') ?? undefined,
    });
    if (metCache.size > 2000) metCache.delete(metCache.keys().next().value);
    return { ...body, cached: false };
  }

  async function place({ lat, lon }) {
    const key = `${lat},${lon}`;
    const hit = placeCache.get(key);
    if (hit && Date.now() - hit.at < 7 * 86400000) return { ...hit.body, cached: true };
    // Nominatim policy: at most one request per second from this server
    const wait = lastNominatim + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastNominatim = Date.now();
    let res;
    try {
      res = await fetch(
        `${NOMINATIM()}/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1`,
        { headers: { 'User-Agent': UA(), 'Accept-Language': 'en' }, signal: AbortSignal.timeout(10000) },
      );
    } catch {
      throw new WeatherError(502, 'unreachable', 'Place lookup unreachable');
    }
    if (!res.ok) throw new WeatherError(502, 'upstream', `Place lookup error ${res.status}`);
    const j = await res.json();
    const a = j?.address ?? {};
    const local =
      a.suburb ||
      a.neighbourhood ||
      a.quarter ||
      a.village ||
      a.town ||
      a.city_district ||
      a.city ||
      a.municipality ||
      a.county;
    const city = a.city || a.town || a.village || a.municipality || a.county || a.state;
    const body = {
      name: local && city && local !== city ? `${local}, ${city}` : local || city || j?.name || 'Your area',
      country: a.country,
      countryCode: a.country_code,
    };
    placeCache.set(key, { body, at: Date.now() });
    if (placeCache.size > 5000) placeCache.delete(placeCache.keys().next().value);
    return { ...body, cached: false };
  }

  return { met, place };
}

function expiresFrom(res) {
  const e = Date.parse(res.headers.get('expires') ?? '');
  // MET asks clients not to re-request before Expires; fall back to 15 minutes
  return Number.isFinite(e) && e > Date.now() ? e : Date.now() + 15 * 60000;
}
