#!/usr/bin/env node
/* Draws stand-ins for the satellite picture of the test tiles: NOT real pictures. Forest, lawns, building sites, roofs, roads and
   shadows of the real map, in colours measured from the live site, at the real picture's 10 m per dot and softness.
     node tests/make_satellite.mjs     writes tests/real-tiles/14/<x>/<y>.ppm; turn them into .jpg (quality 88) for tests/photo_net.py */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeTile } from '../src/photo/vt.js';
import { CIRC, hash, tileLat, TILE_LAYERS } from '../src/photo/citygen.js';
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'real-tiles', '14'),
  SS = 5,
  n = 256 * SS;
const vn = (x, y, s) => {
  x /= s;
  y /= s;
  const i = Math.floor(x),
    j = Math.floor(y),
    u = x - i,
    v = y - j,
    f = (a, b) => hash(((a * 73856093) ^ (b * 19349663) ^ (s * 77)) | 0),
    U = u * u * (3 - 2 * u),
    V = v * v * (3 - 2 * v);
  return (f(i, j) * (1 - U) + f(i + 1, j) * U) * (1 - V) + (f(i, j + 1) * (1 - U) + f(i + 1, j + 1) * U) * V;
};
const WIDTH = {
  motorway: 13,
  trunk: 12,
  primary: 11,
  secondary: 9,
  tertiary: 8,
  minor: 6,
  service: 4,
  rail: 6,
};
const all = fs.readdirSync(DIR).flatMap((X) =>
  fs
    .readdirSync(path.join(DIR, X))
    .filter((v) => v.endsWith('.pbf'))
    .map((f) => [+X, +f.slice(0, -4)]),
);
const groups = [];
for (const t of all) {
  const near = groups.filter((g) => g.some((o) => Math.abs(o[0] - t[0]) + Math.abs(o[1] - t[1]) === 1));
  for (const g of near) groups.splice(groups.indexOf(g), 1);
  groups.push([t, ...near.flat()]);
}
for (const g of groups) {
  // tiles that touch are drawn as one picture, so they meet at their borders as real ones do
  const X0 = Math.min(...g.map((t) => t[0])),
    Y0 = Math.min(...g.map((t) => t[1])),
    W = (Math.max(...g.map((t) => t[0])) - X0 + 1) * n,
    H = (Math.max(...g.map((t) => t[1])) - Y0 + 1) * n,
    a = new Float32Array(W * H * 3),
    M = (CIRC * Math.cos((tileLat(Y0 + 0.5, 14) * Math.PI) / 180)) / 16384 / n /* metres per point */,
    wx = X0 * n,
    wy = Y0 * n;
  const set = (x, y, c, k = 1) => {
    if (x >= 0 && y >= 0 && x < W && y < H) {
      const o = (y * W + x) * 3;
      for (let q = 0; q < 3; q++) a[o + q] = a[o + q] * (1 - k) + c[q] * k;
    }
  };
  const tiles = g.map(([X, Y]) => ({
    t: decodeTile(fs.readFileSync(path.join(DIR, `${X}/${Y}.pbf`)), TILE_LAYERS),
    ox: (X - X0) * n,
    oy: (Y - Y0) * n,
  }));
  const each = (k, fn) => {
    for (const T of tiles) if (T.t[k]) for (const f of T.t[k].features) fn(f, T, T.t[k].extent);
  };
  /** fills a polygon, only inside its own tile unless it is moved (shadows) */
  const poly = (f, T, e, fn, dx = 0, dy = 0) => {
    const s = n / e;
    let y0 = 1e9,
      y1 = -1e9;
    for (const r of f.rings)
      for (let i = 1; i < r.length; i += 2) {
        y0 = Math.min(y0, r[i] * s);
        y1 = Math.max(y1, r[i] * s);
      }
    for (let y = Math.max(0, y0 | 0); y <= Math.min(n - 1, y1); y++) {
      const xs = [];
      for (const r of f.rings)
        for (let i = 0, p = r.length - 2; i < r.length; p = i, i += 2) {
          const ya = r[i + 1] * s,
            yb = r[p + 1] * s,
            c = y + 0.5;
          if (ya > c !== yb > c) xs.push(r[i] * s + ((c - ya) * (r[p] * s - r[i] * s)) / (yb - ya));
        }
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (let x = Math.max(0, Math.round(xs[i])); x < Math.min(n, xs[i + 1]); x++)
          fn(T.ox + x + dx, T.oy + y + dy);
    }
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // open land no map describes: forest, scrub, lawns, earthworks
      const u = wx + x,
        v = wy + y,
        big = vn(u, v, 210) * 0.6 + vn(u, v, 70) * 0.3 + vn(u, v, 17) * 0.1,
        fine = vn(u, v, 6) * 0.6 + vn(u, v, 3) * 0.4;
      let c =
        big > 0.52
          ? [28 + 26 * fine, 48 + 26 * fine, 24 + 20 * fine]
          : big > 0.44
            ? [92 + 30 * fine, 88 + 26 * fine, 56 + 18 * fine]
            : [86 + 30 * fine, 98 + 28 * fine, 66 + 24 * fine];
      const site = vn(u + 900, v, 160) * 0.7 + vn(u, v + 500, 45) * 0.3;
      if (site > 0.74)
        c =
          site > 0.8
            ? [222 + 30 * fine, 214 + 34 * fine, 190 + 30 * fine]
            : [206 + 34 * fine, 128 + 40 * fine, 72 + 40 * fine];
      set(x, y, c);
    }
  each('landcover', (f, T, e) => {
    if (f.type === 3)
      poly(f, T, e, (x, y) => {
        const q = vn(wx + x, wy + y, 5);
        set(
          x,
          y,
          f.props.class === 'wood'
            ? [27 + 24 * q, 46 + 26 * q, 23 + 18 * q]
            : [92 + 22 * q, 104 + 24 * q, 70 + 18 * q],
          0.9,
        );
      });
  });
  each('landuse', (f, T, e) => {
    if (f.type === 3 && f.props.class === 'residential')
      poly(f, T, e, (x, y) => {
        const q = vn(wx + x, wy + y, 7);
        set(x, y, q > 0.55 ? [98, 108, 78] : [150, 150, 140], 0.75);
      });
  });
  each('water', (f, T, e) => {
    if (f.type === 3) poly(f, T, e, (x, y) => set(x, y, [24, 44, 48]));
  });
  each('transportation', (f, T, e) => {
    if (f.type !== 2 || !WIDTH[f.props.class]) return;
    const s = n / e,
      r = Math.max(1, Math.round(WIDTH[f.props.class] / M / 2));
    for (const l of f.rings)
      for (let i = 0; i + 3 < l.length; i += 2) {
        const d = Math.max(1, Math.ceil(Math.hypot(l[i + 2] - l[i], l[i + 3] - l[i + 1]) * s));
        for (let q = 0; q <= d; q++) {
          const x = Math.round((l[i] + ((l[i + 2] - l[i]) * q) / d) * s),
            y = Math.round((l[i + 1] + ((l[i + 3] - l[i + 1]) * q) / d) * s);
          if (x >= 0 && y >= 0 && x < n && y < n)
            for (let j = -r; j <= r; j++)
              for (let k = -r; k <= r; k++) set(T.ox + x + k, T.oy + y + j, [122, 126, 122], 0.7);
        }
      }
  });
  each('building', (f, T, e) => {
    if (f.type !== 3) return;
    const h = +f.props.render_height || 5,
      d = Math.min(26, Math.round((h * 0.55) / M));
    for (let q = 1; q <= d; q++)
      poly(f, T, e, (x, y) => set(x, y, [38, 42, 44], 0.35), -q, Math.round(-q * 0.35));
  });
  each('building', (f, T, e) => {
    if (f.type !== 3) return;
    const r = hash(f.id | 0),
      c =
        r < 0.45 ? [152, 156, 157] : r < 0.62 ? [226, 232, 229] : r < 0.8 ? [120, 126, 122] : [176, 112, 84];
    poly(f, T, e, (x, y) => set(x, y, c));
  });
  const w = W / SS,
    h = H / SS,
    small = new Float32Array(w * h * 3),
    G = [0.06, 0.24, 0.4, 0.24, 0.06]; // the camera's blur is about as wide as a dot
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let q = 0; q < 3; q++)
        small[(((y / SS) | 0) * w + ((x / SS) | 0)) * 3 + q] += a[(y * W + x) * 3 + q] / SS / SS;
  for (const [X, Y] of g) {
    const o = Buffer.alloc(256 * 256 * 3),
      x0 = (X - X0) * 256,
      y0 = (Y - Y0) * 256;
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++)
        for (let q = 0; q < 3; q++) {
          let s = 0;
          for (let j = -2; j <= 2; j++)
            for (let k = -2; k <= 2; k++)
              s +=
                G[j + 2] *
                G[k + 2] *
                small[
                  (Math.min(h - 1, Math.max(0, y0 + y + j)) * w + Math.min(w - 1, Math.max(0, x0 + x + k))) *
                    3 +
                    q
                ];
          o[(y * 256 + x) * 3 + q] = Math.max(0, Math.min(255, s + 5 * (hash(y * 256 + x + q * 9) - 0.5)));
        }
    fs.writeFileSync(
      path.join(DIR, String(X), `${Y}.ppm`),
      Buffer.concat([Buffer.from('P6\n256 256\n255\n'), o]),
    );
  }
}
