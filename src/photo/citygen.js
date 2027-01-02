/* OpenStreetMap vector tile → photoreal city geometry, for any place on Earth.
   Pure functions (no DOM, no three.js): the live map runs this in a worker, the Blender stills run it in Node,
   so both draw the same city. Output: typed arrays in metres, x east, y up, z south, origin at the tile's centre.

   What is real: footprints, heights (where OSM has them), roads, water, parks, woods.
   What is generated: facade and roof types (picked by region, height and land use), window patterns, individual trees. */
import earcut from './lib/earcut.js';

export const CIRC = 2 * Math.PI * 6371008.8;
/* texture layers baked by tools/blender/kit.py */
export const L = {
  glass: 0,
  office: 1,
  balcony: 2,
  slab: 3,
  brick: 4,
  euro: 5,
  stucco: 6,
  metal: 7,
  house: 8,
  shop: 9,
  roofGrey: 10,
  roofMech: 11,
  roofClay: 12,
  roofSlate: 13,
  roofMetal: 14,
  roofSolar: 15,
  asphalt: 16,
  paving: 17,
  grass: 18,
  scrub: 19,
  soil: 20,
  ballast: 21,
  water: 22,
  canopy: 23,
  shophouse: 24,
  georgian: 25,
  modern: 26,
};
export const LAYERS = 27;
/* bay width and storey height of each facade, metres */
const gap = Array(14).fill(0); // roofs and grounds have no bays
export const BAY = [3.0, 3.6, 4.0, 3.4, 3.0, 3.0, 3.6, 6.0, 4.0, 4.0, ...gap, 2.7, 2.8, 4.2],
  STOREY = [3.9, 3.7, 3.1, 2.8, 3.2, 3.4, 3.2, 4.5, 2.8, 4.2, ...gap, 3.7, 3.3, 3.0];
/* metres covered by one repeat of roof and ground layers (10…23) */
export const SPAN = [24, 24, 4, 4, 8, 24, 10, 6, 18, 18, 14, 6, 24, 36];

/** façades that have close-up parts, by the name of their file (assets/photo/arch) */
export const PARTS = {
  glass: 1,
  office: 1,
  balcony: 1,
  slab: 1,
  brick: 1,
  euro: 1,
  stucco: 1,
  metal: 1,
  house: 1,
  shophouse: 1,
  georgian: 1,
  modern: 1,
};
/* A slot is a wall that can be built from parts. Its numbers:
    0 x0, 1 z0, 2 x1, 3 z1   from its left end to its right end, as seen from the street
    4 nx, 5 nz               the way it faces
    6 bays, 7 rows           0 bays: a blank wall, one part as large as the wall; then 13 tells which: 0 = a rectangle, 1 = a gable
    8 height of a row        9 layer (L), 10 with shops at the foot, 11 seed, 12 tint (r + 256 g + 65536 b, 128 = 1)
   13 first bay              14 chunk, 15 the first of its vertices there, 16 how many of them (4, a gable has 3)
   17 x, 18 z                where the building's height above the sea is read
   19 door                   the bay with the front door, or -1
   20 foot                   metres above the ground, 21 number of its lowest row
   22 veil                   where its bays begin in `veil`: how many rows of each, from the foot up, stand against a neighbour;
                             and in `rooms`: how much room there is behind each */
export const SLOT = 23,
  PROP = 8,
  RIM = 9; // the edge of a flat roof: x, z of its left end as seen from the street, length, turn, height, seed, x, z of the building, tint

export const hash = (n) => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
const h2 = (a, b) => hash(Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663));

export const tileLon = (x, z) => (x / 2 ** z) * 360 - 180;
export const tileLat = (y, z) => {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
};

/* ---------------- regional building styles ---------------- */
export function regionOf(lon, lat) {
  const inb = (w, s, e, n) => lon >= w && lon <= e && lat >= s && lat <= n;
  if (inb(103.55, 1.1, 104.15, 1.5)) return 'SG';
  if (inb(113.8, 22.1, 114.5, 22.6)) return 'HK';
  if (inb(34, 12, 63, 38) || inb(-18, 18, 34, 36.5)) return 'MENA';
  if (inb(-10, 36, 4.5, 43.8) || inb(4.5, 36, 30, 45.5) || inb(-5, 43.8, 8, 49.5)) return 'EU_S';
  if (inb(-25, 45, 32, 72) || inb(-11, 49.5, 2, 61)) return 'EU_N';
  if (inb(32, 38, 180, 78) && lat > 45) return 'EU_E';
  if (inb(60, 5, 92.5, 38)) return 'SASIA';
  if (inb(92.5, -11, 141, 23.5) && !inb(105, 21.5, 141, 23.5)) return 'SEA';
  if (inb(73, 18, 150, 54)) return 'EASIA';
  if (inb(110, -50, 180, -9)) return 'OCEANIA';
  if (inb(-170, 24.5, -50, 84) && !(lat < 32.5 && lon > -117 && lon < -106) && !(lat < 25.8 && lon < -97.1))
    return 'NA';
  if (inb(-120, -57, -30, 33)) return 'LATAM';
  return 'AFRICA';
}
/* weights per height class: low < 10 m, mid < 28 m, high < 75 m, tower */
const MIX = {
  NA: [
    { house: 7, brick: 2, modern: 0.6 },
    { brick: 5, office: 3, balcony: 1, modern: 2 },
    { office: 4, brick: 3, glass: 2, balcony: 1, modern: 1 },
    { glass: 6, office: 4, brick: 1 },
  ],
  EU_N: [
    { georgian: 3, brick: 3, house: 3, euro: 1, modern: 0.8 },
    { euro: 4, georgian: 3, brick: 2, office: 2, modern: 2 },
    { office: 4, balcony: 2, glass: 2 },
    { glass: 7, office: 2 },
  ],
  EU_S: [
    { euro: 5, stucco: 4, modern: 0.5 },
    { euro: 9, office: 1, modern: 0.7 },
    { balcony: 4, office: 3, glass: 1 },
    { glass: 6, office: 3 },
  ],
  EU_E: [
    { house: 5, brick: 3 },
    { slab: 5, euro: 2, office: 1 },
    { slab: 6, balcony: 2, glass: 1 },
    { glass: 6, balcony: 2 },
  ],
  MENA: [
    { stucco: 9 },
    { stucco: 7, office: 1, balcony: 1 },
    { stucco: 3, balcony: 3, glass: 2, office: 1 },
    { glass: 7, balcony: 3 },
  ],
  SASIA: [
    { stucco: 8, brick: 1 },
    { stucco: 6, balcony: 3 },
    { balcony: 6, office: 1, glass: 1 },
    { balcony: 5, glass: 4 },
  ],
  SEA: [
    { house: 4, stucco: 3, shophouse: 4 },
    { balcony: 3, stucco: 2, office: 2, slab: 2, shophouse: 3, modern: 1 },
    { balcony: 5, slab: 3, office: 1, glass: 1 },
    { glass: 5, balcony: 5 },
  ],
  SG: [
    { house: 5, stucco: 1, shophouse: 3, modern: 1 },
    { slab: 3, office: 2, balcony: 2, shophouse: 2, modern: 2 },
    { slab: 10, balcony: 2 },
    { slab: 7, balcony: 3, glass: 1 },
  ],
  HK: [
    { stucco: 4, house: 2, shophouse: 2 },
    { stucco: 3, office: 3, slab: 2, shophouse: 2 },
    { slab: 5, balcony: 3, office: 1 },
    { slab: 5, balcony: 4, glass: 3 },
  ],
  EASIA: [
    { house: 6, office: 1, stucco: 1 },
    { office: 4, balcony: 4, slab: 1 },
    { balcony: 5, slab: 3, office: 2 },
    { glass: 5, balcony: 4, office: 1 },
  ],
  OCEANIA: [
    { house: 7, brick: 2, modern: 1.5 },
    { brick: 3, office: 3, balcony: 2, modern: 3 },
    { balcony: 4, office: 3, glass: 2 },
    { glass: 7, balcony: 2 },
  ],
  LATAM: [
    { stucco: 6, brick: 2, house: 1 },
    { stucco: 4, balcony: 3, brick: 2 },
    { balcony: 7, office: 1, glass: 1 },
    { glass: 4, balcony: 5 },
  ],
  AFRICA: [
    { stucco: 7, metal: 2 },
    { stucco: 6, office: 2 },
    { office: 3, balcony: 3, glass: 1 },
    { glass: 6, office: 3 },
  ],
};
export const PITCHED = {
  NA: ['roofSlate', 0.9],
  EU_N: ['roofSlate', 0.9],
  EU_E: ['roofMetal', 0.75],
  EU_S: ['roofClay', 0.85],
  SEA: ['roofClay', 0.75],
  SG: ['roofClay', 0.8],
  EASIA: ['roofSlate', 0.7],
  OCEANIA: ['roofMetal', 0.85],
  LATAM: ['roofClay', 0.5],
  AFRICA: ['roofMetal', 0.6],
  SASIA: ['roofGrey', 0.0],
  MENA: ['roofGrey', 0.0],
  HK: ['roofGrey', 0.1],
};
const TINTS = {
  glass: [
    [0.86, 0.95, 1.02],
    [0.95, 0.98, 0.98],
    [0.8, 0.92, 0.9],
    [1.0, 0.95, 0.86],
    [0.72, 0.82, 0.95],
  ],
  office: [
    [1, 1, 1],
    [1.05, 0.98, 0.88],
    [0.8, 0.8, 0.82],
    [1.06, 1.05, 1.03],
    [0.86, 0.8, 0.72],
  ],
  balcony: [
    [1.06, 1.05, 1.03],
    [1.05, 0.96, 0.82],
    [0.88, 0.92, 0.97],
    [1.0, 0.86, 0.76],
    [0.76, 0.78, 0.8],
    [0.92, 0.84, 0.74],
  ],
  slab: [
    [1.08, 1.07, 1.04],
    [1.07, 1.0, 0.86],
    [1.06, 0.88, 0.76],
    [0.84, 0.95, 1.05],
    [1.05, 0.95, 0.74],
    [1.02, 0.82, 0.74],
    [0.88, 1.0, 0.88],
    [0.98, 0.98, 0.98],
  ],
  brick: [
    [1, 1, 1],
    [1.12, 1.0, 0.9],
    [0.82, 0.8, 0.8],
    [1.25, 1.22, 1.12],
    [1.05, 0.82, 0.75],
  ],
  euro: [
    [1.04, 1.0, 0.94],
    [1.06, 0.96, 0.82],
    [1.0, 0.9, 0.8],
    [1.05, 1.04, 1.02],
    [0.98, 0.86, 0.74],
    [0.93, 0.95, 0.92],
  ],
  stucco: [
    [1.04, 1.0, 0.94],
    [1.12, 1.08, 1.02],
    [1.0, 0.88, 0.74],
    [1.05, 0.94, 0.86],
    [0.95, 0.95, 0.92],
  ],
  metal: [
    [1, 1, 1],
    [0.85, 0.92, 1.0],
    [1.05, 1.02, 0.95],
    [0.72, 0.76, 0.8],
    [0.8, 0.9, 0.82],
  ],
  shophouse: [
    [1.0, 1.0, 1.0],
    [0.72, 1.0, 1.12],
    [1.12, 0.8, 0.82],
    [1.1, 1.06, 0.78],
    [0.78, 1.04, 0.9],
    [1.14, 1.14, 1.2],
  ],
  georgian: [
    [1, 1, 1],
    [1.05, 0.78, 0.62],
    [0.82, 0.86, 0.92],
    [1.2, 1.18, 1.1],
  ],
  modern: [
    [1.04, 1.04, 1.04],
    [0.62, 0.62, 0.64],
    [1.04, 0.98, 0.88],
    [0.86, 0.84, 0.8],
  ],
  house: [
    [1.04, 1.03, 1.0],
    [0.98, 0.92, 0.8],
    [0.78, 0.82, 0.86],
    [0.86, 0.88, 0.8],
    [0.94, 0.82, 0.72],
    [0.7, 0.71, 0.72],
    [1.05, 1.0, 0.9],
  ],
};
const pick = (w, r) => {
  let t = 0;
  for (const k in w) t += w[k];
  r *= t;
  for (const k in w) {
    r -= w[k];
    if (r <= 0) return k;
  }
  return Object.keys(w)[0];
};

