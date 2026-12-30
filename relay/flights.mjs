/* Live flights relay for World 3D. One file, nothing to install.

   Why it exists: the free live-flight feeds do not let a web page read them directly (they send no CORS header).
   This asks them for the aircraft around a point and hands the answer to the site, for as many visitors as you like
   with one question to the feed: answers are shared for a few seconds and questions are spaced out, because the feeds
   are run by volunteers.

   Run it on any computer that stays on, with Node 18 or newer:   node flights.mjs
   Or in Docker, on Deno, or as a Supabase function: see relay/README.md. Not on Cloudflare Workers: the feeds refuse them.

   Settings (environment variables, all optional)
     PORT, HOST          where to listen (8788, 127.0.0.1)
     ORIGINS             sites that may use it, separated by commas (default: https://jardani1x.github.io and localhost)
     FLYITALYADSB_KEY    a free key from flyitalyadsb.com: asked first when set
     ADSBLOL_KEY         a key from adsb.lol: raises its limit of 500 questions a day

   GET /?lat=52.1&lon=5.1&r=150   aircraft within r km (at most 780)      GET /   how it is doing */

const env = (k) => {
  try {
    return (globalThis.Deno ? Deno.env.get(k) : globalThis.process && process.env[k]) || '';
  } catch {
    return '';
  }
};
const ORIGINS = (env('ORIGINS') || 'https://jardani1x.github.io')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);
const ABOUT = 'World3D-relay/1.0 (+https://github.com/jardani1x/world)'; // the feeds ask callers to say who they are
export const LIMITS = {
  fresh: 5000,
  freshWide: 14000,
  keep: 90000,
  wait: 2600,
  timeout: 7000,
  perMinute: 60,
  callers: 5000,
  circles: 400,
  reach: 780,
};

/* ---------------- the feeds, in the order they are asked ---------------- */
const nm = (km) => Math.ceil(km / 1.852),
  at = (v) => v.toFixed(3);
export const FEEDS = [
  {
    id: 'FlyItalyADSB',
    home: 'https://flyitalyadsb.com',
    gap: 2100,
    on: () => !!env('FLYITALYADSB_KEY'),
    url: (c) => `https://api.flyitalyadsb.com/v2/lat/${at(c.lat)}/lon/${at(c.lon)}/dist/${c.R}`,
    head: () => ({ 'X-Api-Key': env('FLYITALYADSB_KEY') }),
  },
  {
    id: 'adsb.fi',
    home: 'https://adsb.fi',
    gap: 1100,
    on: () => true,
    url: (c) => `https://opendata.adsb.fi/api/v3/lat/${at(c.lat)}/lon/${at(c.lon)}/dist/${nm(c.R)}`,
    head: () => ({}),
  },
  {
    id: 'adsb.lol',
    home: 'https://adsb.lol',
    gap: 1100,
    on: () => true,
    url: (c) => `https://api.adsb.lol/v2/point/${at(c.lat)}/${at(c.lon)}/${nm(c.R)}`,
    head: () => (env('ADSBLOL_KEY') ? { 'x-api-key': env('ADSBLOL_KEY') } : {}),
  },
].map((f) => ({ ...f, next: 0, until: 0, asked: 0, ok: 0, last: '' }));

/* ---------------- which circles cover the view ---------------- */
const SIZES = [100, 230, 460],
  KM = 111.195,
  RAD = Math.PI / 180,
  clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  wrap = (l) => ((((l + 180) % 360) + 360) % 360) - 180;
/** centres are moved to a grid, so that neighbours looking at the same town share one answer */
function circle(lat, lon, R) {
  const g = (R * 0.2) / KM,
    la = clamp(Math.round(lat / g) * g, -89, 89),
    gx = g / Math.max(0.05, Math.cos(la * RAD)),
    lo = wrap(Math.round(lon / gx) * gx);
  return { lat: la, lon: lo, R, key: `${at(la)},${at(lo)},${R}` };
}
export function cover(lat, lon, r) {
  const R = SIZES.find((s) => r <= s * 0.855);
  if (R) return [circle(lat, lon, R)];
  const big = SIZES[SIZES.length - 1],
    d = big * 0.855 * Math.sqrt(3),
    out = [circle(lat, lon, big)]; // one in the middle, six around it
  for (let i = 0; i < 6; i++) {
    const a = i * 60 * RAD,
      la = clamp(lat + (Math.cos(a) * d) / KM, -88, 88);
    out.push(circle(la, lon + (Math.sin(a) * d) / KM / Math.max(0.05, Math.cos(la * RAD)), big));
  }
  return [...new Map(out.map((c) => [c.key, c])).values()];
}

/* ---------------- asking a feed ---------------- */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null),
  txt = (v, n) =>
    String(v == null ? '' : v)
      .replace(/[^\x20-\x7e]/g, '')
      .trim()
      .slice(0, n),
  round = (v, d) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
/** one aircraft as a short list: hex, lat, lon, altitude ft, speed kt, track °, climb ft/min, callsign, registration, type, category, squawk, age s, flags
    flags: 1 on the ground · 2 position estimated · 4 emergency · 8 asked not to be identified */
