// Local stand-in for MET Norway + Nominatim (the server proxies to these via
// MET_BASE_URL / NOMINATIM_BASE_URL). Switch behaviour with GET /mode?met=ok|warm|down
const http = require('http');
let mode = 'ok';
const hours = () =>
  Array.from({ length: 48 }, (_, i) => {
    const t = new Date();
    t.setUTCMinutes(0, 0, 0);
    t.setUTCHours(t.getUTCHours() - 2 + i);
    return t;
  });
const temp = (d, warm) => {
  const h = d.getUTCHours();
  return (warm ? 14 : 7) + 7 * Math.max(0, Math.sin(((h - 6) / 14) * Math.PI));
};
http
  .createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/mode') {
      mode = u.searchParams.get('met') || 'ok';
      res.end(mode);
      return;
    }
    if (u.pathname === '/met/compact') {
      if (mode === 'down') {
        res.writeHead(503);
        return res.end();
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        Expires: new Date(Date.now() + 1000).toUTCString(),
      });
      return res.end(
        JSON.stringify({
          properties: {
            timeseries: hours().map((d) => ({
              time: d.toISOString().replace('.000', ''),
              data: {
                instant: { details: { air_temperature: +temp(d, mode === 'warm').toFixed(1) } },
                next_1_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 0 } },
              },
            })),
          },
        }),
      );
    }
    if (u.pathname === '/nom/reverse') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          address: { suburb: 'Shoreditch', city: 'London', country: 'United Kingdom', country_code: 'gb' },
        }),
      );
    }
    res.writeHead(404);
    res.end();
  })
  .listen(8798, () => console.log('mock weather on 8798'));
