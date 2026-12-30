#!/usr/bin/env node
/* Runs the live map's own city generator on vector tiles and writes the result for Blender (tools/blender/city.py).
   usage: export_city.mjs OUT_DIR x/y.pbf [x/y.pbf …]       paths under a folder named after the zoom, e.g. tiles/14/12917/8126.pbf */
import fs from 'node:fs';
import path from 'node:path';
import { buildCity, TILE_LAYERS } from '../../src/photo/citygen.js';
import { decodeTile } from '../../src/photo/vt.js';
const [out, ...files] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const man = [];
for (const f of files) {
  const [z, x, y] = /(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(f).slice(1).map(Number),
    c = buildCity(decodeTile(fs.readFileSync(f), TILE_LAYERS), { z, x, y }, { maxTrees: 16000 }),
    name = `${z}_${x}_${y}`,
    parts = {};
  const put = (k, arrs) => {
    const T = arrs[0].constructor,
      n = arrs.reduce((a, b) => a + b.length, 0),
      o = new T(n);
    let q = 0;
    for (const a of arrs) {
      o.set(a, q);
      q += a.length;
    }
    fs.writeFileSync(path.join(out, `${name}.${k}`), Buffer.from(o.buffer));
    parts[k] = [T.name, n];
  };
  let off = 0;
  const idx = c.chunks.map((k) => {
    const o = Uint32Array.from(k.i, (v) => v + off);
    off += k.p.length / 3;
    return o;
  });
  for (const k of ['p', 'n', 'u', 'm', 't'])
    put(
      k,
      c.chunks.map((q) => q[k]),
    );
  put('i', idx);
  put('trees', c.trees);
  for (const k of ['p', 'm', 'r', 'i']) put(`g${k}`, [c.ground[k]]);
  put('wp', [c.water.p]);
  put('wi', [c.water.i]);
  man.push({
    name,
    z,
    x,
    y,
    size: c.size,
    lat: c.lat,
    lon: c.lon,
    split: c.ground.split,
    parts,
    stats: c.stats,
  });
  console.log(name, c.region, JSON.stringify(c.stats));
}
fs.writeFileSync(path.join(out, 'city.json'), JSON.stringify(man));
