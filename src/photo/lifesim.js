/* The moving things' behaviour: pure simulation, no drawing and no DOM (tests run it in Node).
   Traffic follows the real road network, keeps its lane and its distance and stops at lights; people walk the pavements
   and paths; animals wander where there is grass; birds circle; airliners cross. None of it is live data.
   Positions are "scene metres": a tile's own metres plus its gx, gz, which the map moves as you pan. */
import { clamp } from '../util.js';
import { F } from './lifenet.js';

const SPEED = [0, 5, 9, 12, 14, 15.5, 20, 25]; // m/s by driving class
const GAP = [0, 95, 52, 36, 29, 26, 27, 28]; // metres of lane per vehicle by driving class, on a busy day
export const BODY = {
  sedan: 4.65,
  hatch: 4.05,
  suv: 4.7,
  van: 5.1,
  truck: 6.5,
  bus: 11.95,
  bus2: 12,
  motorbike: 2.1,
};
const FLEET = {
  // vehicle mix by region
  SG: { sedan: 30, hatch: 14, suv: 22, van: 11, truck: 8, motorbike: 10, bus: 2, bus2: 3 },
  NA: { sedan: 24, hatch: 6, suv: 48, van: 9, truck: 9, motorbike: 1, bus: 3 },
  SEA: { sedan: 22, hatch: 20, suv: 16, van: 7, truck: 7, motorbike: 26, bus: 2 },
  SASIA: { sedan: 22, hatch: 26, suv: 12, van: 6, truck: 8, motorbike: 24, bus: 3 },
  EU_N: { sedan: 18, hatch: 38, suv: 24, van: 11, truck: 5, motorbike: 2, bus: 2, bus2: 1 },
  EU_S: { sedan: 16, hatch: 40, suv: 20, van: 10, truck: 4, motorbike: 8, bus: 2 },
  HK: { sedan: 26, hatch: 12, suv: 20, van: 12, truck: 9, motorbike: 4, bus: 1, bus2: 8 },
  any: { sedan: 30, hatch: 24, suv: 24, van: 9, truck: 7, motorbike: 4, bus: 3 },
};
const PAINT = [
  [0.8, 0.8, 0.79, 26],
  [0.045, 0.047, 0.05, 20],
  [0.42, 0.43, 0.45, 16],
  [0.16, 0.165, 0.175, 12],
  [0.3, 0.03, 0.03, 6],
  [0.035, 0.08, 0.22, 8],
  [0.12, 0.16, 0.22, 5],
  [0.3, 0.26, 0.2, 3],
  [0.05, 0.14, 0.09, 2],
  [0.55, 0.3, 0.05, 1],
];
const TAXI = {
    SG: [
      [0.02, 0.14, 0.42],
      [0.55, 0.42, 0.03],
      [0.62, 0.62, 0.62],
    ],
    NA: [[0.8, 0.52, 0.02]],
    HK: [[0.45, 0.02, 0.02]],
    any: [[0.7, 0.7, 0.68]],
  },
  BUS = { SG: [0.27, 0.55, 0.04], HK: [0.55, 0.06, 0.05], EU_N: [0.5, 0.03, 0.03], any: [0.72, 0.74, 0.76] },
  STRIPE = [0.6, 0.03, 0.03]; // along the foot of a silver city bus
const SHIRT = [
    [0.8, 0.79, 0.76],
    [0.04, 0.045, 0.06],
    [0.09, 0.19, 0.38],
    [0.45, 0.05, 0.05],
    [0.12, 0.26, 0.16],
    [0.62, 0.5, 0.2],
    [0.3, 0.3, 0.33],
    [0.5, 0.22, 0.3],
    [0.2, 0.45, 0.52],
    [0.65, 0.32, 0.1],
  ],
  TROUSER = [
    [0.05, 0.07, 0.13],
    [0.03, 0.03, 0.035],
    [0.24, 0.2, 0.14],
    [0.14, 0.15, 0.17],
    [0.09, 0.13, 0.24],
  ];
const COAT = {
  dog: [
    [0.45, 0.26, 0.11],
    [0.1, 0.07, 0.05],
    [0.62, 0.52, 0.38],
    [0.55, 0.54, 0.5],
  ],
  cat: [
    [0.5, 0.24, 0.08],
    [0.05, 0.045, 0.04],
    [0.42, 0.4, 0.37],
    [0.66, 0.6, 0.52],
  ],
  cow: [
    [0.78, 0.75, 0.7],
    [0.26, 0.12, 0.06],
    [0.6, 0.42, 0.26],
  ],
  sheep: [[0.72, 0.68, 0.6]],
  deer: [[0.33, 0.18, 0.08]],
  fowl: [
    [0.42, 0.13, 0.04],
    [0.2, 0.1, 0.05],
  ],
};
const WALK = { dog: 1.1, cat: 0.7, cow: 0.6, sheep: 0.55, deer: 0.9, fowl: 0.5 };

export function mulberry(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pickOf = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];
const weighted = (w, r) => {
  let t = 0;
  for (const k in w) t += w[k];
  r *= t;
  for (const k in w) {
    r -= w[k];
    if (r <= 0) return k;
  }
  return Object.keys(w)[0];
};

/** metres that one round of steps carries a person of full size: as `retarget.py` measured it on the movements */
export const ROUND = { walk: 1.457, jog: 2.303 };

