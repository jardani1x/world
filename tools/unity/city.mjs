/* One map tile → one city file for the Unity project (unity/). The site's own generator (src/photo/citygen.js) makes the city; this
   turns it into Unity's frame and packs it.

   Unity's frame: metres, x east, y up, z NORTH (the site has z south), left-handed, so a triangle's front is the side from which it
   runs clockwise. Every tile is scaled by up to 0.1 % to the size a tile has at the middle of the city, so that the tiles join.

   A file: gzip of "WCTY", version, number of sections, then for each its name (4 letters), type (0 u8, 1 i16, 2 u16, 3 i32, 4 f32),
   count, and offset from the start; then the sections, each at a multiple of 4. unity/Assets/World/Core/CityTile.cs reads it. */
import zlib from 'node:zlib';
import {
  buildCity,
  CIRC,
  L,
  PARTS,
  PITCHED,
  PROP,
  regionOf,
  SLOT,
  TILE_LAYERS,
  tileLat,
  tileLon,
} from '../../src/photo/citygen.js';
import { decodeTile } from '../../src/photo/vt.js';
import { fillIn } from './houses.mjs';

export const VERSION = 1,
  BLOCKS = 8, // blocks along each side of a tile: what is drawn or skipped as one
  STEP = 0.0125, // metres: a block's places are whole steps from its middle …
  RISE = 0.02, // … and its heights whole rises above LOW
  LOW = -60,
  GRID = 64, // squares of the ground along each side of a tile
  KINDS = 256; // dots of the picture that says what bare ground is
const TYPES = [Uint8Array, Int16Array, Uint16Array, Int32Array, Float32Array],
  NAMES = Object.keys(L);

export function pack(sections) {
  const list = Object.entries(sections);
  let at = 12 + list.length * 16;
  const heads = list.map(([name, a]) => {
    const h = [name.padEnd(4), TYPES.indexOf(a.constructor), a.length, at];
    if (name.length > 4 || h[1] < 0) throw new Error(`section ${name}`);
    at += Math.ceil(a.byteLength / 4) * 4;
    return h;
  });
  const b = Buffer.alloc(at);
  b.write('WCTY', 0, 'latin1');
  b.writeUInt32LE(VERSION, 4);
  b.writeUInt32LE(list.length, 8);
  heads.forEach(([name, type, n, off], i) => {
    const o = 12 + i * 16;
    b.write(name, o, 'latin1');
    b.writeUInt32LE(type, o + 4);
    b.writeUInt32LE(n, o + 8);
    b.writeUInt32LE(off, o + 12);
    const a = list[i][1];
    Buffer.from(a.buffer, a.byteOffset, a.byteLength).copy(b, off);
  });
  return zlib.gzipSync(b, { level: 9 });
}

/** the ground's height at x (east) and z (north) of a tile: a grid of GRID + 1 squared heights, south-west corner first. The two triangles
    of a square meet on the line from its south-west to its north-east corner, exactly as CityGround.cs draws them */
export function heightAt(H, S, x, z) {
  if (!H) return 0;
  const k = GRID / S,
    fx = Math.min(GRID - 1e-6, Math.max(0, (x + S / 2) * k)),
    fz = Math.min(GRID - 1e-6, Math.max(0, (z + S / 2) * k)),
    i = Math.floor(fx),
    j = Math.floor(fz),
    u = fx - i,
    v = fz - j,
    at = (a, b) => H[(j + b) * (GRID + 1) + i + a];
  return u > v
    ? at(0, 0) + u * (at(1, 0) - at(0, 0)) + v * (at(1, 1) - at(1, 0))
    : at(0, 0) + v * (at(0, 1) - at(0, 0)) + u * (at(1, 1) - at(0, 1));
}

/** the part of a convex piece on the side of a line where a x + b z + c >= 0. A corner is [x, z, …more numbers] */
function cut(piece, a, b, c) {
  const out = [];
  for (let i = 0; i < piece.length; i++) {
    const p = piece[i],
      q = piece[(i + 1) % piece.length],
      d = a * p[0] + b * p[1] + c,
      e = a * q[0] + b * q[1] + c;
    if (d >= 0) out.push(p);
    if ((d > 0 && e < 0) || (d < 0 && e > 0)) {
      const t = d / (d - e);
      out.push(p.map((v, k) => v + (q[k] - v) * t));
    }
  }
  return out;
}