export function slim(a) {
  const lat = num(a.lat),
    lon = num(a.lon),
    seen = num(a.seen_pos) ?? num(a.seen) ?? 0;
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || seen > 60 || !a.hex)
    return null;
  const cat = txt(a.category, 2).toUpperCase();
  if (/^C/.test(cat) || a.t === 'GND' || a.t === 'TWR') return null; // cars, towers and other things that do not fly
  const ground = a.alt_baro === 'ground',
    src = String(a.type || ''),
    veiled = !!((num(a.dbFlags) || 0) & 12); // 4: address hidden, 8: owner asked for privacy
  const flags =
    (ground ? 1 : 0) |
    (/^(mlat|tisb|mode_s|other)/.test(src) ? 2 : 0) |
    (/^7[567]00$/.test(a.squawk || '') ? 4 : 0) |
    (veiled ? 8 : 0);
  return [
    txt(a.hex, 7).toLowerCase(),
    round(lat, 5),
    round(lon, 5),
    ground ? 0 : round(num(a.alt_baro) ?? num(a.alt_geom), 0),
    round(num(a.gs), 0),
    round(num(a.track) ?? num(a.true_heading), 1),
    round(num(a.baro_rate) ?? num(a.geom_rate), 0),
    veiled ? '' : txt(a.flight, 8),
    veiled ? '' : txt(a.r, 10),
    txt(a.t, 4),
    cat,
    txt(a.squawk, 4),
    round(seen, 1),
    flags,
  ];
}
const later = (ms) => new Promise((r) => setTimeout(r, ms));
/** leave a feed alone for so many seconds, and say why */
function rest(f, seconds, why) {
  f.last = why;
  f.until = Date.now() + 1000 * seconds;
  return new Error(why);
}
/** s to wait when a feed says no, if it does not say itself: too many questions, not allowed, anything else */
const PAUSE = { 429: 60, 401: 600, 403: 600 };
async function ask(f, c) {
  const now = Date.now(),
    wait = Math.max(0, f.next - now);
  if (wait > 9000) throw new Error('queue');
  f.next = Math.max(now, f.next) + f.gap;
  if (wait) await later(wait);
  if (f.until > Date.now()) throw new Error('resting');
  f.asked++;
  let r;
  try {
    r = await fetch(f.url(c), {
      headers: { 'User-Agent': ABOUT, Accept: 'application/json', ...f.head() },
      signal: AbortSignal.timeout(LIMITS.timeout),
    });
  } catch (e) {
    throw rest(f, 8, e && e.name === 'TimeoutError' ? 'timed out' : 'no connection');
  }
  if (!r.ok) {
    // told to slow down or go away: do so
    const s = parseInt(r.headers.get('retry-after'), 10);
    throw rest(f, Number.isFinite(s) ? clamp(s, 5, 86400) : PAUSE[r.status] || 20, `HTTP ${r.status}`);
  }
  let j;
  try {
    j = await r.json();
  } catch {
    throw rest(f, 20, 'unreadable answer');
  }
  const list = Array.isArray(j.ac) ? j.ac : Array.isArray(j.aircraft) ? j.aircraft : null;
  if (!list) throw rest(f, 60, 'unexpected answer');
  f.ok++;
  f.last = 'ok';
  return list.map(slim).filter(Boolean);
}
const kept = new Map(); // circle → { t, ac, src, busy }
function fetchCircle(c, ttl) {
  let k = kept.get(c.key);
  if (!k) {
    if (kept.size >= LIMITS.circles) forgetOldest(kept, (o) => !o.busy);
    kept.set(c.key, (k = { t: 0, ac: null, src: null, busy: null }));
  }
  if (k.ac && Date.now() - k.t < ttl) return null;
  if (k.busy) return k.busy;
  return (k.busy = (async () => {
    for (const f of FEEDS) {
      if (!f.on() || f.until > Date.now()) continue;
      try {
        const ac = await ask(f, c);
        Object.assign(k, { ac, t: Date.now(), src: f });
        return;
      } catch {
        /* the next one */
      }
    }
  })().finally(() => {
    k.busy = null;
  }));
}
/** how much it is keeping, for the tests */
export const sizes = () => ({ callers: callers.size, circles: kept.size });
/** memory is for a few towns and a few thousand visitors; whoever asks for more only pushes out the oldest */
function forgetOldest(map, may = () => true) {
  for (const [key, v] of map) if (may(v)) return map.delete(key);
  return false;
}
function tidy() {
  const now = Date.now();
  for (const [key, k] of kept) if (!k.busy && now - k.t > LIMITS.keep) kept.delete(key);
  for (const [ip, v] of callers) if (now - v.t > 60000) callers.delete(ip);
}

/* ---------------- answering the site ---------------- */
const callers = new Map(),
  started = Date.now();
const local = (o) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o),
  allowed = (o) => !o || ORIGINS.includes('*') || ORIGINS.includes(o) || local(o);
/** who is asking, for the limit per minute. Cloudflare, which Supabase and tunnels stand behind, writes cf-connecting-ip itself;
    x-forwarded-for starts with whatever the caller says */
