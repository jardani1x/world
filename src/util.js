/* Small helpers shared by every module: DOM, maths, geodesy, storage. No map or UI state lives here. */

export const $ = (s) => document.querySelector(s);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** lower-case, accents stripped, punctuation to spaces: for forgiving place matching */
export const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9@ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
export const compass = (b) =>
  ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][
    Math.round((((b % 360) + 360) % 360) / 22.5) % 16
  ];
export const reducedMotion = () =>
  !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

/* ---------- geodesy (spherical Earth, IUGG mean radius) ---------- */
export const R_EARTH = 6371008.8;
const RAD = Math.PI / 180;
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
export const metresPerPx = (lat, zoom) => (2 * Math.PI * R_EARTH * Math.cos(lat * RAD)) / (512 * 2 ** zoom);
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

/* ---------- settings in localStorage (blocked storage and private mode fail quietly) ---------- */
export function createStore(key) {
  return {
    get() {
      try {
        return JSON.parse(localStorage.getItem(key)) || {};
      } catch (e) {
        return {};
      }
    },
    set(patch) {
      try {
        localStorage.setItem(key, JSON.stringify({ ...this.get(), ...patch }));
      } catch (e) {
        /* ignore */
      }
    },
  };
}