/** flat triangles laid over the hills: each is cut along the squares of the ground and their diagonals, so it lies on them everywhere */
function drape(corners, index, H, S) {
  const P = [],
    I = [],
    k = GRID / S,
    size = S / GRID,
    seen = new Map();
  const add = (c) => {
    const id = c.map((v) => Math.round(v * 256)).join();
    let n = seen.get(id);
    if (n === undefined) {
      n = P.length;
      seen.set(id, n);
      P.push(c);
    }
    return n;
  };
  const fan = (piece) => {
    const n = piece.map(add);
    for (let i = 2; i < n.length; i++)
      if (n[0] !== n[i - 1] && n[i] !== n[i - 1] && n[0] !== n[i]) I.push(n[0], n[i - 1], n[i]);
  };
  for (let t = 0; t < index.length; t += 3) {
    const T = [corners[index[t]], corners[index[t + 1]], corners[index[t + 2]]];
    if (!H) {
      fan(T);
      continue;
    }
    const cell = (v) => Math.min(GRID - 1, Math.max(0, Math.floor((v + S / 2) * k))),
      i0 = cell(Math.min(T[0][0], T[1][0], T[2][0])),
      i1 = cell(Math.max(T[0][0], T[1][0], T[2][0])),
      j0 = cell(Math.min(T[0][1], T[1][1], T[2][1])),
      j1 = cell(Math.max(T[0][1], T[1][1], T[2][1]));
    for (let j = j0; j <= j1; j++) {
      const z = j * size - S / 2;
      let row = T;
      if (j > j0) row = cut(row, 0, 1, -z);
      if (j < j1) row = cut(row, 0, -1, z + size);
      if (row.length < 3) continue;
      for (let i = i0; i <= i1; i++) {
        const x = i * size - S / 2;
        let q = row;
        if (i > i0) q = cut(q, 1, 0, -x);
        if (i < i1) q = cut(q, -1, 0, x + size);
        if (q.length < 3) continue;
        const below = cut(q, 1, -1, z - x),
          above = cut(q, -1, 1, x - z);
        if (below.length > 2) fan(below);
        if (above.length > 2) fan(above);
      }
    }
  }
  return { P, I };
}

/** what bare ground is, from the land use on the map: how much grass, earth and paving, 0 to 255 each. Real is only the land use */
function bareGround(tile, c, S) {
  const n = KINDS,
    a = new Float32Array(n * n * 3),
    set = (i, g, s, p) => {
      a[i * 3] = g;
      a[i * 3 + 1] = s;
      a[i * 3 + 2] = p;
    };
  for (let i = 0; i < n * n; i++) set(i, 0.86, 0.14, 0);
  const look = {
    residential: [0.6, 0.12, 0.28],
    suburb: [0.6, 0.12, 0.28],
    neighbourhood: [0.6, 0.12, 0.28],
    commercial: [0.18, 0.06, 0.76],
    retail: [0.08, 0.04, 0.88],
    industrial: [0.14, 0.24, 0.62],
    garages: [0.1, 0.2, 0.7],
    railway: [0.2, 0.7, 0.1],
    quarry: [0.05, 0.95, 0],
    farmland: [0.52, 0.48, 0],
    sand: [0, 1, 0],
    rock: [0.1, 0.9, 0],
    wood: [0.45, 0.55, 0],
    hospital: [0.45, 0.05, 0.5],
    school: [0.4, 0.1, 0.5],
    university: [0.45, 0.05, 0.5],
    college: [0.45, 0.05, 0.5],
  };
  for (const name of ['landcover', 'landuse'])
    for (const f of (tile[name] && tile[name].features) || []) {
      const m = f.type === 3 && look[f.props.class];
      if (!m) continue;
      const k = n / (tile[name].extent || 4096);
      for (let j = 0; j < n; j++) {
        const y = (j + 0.5) / k,
          xs = [];
        for (const r of f.rings)
          for (let i = 0, p = r.length - 2; i < r.length; p = i, i += 2)
            if (r[i + 1] > y !== r[p + 1] > y)
              xs.push(r[i] + ((y - r[i + 1]) * (r[p] - r[i])) / (r[p + 1] - r[i + 1]));
        xs.sort((p, q) => p - q);
        for (let i = 0; i + 1 < xs.length; i += 2)
          for (let x = Math.max(0, Math.round(xs[i] * k)); x < Math.min(n, Math.round(xs[i + 1] * k)); x++)
            set(j * n + x, ...m);
      }
    }
  // around houses people walk and park: a little more paving at the foot of every wall
  const { solid } = c;
  for (let o = 0; o < solid.length; o += 7) {
    const i = Math.floor(((solid[o] + solid[o + 2]) / 2 / S + 0.5) * n),
      j = Math.floor(((solid[o + 1] + solid[o + 3]) / 2 / S + 0.5) * n);
    if (i < 0 || j < 0 || i >= n || j >= n) continue;
    const q = (j * n + i) * 3;
    if (a[q + 2] < 0.55) {
      a[q] *= 0.9;
      a[q + 1] *= 0.9;
      a[q + 2] = 1 - a[q] - a[q + 1];
    }
  }
  const out = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++) {
        // softened a little; and the first row is the southern one, as in Unity's pictures
        let s = 0,
          w = 0;
        for (let v = -1; v <= 1; v++)
          for (let u = -1; u <= 1; u++)
            if (i + u >= 0 && j + v >= 0 && i + u < n && j + v < n) {
              s += a[((j + v) * n + i + u) * 3 + k];
              w++;
            }
        out[((n - 1 - j) * n + i) * 4 + k] = Math.round((s / w) * 255);
      }
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return out;
}

