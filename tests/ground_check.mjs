#!/usr/bin/env node
/* Checks the sharp ground (src/photo/groundmap.js) without a browser: node tests/ground_check.mjs <folder with x_y.raw pictures>
   (tests/run.py photo makes that folder: 256 x 256 RGB bytes per tile, from tests/real-tiles). One JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../src/photo/citygen.js';
import * as M from '../src/photo/groundmap.js';
import { decodeTile } from '../src/photo/vt.js';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  RAW = process.argv[2],
  say = (n, ok, d = '') => console.log(JSON.stringify([n, !!ok, d])),
  n = 256,
  N = n * n,
  lum = (a, i) => (a[i] + a[i + 1] + a[i + 2]) / 3;
const rgba = (f) => {
  const d = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    const c = f(i % n, (i / n) | 0);
    d[i * 4] = c[0];
    d[i * 4 + 1] = c[1];
    d[i * 4 + 2] = c[2];
    d[i * 4 + 3] = 255;
  }
  return d;
};
const grid = (m, f = () => 0) => {
  const a = new Uint8Array(m * m);
  for (let i = 0; i < a.length; i++) a[i] = f((((i % m) + 0.5) / m) * n, ((((i / m) | 0) + 0.5) / m) * n);
  return { n: m, a };
};
const picture = (x, y) => {
    const b = fs.readFileSync(path.join(RAW, `${x}_${y}.raw`));
    return rgba((i, j) => [b[(j * n + i) * 3], b[(j * n + i) * 3 + 1], b[(j * n + i) * 3 + 2]]);
  },
  tile = (x, y) => decodeTile(fs.readFileSync(path.join(HERE, `real-tiles/14/${x}/${y}.pbf`)), C.TILE_LAYERS);
const make = (x, y, o = {}) =>
  C.buildCity(
    tile(x, y),
    { z: 14, x, y },
    { maxTrees: 7500, image: { n, data: picture(x, y) }, groundMap: M.groundMap, ...o },
  );

{
  // colours measured on the live site near Yio Chu Kang and Ang Mo Kio, 25 December 2026
  const K = ['canopy', 'grass', 'soil', 'paved'],
    want = [
      ['forest', [23, 48, 24], 'canopy'],
      ['forest edge', [48, 62, 45], 'canopy'],
      ['lawn', [82, 92, 62], 'grass'],
      ['orange building site', [230, 122, 67], 'soil'],
      ['earth', [199, 157, 120], 'soil'],
      ['earth 2', [215, 168, 105], 'soil'],
      ['roadside', [178, 179, 181], 'paved'],
      ['pale yard', [233, 227, 203], 'paved'],
      ['grey yard', [168, 170, 171], 'paved'],
      ['pond', [24, 44, 48], 'paved'],
    ];
  const got = want.map(([w, c, k]) => {
    const q = M.kindOf(...c, 1);
    return [
      w,
      k,
      K[q.indexOf(Math.max(...q))],
      +Math.max(...q).toFixed(2),
      Math.abs(q.reduce((a, v) => a + v, 0) - 1) < 1e-6,
    ];
  });
  say(
    'ground: colours measured on the live map are told apart: forest, lawn, bare earth, paving, ponds',
    got.every((g) => g[1] === g[2] && g[4]),
    got.filter((g) => g[1] !== g[2]),
  );
}
{
  // a white roof on a lawn, blurred as the satellite blurs it
  let m = Float32Array.from({ length: N }, (_, i) =>
    Math.max(Math.abs((i % n) - 128), Math.abs(((i / n) | 0) - 128)) <= 6 ? 1 : 0,
  );
  for (let k = 0; k < 3; k++)
    for (const st of [1, n]) m = m.map((v, i) => (v * 2 + (m[i - st] || 0) + (m[i + st] || 0)) / 4);
  const roof = (x, y) => m[y * n + x],
    px = rgba((x, y) => {
      const t = roof(x, y);
      return [90 + 140 * t, 104 + 126 * t, 68 + 162 * t];
    }),
    occ = grid(1100, (x, y) => (Math.max(Math.abs(x - 128.5), Math.abs(y - 128.5)) < 6.5 ? 1 : 0)),
    g = M.groundMap(px, n, { occ, hint: grid(512), town: grid(48, () => 1) });
  let before = 0,
    after = 0;
  for (let y = 116; y < 142; y++)
    for (let x = 116; x < 142; x++) {
      if (Math.max(Math.abs(x - 128), Math.abs(y - 128)) < 7) continue;
      before = Math.max(before, lum(px, (y * n + x) * 4));
      after = Math.max(after, lum(g.col, (y * n + x) * 4));
    }
  say(
    "ground: less than a quarter of a roof's smear is left on the lawn beside it",
    before - 87 > 40 && after - 87 < (before - 87) / 4,
    { lawn: 87, before: Math.round(before), after: Math.round(after) },
  );
}
{
  // a forest border smeared over five dots
  const px = rgba((x) => {
      const t = Math.max(0, Math.min(1, (x - 125.5) / 5));
      return [28 + 70 * t, 50 + 58 * t, 26 + 48 * t];
    }),
    g = M.groundMap(px, n, { occ: grid(1100), hint: grid(512), town: grid(48) }),
    width = (a) => {
      let k = 0;
      for (let x = 100; x < 160; x++) {
        const v = lum(a, (128 * n + x) * 4);
        if (v > 40 && v < 88) k++;
      }
      return k;
    };
  say(
    'ground: a forest border smeared over five dots shrinks to two at most',
    width(px) >= 5 && width(g.col) <= 2,
    [width(px), width(g.col)],
  );
}
{
  const a = make(8425, 5406).gmap,
    b = make(8426, 5406).gmap;
  let raw = 0,
    d = 0;
  const pa = picture(8425, 5406),
    pb = picture(8426, 5406);
  for (let y = 0; y < n; y++) {
    raw += Math.abs(lum(pa, (y * n + 255) * 4) - lum(pb, y * n * 4));
    d += Math.abs(lum(a.col, (y * n + 255) * 4) - lum(b.col, y * n * 4));
  }
  say('ground: neighbouring tiles still meet at their border', d < raw * 1.15 + 64, [
    +(raw / n).toFixed(1),
    +(d / n).toFixed(1),
  ]);
}
{
  const c = make(8426, 5406),
    k = (x, z, t) =>
      c.gmap.kind[(Math.floor((z / c.size + 0.5) * n) * n + Math.floor((x / c.size + 0.5) * n)) * 4 + t] /
      255;
  let deep = 0,
    wrong = 0,
    earth = 0,
    all = 0;
  for (const t of c.trees)
    for (let i = 0; i < t.length; i += 4) {
      all++;
      if (t[i + 3] >= 4) {
        deep++;
        if (k(t[i], t[i + 1], 0) < 0.4) wrong++;
      } else if (k(t[i], t[i + 1], 2) > 0.9) earth++;
    }
  say(
    'ground: forest that only the satellite shows gets trees; building sites stay clear',
    deep > 1000 && wrong < deep * 0.12 && earth < all * 0.02 && all <= 7500,
    { all, deep, wrong, earth },
  );
  const old = make(8426, 5406, { image: null }),
    same = make(8426, 5406);
  say(
    'ground: without a satellite picture the mapped parks are filled as before, and the same tile always comes out the same',
    old.gmap === null &&
      old.ground.split > c.ground.split &&
      old.stats.buildings === c.stats.buildings &&
      Buffer.compare(Buffer.from(same.gmap.col), Buffer.from(c.gmap.col)) === 0,
    [old.ground.split, c.ground.split],
  );
  const s = c.gmap,
    bufs = C.buffersOf(c);
  say(
    'ground: its pictures are complete and handed over without copying',
    s.col.length === N * 4 &&
      s.kind.length === N * 4 &&
      s.pal.length === s.m * s.m * 16 &&
      [s.col, s.kind, s.pal].every((v) => bufs.includes(v.buffer)),
  );
}
{
  const q = M.reliefNoise(256),
    m = [0, 1, 2, 3].map((k) => {
      let a = 0;
      for (let i = k; i < q.length; i += 4) a += q[i];
      return a / 65536;
    });
  let jump = 0,
    step = 0;
  for (let y = 0; y < n; y++) {
    jump += Math.abs(q[(y * n + 255) * 4] - q[y * n * 4]);
    step += Math.abs(q[(y * n + 127) * 4] - q[(y * n + 128) * 4]);
  }
  say(
    'ground: the relief pattern repeats without a visible join',
    m.every((v) => v > 112 && v < 143) && jump < step * 2.2 + 64,
    { m: m.map(Math.round), jump, step },
  );
}