export function styleFor({ region, h, area, use, seed }) {
  const r = hash(seed * 7 + 1),
    cls = h < 10 ? 0 : h < 28 ? 1 : h < 75 ? 2 : 3;
  if ((use === 'industrial' || use === 'railway') && h < 26 && area > 250)
    return r < 0.85 ? 'metal' : 'office';
  if (h < 18 && area > 3500)
    return use === 'residential' ? pick(MIX[region][1], r) : r < 0.5 ? 'metal' : 'office';
  if (use === 'commercial' || use === 'retail')
    return cls === 3
      ? r < 0.75
        ? 'glass'
        : 'office'
      : cls === 2
        ? r < 0.4
          ? 'glass'
          : r < 0.85
            ? 'office'
            : 'balcony'
        : cls === 1
          ? r < 0.6
            ? 'office'
            : pick(MIX[region][1], hash(seed * 11))
          : pick(MIX[region][0], hash(seed * 11));
  return pick(MIX[region][cls], r);
}

/* ---------------- polygon helpers ---------------- */
const ringArea = (r) => {
  let a = 0;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
};
function polygons(rings) {
  // MVT: outer rings first, each followed by its holes; winding tells them apart
  const out = [];
  let sign = 0;
  for (const r of rings) {
    if (r.length > 4 && r[0] === r[r.length - 2] && r[1] === r[r.length - 1]) r.length -= 2;
    if (r.length < 6) continue;
    const a = ringArea(r);
    if (!a) continue;
    if (!sign) sign = Math.sign(a);
    if (Math.sign(a) === sign || !out.length) out.push([r]);
    else out[out.length - 1].push(r);
  }
  return out;
}
function simplify(r, tol) {
  // drop nearly collinear corners
  const n = r.length / 2,
    keep = [];
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n,
      q = (i + 1) % n,
      ax = r[2 * i] - r[2 * p],
      ay = r[2 * i + 1] - r[2 * p + 1],
      bx = r[2 * q] - r[2 * p],
      by = r[2 * q + 1] - r[2 * p + 1],
      l = Math.hypot(bx, by) || 1;
    if (Math.abs(ax * by - ay * bx) / l > tol) keep.push(r[2 * i], r[2 * i + 1]);
  }
  return keep.length >= 6 ? keep : r;
}
/** the part of a ring inside the tile square 0…E (Sutherland–Hodgman) */
function cutToTile(r, E) {
  for (const [ax, v, sg] of [
    [0, 0, 1],
    [0, E, -1],
    [1, 0, 1],
    [1, E, -1],
  ]) {
    const o = [],
      n = r.length;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n,
        a = (r[i + ax] - v) * sg,
        b = (r[j + ax] - v) * sg;
      if (a >= 0) o.push(r[i], r[i + 1]);
      if ((a > 0 && b < 0) || (a < 0 && b > 0)) {
        const t = a / (a - b),
          q = [r[i] + (r[j] - r[i]) * t, r[i + 1] + (r[j + 1] - r[i + 1]) * t];
        q[ax] = v;
        o.push(q[0], q[1]);
      }
    }
    r = o;
    if (r.length < 6) return [];
  }
  return r;
}
const inRing = (r, x, y) => {
  let c = false;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2)
    if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i])
      c = !c;
  return c;
};

class Buf {
  // growable typed array
  constructor(T, n = 4096) {
    this.T = T;
    this.a = new T(n);
    this.n = 0;
  }
  push(...v) {
    if (this.n + v.length > this.a.length) {
      const b = new this.T(Math.max(this.a.length * 2, this.n + v.length));
      b.set(this.a);
      this.a = b;
    }
    for (let i = 0; i < v.length; i++) this.a[this.n++] = v[i];
  }
  done() {
    return this.a.slice(0, this.n);
  }
}

/* a coarse raster of the tile: what stands where (used to place trees and look up land use) */
class Grid {
  constructor(size, cells) {
    this.s = size;
    this.n = cells;
    this.k = cells / size;
    this.a = new Uint8Array(cells * cells);
  }
  at(x, z) {
    const i = Math.floor((x + this.s / 2) * this.k),
      j = Math.floor((z + this.s / 2) * this.k);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? 0 : this.a[j * this.n + i];
  }
  poly(rings, v) {
    const { n, k, s, a } = this;
    let y0 = Infinity,
      y1 = -Infinity;
    for (const r of rings)
      for (let i = 1; i < r.length; i += 2) {
        y0 = Math.min(y0, r[i]);
        y1 = Math.max(y1, r[i]);
      }
    for (
      let j = Math.max(0, Math.floor((y0 + s / 2) * k));
      j <= Math.min(n - 1, Math.floor((y1 + s / 2) * k));
      j++
    ) {
      const y = (j + 0.5) / k - s / 2,
        xs = [];
      for (const r of rings)
        for (let i = 0, m = r.length, p = m - 2; i < m; p = i, i += 2)
          if (r[i + 1] > y !== r[p + 1] > y)
            xs.push(r[i] + ((y - r[i + 1]) * (r[p] - r[i])) / (r[p + 1] - r[i + 1]));
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (
          let c = Math.max(0, Math.floor((xs[i] + s / 2) * k));
          c <= Math.min(n - 1, Math.floor((xs[i + 1] + s / 2) * k));
          c++
        )
          a[j * n + c] = v;
    }
  }
  line(p, w, v) {
    const { n, k, s, a } = this,
      rad = Math.ceil((w / 2) * k);
    for (let i = 0; i + 3 < p.length; i += 2) {
      const L0 = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]),
        m = Math.max(1, Math.ceil(L0 * k));
      for (let q = 0; q <= m; q++) {
        const cx = Math.floor((p[i] + ((p[i + 2] - p[i]) * q) / m + s / 2) * k),
          cy = Math.floor((p[i + 1] + ((p[i + 3] - p[i + 1]) * q) / m + s / 2) * k);
        for (let y = cy - rad; y <= cy + rad; y++)
          for (let x = cx - rad; x <= cx + rad; x++) if (x >= 0 && y >= 0 && x < n && y < n) a[y * n + x] = v;
      }
    }
  }
}

/** the same line with no piece longer than most metres, so that it can bend over hills */
const dice = (p, most = 20) => {
  const o = [p[0], p[1]];
  for (let i = 2; i < p.length; i += 2) {
    const x = p[i - 2],
      z = p[i - 1],
      n = Math.min(400, Math.ceil(Math.hypot(p[i] - x, p[i + 1] - z) / most));
    for (let k = 1; k < n; k++) o.push(x + ((p[i] - x) * k) / n, z + ((p[i + 1] - z) * k) / n);
    o.push(p[i], p[i + 1]);
  }
  return o;
};
export const REACH = 1500; // building anchors are stored as a share of this many metres from the tile's centre

/* ---------------- roads ---------------- */
const ROAD = {
  motorway: [15, 5, 0],
  trunk: [13, 5, 0],
  primary: [11, 4, 1],
  secondary: [9.5, 4, 1],
  tertiary: [8, 3, 1],
  minor: [6.2, 1, 1],
  service: [4, 1, 0],
  busway: [6.5, 1, 0],
  raceway: [10, 1, 0],
  track: [2.8, 0, 0],
  path: [2.2, 0, 0],
  rail: [4.2, 6, 0],
  transit: [3.6, 6, 0],
}; // width m, kind, pavement
const USE = {
  industrial: 1,
  railway: 1,
  quarry: 1,
  commercial: 2,
  retail: 2,
  residential: 3,
  suburb: 3,
  neighbourhood: 3,
  school: 4,
  university: 4,
  college: 4,
  hospital: 4,
  military: 5,
  cemetery: 6,
  stadium: 4,
  pitch: 7,
  playground: 7,
  park: 7,
  garages: 1,
};
const SOFT = new Set(['wood', 'grass', 'sand', 'wetland', 'cemetery', 'stadium', 'school']); // land the satellite picture shows well enough to draw from
const USE_NAME = [null, 'industrial', 'commercial', 'residential', 'civic', 'military', 'cemetery', 'green'];

/** does a house stand where the railway has a station, or does a track run through it? ring: its outline, h: its height */
function inTheWay(rails, ring, h, cx, cz) {
  const flat = (r) => r.flat();
  for (const s of rails.stops) {
    if (inRing(flat(s), cx, cz)) return true;
  }
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]);
    x1 = Math.max(x1, ring[i]);
    z0 = Math.min(z0, ring[i + 1]);
    z1 = Math.max(z1, ring[i + 1]);
  }
  for (const l of rails.lines)
    for (let i = 0; i < l.length; i += 3) {
      const x = l[i],
        z = l[i + 1];
      if (x > x0 && x < x1 && z > z0 && z < z1 && h > l[i + 2] - 3 && inRing(ring, x, z)) return true;
    }
  return false;
}
/** the stretches of a line that do not lie on the squares marked in a grid */
function beside(l, grid) {
  const out = [];
  let run = null;
  for (let i = 0; i < l.length; i += 2)
    if (grid.at(l[i], l[i + 1])) run = null;
    else {
      if (!run) out.push((run = []));
      run.push(l[i], l[i + 1]);
    }
  return out;
}
/** what the foot of a wall that can make way carries as the height of its texture: below zero, its lowest row and the height of a
    row in one number that a 32-bit float still holds to the millimetre. The shader of the walls takes it apart */
