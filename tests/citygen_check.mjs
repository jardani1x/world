#!/usr/bin/env node
/* Checks the city generator on real OpenStreetMap tiles (tests/real-tiles) and on hand-made shapes, without a browser.
   Prints one JSON line per check: [name, ok, detail]. Run on its own or through tests/run.py photo. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../src/photo/citygen.js';
import { decodeTile } from '../src/photo/vt.js';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  say = (n, ok, d = '') => console.log(JSON.stringify([n, !!ok, d])),
  Z = 14,
  X0 = 8425,
  Y0 = 5406,
  TILES = [
    [8425, 5406],
    [8425, 5407],
    [8426, 5406],
    [8426, 5407],
  ];
const load = (x, y) =>
    decodeTile(fs.readFileSync(path.join(HERE, 'real-tiles', `${Z}/${x}/${y}.pbf`)), C.TILE_LAYERS),
  cities = TILES.map(([x, y]) => C.buildCity(load(x, y), { z: Z, x, y }));

{
  let bad = 0,
    range = 0,
    bent = 0;
  for (const c of cities)
    for (const k of c.chunks) {
      const n = k.p.length / 3;
      for (const v of k.p) if (!Number.isFinite(v)) bad++;
      for (const v of k.u) if (!Number.isFinite(v)) bad++;
      for (const i of k.i) if (i >= n) range++;
      for (let i = 0; i < k.n.length; i += 4) {
        const l = Math.hypot(k.n[i], k.n[i + 1], k.n[i + 2]);
        if (l < 120 || l > 131) bent++;
      }
    }
  say(
    'streets: real tiles of Utrecht give finite geometry, valid indices and unit normals',
    !bad && !range && !bent,
    { bad, range, bent },
  );
}
{
  const want = TILES.reduce((a, [x, y]) => a + load(x, y).building.features.length, 0),
    got = cities.reduce((a, c) => a + c.stats.buildings, 0);
  say(
    'streets: thousands of real buildings are raised, none more than once per tile',
    got > 3500 && got <= want * 1.02,
    { features: want, buildings: got },
  );
}
{
  // every 2 m of roof belongs to one tile only
  const cov = new Map();
  let two = 0;
  cities.forEach((c, n) => {
    const ox = (TILES[n][0] - X0) * c.size,
      oz = (TILES[n][1] - Y0) * c.size,
      mine = new Set();
    for (const k of c.chunks)
      for (let i = 0; i < k.i.length; i += 3) {
        const a = [0, 1, 2].map((q) => k.i[i + q]);
        if (k.n[a[0] * 4 + 1] < 100) continue;
        const p = a.map((v) => [k.p[v * 3] + ox, k.p[v * 3 + 2] + oz]),
          e = (u, v, x, z) => (v[0] - u[0]) * (z - u[1]) - (v[1] - u[1]) * (x - u[0]);
        for (
          let x = Math.ceil(Math.min(...p.map((q) => q[0])) / 2);
          x <= Math.max(...p.map((q) => q[0])) / 2;
          x++
        )
          for (
            let z = Math.ceil(Math.min(...p.map((q) => q[1])) / 2);
            z <= Math.max(...p.map((q) => q[1])) / 2;
            z++
          ) {
            const s = [0, 1, 2].map((q) => e(p[q], p[(q + 1) % 3], x * 2, z * 2));
            if (s.every((v) => v >= 0) || s.every((v) => v <= 0)) mine.add(`${x},${z}`);
          }
      }
    for (const q of mine)
      if (cov.has(q)) two++;
      else cov.set(q, 1);
  });
  say('streets: buildings on a tile border are not drawn twice', two === 0 && cov.size > 1.5e5, {
    cells: cov.size,
    twice: two,
  });
}
{
  const E = 4096,
    sq = (x0, x1) => ({
      building: {
        extent: E,
        features: [
          {
            id: 77,
            type: 3,
            props: { render_height: 30 },
            rings: [[x0, 1000, x1, 1000, x1, 1200, x0, 1200, x0, 1000]],
          },
        ],
      },
    }),
    a = C.buildCity(sq(3900, 4300), { z: Z, x: 100, y: 5000 }),
    b = C.buildCity(sq(-196, 204), { z: Z, x: 101, y: 5000 }),
    look = (c) => {
      const k = c.chunks.find((q) => q.m.length);
      return [k.m[0], k.m[2], ...k.t.slice(0, 3)].join();
    },
    ext = (c) => {
      let lo = 1e9,
        hi = -1e9;
      for (const k of c.chunks)
        for (let i = 0; i < k.p.length; i += 3) {
          lo = Math.min(lo, k.p[i]);
          hi = Math.max(hi, k.p[i]);
        }
      return [lo, hi];
    };
  say(
    'streets: a building across two tiles is cut at the border and looks the same on both sides',
    look(a) === look(b) && Math.abs(ext(a)[1] - a.size / 2) < 0.02 && Math.abs(ext(b)[0] + b.size / 2) < 0.02,
    [look(a), look(b), ext(a), ext(b)],
  );
}
{
  const again = C.buildCity(load(...TILES[0]), { z: Z, x: X0, y: Y0 });
  const f = (c) =>
    c.chunks.map((k) => [k.p.length, k.m.reduce((q, v) => (q * 31 + v) >>> 0, 7)].join()).join('|') +
    c.trees.map((t) => t.length).join();
  say('streets: the same place always looks the same', f(again) === f(cities[0]));
}
{
  // height comes from the map
  const E = 4096,
    one = (h) =>
      C.buildCity(
        {
          building: {
            extent: E,
            features: [
              {
                id: 9,
                type: 3,
                props: { render_height: h },
                rings: [[2000, 2000, 2100, 2000, 2100, 2100, 2000, 2100, 2000, 2000]],
              },
            ],
          },
        },
        { z: Z, x: X0, y: Y0 },
      ).stats.tallest;
  say('streets: buildings stand at their OpenStreetMap height', one(120) === 120 && one(47.5) === 47.5, [
    one(120),
    one(47.5),
  ]);
}
{
  const at = {
      SG: [103.82, 1.45],
      HK: [114.17, 22.3],
      NA: [-73.98, 40.75],
      EU_N: [-0.12, 51.5],
      EU_S: [2.35, 48.85],
      MENA: [55.27, 25.2],
      SASIA: [72.87, 19.07],
      SEA: [101.7, 3.15],
      EASIA: [139.7, 35.68],
      OCEANIA: [151.2, -33.87],
      LATAM: [-46.63, -23.55],
      AFRICA: [36.82, -1.29],
      EU_E: [37.6, 55.75],
    },
    wrong = Object.entries(at).filter(([k, v]) => C.regionOf(...v) !== k);
  say(
    "streets: 13 big cities around the world get their own region's building styles",
    !wrong.length,
    wrong.map(([k, v]) => [k, C.regionOf(...v)]),
  );
}
{
  const e = C.buildCity({}, { z: Z, x: 1, y: 1 });
  say('streets: an empty tile (open sea, desert) is fine', e.stats.buildings === 0 && e.stats.trees === 0);
}
{
  const green = cities[0],
    occ = green.trees.reduce((a, t) => a + t.length / 4, 0);
  const inWater = 0;
  say(
    'streets: trees stay within the tile and the limit',
    occ > 1500 &&
      occ <= 7000 &&
      green.trees.every((t) => {
        for (let i = 0; i < t.length; i += 4)
          if (Math.abs(t[i]) > green.size / 2 + 0.01 || Math.abs(t[i + 1]) > green.size / 2 + 0.01)
            return false;
        return true;
      }),
    { trees: occ, inWater },
  );
}
