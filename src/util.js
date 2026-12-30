/* Small helpers shared by every module: DOM, maths, geodesy, fetching, storage. No map or UI state lives here, and nothing
   touches the page until it is called, so the tests can load it in Node. */

export const $ = (s) => document.querySelector(s);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** 0 up to a, 1 from b on, and a soft step in between */
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** lower-case, accents stripped, punctuation to spaces: for forgiving place matching */
export const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // the accents, now apart from their letters
    .replace(/[^a-z0-9@ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
export const compass = (b) =>
  ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][
    Math.round((((b % 360) + 360) % 360) / 22.5) % 16
  ];
export const reducedMotion = () =>
  !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

/** puts a text into an element, or shows it, only when that changes something */
export const setText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
export const setShown = (node, shown) => {
  if (node.hidden === shown) node.hidden = !shown;
};

/* ---------- round dials: SVG, 100 wide, middle at 50, angles in degrees clockwise from the right ---------- */
export const onDial = (deg, r) =>
  [50 + r * Math.cos(deg * RAD), 50 + r * Math.sin(deg * RAD)].map((v) => +v.toFixed(2));
export const dialArc = (from, to, r) =>
  `M${onDial(from, r).join(' ')}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${onDial(to, r).join(' ')}`;

/* ---------- geodesy (spherical Earth, IUGG mean radius) ---------- */
export const R_EARTH = 6371008.8;
/** metres round the equator */
export const EARTH_ROUND = 2 * Math.PI * R_EARTH;
export const RAD = Math.PI / 180;
/** any longitude or angle → −180 … 180 */
export const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

/* Web Mercator, as MapLibre counts it: the world is 1 wide, x from 0 at 180° W, y from 0 at the top */
export const mercX = (lon) => (lon + 180) / 360;
export const mercY = (lat) => {
  const s = Math.sin(clamp(lat, -85.0511, 85.0511) * RAD);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
export const lonOf = (x) => x * 360 - 180;
export const latOf = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;
/** how much of the world's width one metre is, at a latitude */
export const mercPerM = (lat) => 1 / (EARTH_ROUND * Math.cos(lat * RAD));

/** great-circle distance in metres between [lon, lat] points */
export function distM(a, b) {
  const p1 = a[1] * RAD,
    p2 = b[1] * RAD,
    dp = p2 - p1,
    dl = (b[0] - a[0]) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** initial bearing a → b, degrees clockwise from north */
export function bearingDeg(a, b) {
  const p1 = a[1] * RAD,
    p2 = b[1] * RAD,
    dl = (b[0] - a[0]) * RAD;
  const y = Math.sin(dl) * Math.cos(p2),
    x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
/** a GeoJSON polygon approximating a circle of radius r metres (small-circle, fine for GPS accuracy) */
export function circle(ll, r, n = 64) {
  const out = [],
    lat = ll[1] * RAD,
    k = Math.max(Math.cos(lat), 1e-6);
  for (let i = 0; i <= n; i++) {
    const t = ((i % n) / n) * 2 * Math.PI;
    out.push([
      ll[0] + (r * Math.sin(t)) / (R_EARTH * k) / RAD,
      clamp(ll[1] + (r * Math.cos(t)) / R_EARTH / RAD, -89.9, 89.9),
    ]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [out] } };
}
export const EMPTY_FC = { type: 'FeatureCollection', features: [] };
/** metres per CSS pixel at a latitude and zoom (Web Mercator; MapLibre's globe keeps the same scale at the map centre) */
export const metresPerPx = (lat, zoom) => 1 / (mercPerM(lat) * 512 * 2 ** zoom);
export const validLngLat = (ll) =>
  Array.isArray(ll) &&
  ll.length === 2 &&
  Number.isFinite(ll[0]) &&
  Number.isFinite(ll[1]) &&
  Math.abs(ll[0]) <= 180 &&
  Math.abs(ll[1]) <= 85.06;

/* ---------- polite access to shared public services ----------
   A limiter runs jobs one at a time, starting them at least `gap` ms apart. A job whose isStale()
   turns true while it waits is dropped (throws STALE), so only the latest request reaches the service. */
export const STALE = 'stale';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function createLimiter(gap) {
  let last = 0,
    chain = Promise.resolve();
  return {
    get gap() {
      return gap;
    },
    set gap(v) {
      gap = v;
    },
    /** ms until a job queued now could start (0 when idle and the gap has passed) */
    wait() {
      return Math.max(0, gap - (Date.now() - last));
    },
    run(fn, isStale = () => false) {
      const p = chain.then(async () => {
        if (isStale()) throw new Error(STALE);
        const w = gap - (Date.now() - last);
        if (w > 0) await sleep(w);
        if (isStale()) throw new Error(STALE);
        last = Date.now();
        return fn();
      });
      chain = p.catch(() => {});
      return p;
    },
  };
}
/** Nominatim's usage policy: at most one request per second, shared by search and reverse lookups */
export const nominatimLimiter = createLimiter(1100);

/** keeps an answer, and forgets the oldest ones */
export function remember(map, key, value, max = 100) {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
}

/* ---------- fetching ---------- */
/** fetch that gives up after ms; a timeout rejects with name 'TimeoutError', the caller's abort with 'AbortError'.
    read: what to do with the answer, still against the clock: a connection can also stall half-way through it */
export async function fetchWithTimeout(url, { signal, ms, headers } = {}, read = (res) => res) {
  const c = new AbortController();
  let timedOut = false;
  const t = setTimeout(() => {
    timedOut = true;
    c.abort();
  }, ms);
  const onAbort = () => c.abort();
  if (signal) {
    if (signal.aborted) c.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await read(await fetch(url, { signal: c.signal, headers }));
  } catch (e) {
    if (!timedOut) throw e;
    const err = new Error('timeout', { cause: e });
    err.name = 'TimeoutError';
    throw err;
  } finally {
    clearTimeout(t);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** A part of the site that is fetched when first needed. load() starts it, or joins the attempt under way, and never rejects:
    onFail(error) hears about a failure. A part that failed can be asked for again, since a phone loses its connection for a
    moment all the time: 12 s later, then 36 s, up to 10 minutes. load(true) does not wait: someone is asking for it. */
export function loadOnce(job, onFail) {
  let running = null,
    fails = 0,
    notBefore = 0;
  return (now = false) => {
    if (running) return running;
    if (!now && performance.now() < notBefore) return Promise.resolve();
    return (running = job().then(
      () => {},
      (e) => {
        running = null;
        notBefore = performance.now() + Math.min(12e3 * 3 ** fails++, 600e3);
        onFail(String((e && e.message) || e));
      },
    ));
  };
}

/* ---------- settings in localStorage (blocked storage and private mode fail quietly) ---------- */
export function createStore(key) {
  return {
    get() {
      try {
        return JSON.parse(localStorage.getItem(key)) || {};
      } catch {
        return {};
      }
    },
    set(patch) {
      try {
        localStorage.setItem(key, JSON.stringify({ ...this.get(), ...patch }));
      } catch {
        /* ignore */
      }
    },
  };
}