export function createSim({ seed = 7 } = {}) {
  const rnd = mulberry(seed),
    S = {
      tiles: new Map(),
      cars: [],
      people: [],
      animals: [],
      flocks: [],
      planes: [],
      t: 0,
      night: 0,
      cx: 0,
      cz: 0,
      r: 300,
      rp: 300,
      caps: { cars: 0, people: 0, animals: 0, flocks: 0, planes: 0 },
      air: { r: 2000, alt: 600, rush: 1 },
      player: null /* { x, z, hx, hz, v, L, W }: the car you drive */,
      wrecks: [] /* cars you hit, moved by the driving physics */,
      honks: [],
    };
  let uid = 1,
    plan = { t: -9, roads: [], walks: [], spots: [], cars: 0, people: 0, animals: 0 };

  /* ---------------- tiles ---------------- */
  function addTile(key, net, gx, gz, region) {
    const T = { key, id: uid++, net, gx, gz, region, H: net.H };
    S.tiles.set(key, T);
    plan.t = -9;
    return T;
  }
  function dropTile(key) {
    const T = S.tiles.get(key);
    if (!T) return;
    S.tiles.delete(key);
    T.gone = true;
    for (const k of ['cars', 'people', 'animals']) S[k] = S[k].filter((a) => a.T !== T);
    for (const a of [...S.cars, ...S.people]) {
      if (a.next && a.next.T === T) a.next = null;
      if (a.prev && a.prev.T === T) a.prev = null;
    }
    plan.t = -9;
  }

  /* ---------------- the network ---------------- */
  const E = (g, k) => g.T.net.e[g.e * 6 + k],
    len = (g) => g.T.net.len[g.e];
  /** a point at distance d along a directed edge g = {T, e, dir}, off metres to the left of travel */
  function along(g, d, off, o) {
    const n = g.T.net,
      i0 = n.e[g.e * 6],
      cnt = n.e[g.e * 6 + 1],
      L = n.len[g.e],
      s = clamp(g.dir ? L - d : d, 0, L);
    let i = i0;
    const end = i0 + cnt - 2;
    while (i < end && n.c[i + 1] < s) i++;
    const l = n.c[i + 1] - n.c[i] || 1,
      f = (s - n.c[i]) / l,
      k = g.dir ? -off : off,
      x0 = n.p[2 * i],
      z0 = n.p[2 * i + 1],
      x1 = n.p[2 * i + 2],
      z1 = n.p[2 * i + 3],
      sg = g.dir ? -1 : 1;
    o.x = x0 + (x1 - x0) * f + (n.q[2 * i] * (1 - f) + n.q[2 * i + 2] * f) * k + g.T.gx;
    o.z = z0 + (z1 - z0) * f + (n.q[2 * i + 1] * (1 - f) + n.q[2 * i + 3] * f) * k + g.T.gz;
    o.hx = ((x1 - x0) / l) * sg;
    o.hz = ((z1 - z0) / l) * sg;
    return o;
  }
  const A = {},
    B = {},
    turnR = (a, b, max) => Math.min(max, len(a) * 0.45, len(b) * 0.45);
  function bend(a, offA, b, offB, R, t, o) {
    // rounds the corner between two edges
    along(a, len(a) - R, offA, A);
    along(b, R, offB, B);
    const det = A.hx * B.hz - A.hz * B.hx,
      dx = B.x - A.x,
      dz = B.z - A.z;
    let mx = (A.x + B.x) / 2,
      mz = (A.z + B.z) / 2;
    if (Math.abs(det) > 0.2) {
      const u = (dx * B.hz - dz * B.hx) / det,
        v = (A.hx * dz - A.hz * dx) / det;
      if (u > 0 && v > 0 && u < R * 4 && v < R * 4) {
        mx = A.x + A.hx * u;
        mz = A.z + A.hz * u;
      }
    } else if (A.hx * B.hx + A.hz * B.hz < -0.9) {
      mx += A.hx * R * 1.6;
      mz += A.hz * R * 1.6;
    } // turning round at a dead end
    const q = 1 - t;
    o.x = q * q * A.x + 2 * q * t * mx + t * t * B.x;
    o.z = q * q * A.z + 2 * q * t * mz + t * t * B.z;
    const hx = q * (mx - A.x) + t * (B.x - mx),
      hz = q * (mz - A.z) + t * (B.z - mz);
    const h = Math.hypot(hx, hz) || 1;
    o.hx = hx / h;
    o.hz = hz / h;
    return o;
  }
  /** where something travelling on an edge is, d metres in; d may run a little past either end */
  function pose(a, d, o) {
    const L = len(a);
    if (a.next && d > L - turnR(a, a.next, a.turn)) {
      const R = turnR(a, a.next, a.turn);
      if (d < L + R && R > 0.05) return bend(a, a.off, a.next, a.next.off, R, (d - L + R) / (2 * R), o);
      return along(a.next, d - L, a.next.off, o);
    }
    if (a.prev && d < turnR(a.prev, a, a.turn)) {
      const R = turnR(a.prev, a, a.turn);
      if (d > -R && R > 0.05) return bend(a.prev, a.prev.off, a, a.off, R, (d + R) / (2 * R), o);
      return along(a.prev, len(a.prev) + d, a.prev.off, o);
    }
    along(a, d, a.off, o);
    if (d < 0) {
      o.x += o.hx * d;
      o.z += o.hz * d;
    } else if (d > L) {
      o.x += o.hx * (d - L);
      o.z += o.hz * (d - L);
    }
    return o;
  }
  /** the edges you can take at the end of g; at a tile's border, those that carry on in the neighbour */
  function onward(g, fits) {
    const n = g.T.net,
      nd = n.e[g.e * 6 + (g.dir ? 2 : 3)],
      out = [];
    const from = (T, node, self) => {
      const m = T.net;
      for (let i = m.nOff[node]; i < m.nOff[node + 1]; i++) {
        const v = m.nE[i],
          c = { T, e: v >> 1, dir: v & 1 };
        if (self && c.e === g.e) continue;
        if (fits(c)) out.push(c);
      }
    };
    from(g.T, nd, true);
    const x = n.n[2 * nd],
      z = n.n[2 * nd + 1],
      b = g.T.H - 0.6;
    let edge = false;
    if (Math.abs(x) > b || Math.abs(z) > b) {
      edge = true;
      for (const T of S.tiles.values()) {
        if (T === g.T) continue;
        const lx = x + g.T.gx - T.gx,
          lz = z + g.T.gz - T.gz;
        if (Math.abs(lx) > T.H + 4 || Math.abs(lz) > T.H + 4) continue;
        let best = 3.5,
          k = -1;
        const m = borderNodes(T);
        for (const i of m) {
          const d = Math.hypot(T.net.n[2 * i] - lx, T.net.n[2 * i + 1] - lz);
          if (d < best) {
            best = d;
            k = i;
          }
        }
        if (k >= 0) from(T, k, false);
      }
    }
    out.edge = edge;
    return out;
  }
  function borderNodes(T) {
    if (T.border) return T.border;
    const n = T.net.n,
      b = T.H - 0.6,
      o = [];
    for (let i = 0; i < n.length / 2; i++)
      if (Math.abs(n[2 * i]) > b || Math.abs(n[2 * i + 1]) > b) o.push(i);
    return (T.border = o);
  }
  const O1 = {},
    O2 = {};
  const straightness = (g, c) => {
    along(g, len(g), 0, O1);
    along(c, 0, 0, O2);
    return O1.hx * O2.hx + O1.hz * O2.hz;
  };

  /* ---------------- traffic ---------------- */
  const drivable = (g) => E(g, 4) > 0 && !(E(g, 5) & F.ONEWAY && g.dir);
  function lane(g, k) {
    const w = g.T.net.w[g.e],
      one = E(g, 5) & F.ONEWAY;
    if (one) {
      const n = Math.max(1, Math.round(w / 3.7));
      g.ln = k % n;
      g.off = ((g.ln + 0.5) / n - 0.5) * w;
      return g;
    }
    const n = w >= 10.5 ? 2 : 1;
    g.ln = k % n;
    g.off = (((g.ln + 0.5) * w) / 2 / n) * (g.T.net.left ? 1 : -1);
    return g;
  }
  function pickRoad(a) {
    const c = onward(a, drivable);
    if (!c.length) {
      a.end = c.edge ? 'edge' : E(a, 5) & F.ONEWAY ? 'dead' : '';
      a.next = a.end ? null : lane({ T: a.T, e: a.e, dir: a.dir ^ 1 }, a.lane);
      a.bendy = -1;
      return;
    }
    let tot = 0;
    const w = c.map((q) => {
      const s = straightness(a, q),
        k = E(q, 4);
      const v =
        Math.exp(2.4 * (s - 1)) *
        (a.type === 'bus' || a.type === 'bus2' ? k * k : 0.4 + k) *
        (k === 1 ? 0.25 : 1) *
        (s < -0.85 ? 0.05 : 1);
      tot += v;
      return v;
    });
    let r = rnd() * tot,
      i = 0;
    while (i < c.length - 1 && (r -= w[i]) > 0) i++;
    a.next = lane(c[i], a.lane);
    a.end = '';
    a.bendy = straightness(a, c[i]);
  }
  /** lights: all junctions close together share a clock, and roads running mostly north-south alternate with east-west */
  function red(a) {
    const n = a.T.net,
      nd = n.e[a.e * 6 + (a.dir ? 2 : 3)];
    if (!n.sig[nd] || E(a, 4) < 2) return false;
    const x = n.n[2 * nd],
      z = n.n[2 * nd + 1],
      cell = Math.abs(Math.sin(Math.floor((x + 1e4) / 90) * 12.9 + Math.floor((z + 1e4) / 90) * 78.2)) * 30;
    along(a, len(a), 0, O1);
    const p = (S.t + cell) % 30,
      ns = Math.abs(O1.hz) > Math.abs(O1.hx);
    return ns ? p > 13 : p < 15 || p > 28;
  }
  const laneKey = (g) => `${g.T.id}:${g.e}:${g.dir}:${g.ln}`;
  function newCar(edge) {
    const g = { T: edge.T, e: edge.e, dir: 0 },
      one = E(g, 5) & F.ONEWAY;
    g.dir = one ? 0 : rnd() < 0.5 ? 0 : 1;
    const k = E(g, 4),
      mix = FLEET[g.T.region] || FLEET.any;
    let type = weighted(mix, rnd());
    // nobody on two wheels while someone is driving
    if (S.player && type === 'motorbike') type = 'hatch';
    if (k < 3 && /^bus|truck/.test(type)) type = 'van';
    const L = BODY[type];
    g.lane = Math.floor(rnd() * 4);
    lane(g, g.lane);
    const d = rnd() * len(g);
    if (
      len(g) < L * 0.8 ||
      S.cars.some(
        (c) =>
          c.T === g.T &&
          c.e === g.e &&
          c.dir === g.dir &&
          c.ln === g.ln &&
          Math.abs(c.d - d) < (c.L + L) / 2 + 5,
      )
    )
      return null;
    {
      g.L = L;
      const p0 = pose(Object.assign(g, { turn: 7, prev: null, next: null }), d, {});
      // never out of thin air next to your car
      if (S.player && Math.hypot(S.player.x - p0.x, S.player.z - p0.z) < 24) return null;
      if (
        S.cars.some(
          (c) =>
            c.x !== undefined &&
            Math.hypot(c.x - p0.x, c.z - p0.z) < (c.L + L) / 2 + 1.5 &&
            Math.abs(p0.hx * (c.z - p0.z) - p0.hz * (c.x - p0.x)) < 2.2,
        )
      )
        return null;
      g.x = p0.x;
      g.z = p0.z;
    }
    const taxi = type === 'sedan' && rnd() < (g.T.region === 'SG' || g.T.region === 'NA' ? 0.16 : 0.07);
    let t = rnd() * 99,
      i = 0;
    while (i < PAINT.length - 1 && (t -= PAINT[i][3]) > 0) i++;
    let p = PAINT[i];
    if (taxi) p = pickOf(TAXI[g.T.region] || TAXI.any, rnd());
    const silver = type === 'bus' && g.T.region === 'SG' && rnd() < 0.5;
    if (/^bus/.test(type)) p = (!silver && BUS[g.T.region]) || BUS.any;
    if (type === 'van' || type === 'truck') p = rnd() < 0.7 ? PAINT[0] : p;
    return Object.assign(g, {
      id: uid++,
      type,
      L,
      d,
      v: SPEED[k] * 0.7,
      mood: 0.85 + rnd() * 0.3,
      turn: L > 8 ? 11 : 7.5,
      t1: p,
      t2:
        type === 'motorbike'
          ? pickOf(
              [
                [0.1, 0.45, 0.25],
                [0.62, 0.1, 0.32],
                [0.05, 0.05, 0.06],
                [0.55, 0.3, 0.06],
              ],
              rnd(),
            )
          : silver
            ? STRIPE
            : [0.74, 0.75, 0.76],
      prev: null,
      next: null,
      end: '',
      fade: 0,
      phase: rnd() * 6,
    });
  }
  function drive(dt) {
    const rows = new Map();
    for (const c of S.cars) {
      const k = laneKey(c);
      let r = rows.get(k);
      if (!r) rows.set(k, (r = []));
      r.push(c);
    }
    for (const r of rows.values()) r.sort((a, b) => a.d - b.d);
    // everyone's place now, in 12 m cells, so cars see others ahead even on another road
    const cells = new Map();
    for (const c of S.cars) {
      pose(c, c.d, O1);
      c.x = O1.x;
      c.z = O1.z;
      c.hx = O1.hx;
      c.hz = O1.hz;
      const k = (Math.floor(c.x / 12) * 73856093) ^ (Math.floor(c.z / 12) * 19349663);
      let l = cells.get(k);
      if (!l) cells.set(k, (l = []));
      l.push(c);
    }
    const ahead = (c) => {
      // the nearest car in the way: following traffic always counts, crossing traffic gives way by number
      let best = 1e3,
        who = null;
      const gx = Math.floor(c.x / 12),
        gz = Math.floor(c.z / 12);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const l = cells.get(((gx + a) * 73856093) ^ ((gz + b) * 19349663));
          if (l)
            for (const o of l) {
              if (o === c || (o.T === c.T && o.e === c.e && o.dir === c.dir)) continue;
              const dx = o.x - c.x,
                dz = o.z - c.z,
                f = dx * c.hx + dz * c.hz,
                w = Math.abs(dx * c.hz - dz * c.hx),
                same = c.hx * o.hx + c.hz * o.hz,
                need = (Math.abs(same) * o.L + c.L) / 2;
              if (f < 0.5 || f > need + 9 || w > 1.7 + (1 - Math.abs(same)) * o.L * 0.4 || same < -0.5)
                continue;
              if (same < 0.75 && o.id > c.id) continue;
              const g = f - need;
              if (g < best) {
                best = g;
                who = o;
              }
            }
        }
      return { gap: best, who };
    };
    const you = S.player,
      yours = (c) => {
        // your car counts whatever way it faces: metres until they would touch, or 1000
        const dx = you.x - c.x,
          dz = you.z - c.z,
          f = dx * c.hx + dz * c.hz,
          w = Math.abs(dx * c.hz - dz * c.hx);
        if (f < 0 || f > 60) return 1e3;
        const same = Math.abs(c.hx * you.hx + c.hz * you.hz),
          across = Math.sqrt(Math.max(0, 1 - same * same)),
          need = (same * you.L + across * you.W + c.L) / 2;
        return f < need + 7 + c.v * 1.7 && w < 1.25 + (same * you.W + across * you.L) / 2 ? f - need : 1e3;
      };
    for (const r of rows.values())
      for (let i = 0; i < r.length; i++) {
        const c = r[i],
          L = len(c);
        if (!c.next && !c.end) pickRoad(c);
        let v0 = SPEED[E(c, 4)] * c.mood,
          gap = 1e3,
          dv = 0;
        const left = L - c.d;
        if (i + 1 < r.length) {
          gap = r[i + 1].d - c.d - (r[i + 1].L + c.L) / 2;
          dv = c.v - r[i + 1].v;
        } else if (c.next) {
          const f = rows.get(laneKey(c.next));
          if (f && f[0] !== c) {
            gap = left + f[0].d - (f[0].L + c.L) / 2;
            dv = c.v - f[0].v;
          }
        }
        if (c.next && c.bendy < 0.8) {
          const slow = c.bendy < 0.3 ? 5 : 8;
          if (left < 30) v0 = Math.min(v0, slow + Math.max(0, left - 6) * 0.35);
        }
        if (c.prev && c.d < c.turn && c.was < 0.8) v0 = Math.min(v0, 6);
        if (c.end === 'dead' && left < 14) v0 = Math.min(v0, 2.5);
        if (!(c.wait > 5)) {
          const a = ahead(c);
          if (a.who && a.gap < gap) {
            gap = a.gap;
            dv = c.v - a.who.v;
          }
        }
        c.wait = c.v < 0.25 && !red(c) ? (c.wait || 0) + dt : c.wait > 5 && c.v < 3 ? c.wait : 0; // nobody waits for ever
        if (you) {
          const g = yours(c);
          if (g < gap) {
            gap = g;
            dv = c.v - (c.hx * you.hx + c.hz * you.hz) * you.v;
            c.wait = Math.min(c.wait, 5);
            if (c.v < 0.6 && Math.abs(you.v) < 1.5) {
              c.mad = (c.mad || 0) + dt;
              c.held = (c.held || 0) + dt;
              // gives up and turns off, or two cars could face each other for ever
              if (c.held > 11) c.off_ = true;
              if (c.mad > 3.5) {
                c.mad = -4 - rnd() * 7;
                S.honks.push({ x: c.x, z: c.z, L: c.L });
              }
            }
          } else {
            c.mad = 0;
            c.held = 0;
          }
        }
        const stop = left - Math.max(5, turnR(c, c.next || c, c.turn) + 1) - c.L / 2;
        if (stop > 0 && red(c)) {
          if (stop < gap && (c.v * c.v) / 7 < stop + 2) {
            gap = stop + 1.6;
            dv = c.v;
          }
        }
        const want = 2 + Math.max(0, c.v * 1.15 + (c.v * dv) / 4.2),
          acc = 1.9 * (1 - (c.v / Math.max(0.5, v0)) ** 4 - (want / Math.max(0.3, gap)) ** 2);
        c.v = clamp(c.v + clamp(acc, -8, 2) * dt, 0, 34);
        if (gap < 0.6) c.v = 0;
        c.brake = acc < -0.7 || c.v < 0.3;
      }
    for (const c of S.cars) {
      c.d += c.v * dt;
      c.phase += c.v * dt;
      c.fade = Math.min(1, c.fade + dt * 1.4);
      if (c.off_) {
        c.fade -= dt * 3.4;
        if (c.fade <= 0) c.dead = true;
      }
      const L = len(c);
      if (c.end === 'edge' && L - c.d < 6) {
        c.fade -= dt * 3.5;
        if (c.fade <= 0 || c.d > L) c.dead = true;
      }
      if (c.d >= L && !c.dead) {
        if (c.next && !c.next.T.gone) {
          c.prev = { T: c.T, e: c.e, dir: c.dir, off: c.off };
          c.was = c.bendy;
          Object.assign(c, {
            T: c.next.T,
            e: c.next.e,
            dir: c.next.dir,
            off: c.next.off,
            ln: c.next.ln,
            d: c.d - L,
            next: null,
          });
          if (E(c, 5) & F.ONEWAY && c.dir) c.dead = true;
        } else c.dead = true;
      }
    }
  }

  /* ---------------- people ---------------- */
  /** moves the legs on so that a foot on the ground stays where it is: gait 0 stands, 1 walks, 2 jogs */
  const stepOn = (phase, d, gait, scale) =>
    gait < 0.02
      ? phase
      : phase +
        (d * 6.28319) /
          ((gait < 1 ? gait : 2 - gait) * ROUND.walk + Math.max(0, gait - 1) * ROUND.jog) /
          scale;
  const side = (g, s) => E(g, 5) & (s * (g.dir ? -1 : 1) > 0 ? F.LEFT : F.RIGHT),
    walkable = (g) => !!(E(g, 5) & (F.LEFT | F.RIGHT));
  function footing(g, a) {
    if (!side(g, a.side)) g.s = -a.side;
    else g.s = a.side;
    const w = g.T.net.w[g.e];
    g.off =
      E(g, 5) & F.PATH ? g.s * (0.3 + a.j * 0.4) : g.s * (w / 2 + (E(g, 4) === 1 ? 0.3 : 0.9) + a.j * 0.9);
    return g;
  }
  function pickWalk(a) {
    const c = onward(a, walkable);
    if (!c.length) {
      a.next = null;
      a.end = c.edge ? 'edge' : 'dead';
      return;
    }
    let tot = 0;
    const w = c.map((q) => {
      const v =
        Math.exp(1.1 * (straightness(a, q) - 1)) * (E(q, 5) & F.PATH ? 1.6 : E(q, 4) === 1 ? 0.35 : 1) + 0.02;
      tot += v;
      return v;
    });
    let r = rnd() * tot,
      i = 0;
    while (i < c.length - 1 && (r -= w[i]) > 0) i++;
    a.next = footing(c[i], a);
    a.end = '';
  }
  function newWalker(edge) {
    const a = { T: edge.T, e: edge.e, dir: rnd() < 0.5 ? 0 : 1, side: rnd() < 0.5 ? 1 : -1, j: rnd() };
    if (!side(a, a.side)) a.side = -a.side;
    footing(a, a);
    a.side = a.s;
    const kid = rnd() < 0.1,
      jogs = !kid && E(a, 5) & F.PATH ? rnd() < 0.12 : !kid && rnd() < 0.03,
      type = jogs ? 'runner' : weighted({ man: 40, woman: 18, lady: 24, student: 18 }, rnd()),
      dress = () => ({ t1: pickOf(SHIRT, rnd()), t2: pickOf(TROUSER, rnd()) });
    Object.assign(a, {
      id: uid++,
      type,
      scale: kid
        ? 0.62 + rnd() * 0.15
        : (type === 'woman' || type === 'lady' ? 0.93 : 1) * (0.94 + rnd() * 0.12),
      d: rnd() * len(a),
      v: 0,
      pace: jogs ? 2.5 + rnd() * 0.7 : (1.05 + rnd() * 0.5) * (kid ? 0.9 : 1),
      top: jogs ? 2 : 1, // the gait at that pace
      ...dress(),
      seed: rnd(),
      turn: 2.6,
      prev: null,
      next: null,
      end: '',
      fade: 0,
      phase: rnd() * 6,
      amp: 0,
      chat: 0, // how far two who stopped have turned to each other
      rest: 0,
    });
    const m = jogs ? 1 : rnd();
    if (kid || m < 0.16)
      a.mate = {
        type: pickOf(['woman', 'lady', 'man', 'man'], rnd()),
        phase: a.phase + 1.7,
        amp: 0,
        scale: 0.93 + rnd() * 0.1,
        ...dress(),
        seed: rnd(),
        dx: -0.05,
        dl: 0.62,
      };
    else if (m < 0.25)
      a.mate = {
        type: 'dog',
        phase: a.phase + 1.7,
        amp: 0,
        scale: 0.7 + rnd() * 0.6,
        t1: pickOf(COAT.dog, rnd()),
        t2: [0, 0, 0],
        seed: rnd(),
        dx: 0.9,
        dl: 0.35,
      };
    return a;
  }
  function walk(dt) {
    for (const a of S.people) {
      if (!a.next && !a.end) pickWalk(a);
      const m = a.mate,
        two = m && m.type !== 'dog';
      if (a.rest > 0) a.rest -= dt;
      else if (a.top < 2 && rnd() < dt * (two ? 0.012 : 0.006)) a.rest = two ? 8 + rnd() * 16 : 3 + rnd() * 9;
      const v = a.rest > 0 ? 0 : a.pace;
      a.v += (v - a.v) * Math.min(1, dt * 4);
      if (a.v < 0.01) a.v = 0;
      a.d += a.v * dt;
      const gait = (a.v / a.pace) * a.top;
      a.phase = stepOn(a.phase, a.v * dt, gait, a.scale);
      a.amp = gait;
      if (two) {
        // two who have stopped turn to each other, and talk by turns
        a.chat = clamp(a.chat + (a.rest > 1 && a.v < 0.1 ? dt : -dt) * 1.6, 0, 1);
        const his = clamp(0.5 + 2 * Math.sin(S.t * 0.8 + a.seed * 40), 0, 1) * a.chat;
        m.phase = stepOn(m.phase, a.v * dt, gait, m.scale);
        a.amp = a.chat > 0 ? -his : gait;
        m.amp = a.chat > 0 ? his - a.chat : gait;
      } else if (m) {
        m.phase += (a.v * dt * 7.8) / m.scale;
        m.amp = Math.min(1, gait);
      }
      a.fade = Math.min(1, a.fade + dt * 1.4);
      const L = len(a);
      if (S.player || a.ox || a.oz || a.veer) {
        pose(a, a.d, O1);
        const bx = a.ox || 0,
          bz = a.oz || 0;
        aside(a, O1.x, O1.z, dt, 3.6);
        dodge(a, (a.ox || 0) - bx, (a.oz || 0) - bz, dt);
      }
      if (a.end === 'edge' && L - a.d < 2) {
        a.fade -= dt * 3;
        if (a.fade <= 0) a.dead = true;
        a.d = Math.min(a.d, L);
      }
      if (a.d >= L && !a.dead) {
        if (a.next && !a.next.T.gone) {
          a.prev = { T: a.T, e: a.e, dir: a.dir, off: a.off };
          a.side = a.next.s;
          Object.assign(a, {
            T: a.next.T,
            e: a.next.e,
            dir: a.next.dir,
            off: a.next.off,
            d: a.d - L,
            next: null,
          });
        } else if (a.end !== 'edge') {
          a.dir ^= 1;
          a.side = -a.side;
          footing(a, a);
          a.side = a.s;
          a.prev = null;
          a.d = 0;
          a.next = null;
          a.end = '';
        }
      }
    }
  }

  /** whoever gets out of the way runs there, and does not glide: turned to where it goes, with steps as long as that takes */
  function dodge(a, dx, dz, dt) {
    const far = Math.hypot(dx, dz),
      v = Math.min(4, far / dt);
    let to = 0;
    if (v > 0.4) {
      const x = O1.hx * a.v + (dx / far) * v,
        z = O1.hz * a.v + (dz / far) * v,
        speed = Math.hypot(x, z),
        gait = Math.min(1, speed / 1.4) + clamp((speed - 1.5) / 1.2, 0, 1);
      to = Math.atan2(O1.hx * z - O1.hz * x, O1.hx * x + O1.hz * z);
      if (gait > a.amp) {
        const more = Math.max(0, speed - a.v) * dt,
          m = a.mate;
        a.amp = gait;
        a.phase = stepOn(a.phase, more, gait, a.scale);
        if (m && m.type === 'dog') {
          m.amp = 1;
          m.phase += (more * 7.8) / m.scale;
        } else if (m) {
          m.amp = gait;
          m.phase = stepOn(m.phase, more, gait, m.scale);
        }
      }
    }
    a.veer = (a.veer || 0) + (to - (a.veer || 0)) * Math.min(1, dt * 9);
    if (!to && Math.abs(a.veer) < 0.02) a.veer = 0;
  }

  /** keeps a person or an animal clear of your car: they step out of its way early, and are never inside its outline */
  function aside(a, x, z, dt, quick) {
    let ox = a.ox || 0,
      oz = a.oz || 0;
    const y = S.player;
    if (!y && !ox && !oz) return;
    if (y) {
      const px = x + ox - y.x,
        pz = z + oz - y.z,
        f = px * y.hx + pz * y.hz,
        w = px * y.hz - pz * y.hx,
        v = y.v,
        reach = y.L / 2 + 0.7,
        far = reach + Math.abs(v) * 1.5,
        side = w >= 0 ? 1 : -1,
        need = y.W / 2 + 0.55 + Math.min(1.1, Math.abs(v) * 0.09);
      let to = 0;
      if (Math.abs(w) < need && (v >= 0 ? f > -reach && f < far : f < reach && f > -far))
        to = need - Math.abs(w);
      if (to > 0) {
        const step = Math.abs(f) < reach + Math.abs(v) * 0.35 ? to : Math.min(to, quick * dt);
        ox += y.hz * side * step;
        oz -= y.hx * side * step;
        a.scared = 1.5;
      }
    }
    if ((a.scared = (a.scared || 0) - dt) <= 0) {
      const l = Math.hypot(ox, oz),
        k = l < 0.02 ? 0 : Math.max(0, 1 - (1.1 * dt) / l);
      ox *= k;
      oz *= k;
    }
    a.ox = ox;
    a.oz = oz;
  }

  /* ---------------- animals ---------------- */
  const WILD = {
    SG: { park: ['fowl', 'fowl', 'cat', 'dog'], wood: ['fowl'], yard: ['cat', 'cat', 'fowl'] },
    SEA: {
      farm: ['cow'],
      park: ['fowl', 'dog', 'cat'],
      wood: ['fowl', 'deer'],
      yard: ['cat', 'fowl', 'dog'],
    },
    SASIA: { farm: ['cow'], park: ['cow', 'dog'], wood: ['deer'], yard: ['dog', 'cow', 'cat'] },
    any: { farm: ['cow', 'sheep', 'cow'], park: ['dog', 'cat'], wood: ['deer'], yard: ['cat', 'cat', 'dog'] },
  };
  function newAnimals(T, i) {
    const s = T.net.spots,
      h = ['', 'farm', 'wood', 'park', 'yard'][s[4 * i + 3]],
      kinds = (WILD[T.region] || WILD.any)[h];
    if (!kinds) return [];
    const r = s[4 * i + 2],
      type = pickOf(kinds, rnd());
    if (r < 4 && (type === 'cow' || type === 'deer')) return [];
    const n =
      type === 'cow'
        ? 2 + Math.floor(rnd() * 4)
        : type === 'sheep'
          ? 4 + Math.floor(rnd() * 5)
          : type === 'fowl' || type === 'deer'
            ? 1 + Math.floor(rnd() * 3)
            : 1;
    return Array.from({ length: r < 5 ? 1 : n }, () => {
      const a = rnd() * 6.283,
        q = Math.sqrt(rnd()) * r * 0.8,
        x = s[4 * i] + Math.cos(a) * q,
        z = s[4 * i + 1] + Math.sin(a) * q,
        c = pickOf(COAT[type], rnd());
      return {
        id: uid++,
        T,
        spot: i,
        type,
        hx: s[4 * i],
        hz: s[4 * i + 1],
        r,
        x,
        z,
        h: rnd() * 6.283,
        tx: x,
        tz: z,
        rest: rnd() * 8,
        v: 0,
        t1: c,
        t2: c,
        scale: 0.85 + rnd() * 0.3,
        seed: rnd(),
        phase: rnd() * 6,
        amp: 0,
        fade: 0,
      };
    });
  }
  function roam(dt) {
    for (const a of S.animals) {
      a.fade = Math.min(1, a.fade + dt * 1.4);
      const dx = a.tx - a.x,
        dz = a.tz - a.z,
        d = Math.hypot(dx, dz);
      let v = 0;
      if (a.rest > 0) {
        a.rest -= dt;
        if (a.rest <= 0) {
          const q = rnd() * 6.283,
            r = Math.sqrt(rnd()) * a.r * 0.85;
          a.tx = a.hx + Math.cos(q) * r;
          a.tz = a.hz + Math.sin(q) * r;
        }
      } else if (d < 0.25) a.rest = (a.type === 'cow' || a.type === 'sheep' ? 6 : 2) + rnd() * 10;
      else {
        const want = Math.atan2(dz, dx);
        let e = want - a.h;
        e = Math.atan2(Math.sin(e), Math.cos(e));
        a.h += clamp(e, -dt * 2.6, dt * 2.6);
        v = WALK[a.type] * (Math.abs(e) > 0.7 ? 0.25 : 1);
      }
      a.v += (v - a.v) * Math.min(1, dt * 3);
      a.x += Math.cos(a.h) * a.v * dt;
      a.z += Math.sin(a.h) * a.v * dt;
      a.phase +=
        (a.v * dt * 5.4) /
        a.scale /
        { cow: 2.6, sheep: 1.5, deer: 2.2, dog: 1, cat: 0.6, fowl: 0.55 }[a.type];
      a.amp = clamp(a.v / WALK[a.type], 0, 1);
      if (S.player || a.ox) aside(a, a.x + a.T.gx, a.z + a.T.gz, dt, 5);
      const o = Math.hypot(a.x - a.hx, a.z - a.hz);
      if (o > a.r) {
        a.x = a.hx + ((a.x - a.hx) / o) * a.r;
        a.z = a.hz + ((a.z - a.hz) / o) * a.r;
      }
    }
  }

  /* ---------------- birds and airliners ---------------- */
  function newFlock() {
    const a = rnd() * 6.283,
      d = rnd() * S.r * 0.55,
      sea = rnd(),
      kind =
        sea < 0.45
          ? {
              n: 7 + Math.floor(rnd() * 8),
              span: 1.0,
              t1: [0.8, 0.81, 0.8],
              t2: [0.1, 0.1, 0.11],
              beat: 7,
              R: 42,
            }
          : sea < 0.8
            ? {
                n: 9 + Math.floor(rnd() * 10),
                span: 0.7,
                t1: [0.13, 0.13, 0.15],
                t2: [0.06, 0.06, 0.07],
                beat: 11,
                R: 34,
              }
            : {
                n: 1 + Math.floor(rnd() * 2),
                span: 1.9,
                t1: [0.3, 0.15, 0.07],
                t2: [0.05, 0.04, 0.035],
                beat: 3.4,
                R: 60,
                soar: true,
              };
    return {
      ...kind,
      x: S.cx + Math.cos(a) * d,
      z: S.cz + Math.sin(a) * d,
      alt: S.air.bird * (0.7 + rnd() * 0.6),
      a: rnd() * 6.283,
      turn: rnd() < 0.5 ? 1 : -1,
      v: 9 + rnd() * 4,
      drift: rnd() * 6.283,
      fade: 0,
      birds: Array.from({ length: kind.n }, (_, i) => ({
        lag: (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.045 + (rnd() - 0.5) * 0.05,
        side: (rnd() - 0.5) * 9,
        up: (rnd() - 0.5) * 6,
        ph: rnd() * 6.283,
        w: 0.6 + rnd() * 0.8,
      })),
    };
  }
  function newPlane(first) {
    const a = rnd() * 6.283,
      r = S.air.r,
      off = (rnd() - 0.5) * r * 0.5,
      hx = Math.cos(a),
      hz = Math.sin(a),
      back = first ? r * (rnd() * 1.3 - 0.35) : r * 1.1,
      tail = pickOf(
        [
          [0.03, 0.1, 0.32],
          [0.42, 0.03, 0.03],
          [0.03, 0.26, 0.24],
          [0.5, 0.3, 0.03],
          [0.12, 0.12, 0.14],
          [0.3, 0.06, 0.24],
        ],
        rnd(),
      );
    return {
      id: uid++,
      x: S.cx - hx * back - hz * off,
      z: S.cz - hz * back + hx * off,
      hx,
      hz,
      alt: S.air.alt * (0.8 + rnd() * 0.45),
      v: 72 + Math.min(160, S.air.alt * 0.03),
      t1: tail,
      t2: [0.72, 0.73, 0.75],
      seed: rnd(),
      roll: 0,
      turn: (rnd() - 0.5) * 0.012,
      fade: 0,
      r,
    };
  }
  function fly(dt) {
    for (const f of S.flocks) {
      f.fade = Math.min(1, f.fade + dt);
      f.a += ((f.turn * f.v) / f.R) * dt;
      f.drift += (rnd() - 0.5) * dt * 0.7;
      f.x += Math.cos(f.drift) * 2.2 * dt;
      f.z += Math.sin(f.drift) * 2.2 * dt;
      if (Math.hypot(f.x - S.cx, f.z - S.cz) > S.r * 1.3) f.dead = true;
    }
    for (const p of S.planes) {
      const v = p.v * S.air.rush,
        c = Math.cos(p.turn * dt),
        s = Math.sin(p.turn * dt),
        hx = p.hx * c - p.hz * s,
        hz = p.hx * s + p.hz * c;
      p.hx = hx;
      p.hz = hz;
      p.roll = clamp(p.turn * 14, -0.35, 0.35);
      p.x += hx * v * dt;
      p.z += hz * v * dt;
      p.fade = Math.min(1, p.fade + dt);
      const dx = p.x - S.cx,
        dz = p.z - S.cz;
      if (
        (Math.hypot(dx, dz) > Math.max(p.r, S.air.r) * 1.25 && dx * hx + dz * hz > 0) ||
        Math.hypot(dx, dz) > Math.max(p.r, S.air.r) * 2.5 ||
        p.r > S.air.r * 4 ||
        p.r < S.air.r / 4
      )
        p.dead = true;
    }
  }

  /* ---------------- how many, and where ---------------- */
  function survey() {
    // which edges and spots are near enough to matter, and how many movers they carry
    plan = { t: S.t, roads: [], walks: [], spots: [], cars: 0, people: 0, wc: 0, ww: 0 };
    const r2 = S.r * S.r,
      rp2 = S.rp * S.rp;
    for (const T of S.tiles.values()) {
      const n = T.net,
        x0 = S.cx - T.gx,
        z0 = S.cz - T.gz;
      if (Math.abs(x0) > T.H + S.r || Math.abs(z0) > T.H + S.r) continue;
      for (let e = 0; e < n.w.length; e++) {
        const i = n.e[e * 6] + (n.e[e * 6 + 1] >> 1),
          dx = n.p[2 * i] - x0,
          dz = n.p[2 * i + 1] - z0;
        if (dx * dx + dz * dz > r2) continue;
        const k = n.e[e * 6 + 4],
          f = n.e[e * 6 + 5],
          L = n.len[e];
        if (k) {
          const w =
            (L / GAP[k]) * (f & F.ONEWAY ? Math.max(1, Math.round(n.w[e] / 3.7)) : n.w[e] >= 10.5 ? 4 : 2);
          plan.wc += w;
          plan.roads.push({ T, e, w: plan.wc });
        }
        if (f & (F.LEFT | F.RIGHT) && dx * dx + dz * dz < rp2) {
          const w = L / (f & F.PATH ? 17 : k === 1 ? 70 : 19);
          plan.ww += w;
          plan.walks.push({ T, e, w: plan.ww });
        }
      }
      for (let i = 0; i < n.spots.length / 4; i++) {
        const dx = n.spots[4 * i] - x0,
          dz = n.spots[4 * i + 1] - z0;
        if (dx * dx + dz * dz < rp2) plan.spots.push({ T, i });
      }
    }
    const quiet = 1 - 0.5 * S.night;
    plan.cars = Math.min(S.caps.cars, Math.round(plan.wc * quiet));
    plan.people = Math.min(S.caps.people, Math.round(plan.ww * quiet));
    plan.animals = Math.min(S.caps.animals, Math.round(plan.spots.length * 0.22));
  }
  const byWeight = (list, tot) => {
    const r = rnd() * tot;
    let a = 0,
      b = list.length - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (list[m].w < r) a = m + 1;
      else b = m;
    }
    return list[a];
  };
  function populate(all) {
    const near = (a, far, o = pose(a, a.d, {})) => Math.hypot(o.x - S.cx, o.z - S.cz) < far;
    S.cars = S.cars.filter((c) => !c.dead && near(c, S.r * 1.3));
    S.people = S.people.filter((c) => !c.dead && near(c, S.rp * 1.3));
    S.animals = S.animals.filter((a) => Math.hypot(a.x + a.T.gx - S.cx, a.z + a.T.gz - S.cz) < S.rp * 1.3);
    S.flocks = S.flocks.filter((f) => !f.dead);
    S.planes = S.planes.filter((p) => !p.dead);
    const n = all ? 1e4 : 6;
    let tries = n * 3;
    for (let k = 0; S.cars.length < plan.cars && k < n && tries-- > 0 && plan.roads.length;) {
      const c = newCar(byWeight(plan.roads, plan.wc));
      if (c) {
        if (all) c.fade = 1;
        S.cars.push(c);
        k++;
      }
    }
    for (let k = 0; S.people.length < plan.people && k < n && plan.walks.length; k++) {
      const a = newWalker(byWeight(plan.walks, plan.ww));
      if (all) a.fade = 1;
      S.people.push(a);
    }
    const used = new Set(S.animals.map((a) => `${a.T.id}:${a.spot}`));
    for (let k = 0; S.animals.length < plan.animals && k < (all ? 400 : 3) && plan.spots.length; k++) {
      const s = pickOf(plan.spots, rnd()),
        id = `${s.T.id}:${s.i}`;
      if (used.has(id)) continue;
      used.add(id);
      const b = newAnimals(s.T, s.i);
      if (all) for (const a of b) a.fade = 1;
      S.animals.push(...b);
    }
    if (S.cars.length > plan.cars * 1.25 + 2) S.cars.length = Math.round(plan.cars * 1.1);
    if (S.people.length > plan.people * 1.25 + 2) S.people.length = Math.round(plan.people * 1.1);
    if (S.animals.length > S.caps.animals + 8) S.animals.length = S.caps.animals;
    const birds = Math.round(S.caps.flocks * (S.night ? 0.34 : 1));
    while (S.flocks.length < birds) S.flocks.push(newFlock());
    if (S.flocks.length > birds) S.flocks.length = birds;
    if (S.planes.length > S.caps.planes) S.planes.length = S.caps.planes;
    else
      do {
        if (S.planes.length < S.caps.planes && (all || !S.planes.length || rnd() < 0.15))
          S.planes.push(newPlane(all || !S.planes.length));
      } while (all && S.planes.length < S.caps.planes);
  }
  /** move the world's centre of interest; far jumps start afresh */
  function look({ cx, cz, r, rp = r, caps, night, air }) {
    S.jump = Math.hypot(cx - S.cx, cz - S.cz) > (S.r + r) * 0.9;
    Object.assign(S, { cx, cz, r, rp, night });
    const woke = (!S.caps.cars && caps.cars > 0) || (!S.caps.people && caps.people > 0);
    Object.assign(S.caps, caps);
    Object.assign(S.air, air);
    if (S.jump || woke) plan.t = -9;
  } // a street you have just reached is already busy
  /** the scene's origin moved: tiles are re-placed by the caller, the sky moves here */
  function shift(dx, dz) {
    for (const a of [...S.flocks, ...S.planes, ...S.cars, ...S.wrecks]) {
      a.x += dx;
      a.z += dz;
    }
    S.cx += dx;
    S.cz += dz;
  }
  /** hand a car over to the driving physics: it leaves the traffic and is drawn where the physics puts it */
  function wreck(id) {
    const i = S.cars.findIndex((c) => c.id === id);
    if (i < 0) return null;
    const [c] = S.cars.splice(i, 1);
    Object.assign(c, { y: 0.01, h: Math.atan2(c.hz, c.hx), roll: 0, pitch: 0, fade: 1 });
    S.wrecks.push(c);
    return c;
  }
  /** no traffic within r of a place, for setting your car down */
  function clearAround(x, z, r) {
    S.cars = S.cars.filter(
      (c) => c.type !== 'motorbike' && !(c.x !== undefined && Math.hypot(c.x - x, c.z - z) < r),
    );
  }
  let due = 0;
  function step(dt) {
    dt = Math.min(0.1, dt);
    S.t += dt;
    const fresh = plan.t < 0;
    if (S.t - plan.t > 0.8 || fresh) survey();
    if ((due -= dt) <= 0 || fresh) {
      populate(fresh);
      due = 0.25;
    }
    drive(dt);
    walk(dt);
    roam(dt);
    fly(dt);
  }
  return {
    S,
    addTile,
    dropTile,
    look,
    shift,
    step,
    pose,
    len,
    red,
    wreck,
    clearAround,
    get plan() {
      return plan;
    },
    clear() {
      S.cars = [];
      S.people = [];
      S.animals = [];
      S.flocks = [];
      S.planes = [];
      S.wrecks = [];
      S.honks = [];
      plan.t = -9;
    },
  };
}