/** the streets with the most to see: shops, high walls and trees ahead, and open sky above the road → the best few, best first */
function views(road, index, walls, trees) {
  const bin = 40,
    key = (x, z) => Math.floor(x / bin) * 4096 + Math.floor(z / bin),
    bins = new Map(),
    put = (x, z, v) => {
      const k = key(x, z);
      if (!bins.has(k)) bins.set(k, []);
      bins.get(k).push(v);
    };
  for (let o = 0; o < walls.length; o += 20) {
    const x = (walls[o] + walls[o + 2]) / 2,
      z = (walls[o + 1] + walls[o + 3]) / 2,
      l = Math.hypot(walls[o + 2] - walls[o], walls[o + 3] - walls[o + 1]);
    if (walls[o + 14] - walls[o + 19] < 1)
      put(x, z, [
        x,
        z,
        Math.min(l, 25) * Math.min(3, walls[o + 7]) * (walls[o + 10] ? 2.5 : 1) * (walls[o + 6] ? 1 : 0.1),
        l / 2,
      ]);
  }
  for (let i = 0; i < trees.length; i += 6) put(trees[i], trees[i + 2], [trees[i], trees[i + 2], 7, 1.5]);
  const spots = new Map();
  for (let t = 0; t < index.length; t += 3) {
    const T = [road[index[t]], road[index[t + 1]], road[index[t + 2]]];
    if (T[0][7] % 16 < 2 || T[0][7] % 16 > 4) continue; // streets only
    const x = (T[0][0] + T[1][0] + T[2][0]) / 3,
      z = (T[0][1] + T[1][1] + T[2][1]) / 3,
      lo = T.reduce((a, b) => (b[2] < a[2] ? b : a)),
      hi = T.reduce((a, b) => (b[2] > a[2] ? b : a));
    if (hi[2] - lo[2] < 6) continue;
    const k = `${Math.round(x / 25)},${Math.round(z / 25)}`;
    if (!spots.has(k)) spots.set(k, [x, z, Math.atan2(hi[0] - lo[0], hi[1] - lo[1])]);
  }
  const out = [];
  for (const [x, z, a] of spots.values())
    for (const turn of [a, a + Math.PI]) {
      const e = Math.sin(turn),
        n = Math.cos(turn);
      let worth = 0,
        close = false;
      for (let i = -3; i <= 3 && !close; i++)
        for (let j = -3; j <= 3 && !close; j++)
          for (const [X, Z, w, r] of bins.get(key(x + i * bin, z + j * bin)) || []) {
            const dx = X - x,
              dz = Z - z,
              d = Math.hypot(dx, dz),
              ahead = (dx * e + dz * n) / (d || 1);
            if (d < Math.max(4, r * 0.9)) {
              close = true;
              break;
            }
            if (ahead > 0.6 && d < 110) worth += w / (12 + d);
          }
      if (!close)
        out.push({ east: x, north: z, compass: ((((turn * 180) / Math.PI) % 360) + 360) % 360, worth });
    }
  return out.sort((p, q) => q.worth - p.worth).slice(0, 3);
}

/** file: the bytes of a vector tile · id: { z, x, y } · size: metres along a side, for all tiles of a city · heights: null = level, or
    GRID + 1 squared heights above the city's zero → { bytes, stats } */
