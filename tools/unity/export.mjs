#!/usr/bin/env node
/* Makes a city for the Unity project (unity/) from OpenStreetMap: real outlines, heights, roads, water and woods. What façades and
   single trees look like is made up, in the style of the region.

     node tools/unity/export.mjs --name lisbon --at 38.7139,-9.1394 --km 4        a square, 4 km from its middle to each side
     node tools/unity/export.mjs --name utrecht --tiles tests/real-tiles          from map tiles on this computer

   --hills off    keep the ground level (on: also show the smallest bumps)      --out DIR    somewhere else than unity/Assets/StreamingAssets/Cities
   Needs no install. Map tiles come from OpenFreeMap, heights from the Terrain Tiles on AWS. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { CIRC, tileLat, tileLon } from '../../src/photo/citygen.js';
import { cityFile, GRID } from './city.mjs';
import { readPng } from './png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  Z = 14,
  SOURCE = 'https://tiles.openfreemap.org/planet',
  HEIGHTS = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium',
  MOST = 900; // tiles of one city
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** null: there is no such tile */
async function get(url, tries = 4) {
  for (let i = 0; ; i++) {
    let why;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30e3) });
      if (r.status === 404 || r.status === 204) return null;
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      why = `HTTP ${r.status}`;
      if (r.status < 500 && r.status !== 429) i = tries;
    } catch (e) {
      why = (e.cause && e.cause.message) || e.message;
    }
    if (i + 1 >= tries) throw new Error(`${url}: ${why}`);
    await wait(1000 * 2 ** i);
  }
}
/** all of `list`, `lanes` at a time */
async function each(list, lanes, job) {
  const todo = [...list.entries()];
  await Promise.all(
    Array.from({ length: Math.min(lanes, todo.length) }, async () => {
      for (let q; (q = todo.shift());) await job(q[1], q[0]);
    }),
  );
}

/** heights above the sea on one grid over the whole city. Points on the edge of two tiles are read once, so their ground joins */
async function relief(tiles) {
  const xs = tiles.map((t) => t.x),
    ys = tiles.map((t) => t.y),
    x0 = Math.min(...xs),
    y0 = Math.min(...ys),
    W = Math.max(...xs) - x0 + 1,
    D = Math.max(...ys) - y0 + 1,
    w = W * GRID + 1,
    d = D * GRID + 1,
    pics = new Map(),
    want = [];
  for (let y = y0 - 1; y <= y0 + D; y++) for (let x = x0 - 1; x <= x0 + W; x++) want.push([x, y]);
  await each(want, 8, async ([x, y]) => {
    const b = await get(`${HEIGHTS}/${Z}/${x}/${y}.png`);
    if (b) pics.set(`${x},${y}`, readPng(b));
  });
  const dot = (px, py) => {
    const p = pics.get(`${Math.floor(px / 256)},${Math.floor(py / 256)}`);
    if (!p) return 0;
    const o = ((((py % 256) + 256) % 256) * p.width + (((px % 256) + 256) % 256)) * p.channels;
    return p.data[o] * 256 + p.data[o + 1] + p.data[o + 2] / 256 - 32768;
  };
  const all = new Float32Array(w * d); // the first row is the northern edge
  const r = Math.ceil(256 / GRID); // each height is the mean of the dots around it: single houses and trees in the data do not count
  for (let j = 0; j < d; j++)
    for (let i = 0; i < w; i++) {
      const px = x0 * 256 + (i * 256) / GRID,
        py = y0 * 256 + (j * 256) / GRID;
      let s = 0,
        n = 0;
      for (let v = -r; v < r; v++)
        for (let u = -r; u < r; u++) {
          const k = (r + 0.5 - Math.abs(u + 0.5)) * (r + 0.5 - Math.abs(v + 0.5));
          s += k * dot(Math.floor(px) + u, Math.floor(py) + v);
          n += k;
        }
      all[j * w + i] = s / n;
    }
  const sorted = all.slice().sort(),
    lo = sorted[0],
    hi = sorted[sorted.length - 1];
  return {
    lo,
    hi,
    most: sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.05)], // without dikes and pits
    /** of one tile, above the lowest point of the city, south-west corner first */
    of(t) {
      const o = new Float32Array((GRID + 1) ** 2);
      for (let j = 0; j <= GRID; j++)
        for (let i = 0; i <= GRID; i++)
          o[j * (GRID + 1) + i] = all[((t.y - y0) * GRID + GRID - j) * w + (t.x - x0) * GRID + i] - lo;
      return o;
    },
  };
}