export const makeWay = (row, high) => (row ? -(row + high / 10) : -high / 1000);
/** a coarse table of the buildings (each { P: rings, foot, top, from, to: its slots }) → those near a place, half a metre and more around it */
function whoStands(blocks, S) {
  const n = Math.ceil(S / 20),
    where = (v) => Math.max(0, Math.min(n - 1, Math.floor(((v + S / 2) / S) * n))),
    bins = Array.from({ length: n * n }, () => []);
  for (const b of blocks) {
    const r = b.P[0];
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity;
    for (let i = 0; i < r.length; i += 2) {
      x0 = Math.min(x0, r[i]);
      x1 = Math.max(x1, r[i]);
      z0 = Math.min(z0, r[i + 1]);
      z1 = Math.max(z1, r[i + 1]);
    }
    Object.assign(b, { x0: x0 - 0.5, x1: x1 + 0.5, z0: z0 - 0.5, z1: z1 + 0.5 });
    for (let j = where(b.z0); j <= where(b.z1); j++)
      for (let i = where(b.x0); i <= where(b.x1); i++) bins[j * n + i].push(b);
  }
  return (x, z) => bins[where(z) * n + where(x)];
}
const within = (b, x, z) =>
  x > b.x0 &&
  x < b.x1 &&
  z > b.z0 &&
  z < b.z1 &&
  inRing(b.P[0], x, z) &&
  !b.P.slice(1).some((r) => inRing(r, x, z));
/** maps often hold a row of shops and the flats above them as two buildings, one inside the other, with walls in the very same place. Both
    would show through each other. The higher building keeps its wall → the walls of others that cover the wall `o` of the building `b` */
function covers(s, b, o, near) {
  const out = [],
    x0 = Math.min(s[o], s[o + 2]),
    x1 = Math.max(s[o], s[o + 2]),
    z0 = Math.min(s[o + 1], s[o + 3]),
    z1 = Math.max(s[o + 1], s[o + 3]),
    foot = s[o + 20],
    high = s[o + 7] * s[o + 8],
    steps = Math.ceil(Math.max(x1 - x0, z1 - z0) / 20);
  for (let i = 0; i <= steps; i++)
    for (const q of near(
      s[o] + ((s[o + 2] - s[o]) * i) / (steps || 1),
      s[o + 1] + ((s[o + 3] - s[o + 1]) * i) / (steps || 1),
    )) {
      if (q === b || q.x0 > x1 || q.x1 < x0 || q.z0 > z1 || q.z1 < z0) continue;
      for (let w = q.from; w < q.to; w += SLOT) {
        if (s[w + 4] * s[o + 4] + s[w + 5] * s[o + 5] < 0.97) continue;
        const f = s[w + 20],
          h = s[w + 7] * s[w + 8];
        // of two that are the same height one must stay: the later one
        if (f > foot + 0.1 || f + h < foot + high - 0.3 || h < high || (h === high && q.from < b.from))
          continue;
        const ahead = (s[o] - s[w]) * s[w + 4] + (s[o + 1] - s[w + 1]) * s[w + 5];
        if (Math.abs(ahead) < 0.5 + 0.25 * (x1 - x0 + z1 - z0) && !out.includes(w)) out.push(w);
      }
    }
  return out;
}
function covered(s, walls, x, z) {
  for (const w of walls) {
    const X = x - s[w],
      Z = z - s[w + 1],
      ahead = X * s[w + 4] + Z * s[w + 5],
      dx = s[w + 2] - s[w],
      dz = s[w + 3] - s[w + 1],
      along = (X * dx + Z * dz) / (dx * dx + dz * dz);
    if (ahead >= -0.5 && ahead <= 0.35 && along >= 0 && along <= 1) return true;
  }
  return false;
}
/** for each bay of each slot, how many rows from its foot up nobody can see, because they stand against a neighbouring building or have
    its wall in the same place. → { veil, gone: the slots of which nothing at all is left to see } */
function behind(slots, blocks, near) {
  const s = slots.a,
    veil = new Buf(Uint8Array),
    gone = [],
    owner = new Map();
  for (const b of blocks) for (let o = b.from; o < b.to; o += SLOT) owner.set(o, b);
  for (let o = 0; o < slots.n; o += SLOT) {
    s[o + 22] = veil.n;
    const bays = Math.max(1, s[o + 6]),
      foot = s[o + 20],
      own = owner.get(o),
      over = own ? covers(s, own, o, near) : [];
    let seen = bays;
    for (let b = 0; b < bays; b++) {
      const place = (t, out) => [
          s[o] + ((s[o + 2] - s[o]) * (b + t)) / bays + s[o + 4] * out,
          s[o + 1] + ((s[o + 3] - s[o + 1]) * (b + t)) / bays + s[o + 5] * out,
        ],
        [x, z] = place(0.5, 0.45);
      if (over.length && [0.5, 0.08, 0.92].every((t) => covered(s, over, ...place(t, 0)))) {
        veil.push(Math.min(255, s[o + 7]));
        seen--;
        continue;
      }
      let top = foot;
      for (const q of near(x, z)) if (q.foot <= foot + 0.5 && q.top > top && within(q, x, z)) top = q.top;
      veil.push(Math.min(255, s[o + 7], Math.floor((top - foot) / s[o + 8] + 0.02)));
    }
    if (!seen) gone.push(o);
  }
  return { veil: veil.done(), gone };
}
/** take the entries at `gone` (in order) out of a list of `size` numbers each */
function without(list, gone, size) {
  const drop = new Set(gone);
  let n = 0;
  for (let o = 0; o < list.n; o += size)
    if (!drop.has(o)) {
      list.a.copyWithin(n, o, o + size);
      n += size;
    }
  list.n = n;
}
/** for each bay of each slot, how much room there is behind it, in steps of 5 cm: a shop or a hall is made shallower where the house is.
    Only bays you can look into are measured, all others get 255 */
function roomBehind(slots, blocks, bays) {
  const s = slots.a,
    room = new Uint8Array(bays).fill(255);
  for (const b of blocks)
    for (let o = b.from; o < b.to; o += SLOT) {
      const n = s[o + 6],
        all = s[o + 9] === L.balcony || (s[o + 10] && !s[o + 21]);
      if (!n || (!all && s[o + 19] < 0)) continue;
      for (let k = all ? 0 : s[o + 19]; k < (all ? n : s[o + 19] + 1); k++) {
        let free = 12.7;
        for (const at of [0.04, 0.27, 0.5, 0.73, 0.96]) {
          // straight into the house until the next wall
          const t = (k + at) / n,
            x = s[o] + (s[o + 2] - s[o]) * t,
            z = s[o + 1] + (s[o + 3] - s[o + 1]) * t;
          for (const r of b.P)
            for (let i = 0; i < r.length; i += 2) {
              const j = (i + 2) % r.length,
                ax = r[i] - x,
                az = r[i + 1] - z,
                ex = r[j] - r[i],
                ez = r[j + 1] - r[i + 1],
                d = s[o + 5] * ex - s[o + 4] * ez;
              if (Math.abs(d) < 1e-9) continue;
              const far = (ax * ez - az * ex) / d,
                v = (s[o + 4] * az - s[o + 5] * ax) / d;
              if (far > 0.05 && far < free && v >= 0 && v <= 1) free = far;
            }
        }
        room[s[o + 22] + k] = Math.floor(free * 20);
      }
    }
  return room;
}
/** every building without shops gets one front door: in the wall that looks at a street, else in the longest one that is free */
function openDoors(slots, veil, fronts, way) {
  const s = slots.a;
  for (const list of fronts) {
    let best = 0,
      at = -1,
      bay = 0;
    for (const o of list) {
      const n = s[o + 6],
        free = (b) => !veil[s[o + 22] + b];
      let b = -1;
      for (let k = 0; k < n && b < 0; k++) {
        const q = Math.floor(n / 2) + (k & 1 ? -1 : 1) * Math.ceil(k / 2); // from the middle outwards
        if (q >= 0 && q < n && free(q)) b = q;
      }
      if (b < 0) continue;
      const X = (s[o] + s[o + 2]) / 2,
        Z = (s[o + 1] + s[o + 3]) / 2;
      let near = 0;
      for (let d = 2; d < 26 && !near; d += 1.5)
        if (way.at(X + s[o + 4] * d, Z + s[o + 5] * d)) near = 40 - d;
      const score = Math.hypot(s[o + 2] - s[o], s[o + 3] - s[o + 1]) + near * 3;
      if (score > best) [best, at, bay] = [score, o, b];
    }
    if (at >= 0) s[at + 19] = bay;
  }
}