const callerOf = (headers, seen = '') =>
  headers.get('cf-connecting-ip') ||
  (headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
  seen ||
  '?';
/** a standard fetch handler: works in Node, Deno, Supabase and most other places */
export async function handle(req, ip = '') {
  const origin = req.headers.get('origin') || '',
    head = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
      ...(origin && allowed(origin)
        ? {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'GET',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Private-Network': 'true',
          }
        : {}),
    };
  const say = (status, body) =>
    new Response(body === null ? null : JSON.stringify(body), { status, headers: head });
  if (req.method === 'OPTIONS') return say(204, null);
  if (req.method !== 'GET') return say(405, { v: 1, error: 'GET only' });
  if (!allowed(origin))
    return say(403, { v: 1, error: 'this relay does not serve that site: add it to ORIGINS' });
  const q = new URL(req.url).searchParams,
    lat = parseFloat(q.get('lat')),
    lon = parseFloat(q.get('lon')),
    who = callerOf(req.headers, ip),
    now = Date.now();
  tidy();
  if (!q.has('lat'))
    return say(200, {
      v: 1,
      relay: 'World 3D live flights',
      up: Math.round((now - started) / 1000),
      feeds: FEEDS.filter((f) => f.on()).map((f) => ({
        name: f.id,
        asked: f.asked,
        answered: f.ok,
        last: f.last,
        resting: Math.max(0, Math.round((f.until - now) / 1000)),
      })),
    });
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180))
    return say(400, { v: 1, error: 'lat and lon are needed' });
  const v = callers.get(who);
  if (!v || now - v.t > 60000) {
    if (callers.size >= LIMITS.callers) forgetOldest(callers);
    callers.set(who, { t: now, n: 1 });
  } else if (++v.n > LIMITS.perMinute) return say(429, { v: 1, error: 'slow down' });
  const r = clamp(parseFloat(q.get('r')) || 150, 10, LIMITS.reach),
    cs = cover(lat, lon, r),
    ttl = cs.length > 1 ? LIMITS.freshWide : LIMITS.fresh,
    jobs = cs.map((c) => fetchCircle(c, ttl)).filter(Boolean);
  if (jobs.length)
    await Promise.race([
      Promise.all(jobs),
      later(cs.some((c) => kept.get(c.key)?.ac) ? LIMITS.wait : LIMITS.timeout + 1500),
    ]); // a first answer may take a moment; after that, send what there is
  const best = new Map(),
    src = new Map();
  let have = 0,
    oldest = 0;
  const t = Date.now();
  for (const c of cs) {
    const k = kept.get(c.key);
    if (!k || !k.ac || t - k.t > LIMITS.keep) continue;
    have++;
    src.set(k.src.id, k.src.home);
    const more = (t - k.t) / 1000;
    oldest = Math.max(oldest, more);
    for (const a of k.ac) {
      const age = a[12] + more,
        b = best.get(a[0]);
      if (age < 75 && (!b || b[12] > age)) {
        const o = a.slice();
        o[12] = Math.round(age * 10) / 10;
        best.set(a[0], o);
      }
    }
  }
  if (!have)
    return say(503, {
      v: 1,
      error: 'no feed is answering',
      feeds: FEEDS.filter((f) => f.on()).map((f) => `${f.id}: ${f.last || 'not asked yet'}`),
      wait: Math.max(
        5,
        Math.min(120, Math.ceil((Math.min(...FEEDS.filter((f) => f.on()).map((f) => f.until)) - t) / 1000)),
      ),
    });
  return say(200, {
    v: 1,
    now: t,
    r: Math.round(r),
    src: [...src].map(([name, url]) => ({ name, url })),
    part: have < cs.length,
    old: Math.round(oldest),
    ac: [...best.values()],
  });
}
export default { fetch: (req) => handle(req) };

/* ---------------- running it ---------------- */
if (globalThis.Deno) Deno.serve((req, info) => handle(req, info?.remoteAddr?.hostname));
else if (globalThis.process && process.argv && process.argv[1]) {
  const [{ createServer }, { realpathSync }, { pathToFileURL }] = await Promise.all([
    import('node:http'),
    import('node:fs'),
    import('node:url'),
  ]);
  let me = '';
  try {
    me = pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    /* started some other way */
  }
  if (me === import.meta.url) {
    const port = +env('PORT') || 8788,
      host = env('HOST') || '127.0.0.1';
    createServer(async (q, s) => {
      try {
        const r = await handle(
          new Request(`http://relay${q.url}`, {
            method: q.method,
            headers: Object.entries(q.headers).filter(([, v]) => typeof v === 'string'),
          }),
          q.socket.remoteAddress,
        );
        s.writeHead(r.status, Object.fromEntries(r.headers));
        s.end(Buffer.from(await r.arrayBuffer()));
      } catch {
        s.writeHead(500);
        s.end();
      }
    }).listen(port, host, () =>
      console.log(`Live flights relay on http://${host}:${port}  for ${ORIGINS.join(', ')}`),
    );
  }
}
