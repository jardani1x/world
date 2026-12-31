#!/usr/bin/env node
/* Offline fixture for the tests: synthetic OpenMapTiles-shaped vector tiles (layers building / water /
   transportation, with render_height / render_min_height / hide_3d), so the page can be tested without
   reaching tiles.openfreemap.org. Not real map data.
     node tests/make_tiles.mjs [outDir]      # default tests/fixtures/tiles (git-ignored)
   Writes { tiles, buildings, hidden } to <outDir>/meta.json. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { LANDMARKS } from '../src/photo/landmarks.js';
import { SHAPES, laid } from './landmark_shapes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS = path.join(ROOT, 'vendor', 'tiletools', 'node_modules');
const geojsonvt = (await import(path.join(TOOLS, 'geojson-vt', 'src', 'index.js'))).default;
const vtpbf = createRequire(path.join(TOOLS, 'x.js'))('vt-pbf');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'tests', 'fixtures', 'tiles'));

const r = Math.PI / 180,
  M_LAT = 110574,
  mLon = (lat) => 111320 * Math.cos(lat * r);
const fc = (features) => ({ type: 'FeatureCollection', features });
const rect = (lon, lat, w, h) => {
  const dx = w / mLon(lat),
    dy = h / M_LAT;
  return [
    [lon, lat],
    [lon + dx, lat],
    [lon + dx, lat + dy],
    [lon, lat + dy],
    [lon, lat],
  ];
};

/* a block of towers around each test site: 30 m footprints on a 50 m grid, heights 8–180 m */
const SITES = { home: [103.8607, 1.2834], starbase: [-97.1567, 25.997] };
const B = [];
let hidden = 0;
for (const [lon0, lat0] of Object.values(SITES)) {
  for (let i = -8; i <= 8; i++)
    for (let j = -8; j <= 8; j++) {
      if (i === 0 && j === 0) continue; // an open square where the test location sits
      const h = 8 + ((i * 7 + j * 13 + 400) % 23) * 8;
      const props = { render_height: h, render_min_height: 0 };
      if ((i + 8) * 17 + (j + 8) === 100) {
        props.hide_3d = true;
        hidden++;
      } // one part per site, to exercise the filter
      const lon = lon0 + (i * 50 - 15) / mLon(lat0),
        lat = lat0 + (j * 50 - 15) / M_LAT;
      B.push({
        type: 'Feature',
        id: B.length + 1,
        properties: props,
        geometry: { type: 'Polygon', coordinates: [rect(lon, lat, 30, 30)] },
      });
    }
}
/* around each landmark but Marina Bay Sands (its place is the first test site): made-up outlines in its shape, a little off the place in
   the site's list and turned, with low houses round about */
const AROUND = {};
for (const m of LANDMARKS) {
  if (m.id === 'sands') continue;
  const [lon0, lat0] = m.at,
    add = (ring, h) =>
      B.push({
        type: 'Feature',
        id: B.length + 1,
        properties: { render_height: h, render_min_height: 0 },
        geometry: {
          type: 'Polygon',
          coordinates: [[...ring, ring[0]].map(([e, n]) => [lon0 + e / mLon(lat0), lat0 + n / M_LAT])],
        },
      });
  for (const [ring, h] of SHAPES[m.id]) add(laid(ring, m.turn + (m.sym ? 9 : 0), 12, -8), h);
  for (let i = -5; i <= 5; i++)
    for (let j = -5; j <= 5; j++)
      if (Math.hypot(i, j) > 2.9)
        add(
          [
            [i * 60 - 14, j * 60 - 14],
            [i * 60 + 14, j * 60 - 14],
            [i * 60 + 14, j * 60 + 14],
            [i * 60 - 14, j * 60 + 14],
          ],
          9 + ((i * 7 + j * 5 + 90) % 5) * 3,
        );
  AROUND[m.id] = m.at;
}
/* big water bodies, so the globe has something to show at low zoom */
const W = [
  [-60, -40, 40, 60],
  [60, -45, 30, 40],
  [150, -40, 28, 70],
  [-150, -40, 40, 70],
].map(([lon, lat, w, h]) => ({
  type: 'Feature',
  properties: { class: 'ocean' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [lon, lat],
        [lon + w, lat],
        [lon + w, lat + h],
        [lon, lat + h],
        [lon, lat],
      ],
    ],
  },
}));
const R = Object.values(SITES).flatMap(([lon, lat]) => [
  {
    type: 'Feature',
    properties: { class: 'primary' },
    geometry: {
      type: 'LineString',
      coordinates: [
        [lon - 0.01, lat],
        [lon + 0.01, lat],
      ],
    },
  },
  {
    type: 'Feature',
    properties: { class: 'primary' },
    geometry: {
      type: 'LineString',
      coordinates: [
        [lon, lat - 0.01],
        [lon, lat + 0.01],
      ],
    },
  },
]);

const opts = { maxZoom: 14, indexMaxZoom: 5, indexMaxPoints: 100000, extent: 4096, buffer: 64, tolerance: 2 };
const idx = {
  building: geojsonvt(fc(B), opts),
  water: geojsonvt(fc(W), opts),
  transportation: geojsonvt(fc(R), opts),
};

const tileX = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const tileY = (lat, z) =>
  Math.floor(((1 - Math.log(Math.tan(lat * r) + 1 / Math.cos(lat * r)) / Math.PI) / 2) * 2 ** z);
fs.rmSync(OUT, { recursive: true, force: true });
let n = 0;
function write(z, x, y) {
  const layers = {};
  for (const [name, ix] of Object.entries(idx)) {
    const t = ix.getTile(z, x, y);
    if (t && t.features.length) layers[name] = t;
  }
  if (!Object.keys(layers).length) return;
  const dir = path.join(OUT, String(z), String(x));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${y}.pbf`), vtpbf.fromGeojsonVt(layers, { version: 2 }));
  n++;
}
for (let z = 0; z <= 5; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) write(z, x, y);
for (let z = 6; z <= 14; z++)
  for (const [lon, lat] of [...Object.values(SITES), ...Object.values(AROUND)]) {
    const d = 0.02; // ~2 km around each site
    for (let x = tileX(lon - d, z); x <= tileX(lon + d, z); x++)
      for (let y = tileY(lat + d, z); y <= tileY(lat - d, z); y++) write(z, x, y);
  }
fs.writeFileSync(
  path.join(OUT, 'meta.json'),
  JSON.stringify({ tiles: n, buildings: B.length, hidden, sites: SITES }),
);
console.log(`fixture tiles: ${n} → ${path.relative(ROOT, OUT)} (${B.length} buildings, ${hidden} hide_3d)`);