/** metres from one side of a tile to the other, in its middle */
export const tileSize = ({ z, y }) => (CIRC * Math.cos((tileLat(y + 0.5, z) * Math.PI) / 180)) / 2 ** z;
export function buildCity(tile, id, opt = {}) {
  const { z, x, y } = id,
    maxTrees = opt.maxTrees || 7000,
    nC = opt.chunks || 4;
  const lat = tileLat(y + 0.5, z),
    lon = tileLon(x + 0.5, z),
    S = tileSize(id),
    region = regionOf(lon, lat),
    H = S / 2;
  const seedT = (Math.imul(x, 4099) ^ y) | 0;
  const feats = (n) => (tile[n] && tile[n].features) || [],
    ext = (n) => (tile[n] && tile[n].extent) || 4096;
  const toM = (rings, e) =>
    rings.map((r) => {
      const o = new Array(r.length);
      for (let i = 0; i < r.length; i += 2) {
        o[i] = (r[i] / e) * S - H;
        o[i + 1] = (r[i + 1] / e) * S - H;
      }
      return o;
    });

  const occ = new Grid(S, 1100),
    way = new Grid(S, 1100) /* carriageways only */,
    use = new Grid(S, 300),
    town = new Grid(S, 48);
  for (const f of feats('landuse'))
    if (f.type === 3 && USE[f.props.class])
      for (const p of polygons(toM(f.rings, ext('landuse')))) use.poly(p, USE[f.props.class]);

  /* ground surface: pos(3) · mat(layer, opacity, kind, seed) · road(along, across, half width) */
  const gp = new Buf(Float32Array),
    gm = new Buf(Uint8Array),
    gr = new Buf(Float32Array),
    gi = new Buf(Uint32Array),
    wp = new Buf(Float32Array),
    wi = new Buf(Uint32Array);
  const clampT = (v) => Math.max(-H - 2, Math.min(H + 2, v));
  const fillPoly = (rings, layer, op, kind = 0) => {
    const flat = [],
      holes = [];
    rings.forEach((r, i) => {
      if (i) holes.push(flat.length / 2);
      for (let q = 0; q < r.length; q += 2) flat.push(clampT(r[q]), clampT(r[q + 1]));
    });
    const t = earcut(flat, holes);
    if (!t.length) return;
    if (layer === L.water) {
      const o = wp.n / 3;
      for (let i = 0; i < flat.length; i += 2) wp.push(flat[i], 0, flat[i + 1]);
      for (const q of t) wi.push(o + q);
      return;
    }
    const o = gp.n / 3;
    for (let i = 0; i < flat.length; i += 2) {
      gp.push(flat[i], 0, flat[i + 1]);
      gm.push(layer, op, kind, 0);
      gr.push(0, 0, 0);
    }
    for (const q of t) gi.push(o + q);
  };
  // sharp (opt.streets): the byte to spare holds half the width, and a third number for each corner says whether the edge is open there
  const ribbon = (p, w, layer, op, kind, open = null) => {
    const sd = opt.streets ? Math.min(255, Math.round(w * 8)) : 0;
    const n = p.length / 2;
    if (n < 2) return;
    let along = 0,
      prev = -1;
    const water = layer === L.water;
    for (let i = 0; i < n; i++) {
      const ax = i ? p[2 * i] - p[2 * i - 2] : 0,
        az = i ? p[2 * i + 1] - p[2 * i - 1] : 0,
        bx = i < n - 1 ? p[2 * i + 2] - p[2 * i] : 0,
        bz = i < n - 1 ? p[2 * i + 3] - p[2 * i + 1] : 0,
        la = Math.hypot(ax, az),
        lb = Math.hypot(bx, bz);
      if (i && la < 0.05) continue;
      along += la;
      let tx = (la ? ax / la : 0) + (lb ? bx / lb : 0),
        tz = (la ? az / la : 0) + (lb ? bz / lb : 0);
      const lt = Math.hypot(tx, tz) || 1;
      tx /= lt;
      tz /= lt;
      const c = la && lb ? Math.max(0.5, (tx * ax + tz * az) / la) : 1,
        hw = w / 2 / c,
        nx = -tz,
        nz = tx,
        X = p[2 * i],
        Z = p[2 * i + 1];
      const B = water ? wp : gp,
        o = B.n / 3;
      B.push(X + nx * hw, 0, Z + nz * hw, X - nx * hw, 0, Z - nz * hw);
      if (!water) {
        gm.push(layer, op, kind, sd, layer, op, kind, sd);
        if (opt.streets)
          gr.push(along, w / 2, open ? open[2 * i] : 0, along, -w / 2, open ? open[2 * i + 1] : 0);
        else gr.push(along, w / 2, w / 2, along, -w / 2, w / 2);
      }
      if (prev >= 0) (water ? wi : gi).push(prev, o, prev + 1, prev + 1, o, o + 1);
      prev = o;
    }
  };

  // land cover, then water. With a satellite picture the ground shader draws woods, parks and lawns itself; the map's outlines only guide it
  const green = [],
    sharp = !!(opt.image && opt.groundMap),
    hints = [];
  for (const [n, map] of [
    [
      'landcover',
      {
        wood: [L.scrub, 205, 1],
        grass: [L.grass, 190, 3],
        sand: [L.soil, 210, 0],
        farmland: null,
        ice: null,
        wetland: [L.scrub, 150, 4],
        rock: null,
      },
    ],
    [
      'landuse',
      {
        pitch: [L.grass, 225, 0],
        playground: [L.paving, 160, 0],
        cemetery: [L.grass, 185, 3],
        stadium: [L.grass, 90, 0],
        school: [L.paving, 70, 0],
        railway: [L.ballast, 90, 0],
      },
    ],
    ['park', { '*': [L.grass, 175, 2] }],
  ]) {
    for (const f of feats(n)) {
      if (f.type !== 3) continue;
      const m = map[f.props.class] || (n === 'park' ? map['*'] : null);
      if (!m) continue;
      if (n === 'park' && /national|nature_reserve|protected/.test(f.props.class || '')) continue; // whole mountains: the satellite picture is better
      for (const p of polygons(toM(f.rings, ext(n)))) {
        if (!sharp || (!SOFT.has(f.props.class) && n !== 'park')) fillPoly(p, m[0], m[1]);
        const hk =
          m[0] === L.soil
            ? 3
            : m[2] === 1 || m[2] === 4
              ? 2
              : n === 'park'
                ? 0
                : m[2] || f.props.class === 'pitch'
                  ? 1
                  : -1;
        if (sharp && hk >= 0) hints.push([hk, p]);
        if (m[2]) green.push([p, m[2]]);
      }
    }
  }
  let waterA = 0;
  for (const f of feats('water')) {
    if (f.type !== 3 || f.props.brunnel === 'tunnel') continue;
    for (const p of polygons(toM(f.rings, ext('water')))) {
      waterA += p.reduce((a, r, i) => a + (i ? -1 : 1) * Math.abs(ringArea(r)), 0);
      fillPoly(p, L.water, 255);
      occ.poly(p, 3);
    }
  }
  const WW = { river: 14, canal: 9, stream: 2.4, drain: 2.6, ditch: 1.6 };
  for (const f of feats('waterway')) {
    if (f.type !== 2 || f.props.brunnel === 'tunnel' || !WW[f.props.class]) continue;
    for (const l of toM(f.rings, ext('waterway'))) {
      ribbon(dice(l), WW[f.props.class], L.water, 255, 0);
      occ.line(l, WW[f.props.class], 3);
    }
  }

  const split = gi.n; // cover below this index, roads above: water is drawn in between
  // roads: pavements first, then small roads, then big ones on top
  const lines = [];
  for (const f of feats('transportation')) {
    if (f.type !== 2 || f.props.brunnel === 'tunnel') continue;
    const c = f.props.class;
    if (/_construction$/.test(c)) continue;
    const d = ROAD[c];
    if (!d) continue;
    let w = d[0];
    if (f.props.oneway === 1 || f.props.oneway === -1) w *= c === 'motorway' || c === 'trunk' ? 0.85 : 0.78;
    if (f.props.ramp === 1 || f.props.ramp === true) w = Math.min(w, 6.5);
    const unpaved = f.props.surface === 'unpaved',
      bridge = f.props.brunnel === 'bridge';
    for (const l of toM(f.rings, ext('transportation')))
      lines.push({
        l,
        c,
        w,
        kind: d[1],
        pave: d[2] && !unpaved && !bridge,
        unpaved,
        ow: !!f.props.oneway,
        back: f.props.oneway === -1,
        rank: Object.keys(ROAD).indexOf(c),
      });
  }
  // where a railway is built in three dimensions (src/photo/rail.js), its flat strips, and trees and houses in its way, are left out
  const rails = opt.rail,
    bed = rails && new Grid(S, 1100);
  if (rails)
    for (const l of rails.lines) {
      const p = [];
      for (let i = 0; i < l.length; i += 3) p.push(l[i], l[i + 1]);
      bed.line(p, 9, 1);
      occ.line(p, 11, 2);
    }
  lines.sort((a, b) => b.rank - a.rank);
  for (const r of lines) if (r.pave) ribbon(dice(r.l), r.w + 4.4, L.paving, 235, 0);
  const taken = opt.streets && opt.streets.carriageways(lines);
  for (const [id, r] of lines.entries()) {
    const edge =
        taken && r.kind > 0 && r.kind < 6 && !r.unpaved
          ? opt.streets.mouths(dice(r.l), r.w, taken, id)
          : null,
      rl = edge ? edge.p : dice(r.l);
    if (r.c === 'path' || r.c === 'track')
      ribbon(rl, r.w, r.c === 'track' || r.unpaved ? L.soil : L.paving, 225, 0);
    else if (r.kind === 6) for (const q of bed ? beside(rl, bed) : [rl]) ribbon(q, r.w, L.ballast, 255, 6);
    else
      ribbon(
        rl,
        r.w,
        r.unpaved ? L.soil : L.asphalt,
        255,
        r.unpaved ? 0 : r.kind + (r.ow && r.kind > 1 ? 16 : 0) + (edge && r.pave ? 32 : 0),
        edge && edge.open,
      );
    occ.line(r.l, r.w + (r.pave ? 1.5 : 0.6), 2);
    if (r.kind && r.kind < 6) way.line(r.l, r.w - 0.5, 1);
  }
  if (taken) {
    const { zebra, stop } = opt.streets.crossings(lines);
    for (const q of zebra) ribbon(q.l, q.w, L.asphalt, 255, 7);
    for (const q of stop) ribbon(q.l, q.w, L.asphalt, 255, 8 + (q.ow ? 16 : 0));
  }

  /* buildings, split into nC x nC chunks so off-screen ones are skipped */
  const chunks = Array.from({ length: nC * nC }, () => ({
    p: new Buf(Float32Array),
    n: new Buf(Int8Array),
    u: new Buf(Float32Array),
    m: new Buf(Uint8Array),
    t: new Buf(Uint8Array),
    i: new Buf(Uint32Array),
    a: new Buf(Int16Array),
    top: 0,
  }));
  /* where close-up parts go (src/photo/facades.js): walls, SLOT numbers each, and things on roofs, PROP numbers each */
  const slots = new Buf(Float32Array),
    props = new Buf(Float32Array),
    rims = new Buf(Float32Array),
    fronts = [], // for each building the slots that may get its front door
    blocks = []; // every building as { P, foot, top }, to see which walls stand against another one
  const rays = new Buf(Float32Array); // walls that light can hit (src/sun/rays.js): x0, z0, x1, z1, foot, top, tint, surface
  const solid = new Buf(Float32Array); // walls a car can hit: x0, z0, x1, z1, outward normal x and z, height
  const ap = new Buf(Float32Array),
    aa = new Buf(Uint8Array),
    ai = new Buf(Uint32Array); // contact shadow on the ground around each building
  let count = 0,
    tallest = 0;
  const E = ext('building');

  /* real landmarks (opt.landmarks is landmarks.js, when wanted): where each one stands, and the generated buildings that make way */
  const marks = [],
    room = [];
  if (opt.landmarks) {
    const { LANDMARKS, lay, placed, local } = opt.landmarks,
      n = 2 ** z;
    for (const m of LANDMARKS) {
      if ((opt.plain || []).includes(m.id)) continue; // its model could not be fetched: keep the plain building
      const mx = (((m.at[0] + 180) / 360) * n - x - 0.5) * S,
        mz =
          ((0.5 - Math.log(Math.tan(Math.PI / 4 + (m.at[1] * Math.PI) / 360)) / (2 * Math.PI)) * n -
            y -
            0.5) *
          S,
        reach = Math.hypot(...m.clear);
      if (Math.abs(mx) > H + reach || Math.abs(mz) > H + reach) continue;
      let p = { x: mx, z: mz, turn: m.turn };
      if (Math.abs(mx) <= H && Math.abs(mz) <= H) {
        const around = [];
        for (const f of feats('building')) {
          if (f.type !== 3) continue;
          const r = f.rings[0];
          if (!r || Math.abs((r[0] / E) * S - H - mx) > 400 || Math.abs((r[1] / E) * S - H - mz) > 400)
            continue;
          for (const q of polygons(f.rings.map((r) => r.slice())))
            around.push({ rings: toM(q, E), h: +f.props.render_height || 5 });
        }
        p = lay(m, mx, mz, around);
        marks.push({ id: m.id, ...p });
        for (const [wx, wy, a, b, t = 0] of m.walls) {
          const c = [
            [-a, -b],
            [a, -b],
            [a, b],
            [-a, b],
          ].map(([u, v]) => {
            const k = Math.cos((t * Math.PI) / 180),
              s = Math.sin((t * Math.PI) / 180),
              q = placed(wx + u * k - v * s, wy + u * s + v * k, p.turn);
            return [p.x + q[0], p.z + q[1]];
          });
          c.forEach((u, i) => {
            const v = c[(i + 1) % 4],
              l = Math.hypot(v[0] - u[0], v[1] - u[1]);
            solid.push(...u, ...v, -(v[1] - u[1]) / l, (v[0] - u[0]) / l, 60);
          });
        }
      }
      room.push({ m, p, local });
    }
  }
  if (rails) {
    const block = (c, high) => {
      const turn = ringArea(c.flat()) > 0 ? 1 : -1;
      c.forEach((u, i) => {
        const v = c[(i + 1) % c.length],
          l = Math.hypot(v[0] - u[0], v[1] - u[1]);
        if (Math.abs(u[0]) < H && Math.abs(u[1]) < H)
          solid.push(...u, ...v, (turn * (v[1] - u[1])) / l, (-turn * (v[0] - u[0])) / l, high);
      });
    };
    for (const [px, pz, a, hw, hd, high] of rails.piers) {
      const c = Math.cos(a),
        s = Math.sin(a);
      block(
        [
          [hd, hw],
          [hd, -hw],
          [-hd, -hw],
          [-hd, hw],
        ].map(([u, v]) => [px + c * u - s * v, pz + s * u + c * v]),
        high,
      );
    }
    for (const q of rails.halls) block(q.ring, q.h - 2.7);
  }
  const madeWay = (cx, cz) =>
    room.some(({ m, p, local }) => {
      const [a, b] = local(cx - p.x, cz - p.z, p.turn);
      return Math.abs(a) < m.clear[0] && Math.abs(b) < m.clear[1];
    });
  for (const f of feats('building')) {
    if (f.type !== 3 || f.props.hide_3d) continue;
    // properties that begin with _ come from tools/unity/houses.mjs, never from a map
    const { _look, _roof, _rise, _ends = [], _hip, _plain, _whole, _other, _cover } = f.props;
    const h = Math.min(900, Math.max(2.6, +f.props.render_height || 5)),
      base = Math.max(0, +f.props.render_min_height || 0);
    if (h - base < 0.4) continue;
    const polys = polygons(f.rings.map((r) => r.slice()));
    for (let pi = 0; pi < polys.length; pi++) {
      // a building across the tile's edge is cut there: the neighbouring tile draws the rest, in the same style
      const crosses = !_whole && polys[pi][0].some((v) => v < 0 || v > E),
        raw = crosses ? polys[pi].map((r) => cutToTile(r, E)).filter((r) => r.length >= 6) : polys[pi];
      if (!raw.length || (crosses && cutToTile(polys[pi][0], E).length < 6)) continue;
      const clip = raw.map((r) => {
        const e = [];
        for (let i = 0; i < r.length; i += 2) {
          const j = (i + 2) % r.length;
          e.push(
            crosses &&
              ((r[i] === r[j] && (r[i] === 0 || r[i] === E)) ||
                (r[i + 1] === r[j + 1] && (r[i + 1] === 0 || r[i + 1] === E))),
          );
        }
        return e;
      });
      const clipped = crosses;
      let P = toM(raw, E);
      if (!clipped) P = P.map((r) => simplify(r, 0.12));
      const area = Math.abs(ringArea(P[0]));
      if (area < (crosses ? 0.5 : 5)) continue;
      let cx = 0,
        cz = 0;
      for (let i = 0; i < P[0].length; i += 2) {
        cx += P[0][i];
        cz += P[0][i + 1];
      }
      cx /= P[0].length / 2;
      cz /= P[0].length / 2;
      if (room.length && madeWay(cx, cz)) continue;
      if (rails && inTheWay(rails, P[0], h, cx, cz)) continue;
      // both halves must agree, so a cut building is styled by what both tiles know: its id and height, not its area
      const seed =
          (((f.id || (crosses ? 0 : pi * 7919 + Math.round(area * 10))) % 1000003) +
            Math.round(h * 10) * 31 +
            Math.round(base * 10)) |
          0,
        look = _look ?? seed, // what a whole row has in common
        r0 = hash(seed),
        r1 = hash(look + 1),
        r2 = hash(seed + 2);
      const u = crosses ? undefined : USE_NAME[use.at(cx, cz)],
        style = styleFor({ region, h, area: crosses ? 900 : area, use: u, seed: look }),
        layer = L[style],
        bw = BAY[layer],
        sh = STOREY[layer];
      const tl = TINTS[style],
        tb = tl[Math.floor(r1 * tl.length)],
        jit = 0.94 + 0.12 * r2;
      let tint = tb.map((v) => v * jit);
      const oc = /^#([0-9a-f]{6})$/i.exec(f.props.colour || '');
      if (oc && style !== 'glass') {
        const v = parseInt(oc[1], 16),
          g = [v >> 16, (v >> 8) & 255, v & 255].map((q) => (q / 255) ** 2.2);
        tint = g.map((q) => Math.min(1.55, 0.12 + q / 0.72));
      }
      if (_other) {
        const top = _rise ? h - _rise : h;
        blocks.push({ P, foot: base, top, from: slots.n, to: slots.n });
        continue;
      }
      const T = tint.map((v) => Math.max(0, Math.min(255, Math.round(v * 128)))),
        sd = Math.floor(r0 * 255);
      const urban = h > 9 && u !== 'industrial',
        shop =
          base < 1 &&
          urban &&
          !['metal', 'house'].includes(style) &&
          (u === 'commercial' || u === 'retail' || (u !== 'residential' ? r2 < 0.6 : r2 < 0.22))
            ? L.shop
            : 255;
      const C =
        chunks[
          Math.min(nC - 1, Math.max(0, Math.floor(((cz + H) / S) * nC))) * nC +
            Math.min(nC - 1, Math.max(0, Math.floor(((cx + H) / S) * nC)))
        ];
      C.top = Math.max(C.top, h);
      tallest = Math.max(tallest, h);
      count++;
      const v0a = C.p.n / 3;
      const vtx = (X, Y, Z, nx, ny, nz, U, V, lay, shp) => {
        C.p.push(X, Y, Z);
        C.n.push(nx * 127, ny * 127, nz * 127, 0);
        C.u.push(U, V);
        C.m.push(lay, shp, sd, 0);
        C.t.push(T[0], T[1], T[2], 255);
        return C.p.n / 3 - 1;
      };
      const quad = (a, b, c, d) => C.i.push(a, b, c, a, c, d);
      const slot = (ends, nx, nz, bays, rows, high, first, vertex, many, foot, row) =>
        slots.push(
          ...ends,
          nx,
          nz,
          bays,
          rows,
          high,
          layer,
          shop === 255 || !bays ? 0 : 1,
          sd,
          T[0] + T[1] * 256 + T[2] * 65536,
          first,
          chunks.indexOf(C),
          vertex,
          many,
          cx,
          cz,
          -1,
          foot,
          row,
          0,
        );

      // roof shape
      const pr = PITCHED[region],
        corners = clipped ? 0 : P[0].length / 2,
        pitched = _roof
          ? _roof !== 'flat' && corners === 4
          : base < 1 &&
            corners === 4 &&
            P.length === 1 &&
            h < 14 &&
            area < 520 &&
            area > 18 &&
            style !== 'metal' &&
            style !== 'glass' &&
            r1 < pr[1];
      const parapet = !pitched && area > 90 && h > 7 ? 0.9 : 0;
      let wallTop = h,
        ridge;
      let long = 0,
        ang = 0;
      for (let i = 0; i < P[0].length; i += 2) {
        const j = (i + 2) % P[0].length,
          dx = P[0][j] - P[0][i],
          dz = P[0][j + 1] - P[0][i + 1],
          l = Math.hypot(dx, dz);
        if (l > long) {
          long = l;
          ang = Math.atan2(dz, dx);
        }
      }
      if (pitched) {
        const e0 = Math.hypot(P[0][2] - P[0][0], P[0][3] - P[0][1]),
          e1 = Math.hypot(P[0][4] - P[0][2], P[0][5] - P[0][3]);
        ridge = _rise || Math.min((Math.min(e0, e1) / 2) * 0.72, h * 0.45, 5);
        wallTop = h - ridge;
      }

      // walls
      const doors = [], // the slots its front door may go into
        from = slots.n;
      const nf = Math.max(1, Math.round((h - base) / sh)),
        v0 = base < 1 ? 0 : Math.round(base / sh) + 1,
        vEnd = v0 + (pitched ? Math.max(1, Math.round(((wallTop - base) / (h - base)) * nf)) : nf), // whole storeys: no window is cut by the eaves
        real = (wallTop - base) / (vEnd - v0); // the height of a storey here
      P.forEach((r, ri) => {
        const n = r.length / 2,
          out = Math.sign(ringArea(r)) * (ri ? -1 : 1), // walls look out of the building: those of a courtyard into the yard
          len = [],
          dx = [],
          dz = [];
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n,
            X = r[2 * j] - r[2 * i],
            Z = r[2 * j + 1] - r[2 * i + 1],
            l = Math.hypot(X, Z) || 1e-6;
          len.push(l);
          dx.push(X / l);
          dz.push(Z / l);
        }
        let start = 0;
        for (let i = 0; i < n; i++) {
          const q = (i + n - 1) % n;
          if (dx[i] * dx[q] + dz[i] * dz[q] < 0.86) {
            start = i;
            break;
          }
        } // begin at a real corner
        for (let k = 0; k < n;) {
          let m = 1,
            tot = len[(start + k) % n];
          while (k + m < n) {
            const a = (start + k + m) % n,
              b = (a + n - 1) % n;
            if (dx[a] * dx[b] + dz[a] * dz[b] < 0.86) break;
            tot += len[a];
            m++;
          }
          // a wall that bends in long pieces: each piece is a wall of its own, with whole bays. Only round ones stay one strip
          if (m > 1) {
            let least = Infinity;
            for (let q = 0; q < m; q++) least = Math.min(least, len[(start + k + q) % n]);
            if (least > Math.max(1.4, bw * 0.55)) {
              m = 1;
              tot = len[(start + k) % n];
            }
          }
          const bays =
              tot < bw * 0.6 || (_plain && tot < long - 0.01) ? 0 : Math.max(1, Math.round(tot / bw)),
            u0 = bays ? Math.floor(h2(seed, start + k + ri * 97) * 4) : 0;
          let acc = 0;
          for (let q = 0; q < m; q++) {
            const i = (start + k + q) % n,
              j = (i + 1) % n,
              // bays count from the left as you stand before the wall, so that signs and doors are not mirrored
              back = out > 0,
              ta = back ? 1 - acc / tot : acc / tot,
              tb = back ? 1 - (acc + len[i]) / tot : (acc + len[i]) / tot,
              ua = bays ? u0 + ta * bays : 0.0,
              ub = bays ? u0 + tb * bays : 0.035,
              // a straight wall: close by it is built from parts, and the flat one makes way. Its foot carries the number of its
              // lowest row and the height of a row, packed into one number below zero (shaders.js)
              whole = m === 1 && style in PARTS && len[i] > (bays ? 1.4 : 0.05),
              high = bays ? real : wallTop - base,
              vf = whole ? makeWay(bays ? v0 : 0, high) : v0;
            acc += len[i];
            if (len[i] < 0.01 || ((clip[ri] || [])[i] && clipped)) continue;
            const nx = dz[i] * out,
              nz = -dx[i] * out,
              x0 = r[2 * i],
              z0 = r[2 * i + 1],
              x1 = r[2 * j],
              z1 = r[2 * j + 1];
            const a = vtx(x0, base, z0, nx, 0, nz, ua, vf, layer, shop),
              b = vtx(x1, base, z1, nx, 0, nz, ub, vf, layer, shop),
              c = vtx(x1, wallTop, z1, nx, 0, nz, ub, vEnd, layer, shop),
              d = vtx(x0, wallTop, z0, nx, 0, nz, ua, vEnd, layer, shop);
            quad(a, b, c, d);
            if (whole) {
              if (!ri && base < 0.5 && shop === 255 && bays > 1) doors.push(slots.n);
              slot(
                back ? [x1, z1, x0, z0] : [x0, z0, x1, z1],
                nx,
                nz,
                bays,
                bays ? vEnd - v0 : 1,
                high,
                u0,
                a,
                4,
                base,
                bays ? v0 : 0,
              );
            }
            rays.push(
              x0,
              z0,
              x1,
              z1,
              base < 0.5 ? -1 : base,
              wallTop + parapet,
              T[0] + T[1] * 256 + T[2] * 65536,
              layer,
            );
            if (base < 2.4) {
              // where a road runs through the building, the wall is open
              const m = Math.max(1, Math.ceil(len[i] / 1.5));
              let from = 0;
              const wall = (f, t) => {
                if (t > f)
                  solid.push(
                    x0 + ((x1 - x0) * f) / m,
                    z0 + ((z1 - z0) * f) / m,
                    x0 + ((x1 - x0) * t) / m,
                    z0 + ((z1 - z0) * t) / m,
                    nx,
                    nz,
                    h,
                  );
              };
              for (let k = 0; k < m; k++) {
                const X = x0 + ((x1 - x0) * (k + 0.5)) / m,
                  Z = z0 + ((z1 - z0) * (k + 0.5)) / m;
                if (way.at(X + nx, Z + nz) && way.at(X - nx, Z - nz)) {
                  wall(from, k);
                  from = k + 1;
                }
              }
              wall(from, m);
            }
            if (base < 1 && !ri) {
              const o = ap.n / 3,
                w = Math.min(4.5, 1.2 + h * 0.22),
                A = Math.min(150, 70 + h * 4);
              ap.push(
                x0,
                0,
                z0,
                x1,
                0,
                z1,
                x1 + nx * w + dx[i] * w * 0.5,
                0,
                z1 + nz * w + dz[i] * w * 0.5,
                x0 + nx * w - dx[i] * w * 0.5,
                0,
                z0 + nz * w - dz[i] * w * 0.5,
              );
              aa.push(A, A, 0, 0);
              ai.push(o, o + 1, o + 2, o, o + 2, o + 3);
            }
          }
          k += m;
        }
      });

      if (doors.length) fronts.push(doors);
      blocks.push({ P, foot: base, top: wallTop, from, to: slots.n });
      const ca = Math.cos(ang),
        sa = Math.sin(ang),
        rot = (X, Z, sp) => [
          ((X - cx) * ca + (Z - cz) * sa) / sp + r0 * 3,
          (-(X - cx) * sa + (Z - cz) * ca) / sp + r1 * 3,
        ];
      if (pitched) {
        const cover = _cover || pr[0],
          rl = L[cover],
          sp = SPAN[rl - 10],
          q = P[0],
          e0 = Math.hypot(q[2] - q[0], q[3] - q[1]),
          e1 = Math.hypot(q[4] - q[2], q[5] - q[3]),
          across = _roof === 'across', // the ridge joins the long sides: a row of narrow, deep houses
          o = _roof ? +across : e0 >= e1 ? 0 : 1,
          c = [0, 1, 2, 3].map((k) => {
            const i = (k + o) % 4;
            return [q[2 * i], q[2 * i + 1]];
          });
        // c0→c1 is a long side. the ridge joins the middles of the short sides; a hipped roof pulls its ends in
        const mid = (a, b, t = 0.5) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
          mA = mid(c[0], c[3]),
          mB = mid(c[1], c[2]),
          short = across ? Math.max(e0, e1) : Math.min(e0, e1),
          lng = across ? Math.min(e0, e1) : Math.max(e0, e1),
          hip = _roof ? !!_hip : r2 < 0.45 || region === 'SG',
          inset = hip ? Math.min(0.42, short / 2 / lng) : 0,
          rA = mid(mA, mB, inset),
          rB = mid(mA, mB, 1 - inset),
          ov = 0.35;
        rays.push(...rA, ...rB, wallTop - 0.2, h, T[0] + T[1] * 256 + T[2] * 65536, layer); // the ridge throws the roof's shadow
        if (['brick', 'georgian', 'euro', 'house', 'stucco'].includes(style) && lng > 7 && r1 < 0.62) {
          const [X, Z] = mid(rA, rB, r2 < 0.5 ? 0.12 : 0.88);
          props.push(
            X,
            h - 0.1,
            Z,
            Math.atan2(rB[1] - rA[1], rB[0] - rA[0]) + Math.PI / 2,
            8,
            T[0] + T[1] * 256 + T[2] * 65536,
            cx,
            cz,
          );
        }
        const out = (p, m) => {
            const X = p[0] - m[0],
              Z = p[1] - m[1],
              l = Math.hypot(X, Z) || 1;
            return [p[0] + (X / l) * ov, p[1] + (Z / l) * ov];
          },
          cc = mid(mA, mB),
          // at a gable that stands against the neighbour's the roof ends just behind the wall, or the two roofs would lie in one another
          past = (p, far) => {
            const l = Math.hypot(mB[0] - mA[0], mB[1] - mA[1]) || 1,
              d = ((_ends[+far] ? 0.2 : ov) * (far ? 1 : -1)) / l;
            return [p[0] + (mB[0] - mA[0]) * d, p[1] + (mB[1] - mA[1]) * d];
          },
          k = c.map((p, i) => {
            if (!_roof) return out(p, cc);
            const far = i === 1 || i === 2,
              m = far ? mB : mA,
              w = ov / (Math.hypot(p[0] - m[0], p[1] - m[1]) || 1);
            return past([p[0] + (p[0] - m[0]) * w, p[1] + (p[1] - m[1]) * w], far);
          }),
          pA = _roof && !hip ? past(rA, false) : rA,
          pB = _roof && !hip ? past(rB, true) : rB,
          eave = wallTop - ov * 0.5;
        const RT =
            cover === 'roofSlate' ? [96, 92, 90] : cover === 'roofClay' ? [128, 124, 120] : [120, 122, 126],
          j2 = 0.78 + 0.5 * hash(seed + 5);
        const face = (pts, eA, eB) => {
          // eA→eB is the eave; the texture runs up the slope
          const [X0, , Z0] = eA;
          const ex = eB[0] - eA[0],
            ez = eB[2] - eA[2],
            el = Math.hypot(ex, ez) || 1,
            ux = ex / el,
            uz = ez / el;
          const p2 = pts[2],
            ax = eB[0] - eA[0],
            ay = eB[1] - eA[1],
            az = eB[2] - eA[2],
            bx = p2[0] - eA[0],
            by = p2[1] - eA[1],
            bz = p2[2] - eA[2];
          let nx = ay * bz - az * by,
            ny = az * bx - ax * bz,
            nz = ax * by - ay * bx;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl;
          ny /= nl;
          nz /= nl;
          if (ny < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          const id0 = pts.map((p) => {
            const al = (p[0] - X0) * ux + (p[2] - Z0) * uz,
              up = Math.hypot(p[0] - X0 - al * ux, p[1] - eA[1], p[2] - Z0 - al * uz);
            C.p.push(p[0], p[1], p[2]);
            C.n.push(nx * 127, ny * 127, nz * 127, 0);
            C.u.push(al / sp + r0, up / sp);
            C.m.push(rl, 255, sd, 1);
            C.t.push(Math.min(255, RT[0] * j2), Math.min(255, RT[1] * j2), Math.min(255, RT[2] * j2), 255);
            return C.p.n / 3 - 1;
          });
          for (let q3 = 2; q3 < id0.length; q3++) C.i.push(id0[0], id0[q3 - 1], id0[q3]);
        };
        const V = (p, yy) => [p[0], yy, p[1]],
          top = h;
        face([V(k[0], eave), V(k[1], eave), V(pB, top), V(pA, top)], V(k[0], eave), V(k[1], eave));
        face([V(k[2], eave), V(k[3], eave), V(pA, top), V(pB, top)], V(k[2], eave), V(k[3], eave));
        if (hip) {
          face([V(k[1], eave), V(k[2], eave), V(rB, top)], V(k[1], eave), V(k[2], eave));
          face([V(k[3], eave), V(k[0], eave), V(rA, top)], V(k[3], eave), V(k[0], eave));
        } else
          for (const [a, b, m] of [
            [c[1], c[2], mB],
            [c[3], c[0], mA],
          ]) {
            const X = b[0] - a[0],
              Z = b[1] - a[1],
              l = Math.hypot(X, Z) || 1;
            let nx = Z / l,
              nz = -X / l;
            if ((m[0] - cc[0]) * nx + (m[1] - cc[1]) * nz < 0) {
              nx = -nx;
              nz = -nz;
            }
            const parts = style in PARTS,
              vf = parts ? makeWay(0, top - wallTop) : 0.05,
              i0 = vtx(a[0], wallTop, a[1], nx, 0, nz, 0.0, vf, layer, 255),
              i1 = vtx(b[0], wallTop, b[1], nx, 0, nz, 0.03, vf, layer, 255),
              i2 = vtx(m[0], top, m[1], nx, 0, nz, 0.015, 0.12, layer, 255);
            C.i.push(i0, i1, i2);
            // from left to right as seen from outside: right = (nz, -nx)
            const right = (b[0] - a[0]) * nz - (b[1] - a[1]) * nx > 0;
            if (parts)
              slot(right ? [...a, ...b] : [...b, ...a], nx, nz, 0, 1, top - wallTop, 1, i0, 3, wallTop, 0);
          }
      } else {
        const yr = h - parapet,
          big = area > 260 && h > 14,
          rl =
            style === 'metal'
              ? L.roofMetal
              : crosses
                ? L.roofGrey /* its other half is drawn by the next tile: no pattern to misalign */
                : big
                  ? r2 < 0.12
                    ? L.roofSolar
                    : L.roofMech
                  : h < 12 && area > 700 && r2 < 0.3
                    ? L.roofSolar
                    : L.roofGrey,
          sp = SPAN[rl - 10],
          // felt, gravel or a pale sheet: seen from above, most flat roofs are darker than the walls
          g = !opt.streets
            ? 105 + Math.floor(r1 * 45)
            : Math.floor(
                r1 < 0.45 ? 44 + r1 * 50 : r1 < 0.85 ? 70 + (r1 - 0.45) * 75 : 108 + (r1 - 0.85) * 200,
              );
        const flat = [],
          holes = [];
        P.forEach((r, i) => {
          if (i) holes.push(flat.length / 2);
          for (const v of r) flat.push(v);
        });
        const t = earcut(flat, holes),
          o = C.p.n / 3;
        for (let i = 0; i < flat.length; i += 2) {
          const [U, V2] = rot(flat[i], flat[i + 1], sp);
          C.p.push(flat[i], yr, flat[i + 1]);
          C.n.push(0, 127, 0, 0);
          C.u.push(U, V2);
          C.m.push(rl, 255, sd, 1);
          C.t.push(g, g, g + 1, 255);
        }
        for (const q of t) C.i.push(o + q);
        if (opt.streets && !crosses && h > 2.5)
          P.forEach((r, ri) => {
            let turn = 0;
            for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
              turn += r[j] * r[i + 1] - r[i] * r[j + 1];
            const out = turn > 0 === !ri ? 1 : -1; // walls around a yard face into it
            for (let i = 0; i < r.length; i += 2) {
              const j = (i + 2) % r.length,
                l = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]);
              if (l < 0.4) continue;
              const a = out > 0 ? j : i, // from left to right, the street in front
                b = out > 0 ? i : j;
              rims.push(
                r[a],
                r[a + 1],
                l,
                Math.atan2(r[b + 1] - r[a + 1], r[b] - r[a]),
                parapet ? h : h + 0.2,
                seed % 251,
                cx,
                cz,
                T[0] + T[1] * 256 + T[2] * 65536,
              );
            }
          });
        // machines, vents, panels (archkit/facades.py: ROOF): only where there is room for them, never over the edge
        if (!crosses && area > 45 && h > 3) {
          const tall = h > 14,
            wet = ['HK', 'SEA', 'SASIA', 'LATAM', 'MENA', 'SG'].includes(region),
            want = Math.min(tall ? 14 : 8, Math.round(area / (tall ? 60 : 90)) + 1),
            kinds =
              style === 'metal'
                ? [2, 9, 9, 3]
                : tall
                  ? [0, 0, 1, 1, 2, 3, 5, wet ? 4 : 2, 7]
                  : [1, 2, 2, 7, 9, wet ? 4 : 1, 6],
            reach = [2.7, 1.9, 1.5, 3.3, 1.5, 2.1, 2.3, 1.3, 0, 1.6],
            put = [];
          for (let q = 0; q < want * 3 && put.length < want; q++) {
            const kind = kinds[Math.floor(h2(seed, 900 + q) * kinds.length)],
              R = reach[kind],
              e = (h2(seed, 1900 + q) - 0.5) * long,
              f = (h2(seed, 2900 + q) - 0.5) * (area / long) * 1.2,
              X = cx + ca * e - sa * f,
              Z = cz + sa * e + ca * f;
            if (kind === 5 && put.some((p) => p[3] === 5)) continue; // one stair is enough
            if (put.some((p) => Math.hypot(p[0] - X, p[1] - Z) < p[2] + R + 0.4)) continue;
            let fits = true;
            for (let w = 0; w < 8 && fits; w++) {
              const x = X + Math.cos((w * Math.PI) / 4) * (R + 0.5),
                z = Z + Math.sin((w * Math.PI) / 4) * (R + 0.5);
              fits = inRing(P[0], x, z) && !P.slice(1).some((r) => inRing(r, x, z));
            }
            if (!fits) continue;
            put.push([X, Z, R, kind]);
            const turn = (h2(seed, 3900 + q) < 0.5 ? 0 : Math.PI) + (kind === 7 ? h2(seed, q) : 0);
            props.push(X, yr, Z, ang + turn, kind, T[0] + T[1] * 256 + T[2] * 65536, cx, cz);
          }
        }
        // plant rooms, water tanks and masts give roofs a skyline
        const box = (X, Z, w, d, y0, y1, a, lay, uu) => {
          const c1 = Math.cos(a),
            s1 = Math.sin(a),
            q = [
              [-w, -d],
              [w, -d],
              [w, d],
              [-w, d],
            ].map(([p2, q2]) => [X + p2 * c1 - q2 * s1, Z + p2 * s1 + q2 * c1]);
          for (let i = 0; i < 4; i++) {
            const p0 = q[i],
              p1 = q[(i + 1) % 4],
              ex = p1[0] - p0[0],
              ez = p1[1] - p0[1],
              l = Math.hypot(ex, ez),
              nx = ez / l,
              nz = -ex / l,
              U = uu ? l / BAY[lay] : 0.03,
              V3 = uu ? (y1 - y0) / STOREY[lay] : 0.06;
            quad(
              vtx(p0[0], y0, p0[1], nx, 0, nz, 0, 0.02, lay, 255),
              vtx(p1[0], y0, p1[1], nx, 0, nz, U, 0.02, lay, 255),
              vtx(p1[0], y1, p1[1], nx, 0, nz, U, V3, lay, 255),
              vtx(p0[0], y1, p0[1], nx, 0, nz, 0, V3, lay, 255),
            );
          }
          const o2 = C.p.n / 3;
          q.forEach((p2, i) => {
            C.p.push(p2[0], y1, p2[1]);
            C.n.push(0, 127, 0, 0);
            C.u.push([0, w / 12, w / 12, 0][i] + r0, [0, 0, d / 12, d / 12][i]);
            C.m.push(L.roofGrey, 255, sd, 1);
            C.t.push(g, g, g, 255);
          });
          C.i.push(o2, o2 + 1, o2 + 2, o2, o2 + 2, o2 + 3);
        };
        if (h > 17 && area > 170 && style !== 'metal') {
          const wd = area / long,
            n = long > 45 ? Math.min(4, Math.floor(long / 28) + 1) : 1;
          for (let q = 0; q < n; q++) {
            const tt = n === 1 ? 0 : (q + 0.5) / n - 0.5,
              X = cx + ca * long * 0.86 * tt,
              Z = cz + sa * long * 0.86 * tt;
            if (!inRing(P[0], X, Z)) continue;
            const w = Math.min((long / n) * 0.24, 7),
              d = Math.min(wd * 0.24, 5);
            if (
              [
                [w, d],
                [-w, d],
                [w, -d],
                [-w, -d],
              ].every(([a, b]) => inRing(P[0], X + a * ca - b * sa, Z + a * sa + b * ca))
            ) {
              box(X, Z, w, d, yr, h + 2.2 + 2.2 * h2(seed, q), ang, L.office, false);
              C.top = Math.max(C.top, h + 5);
            }
          }
        }
        if (style === 'glass' && h > 130 && r0 < 0.5) {
          const tx = cx,
            tz = cz;
          if (inRing(P[0], tx, tz)) {
            box(tx, tz, 0.5, 0.5, yr, h + 14 + 30 * r2, ang, L.metal, false);
            C.top = Math.max(C.top, h + 45);
          }
        }
      }
      {
        const ax = Math.round((cx / REACH) * 32767),
          az = Math.round((cz / REACH) * 32767);
        for (let k = v0a; k < C.p.n / 3; k++) C.a.push(ax, az);
      } // the whole building stands at the height of its middle
      occ.poly(P, 1);
      {
        const r0 = P[0],
          ci = Math.floor((r0[0] + H) * town.k),
          cj = Math.floor((r0[1] + H) * town.k);
        for (let a = -1; a <= 1; a++)
          for (let b = -1; b <= 1; b++)
            if (ci + a >= 0 && cj + b >= 0 && ci + a < town.n && cj + b < town.n)
              town.a[(cj + b) * town.n + ci + a] = 1;
      }
    }
  }

  // walls close by: what of them can be seen, how deep they are, and where the front doors go
  const near = whoStands(blocks, S),
    { veil, gone } = behind(slots, blocks, near);
  openDoors(slots, veil, fronts, way);
  const rooms = roomBehind(slots, blocks, veil.length);
  for (const o of gone) {
    // the flat wall shrinks to a point
    const p = chunks[slots.a[o + 14]].p.a,
      v = slots.a[o + 15] * 3;
    for (let i = 3; i < slots.a[o + 16] * 3; i++) p[v + i] = p[v + (i % 3)];
  }
  without(slots, gone, SLOT);
  // … and no machine stands on a roof that lies inside a higher building
  const lost = [];
  for (let o = 0; o < props.n; o += PROP) {
    const [x, y, z] = props.a.subarray(o, o + 3);
    if (near(x, z).some((b) => b.foot < y && b.top > y + 1.5 && within(b, x, z))) lost.push(o);
  }
  without(props, lost, PROP);

  /* the satellite picture, cleaned of roofs and roads and sorted into canopy, grass, earth and paving */
  let gmap = null;
  if (sharp) {
    const hint = new Grid(S, 512);
    hints.sort((a, b) => a[0] - b[0]);
    for (const [k, p] of hints) hint.poly(p, [2, 2, 1, 3][k]);
    gmap = opt.groundMap(opt.image.data, opt.image.n, { occ, hint, town });
  }
  const kindAt = (X, Z, k) => {
    const n = gmap.n,
      i = Math.floor((X / S + 0.5) * n),
      j = Math.floor((Z / S + 0.5) * n);
    return i < 0 || j < 0 || i >= n || j >= n ? 0 : gmap.kind[(j * n + i) * 4 + k] / 255;
  };

  /* trees: mapped woods, parks and grass are filled; streets with pavements get street trees */
  const trees = Array.from({ length: nC * nC }, () => new Buf(Float32Array, 512));
  let nT = 0;
  const hot = Math.abs(lat) < 24,
    arid = region === 'MENA',
    cold = Math.abs(lat) > 52;
  const species = (r) =>
    arid
      ? r < 0.7
        ? 3
        : 0
      : hot
        ? r < 0.4
          ? 1
          : r < 0.82
            ? 0
            : 3
        : cold
          ? r < 0.55
            ? 2
            : 0
          : r < 0.14
            ? 2
            : 0;
  const HT = [
    [7, 13],
    [11, 17],
    [9, 18],
    [7, 13],
  ];
  const plant = (X, Z, s, scale = 1, deep = 0) => {
    // deep: inside a forest
    if (nT >= maxTrees || Math.abs(X) > H || Math.abs(Z) > H || occ.at(X, Z)) return;
    const r = h2(s, 5),
      sp = species(h2(s, 9)),
      ht = (HT[sp][0] + (HT[sp][1] - HT[sp][0]) * r) * scale,
      c =
        Math.min(nC - 1, Math.floor(((Z + H) / S) * nC)) * nC +
        Math.min(nC - 1, Math.floor(((X + H) / S) * nC));
    trees[c].push(X, Z, ht, sp + 4 * deep + 0.999 * h2(s, 13));
    nT++;
  };
  // forest that only the satellite shows gets trees too
  const wild = gmap && new Grid(S, 256);
  let wildA = 0;
  if (wild) {
    for (let i = 0; i < wild.a.length; i++) wild.a[i] = gmap.kind[i * 4] > 140 ? 1 : 0;
    for (const [p, k] of green) if (k === 1) wild.poly(p, 0);
    for (const v of wild.a) wildA += v;
    wildA *= (S / 256) ** 2;
  }
  const dens = Math.min(
    1,
    (maxTrees * 0.75) /
      Math.max(
        1,
        wildA / 62 + green.reduce((a, [p, k]) => a + Math.abs(ringArea(p[0])) / [0, 62, 330, 700, 420][k], 0),
      ),
  );
  if (wildA) {
    const step = 7.9 / Math.sqrt(dens);
    for (let j = Math.floor(-H / step); j <= H / step; j++)
      for (let i = Math.floor(-H / step); i <= H / step; i++) {
        const s = (Math.imul(i, 7907) ^ Math.imul(j, 104729) ^ (seedT * 5)) | 0,
          X = (i + h2(s, 1)) * step,
          Z = (j + h2(s, 2)) * step;
        if (wild.at(X, Z)) plant(X, Z, s, 1, 1);
      }
  }
  for (const [p, k] of green) {
    const step = [0, 7.9, 12, 15, 14][k] / Math.sqrt(Math.max(0.12, dens));
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity;
    for (let i = 0; i < p[0].length; i += 2) {
      x0 = Math.min(x0, p[0][i]);
      x1 = Math.max(x1, p[0][i]);
      z0 = Math.min(z0, p[0][i + 1]);
      z1 = Math.max(z1, p[0][i + 1]);
    }
    x0 = Math.max(x0, -H);
    x1 = Math.min(x1, H);
    z0 = Math.max(z0, -H);
    z1 = Math.min(z1, H);
    for (let j = Math.floor(z0 / step); j <= z1 / step; j++)
      for (let i = Math.floor(x0 / step); i <= x1 / step; i++) {
        const s = (Math.imul(i, 7907) ^ Math.imul(j, 104729) ^ seedT) | 0,
          X = (i + h2(s, 1)) * step,
          Z = (j + h2(s, 2)) * step;
        if (k > 1 && gmap) {
          if (h2(s, 3) > 0.1 + kindAt(X, Z, 0)) continue;
        } else if (k > 1) {
          const cl =
            Math.sin(X * 0.021 + 1.7) * Math.sin(Z * 0.024 + 0.4) + 0.6 * Math.sin(X * 0.057 - Z * 0.043);
          if (h2(s, 3) > (k === 2 ? 0.5 : 0.32) + 0.4 * cl) continue;
        }
        if (inRing(p[0], X, Z) && !p.slice(1).some((q) => inRing(q, X, Z)))
          plant(X, Z, s, k === 1 ? 1.05 : 0.95, gmap && k === 1 ? 1 : 0);
      }
  }
  // when there are more spots than the budget allows, thin them evenly instead of running out halfway across the tile
  let spots = [];
  const later = (X, Z, s, scale) => {
    if (Math.abs(X) <= H && Math.abs(Z) <= H && !occ.at(X, Z)) spots.push([X, Z, s, scale]);
  };
  const plantAll = (share) => {
    const k = Math.min(1, ((maxTrees - nT) * share) / Math.max(1, spots.length));
    for (const [X, Z, s, scale] of spots) if (k === 1 || h2(s, 21) < k) plant(X, Z, s, scale);
    spots = [];
  };
  const streets = {
    NA: 0.5,
    EU_N: 0.42,
    EU_S: 0.42,
    EU_E: 0.5,
    MENA: 0.2,
    SASIA: 0.4,
    SEA: 0.5,
    SG: 0.92,
    HK: 0.3,
    EASIA: 0.5,
    OCEANIA: 0.55,
    LATAM: 0.4,
    AFRICA: 0.25,
  }[region];
  for (const r of lines) {
    if (!r.pave) continue;
    let carry = 0;
    const gap = region === 'SG' ? 10.5 : 13;
    for (let i = 0; i + 3 < r.l.length; i += 2) {
      const dx = r.l[i + 2] - r.l[i],
        dz = r.l[i + 3] - r.l[i + 1],
        l = Math.hypot(dx, dz);
      if (l < 0.5) continue;
      let d = carry;
      for (; d < l; d += gap) {
        const X = r.l[i] + (dx * d) / l,
          Z = r.l[i + 1] + (dz * d) / l;
        for (const sd of [-1, 1]) {
          const s = ((Math.round(X * 7) * 31) ^ (Math.round(Z * 7) * 17) ^ (sd * 5)) | 0;
          if (h2(s, 4) < streets) {
            const o = r.w / 2 + 4.3 + h2(s, 6) * 1.1;
            later(X - (dz / l) * o * sd, Z + (dx / l) * o * sd, s, 0.8);
          }
        }
      }
      carry = d - l;
    }
  }

  const packed = chunks.map((c) => ({
    p: c.p.done(),
    n: c.n.done(),
    u: c.u.done(),
    m: c.m.done(),
    t: c.t.done(),
    i: c.i.done(),
    a: c.a.done(),
    top: c.top,
  }));
  const wn = 550,
    wet = new Uint8Array(Math.ceil((wn * wn) / 8));
  for (let j = 0; j < wn; j++)
    for (let i = 0; i < wn; i++)
      if (occ.a[j * 2 * occ.n + i * 2] === 3) wet[(j * wn + i) >> 3] |= 1 << ((j * wn + i) & 7); // open water, one bit per 4 m
  plantAll(0.6);
  // yards, courtyards and car parks around buildings: single trees that no map records
  const yards = {
      NA: 0.34,
      EU_N: 0.3,
      EU_S: 0.16,
      EU_E: 0.36,
      MENA: 0.06,
      SASIA: 0.2,
      SEA: 0.32,
      SG: 0.46,
      HK: 0.16,
      EASIA: 0.18,
      OCEANIA: 0.34,
      LATAM: 0.18,
      AFRICA: 0.14,
    }[region],
    ST = 12.5;
  for (let j = Math.floor(-H / ST); j < H / ST; j++)
    for (let i = Math.floor(-H / ST); i < H / ST; i++) {
      const s = (Math.imul(i, 6151) ^ Math.imul(j, 78643) ^ (seedT * 3)) | 0,
        X = (i + h2(s, 1)) * ST,
        Z = (j + h2(s, 2)) * ST;
      if (!town.at(X, Z)) continue;
      const u = use.at(X, Z),
        k =
          yards *
          (u === 1 ? 0.18 : u === 2 ? 0.45 : 1) *
          (0.55 + 0.9 * h2(((Math.floor(X / 70) * 71) ^ (Math.floor(Z / 70) * 37)) | 0, 7));
      if (
        h2(s, 3) > k ||
        occ.at(X - 3.4, Z) ||
        occ.at(X + 3.4, Z) ||
        occ.at(X, Z - 3.4) ||
        occ.at(X, Z + 3.4) ||
        (gmap && kindAt(X, Z, 2) > 0.5)
      )
        continue; // no trees on building sites
      later(X, Z, s, 0.62 + 0.3 * h2(s, 8));
    }
  plantAll(1);

  // what moves: a network of roads and pavements, and open spots for animals (opt.life is lifenet.js, when wanted)
  let net = null;
  if (opt.life) {
    const { buildNet, HABITAT } = opt.life;
    const land = new Grid(S, 300),
      farmy = !['SG', 'HK', 'MENA'].includes(region);
    for (const [p, k] of green) land.poly(p, k === 1 ? HABITAT.wood : HABITAT.park);
    if (farmy)
      for (const f of feats('landcover'))
        if (f.type === 3 && f.props.class === 'farmland')
          for (const p of polygons(toM(f.rings, ext('landcover')))) land.poly(p, HABITAT.farm);
    net = buildNet({ lines, occ, land, town, H, lat, lon, rand: h2 });
  }

  return {
    id,
    size: S,
    lat,
    lon,
    region,
    net,
    solid: solid.done(),
    rays: rays.done(),
    slots: slots.done(),
    veil,
    rooms,
    props: props.done(),
    rims: rims.done(),
    marks,
    wet,
    chunks: packed,
    trees: trees.map((t) => t.done()),
    ground: { p: gp.done(), m: gm.done(), r: gr.done(), i: gi.done(), split },
    water: { p: wp.done(), i: wi.done() },
    ao: { p: ap.done(), a: aa.done(), i: ai.done() },
    gmap,
    stats: {
      buildings: count,
      tallest,
      trees: nT,
      roads: lines.length,
      water: waterA / (S * S),
      triangles: packed.reduce((a, c) => a + c.i.length / 3, 0),
    },
  };
}
/** every buffer in a built tile, for zero-copy transfer out of the worker */
export function buffersOf(c) {
  const o = [];
  for (const k of c.chunks)
    o.push(k.p.buffer, k.n.buffer, k.u.buffer, k.m.buffer, k.t.buffer, k.i.buffer, k.a.buffer);
  if (c.solid)
    o.push(
      c.solid.buffer,
      c.wet.buffer,
      c.rays.buffer,
      c.slots.buffer,
      c.veil.buffer,
      c.rooms.buffer,
      c.props.buffer,
      c.rims.buffer,
    );
  for (const t of c.trees) o.push(t.buffer);
  for (const g of [c.ground, c.water, c.ao]) for (const k in g) if (g[k].buffer) o.push(g[k].buffer);
  if (c.gmap) o.push(c.gmap.col.buffer, c.gmap.kind.buffer, c.gmap.pal.buffer);
  if (c.net) for (const k in c.net) if (c.net[k] && c.net[k].buffer) o.push(c.net[k].buffer);
  return o;
}
export const TILE_LAYERS = [
  'building',
  'transportation',
  'water',
  'waterway',
  'landcover',
  'landuse',
  'park',
];
