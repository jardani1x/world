/* Loaded before relay/flights.mjs (node --import): answers for the flight feeds, which the tests must not call.
   Three aircraft around whatever point is asked for; adsb.fi says "too many requests" when STUB=busy. */
const real = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  const u = String(url),
    m = /lat\/([-\d.]+)\/lon\/([-\d.]+)|point\/([-\d.]+)\/([-\d.]+)/.exec(u);
  if (!m) return real(url, o);
  if (process.env.STUB === 'busy' && u.includes('adsb.fi')) return new Response('slow down', { status: 429 });
  const lat = +(m[1] ?? m[3]),
    lon = +(m[2] ?? m[4]),
    base = {
      type: 'adsb_icao',
      alt_baro: 34000,
      gs: 450,
      track: 45,
      baro_rate: 0,
      squawk: '2101',
      category: 'A5',
      seen_pos: 0.4,
    };
  return new Response(
    JSON.stringify({
      now: Date.now(),
      ac: [
        { ...base, hex: '76cd01', flight: 'SIA321  ', r: '9V-SMA', t: 'A359', lat: lat + 0.1, lon },
        {
          ...base,
          hex: '4ca111',
          flight: 'RYR12AB ',
          r: 'EI-ABC',
          t: 'B738',
          lat,
          lon: lon + 0.1,
          alt_baro: 12000,
          category: 'A3',
        },
        { ...base, hex: '4ca222', flight: 'SECRET1', r: 'X-1', t: 'GLF6', lat: lat - 0.1, lon, dbFlags: 8 },
      ],
    }),
    { headers: { 'content-type': 'application/json' } },
  );
};