export function cityFile(file, id, { size, heights = null, maxTrees = 16000 } = {}) {
  const tile = decodeTile(file, TILE_LAYERS),
    lat = tileLat(id.y + 0.5, id.z),
    region = regionOf(tileLon(id.x + 0.5, id.z), lat),
    { guessed, buildings } = fillIn(
      tile,
      (CIRC * Math.cos((lat * Math.PI) / 180)) / 2 ** id.z,
      PITCHED[region][1],
      region === 'EU_N' ? 0.45 : 0,
    ),
    c = buildCity(tile, id, { maxTrees, chunks: BLOCKS }),
    S = size || c.size,
    k = S / c.size,
    H = heights,
    up = (x, z) => heightAt(H, S, x, z);
  const u16 = (v, what) => {
      const q = Math.round(v);
      if (q < 0 || q > 65535) throw new Error(`${what} ${v} does not fit`);
      return q;
    },
    s16 = (v, what) => {
      const q = Math.round(v);
      if (q < -32768 || q > 32767) throw new Error(`${what} ${v} does not fit`);
      return q;
    };
  const middle = (b) => [
    (((b % BLOCKS) + 0.5) / BLOCKS - 0.5) * S,
    (0.5 - (Math.floor(b / BLOCKS) + 0.5) / BLOCKS) * S,
  ];
  // places are rounded in one spot only, so that walls and the parts that take their place agree
  const round = (v, m) => m + Math.round((v - m) / STEP) * STEP;

  /* ---- walls that can make way for parts ---- */
  const n = c.slots.length / SLOT,
    walls = new Float32Array(n * 20),
    ofVertex = c.chunks.map((q) => new Int32Array(q.p.length / 3).fill(-1)),
    door = [];
  for (let w = 0; w < n; w++) {
    const s = c.slots.subarray(w * SLOT, w * SLOT + SLOT),
      [mx, mz] = middle(s[14]),
      y = up(s[17] * k, -s[18] * k);
    ofVertex[s[14]].fill(w, s[15], s[15] + s[16]);
    walls.set(
      [
        round(s[0] * k, mx),
        round(-s[1] * k, mz),
        round(s[2] * k, mx),
        round(-s[3] * k, mz),
        s[4],
        -s[5],
        s[6], // bays
        s[7], // rows
        s[8], // height of a row
        s[9], // layer
        s[10], // shops at the foot
        s[11], // seed
        s[12], // tint
        s[13], // first bay, or for a blank wall 1 = a gable
        s[20] + y, // foot
        s[21], // number of the lowest row
        s[22], // where its bays begin in `veil` and `rooms`
        s[19], // door
        s[14], // block
        y, // the ground its building stands on
      ],
      w * 20,
    );
    if (s[19] >= 0) door.push(w);
  }

  /* ---- walls and roofs, block by block ---- */
  const block = [],
    pos = [],
    nrm = [],
    uv = [],
    mat = [],
    tint = [],
    wall = [],
    index = [];
  let tris = 0;
  c.chunks.forEach((q, b) => {
    const [mx, mz] = middle(b),
      first = pos.length / 4,
      from = index.length,
      many = q.p.length / 3,
      name = new Int32Array(many).fill(-1);
    let lo = 1e9,
      hi = -1e9;
    const vertex = (i) => {
      if (name[i] >= 0) return name[i];
      const x = q.p[i * 3] * k,
        z = -q.p[i * 3 + 2] * k,
        y0 = q.p[i * 3 + 1],
        y = y0 + up((q.a[i * 2] / 32767) * 1500 * k, (-q.a[i * 2 + 1] / 32767) * 1500 * k),
        w = ofVertex[b][i],
        v = q.u[i * 2 + 1];
      name[i] = pos.length / 4 - first;
      pos.push(
        s16((x - mx) / STEP, 'x'),
        u16((y - LOW) / RISE, 'height'),
        s16((z - mz) / STEP, 'z'),
        // the foot of a wall that can make way
        w >= 0 && v < 0 ? 1 : 0,
      );
      nrm.push(q.n[i * 4], q.n[i * 4 + 1], -q.n[i * 4 + 2], 0);
      // below zero is packed: the lowest row and the height of a row (citygen.js: makeWay)
      uv.push(q.u[i * 2], v < 0 ? (v > -1 ? 0 : Math.floor(-v)) : v);
      mat.push(q.m[i * 4], q.m[i * 4 + 1], q.m[i * 4 + 2], q.m[i * 4 + 3]);
      tint.push(q.t[i * 4], q.t[i * 4 + 1], q.t[i * 4 + 2], 255);
      wall.push(w);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
      return name[i];
    };
    for (let t = 0; t < q.i.length; t += 3) {
      const T = [q.i[t], q.i[t + 1], q.i[t + 2]],
        [A, B, C] = T.map((i) => [q.p[i * 3], q.p[i * 3 + 1], -q.p[i * 3 + 2]]),
        e = B.map((v, i) => v - A[i]),
        f = C.map((v, i) => v - A[i]),
        g = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      if (Math.hypot(...g) < 1e-5) continue; // a wall that another one covers was drawn together to a point
      const i = T[0] * 4,
        front = g[0] * q.n[i] + g[1] * q.n[i + 1] - g[2] * q.n[i + 2] > 0;
      index.push(vertex(T[0]), vertex(T[front ? 1 : 2]), vertex(T[front ? 2 : 1]));
      tris++;
    }
    // on a slope the wall goes on below the floor, down to the ground
    if (H)
      for (let w = 0; w < n; w++) {
        const o = w * 20;
        if (walls[o + 18] !== b || walls[o + 14] - walls[o + 19] > 0.01) continue;
        const [x0, z0, x1, z1] = walls.subarray(o, o + 4),
          y = walls[o + 14],
          deep = Math.min(up(x0, z0), up(x1, z1), up((x0 + x1) / 2, (z0 + z1) / 2)) - 0.5;
        if (deep > y - 0.55) continue;
        const at = pos.length / 4 - first,
          wide = Math.hypot(x1 - x0, z1 - z0) / 4;
        for (const [x, z, yy, u] of [
          [x0, z0, deep, 0],
          [x1, z1, deep, wide],
          [x1, z1, y, wide],
          [x0, z0, y, 0],
        ]) {
          pos.push(s16((x - mx) / STEP, 'x'), u16((yy - LOW) / RISE, 'height'), s16((z - mz) / STEP, 'z'), 0);
          nrm.push(Math.round(walls[o + 4] * 127), 0, Math.round(walls[o + 5] * 127), 0);
          uv.push(u, (yy - deep) / 4);
          mat.push(L.paving, 255, walls[o + 11], 1);
          tint.push(118, 114, 108, 255);
          wall.push(-1);
          lo = Math.min(lo, yy);
        }
        index.push(at, at + 2, at + 1, at, at + 3, at + 2);
        tris += 2;
      }
    block.push(
      first,
      pos.length / 4 - first,
      from,
      index.length - from,
      mx,
      mz,
      hi > lo ? lo : 0,
      hi > lo ? hi : 0,
    );
  });

  /* ---- things on roofs ---- */
  // plant rooms: walls that begin on a roof and cannot be built from parts. No machine may stand in one, or reach out of it
  const rooms = c.chunks
    .map((q) => {
      const list = [];
      for (let i = 0; i + 3 < q.p.length / 3; i++)
        if (q.m[i * 4] === L.roofGrey && q.m[i * 4 + 3] === 1 && q.n[i * 4 + 1] === 127) {
          // its lid: four corners in a row, above everything around
          const c4 = [0, 1, 2, 3].map((j) => [q.p[(i + j) * 3], q.p[(i + j) * 3 + 2], q.p[(i + j) * 3 + 1]]);
          if (
            c4.every((v) => v[2] === c4[0][2]) &&
            i >= 16 &&
            q.n[(i - 1) * 4 + 1] === 0 &&
            q.p[(i - 1) * 3 + 1] === c4[0][2]
          )
            list.push(c4);
        }
      return list;
    })
    .flat();
  const free = (x, y, z) =>
    !rooms.some((r) => {
      if (r[0][2] < y) return false;
      const [a, b, , d] = r,
        u = [b[0] - a[0], b[1] - a[1]],
        v = [d[0] - a[0], d[1] - a[1]],
        lu = Math.hypot(...u),
        lv = Math.hypot(...v),
        s = ((x - a[0]) * u[0] + (z - a[1]) * u[1]) / lu,
        t = ((x - a[0]) * v[0] + (z - a[1]) * v[1]) / lv;
      return s > -1.6 && s < lu + 1.6 && t > -1.6 && t < lv + 1.6;
    });
  const props = [];
  for (let i = 0; i < c.props.length / PROP; i++) {
    const p = c.props.subarray(i * PROP, i * PROP + PROP);
    if (p[4] !== 8 && !free(p[0], p[1], p[2])) continue;
    props.push(
      p[0] * k,
      p[1] + up(p[6] * k, -p[7] * k),
      -p[2] * k,
      Math.cos(p[3]), // its right-hand side
      -Math.sin(p[3]),
      p[4],
      p[5],
      i % 251,
    );
  }

  /* ---- roads and parks: painted over the ground, in this order ---- */
  const g = c.ground,
    corner = [];
  for (let i = 0; i < g.p.length / 3; i++)
    corner.push([
      g.p[i * 3] * k,
      -g.p[i * 3 + 2] * k,
      g.r[i * 3] * k,
      g.r[i * 3 + 1],
      g.r[i * 3 + 2],
      g.m[i * 4],
      g.m[i * 4 + 1],
      g.m[i * 4 + 2],
    ]);
  const facingUp = (P, I) => {
    for (let t = 0; t < I.length; t += 3) {
      const [a, b, c] = [P[I[t]], P[I[t + 1]], P[I[t + 2]]];
      // y of the cross product of two sides, in a left-handed frame: above zero = seen from above
      if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0)
        [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
    }
  };
  const lay = (corners, list) => {
    const d = drape(corners, list, H, S);
    facingUp(d.P, d.I);
    const p = new Float32Array(d.P.length * 3);
    d.P.forEach((v, i) => p.set([v[0], up(v[0], v[1]), v[1]], i * 3));
    return { ...d, p };
  };
  const cover = lay(corner, g.i.subarray(0, g.split)),
    roads = lay(corner, g.i.subarray(g.split)),
    paint = [...cover.P, ...roads.P],
    water = lay(
      Array.from({ length: c.water.p.length / 3 }, (_, i) => [
        c.water.p[i * 3] * k,
        -c.water.p[i * 3 + 2] * k,
      ]),
      c.water.i,
    );
  const gp = new Float32Array(cover.p.length + roads.p.length);
  gp.set(cover.p);
  gp.set(roads.p, cover.p.length);

  /* ---- trees ---- */
  const trees = [];
  for (const t of c.trees)
    for (let i = 0; i < t.length; i += 4) {
      const x = t[i] * k,
        z = -t[i + 1] * k;
      let kind = Math.floor(t[i + 3]) % 4,
        high = t[i + 2];
      if (kind === 2 && t[i + 3] < 4 && t[i + 3] % 1 > 0.12) {
        kind = 0; // firs belong in the woods: along streets and in gardens only some are left
        high *= 0.75;
      }
      trees.push(x, up(x, z), z, high, kind, t[i + 3] % 1);
    }

  const sections = {
    INFO: Float32Array.of(S, id.x, id.y, id.z, c.lat, c.lon, c.stats.tallest, c.stats.buildings, H ? 1 : 0),
    BLOK: Float32Array.from(block),
    VPOS: Uint16Array.from(pos, (v) => v & 0xffff),
    VNRM: Uint8Array.from(nrm, (v) => v & 0xff),
    VUV: Float32Array.from(uv),
    VMAT: Uint8Array.from(mat),
    VTIN: Uint8Array.from(tint),
    VWAL: Int32Array.from(wall),
    INDX: Int32Array.from(index),
    WALL: walls,
    VEIL: c.veil,
    ROOM: c.rooms,
    PROP: Float32Array.from(props),
    GPOS: gp,
    GROD: Float32Array.from(paint.flatMap((v) => v.slice(2, 5))),
    GMAT: Uint8Array.from(paint.flatMap((v) => [Math.round(v[5]), Math.round(v[6]), Math.round(v[7]), 0])),
    GIDX: Int32Array.from([...cover.I, ...roads.I.map((i) => i + cover.P.length)]),
    GCUT: Int32Array.of(cover.I.length),
    WPOS: water.p,
    WIDX: Int32Array.from(water.I),
    TREE: Float32Array.from(trees),
    KIND: bareGround(tile, c, c.size),
  };
  if (H) sections.HGTS = Float32Array.from(H);
  return {
    bytes: pack(sections),
    stats: {
      region: c.region,
      buildings,
      guessed,
      tallest: Math.round(c.stats.tallest),
      roads: c.stats.roads,
      trees: trees.length / 6,
      walls: n,
      doors: door.length,
      triangles: tris,
    },
    views: views(roads.P, roads.I, walls, trees),
  };
}
/** the façades that parts exist for, by the number of their layer */
export const FACADES = NAMES.filter((q) => q in PARTS).map((q) => [L[q], q]);