function args(list) {
  const o = {};
  for (let i = 0; i < list.length; i += 2) {
    const k = /^--(name|at|km|tiles|hills|out)$/.exec(list[i]);
    if (!k || list[i + 1] === undefined)
      throw new Error(
        `I do not understand “${list[i]}”. The first lines of tools/unity/export.mjs say what to type.`,
      );
    o[k[1]] = list[i + 1];
  }
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(o.name || ''))
    throw new Error('--name: small letters, numbers and dashes, like new-york');
  if (!o.at === !o.tiles) throw new Error('either --at LATITUDE,LONGITUDE or --tiles DIRECTORY');
  return o;
}

/** the tiles of a square around a place */
export function around(at, km) {
  const [lat, lon] = at.split(',').map(Number),
    n = 2 ** Z;
  if (!(Math.abs(lat) < 85 && Math.abs(lon) <= 180)) throw new Error('--at: like 38.7139,-9.1394');
  if (!(km > 0)) throw new Error('--km: a number above 0');
  const x = ((lon + 180) / 360) * n,
    y = (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * n,
    r = (km * 1000) / ((CIRC * Math.cos((lat * Math.PI) / 180)) / n),
    out = [];
  for (let j = Math.floor(y - r); j <= Math.floor(y + r); j++)
    for (let i = Math.floor(x - r); i <= Math.floor(x + r); i++) out.push({ x: ((i % n) + n) % n, y: j });
  if (out.length > MOST)
    throw new Error(`${out.length} map tiles are too many (at most ${MOST}): take a smaller --km`);
  return out;
}

async function main() {
  const o = args(process.argv.slice(2)),
    dir = path.join(o.out || path.join(ROOT, 'unity/Assets/StreamingAssets/Cities'), o.name);
  let tiles;
  if (o.tiles) {
    tiles = [];
    for (const f of fs.readdirSync(o.tiles, { recursive: true }).sort()) {
      const m = /(?:^|[\\/])14[\\/](\d+)[\\/](\d+)\.pbf$/.exec(f);
      if (m) tiles.push({ x: +m[1], y: +m[2], read: () => fs.readFileSync(path.join(o.tiles, f)) });
    }
    if (!tiles.length) throw new Error(`no 14/x/y.pbf in ${o.tiles}`);
  } else {
    const square = around(o.at, o.km === undefined ? 2 : +o.km),
      plan = JSON.parse(await get(SOURCE)).tiles[0]; // the address changes with every week's map
    tiles = square.map((t) => ({
      ...t,
      read: () => get(plan.replace('{z}', Z).replace('{x}', t.x).replace('{y}', t.y)),
    }));
  }
  const xs = tiles.map((t) => t.x),
    ys = tiles.map((t) => t.y),
    mx = (Math.min(...xs) + Math.max(...xs) + 1) / 2,
    my = (Math.min(...ys) + Math.max(...ys) + 1) / 2,
    lat = tileLat(my, Z),
    lon = tileLon(mx, Z),
    size = (CIRC * Math.cos((lat * Math.PI) / 180)) / 2 ** Z;

  let hills = null;
  if (o.hills !== 'off')
    try {
      hills = await relief(tiles);
      console.log(`heights: ${hills.lo.toFixed(0)} to ${hills.hi.toFixed(0)} m above the sea`);
      if (o.hills !== 'on' && hills.most < 12) {
        console.log('that is as good as level: the ground stays flat (--hills on for every bump)');
        hills = null;
      }
    } catch (e) {
      console.log(`no heights, so the ground stays level (${e.message})`);
    }

  fs.mkdirSync(dir, { recursive: true });
  const made = [],
    views = [],
    lanes = Math.max(1, Math.min(8, os.availableParallelism() - 1, tiles.length)),
    workers = Array.from({ length: lanes }, () => new Worker(new URL(import.meta.url)));
  let done = 0;
  await Promise.all(
    workers.map(async (w) => {
      for (let t; (t = tiles.shift());) {
        const file = await t.read();
        done++;
        if (!file) continue; // open sea
        const r = await new Promise((ok, no) => {
          w.once('message', (m) => (m.error ? no(new Error(`tile ${t.x}/${t.y}: ${m.error}`)) : ok(m)));
          w.once('error', no);
          w.postMessage({ file, id: { z: Z, x: t.x, y: t.y }, opt: { size, heights: hills && hills.of(t) } });
        });
        w.removeAllListeners('error');
        const name = `${t.x}_${t.y}.city`;
        fs.writeFileSync(path.join(dir, name), r.bytes);
        made.push({
          file: name,
          // of the tile's middle, metres east and north of the city's
          east: (t.x + 0.5 - mx) * size,
          north: (my - t.y - 0.5) * size,
          bytes: r.bytes.length,
          ...r.stats,
        });
        views.push(
          ...r.views.map((v) => ({
            ...v,
            east: v.east + (t.x + 0.5 - mx) * size,
            north: v.north + (my - t.y - 0.5) * size,
          })),
        );
        console.log(
          `${done}/${done + tiles.length}  ${name}  ${r.stats.buildings} buildings, ${r.stats.trees} trees`,
        );
      }
    }),
  ).finally(() => workers.forEach((w) => w.terminate()));
  if (!made.length) throw new Error('there is nothing but water here');
  made.sort((a, b) => (a.file < b.file ? -1 : 1));
  // where a visitor starts: a street with much to see, not too far out
  const far = Math.max(1, ...views.map((v) => Math.hypot(v.east, v.north))),
    start = views
      .map((v) => ({ ...v, worth: v.worth * (1 - 0.4 * (Math.hypot(v.east, v.north) / far)) }))
      .sort((a, b) => b.worth - a.worth || a.east - b.east)[0],
    round = (v) => Math.round(v * 10) / 10;
  const sum = (k) => made.reduce((a, t) => a + t[k], 0);
  const city = {
    version: 1,
    name: o.name,
    latitude: lat,
    longitude: lon,
    size,
    hills: !!hills,
    lowest: hills ? hills.lo : 0,
    credit:
      '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles' +
      (hills ? ' · Terrain Tiles (Mapzen, AWS)' : ''),
    buildings: sum('buildings'),
    guessed: sum('guessed'), // buildings whose height the map does not know
    roads: sum('roads'),
    trees: sum('trees'),
    start: start
      ? { east: round(start.east), north: round(start.north), compass: Math.round(start.compass) }
      : { east: 0, north: 0, compass: 0 },
    tiles: made,
  };
  for (const f of fs.readdirSync(dir))
    if (/^\d+_\d+\.city$/.test(f) && !made.some((t) => t.file === f)) fs.rmSync(path.join(dir, f)); // left from an earlier, larger cut
  fs.writeFileSync(path.join(dir, 'city.json'), `${JSON.stringify(city, null, 2)}\n`);
  console.log(
    `${o.name}: ${city.buildings} buildings (${Math.round((100 * city.guessed) / Math.max(1, city.buildings))} % with a guessed height), ${city.roads} roads, ${city.trees} trees, ${(sum('bytes') / 1e6).toFixed(1)} MB → ${dir}`,
  );
}

if (!isMainThread)
  parentPort.on('message', ({ file, id, opt }) => {
    try {
      parentPort.postMessage(cityFile(file, id, opt));
    } catch (e) {
      parentPort.postMessage({ error: e.stack });
    }
  });
else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
