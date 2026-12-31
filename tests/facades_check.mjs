#!/usr/bin/env node
/* Checks the close-up parts of buildings without a browser: that the files unpack and no wall has a hole, that the generator's lists
   (`slots`, `veil`, `props`) say where parts go, on real tiles, and that the surfaces are pictures of something.
   Prints one JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import * as C from '../src/photo/citygen.js';
import { PLINTH, squeeze, unpack } from '../src/photo/facades.js';
import { decodeTile } from '../src/photo/vt.js';

const A = new URL('../assets/photo/arch/', import.meta.url),
  say = (n, ok, d = '') => console.log(JSON.stringify([`parts: ${n}`, !!ok, d])),
  walls = Object.keys(C.L).filter((k) => C.BAY[C.L[k]] > 0),
  files = {};
await MeshoptDecoder.ready;

/** the corners of a level's triangles: [[x, y, z] × 3, normal of the first corner] */
function* triangles(f, l) {
  const d = new DataView(f.data.buffer),
    at = (i) => [0, 2, 4].map((o) => d.getInt16(i * f.stride + o, true) / 4096),
    n = (i) => [8, 9, 10].map((o) => d.getInt8(i * f.stride + o) / 127);
  for (let i = l.at; i < l.at + l.m + l.g; i += 3)
    yield [at(f.index[i]), at(f.index[i + 1]), at(f.index[i + 2]), n(f.index[i]), i >= l.at + l.m];
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  minus = (a, b) => a.map((v, i) => v - b[i]);

{
  const bad = [];
  let bytes = 0;
  for (const name of [...walls, 'entry', 'blank', 'roof']) {
    const b = fs.readFileSync(new URL(`${name}.bin`, A));
    bytes += b.length;
    const f = (files[name] = unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), MeshoptDecoder)),
      k = C.L[name];
    if (k !== undefined && (f.bw !== C.BAY[k] || f.sh !== C.STOREY[k] || f.cells.length !== 16))
      bad.push(name);
    if (f.index.some((i) => i * f.stride >= f.data.length)) bad.push(`${name}: index`);
    f.cells.forEach((c, i) => {
      if (c.boxes.length > 4 || (name !== 'blank' && name !== 'roof' && c.lod[1].m >= c.lod[0].m))
        bad.push(`${name} ${i}`);
    });
  }
  const rows = Object.values(files).reduce((a, f) => a + f.cells.length, 1);
  say('every file unpacks, in the size of its façade, and the rougher copies are lighter', !bad.length, bad);
  say('all cells fit in the table the shaders read, and all files in 3 MB', rows <= 256 && bytes < 3e6, {
    rows,
    bytes,
  });
  say(
    'the doors, plain walls and roof machines are the ones the streets ask for',
    Object.keys(C.PARTS).every(
      (n) =>
        files.blank.names.includes(n) && files.blank.names[files.blank.names.indexOf(n) + 1] === `${n}_gable`,
    ) &&
      walls.filter((n) => !['shop', 'metal'].includes(n)).every((n) => files.entry.names.includes(n)) &&
      files.roof.names[PLINTH] === 'plinth',
  );
}
{
  // only the side a face shows is drawn: it must be the side its normal is on
  const wrong = [];
  for (const [name, f] of Object.entries(files))
    f.cells.forEach((c, i) =>
      c.lod.forEach((l, k) => {
        for (const [p, q, r, n] of triangles(f, l)) {
          const x = cross(minus(q, p), minus(r, p)),
            size = Math.hypot(...x);
          if (size > 1e-7 && (x[0] * n[0] + x[1] * n[1] + x[2] * n[2]) / size < -0.2) {
            wrong.push(`${name} ${i} ${k}`);
            break;
          }
        }
      }),
    );
  say('no face is inside out', !wrong.length, wrong.slice(0, 5));
}
{
  // look straight at every cell, 64 × 64 looks: each one must meet a wall, a pane or the back of a room, right up to the edges
  const holes = [],
    N = 64;
  for (const name of [...walls, 'entry', 'blank']) {
    const f = files[name];
    f.cells.forEach((c, i) => {
      if (f.names && f.names[i].endsWith('_gable')) return;
      c.lod.forEach((l, k) => {
        const hit = new Uint8Array(N * N);
        for (const [p, q, r, n] of triangles(f, l)) {
          if (n[2] < 0.02) continue;
          const e = (u, v, x, y) => (v[0] - u[0]) * (y - u[1]) - (v[1] - u[1]) * (x - u[0]),
            cell = (v, size) => (v / size) * N - 0.5;
          for (
            let y = Math.max(0, Math.ceil(cell(Math.min(p[1], q[1], r[1]), f.sh)));
            y <= Math.min(N - 1, cell(Math.max(p[1], q[1], r[1]), f.sh));
            y++
          )
            for (
              let x = Math.max(0, Math.ceil(cell(Math.min(p[0], q[0], r[0]), f.bw)));
              x <= Math.min(N - 1, cell(Math.max(p[0], q[0], r[0]), f.bw));
              x++
            ) {
              const X = ((x + 0.5) / N) * f.bw,
                Y = ((y + 0.5) / N) * f.sh;
              if (e(p, q, X, Y) >= -1e-6 && e(q, r, X, Y) >= -1e-6 && e(r, p, X, Y) >= -1e-6)
                hit[y * N + x] = 1;
            }
        }
        const n = hit.reduce((a, v) => a + !v, 0);
        if (n) holes.push(`${name} ${i} level ${k}: ${n}`);
      });
    });
  }
  say('no wall has a hole, from edge to edge, near and far', !holes.length, holes.slice(0, 8));
}
{
  // what sticks out does so within reason, and nothing reaches far into the neighbour's bay
  const off = [];
  for (const name of [...walls, 'entry']) {
    const f = files[name];
    f.cells.forEach((c, i) => {
      let lo = 9,
        hi = -9,
        out = 0;
      for (const l of c.lod)
        for (const t of triangles(f, l))
          for (const p of t.slice(0, 3)) {
            lo = Math.min(lo, p[0]);
            hi = Math.max(hi, p[0]);
            out = Math.max(out, p[2]);
          }
      if (lo < -0.75 || hi > f.bw + 0.75 || out > 1.8) off.push([name, i, lo, hi - f.bw, out]);
    });
  }
  say('balconies, awnings and stairs keep to their own bay', !off.length, off.slice(0, 6));
}

