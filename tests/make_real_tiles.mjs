#!/usr/bin/env node
/* Cuts real OpenStreetMap layers (from tests/osm_layers.py) into OpenMapTiles-shaped vector tiles, zoom 14.
     node tests/make_real_tiles.mjs LAYERS.json X0,Y0,X1,Y1 [outDir]      tile numbers, both ends included; default tests/real-tiles
   The tiles in the repository are Utrecht, the Netherlands: python3 tests/osm_layers.py utrecht_netherlands.osm.pbf 5.08,52.04,5.17,52.09 L.json
   (the extract is a test file of the Valhalla routing engine), then this with 8424,5406,8426,5407. © OpenStreetMap contributors, ODbL. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  TOOLS = path.join(ROOT, 'vendor', 'tiletools', 'node_modules');
const geojsonvt = (await import(path.join(TOOLS, 'geojson-vt', 'src', 'index.js'))).default,
  vtpbf = createRequire(path.join(TOOLS, 'x.js'))('vt-pbf');
const [src, range, out] = process.argv.slice(2),
  OUT = path.resolve(out || path.join(ROOT, 'tests', 'real-tiles')),
  [x0, y0, x1, y1] = range.split(',').map(Number);
const opts = { maxZoom: 14, indexMaxZoom: 14, indexMaxPoints: 0, extent: 4096, buffer: 80, tolerance: 0 },
  idx = Object.fromEntries(
    Object.entries(JSON.parse(fs.readFileSync(src))).map(([k, f]) => [
      k,
      geojsonvt({ type: 'FeatureCollection', features: f }, opts),
    ]),
  );
let n = 0,
  size = 0;
fs.rmSync(path.join(OUT, '14'), { recursive: true, force: true });
for (let x = x0; x <= x1; x++)
  for (let y = y0; y <= y1; y++) {
    const l = {};
    for (const [k, i] of Object.entries(idx)) {
      const t = i.getTile(14, x, y);
      if (t && t.features.length) l[k] = t;
    }
    if (!l.building) continue;
    const b = vtpbf.fromGeojsonVt(l, { version: 2 }),
      f = path.join(OUT, '14', String(x), `${y}.pbf`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, b);
    n++;
    size += b.length;
    console.log(
      `14/${x}/${y}`,
      Object.entries(l)
        .map(([k, t]) => `${k} ${t.features.length}`)
        .join(', '),
      `${(b.length / 1024).toFixed(0)} KB`,
    );
  }
console.log(`${n} tiles, ${(size / 1024).toFixed(0)} KB → ${path.relative(ROOT, OUT)}`);