const TILES = [
    [8425, 5406],
    [8424, 5406], // with shops
  ],
  tiles = TILES.map(([x, y]) =>
    decodeTile(fs.readFileSync(new URL(`real-tiles/14/${x}/${y}.pbf`, import.meta.url)), C.TILE_LAYERS),
  ),
  cities = TILES.map(([x, y], i) => C.buildCity(tiles[i], { z: 14, x, y })),
  S = C.SLOT;
{
  // every slot points at its own four corners of the flat wall, and the foot of that wall knows how to make way for it
  const bad = {},
    miss = (k) => (bad[k] = (bad[k] || 0) + 1);
  let n = 0,
    area = 0;
  for (const c of cities)
    for (let o = 0; o < c.slots.length; o += S) {
      const s = c.slots.subarray(o, o + S),
        k = c.chunks[s[14]],
        rx = s[2] - s[0],
        rz = s[3] - s[1],
        len = Math.hypot(rx, rz),
        rows = s[7],
        high = s[8];
      n++;
      area += len * rows * high;
      if (Math.abs(rx / len - s[5]) > 0.01 || Math.abs(rz / len + s[4]) > 0.01) miss('left and right');
      let feet = 0;
      for (let v = s[15]; v < s[15] + s[16]; v++) {
        const y = k.p[v * 3 + 1],
          w = k.u[v * 2 + 1],
          x = k.p[v * 3],
          z = k.p[v * 3 + 2],
          along = ((x - s[0]) * rx + (z - s[1]) * rz) / (len * len),
          away = Math.abs((x - s[0]) * s[4] + (z - s[1]) * s[5]);
        if (along < -0.01 || along > 1.01 || away > 0.05) miss('place');
        if (k.t[v * 4 + 3] !== 255) miss('flag');
        if (w < 0) {
          feet++;
          const row = w > -1 ? 0 : Math.floor(-w),
            h = w > -1 ? -w * 1000 : (-w - row) * 10;
          if (Math.abs(h - high) > 0.004 || row !== s[21] || Math.abs(y - s[20]) > 0.01) miss('foot');
        } else if (Math.abs(y - (s[20] + rows * high)) > 0.02) miss('top');
      }
      if (feet !== 2) miss('two feet');
      if (s[6] && (len / s[6] < C.BAY[s[9]] * 0.5 || len / s[6] > C.BAY[s[9]] * 1.9)) miss('bay');
      if (s[6] && (high < C.STOREY[s[9]] * 0.45 || high > C.STOREY[s[9]] * 1.9)) miss('storey');
    }
  say(
    'the walls of two real tiles know what goes where, and make way for exactly that',
    n > 15000 && !Object.keys(bad).length,
    { n, m2: Math.round(area), ...bad },
  );
}
{
  let doors = 0,
    up = 0,
    shut = 0,
    far = 0;
  for (const c of cities)
    for (let o = 0; o < c.slots.length; o += S) {
      const d = c.slots[o + 19];
      if (d < 0) continue;
      doors++;
      if (c.slots[o + 20] > 0.5 || c.slots[o + 21]) up++;
      if (c.veil[c.slots[o + 22] + d]) shut++;
      if (d >= c.slots[o + 6]) far++;
    }
  say(
    'front doors are at the ground and do not open against a neighbour',
    doors > 1000 && !up && !shut && !far,
    {
      doors,
      up,
      shut,
      far,
    },
  );
}
{
  // rooms you can look into end before the next wall of the same house. Measured here from wall to wall, not from the outline
  let n = 0,
    shallow = 0,
    through = 0,
    odd = 0;
  for (const c of cities) {
    const s = c.slots,
      near = new Map(),
      put = (k, o) => (near.get(k) || near.set(k, new Set()).get(k)).add(o);
    for (let o = 0; o < s.length; o += S) {
      const m = Math.ceil(Math.hypot(s[o + 2] - s[o], s[o + 3] - s[o + 1]) / 3) + 1;
      for (let i = 0; i <= m; i++)
        put(
          `${Math.floor((s[o] + ((s[o + 2] - s[o]) * i) / m) / 6)},${Math.floor((s[o + 1] + ((s[o + 3] - s[o + 1]) * i) / m) / 6)}`,
          o,
        );
    }
    for (let o = 0; o < s.length; o += S)
      for (let b = 0; b < s[o + 6]; b++) {
        const free = c.rooms[s[o + 22] + b] / 20,
          front = !s[o + 21] && (s[o + 10] || s[o + 19] === b);
        if (!front) {
          if (s[o + 9] !== C.L.balcony && free < 12.75) odd++;
          continue;
        }
        n++;
        if (free < 4.2) shallow++;
        const t = (b + 0.5) / s[o + 6],
          x = s[o] + (s[o + 2] - s[o]) * t,
          z = s[o + 1] + (s[o + 3] - s[o + 1]) * t,
          seen = new Set();
        for (let d = 0; d < 6; d += 1.5)
          for (const [i, j] of [
            [0, 0],
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ])
            // prettier-ignore
            for (const q of near.get(`${Math.floor((x - s[o + 4] * d) / 6) + i},${Math.floor((z - s[o + 5] * d) / 6) + j}`) || [])
              if (q !== o && s[q + 11] === s[o + 11]) seen.add(q);
        for (const q of seen) {
          const ax = s[q] - x,
            az = s[q + 1] - z,
            ex = s[q + 2] - s[q],
            ez = s[q + 3] - s[q + 1],
            k = s[o + 5] * ex - s[o + 4] * ez;
          if (s[q + 4] * s[o + 4] + s[q + 5] * s[o + 5] > 0) continue; // that wall is not at the back
          const far = (ax * ez - az * ex) / k,
            v = (s[o + 4] * az - s[o + 5] * ax) / k;
          if (far > 0.05 && far < 4.2 && v > 0 && v < 1 && far < free - 0.06) through++;
        }
      }
  }
  // … and what the page makes of it: every depth fits, and never spoils the number of the bay it is packed with
  let long = 0;
  for (let room = 4; room < 256; room++)
    for (const deep of [0, 0.14, 1.55, 3.6, 4.2]) {
      const q = squeeze(room, deep),
        sent = Math.fround(4000 + 0.99 * q);
      if (
        Math.floor(sent) !== 4000 ||
        deep * (1 - q) > Math.max(room * 0.05, deep * 0.021) + 1e-6 ||
        (room === 255 && q)
      )
        long++;
    }
  say(
    'shops and halls end before the back wall of a shallow house',
    n > 1000 && shallow > 50 && !through && !odd && !long,
    {
      long,
      n,
      shallow,
      through,
      odd,
    },
  );
}
{
  // walls look out of their house, also into its courtyards: right behind one there is a building of the map, if there is one before it
  let wrong = 0,
    n = 0;
  tiles.forEach((tile, k) => {
    const s = cities[k].slots,
      M = cities[k].size,
      { features, extent = 4096 } = tile.building,
      bins = new Map(),
      each = (b, f) => {
        for (let i = Math.floor(b[0] / 30); i <= Math.floor(b[2] / 30); i++)
          for (let j = Math.floor(b[1] / 30); j <= Math.floor(b[3] / 30); j++) f(`${i},${j}`);
      };
    for (const f of features) {
      const rings = f.rings.map((r) => r.map((v) => (v / extent - 0.5) * M)),
        xs = rings.flatMap((r) => r.filter((_, i) => !(i & 1))),
        zs = rings.flatMap((r) => r.filter((_, i) => i & 1));
      each([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], (q) =>
        (bins.get(q) || bins.set(q, []).get(q)).push(rings),
      );
    }
    const built = (x, z) =>
      (bins.get(`${Math.floor(x / 30)},${Math.floor(z / 30)}`) || []).some((rings) => {
        let odd = false;
        for (const r of rings)
          for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
            if (
              r[i + 1] > z !== r[j + 1] > z &&
              x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]
            )
              odd = !odd;
        return odd;
      });
    for (let o = 0; o < s.length; o += S) {
      const x = (s[o] + s[o + 2]) / 2,
        z = (s[o + 1] + s[o + 3]) / 2;
      if (
        Math.max(Math.abs(x), Math.abs(z)) > M / 2 - 2 ||
        Math.hypot(s[o + 2] - s[o], s[o + 3] - s[o + 1]) < 1
      )
        continue;
      n++;
      if (built(x + s[o + 4] * 0.3, z + s[o + 5] * 0.3) && !built(x - s[o + 4] * 0.3, z - s[o + 5] * 0.3))
        wrong++;
    }
  });
  say('every wall looks out of its house, also around courtyards', n > 10000 && wrong <= n / 1000, {
    n,
    wrong,
  });
}
{
  // two buildings of the map in the same place must not both show their wall there
  let twice = 0,
    n = 0;
  const some = [];
  for (const c of cities) {
    const s = c.slots,
      near = new Map(),
      spot = (o, t) => [s[o] + (s[o + 2] - s[o]) * t, s[o + 1] + (s[o + 3] - s[o + 1]) * t],
      key = (x, z, i = 0, j = 0) => `${Math.floor(x / 5) + i},${Math.floor(z / 5) + j}`,
      hidden = (o, t) =>
        c.veil[s[o + 22] + Math.min(Math.max(1, s[o + 6]) - 1, Math.floor(t * s[o + 6]))] >= s[o + 7];
    for (let o = 0; o < s.length; o += S) {
      const m = Math.ceil(Math.hypot(s[o + 2] - s[o], s[o + 3] - s[o + 1]) / 4) + 1;
      for (let i = 0; i <= m; i++) {
        const k = key(...spot(o, i / m));
        (near.get(k) || near.set(k, new Set()).get(k)).add(o);
      }
    }
    for (let o = 0; o < s.length; o += S)
      for (let b = 0; b < s[o + 6]; b++) {
        n++;
        const t = (b + 0.5) / s[o + 6],
          [x, z] = spot(o, t),
          seen = new Set();
        if (hidden(o, t)) continue;
        for (let i = -1; i < 2; i++)
          for (let j = -1; j < 2; j++)
            for (const q of near.get(key(x, z, i, j)) || []) if (q !== o) seen.add(q);
        for (const q of seen) {
          const X = x - s[q],
            Z = z - s[q + 1],
            dx = s[q + 2] - s[q],
            dz = s[q + 3] - s[q + 1],
            u = (X * dx + Z * dz) / (dx * dx + dz * dz),
            top = (w) => s[w + 20] + s[w + 7] * s[w + 8];
          if (
            s[q + 4] * s[o + 4] + s[q + 5] * s[o + 5] < 0.98 ||
            Math.abs(X * s[q + 4] + Z * s[q + 5]) > 0.15
          )
            continue;
          if (
            u < 0.03 ||
            u > 0.97 ||
            hidden(q, u) ||
            Math.min(top(o), top(q)) - Math.max(s[o + 20], s[q + 20]) < 1
          )
            continue;
          twice++;
          if (some.length < 4) some.push([o, q]);
        }
      }
  }
  say('no two walls show in the same place', n > 50000 && twice <= n / 10000, { n, twice, some });
}
{
  // machines stand on a roof: inside the outline of a building, at its height, with room around them
  const tall = [];
  let n = 0,
    air = 0;
  for (const c of cities) {
    const roof = new Map(), // per 4 m square: triangles that face up
      key = (x, z) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
    for (const k of c.chunks)
      for (let i = 0; i < k.i.length; i += 3) {
        const v = [k.i[i], k.i[i + 1], k.i[i + 2]];
        if (k.n[v[0] * 4 + 1] < 30) continue;
        const p = v.map((q) => [k.p[q * 3], k.p[q * 3 + 1], k.p[q * 3 + 2]]),
          at = (q, f) => Math.floor(f(...p.map((r) => r[q])) / 4);
        for (let x = at(0, Math.min); x <= at(0, Math.max); x++)
          for (let z = at(2, Math.min); z <= at(2, Math.max); z++)
            (roof.get(`${x},${z}`) || roof.set(`${x},${z}`, []).get(`${x},${z}`)).push(p);
      }
    const height = (x, z) => {
      let top = -1;
      for (const p of roof.get(key(x, z)) || []) {
        const [a, b, q] = p,
          d = (b[2] - q[2]) * (a[0] - q[0]) + (q[0] - b[0]) * (a[2] - q[2]),
          u = ((b[2] - q[2]) * (x - q[0]) + (q[0] - b[0]) * (z - q[2])) / d,
          w = ((q[2] - a[2]) * (x - q[0]) + (a[0] - q[0]) * (z - q[2])) / d;
        if (u >= -0.001 && w >= -0.001 && u + w <= 1.001)
          top = Math.max(top, u * a[1] + w * b[1] + (1 - u - w) * q[1]);
      }
      return top;
    };
    for (let o = 0; o < c.props.length; o += C.PROP) {
      const [x, y, z, , kind] = c.props.subarray(o, o + 5);
      n++;
      const h = height(x, z);
      if (h < 0) air++;
      else if (kind !== 8 && Math.abs(h - y) > 0.3) tall.push([kind, +(h - y).toFixed(2)]);
      if (!(kind >= 0 && kind < PLINTH)) air++;
    }
  }
  say('what stands on roofs stands on a roof', n > 2000 && air === 0 && tall.length < n * 0.01, {
    n,
    air,
    tall: tall.length,
    some: tall.slice(0, 4),
  });
}
{
  // a map that came out black or grey once: every one of them must hold something, and none may be cut off
  const dull = [];
  for (const n of [1024, 512])
    for (let i = 0; i <= 16; i++) {
      const wear = i === 16,
        id = String(i).padStart(2, '0'),
        stack = async (f) => {
          const { data, info } = await sharp(new URL(`${n}/${f}.webp`, A).pathname)
              .greyscale()
              .raw()
              .toBuffer({ resolveWithObject: true }),
            q = data.length / 4;
          if (info.width !== n / 2 || info.height !== n * 2)
            dull.push(`${n} ${f}: ${info.width} × ${info.height}`);
          return [0, 1, 2, 3].map((k) => {
            const d = data.subarray(k * q, k * q + q),
              m = d.reduce((a, v) => a + v, 0) / q;
            return [m, Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / q)];
          });
        };
      const s = await stack(wear ? 'wear' : `pbr_b_${id}`);
      if (wear) {
        if (s.some(([, sd]) => sd < 4)) dull.push(`${n} wear ${s.map((q) => q[1].toFixed(1))}`);
        continue;
      }
      // paint and steel are smooth: there the roughness must differ from spot to spot
      if (Math.abs(s[0][0] - 128) > 6 || Math.abs(s[1][0] - 128) > 6 || s[0][1] + s[1][1] + s[2][1] < 2)
        dull.push(`${n} bumps ${id}`);
      if (s[2][0] < 25) dull.push(`${n} roughness ${id}`);
      const { channels } = await sharp(new URL(`${n}/pbr_a_${id}.webp`, A).pathname).stats();
      if (channels.length !== 4 || channels[0].stdev < 1 || channels[3].mean < 128)
        dull.push(`${n} colours ${id}`);
    }
  say('the sixteen surfaces and the wear on them are pictures of something', !dull.length, dull);
}
