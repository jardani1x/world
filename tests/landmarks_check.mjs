#!/usr/bin/env node
/* Checks the landmarks without a browser: the Blender models' size against the published figures, and that each one is laid on the
   outline the map shows, whichever way that is turned. The outlines are made up (landmark_shapes.mjs), not real map data. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as L from '../src/photo/landmarks.js';
import { buildCity } from '../src/photo/citygen.js';
import { SHAPES, laid } from './landmark_shapes.mjs';

const say = (n, ok, d = '') => console.log(JSON.stringify([n, !!ok, d])),
  DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/photo/landmarks');
const apart = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

{
  // published: height, and the size on the ground or overall (x, y) where one is known
  const want = {
    eiffel: [330, 125, 125],
    sands: [206.9, null, 340],
    petronas: [451.9, null, null],
    khalifa: [828, null, null],
    opera: [67, 120, 183],
    shard: [309.6, null, null],
    empire: [443.2, 129.2, 57],
  };
  await MeshoptDecoder.ready;
  const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder }),
    off = [],
    sizes = {};
  let kb = 0;
  for (const { id } of L.LANDMARKS) {
    const f = path.join(DIR, `${id}.glb`),
      doc = await io.read(f),
      lo = [1e9, 1e9, 1e9],
      hi = [-1e9, -1e9, -1e9];
    kb += fs.statSync(f).size / 1024;
    let along = 0;
    for (const n of doc.getRoot().listNodes()) {
      if (!n.getMesh()) continue;
      const m = n.getWorldMatrix();
      for (const p of n.getMesh().listPrimitives()) {
        const a = p.getAttribute('POSITION'),
          u = p.getAttribute('TEXCOORD_0');
        for (let i = 0, e = []; i < a.getCount(); i++) {
          a.getElement(i, e);
          for (let k = 0; k < 3; k++) {
            const v = m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2] + m[12 + k];
            lo[k] = Math.min(lo[k], v);
            hi[k] = Math.max(hi[k], v);
          }
          if (u) along = Math.max(along, u.getElement(i, [])[0] * 512);
        }
      }
    }
    const [h, x, y] = want[id],
      got = [hi[1], hi[0] - lo[0], hi[2] - lo[2]];
    sizes[id] = got.map((v) => +v.toFixed(1));
    // feet, canopies and terraces reach a little past the figure that is published
    if (
      Math.abs(got[0] - h) > 2 ||
      (x && Math.abs(got[1] / x - 1) > 0.06) ||
      (y && Math.abs(got[2] / y - 1) > 0.06) ||
      lo[1] < -0.1
    )
      off.push(id);
    if (id !== 'eiffel' && !(along > 20)) off.push(`${id}: windows have no measure along the wall`);
  }
  say(
    'landmarks: seven Blender models match their published height and size',
    !off.length,
    off.length ? { off, sizes } : sizes,
  );
  say('landmarks: all seven together stay a small download', kb < 700, Math.round(kb));
}

const Z = 14,
  C = 40075016.686,
  build = (m, turn, east, north, extra = [], opt = {}) => {
    const n = 2 ** Z,
      fx = ((m.at[0] + 180) / 360) * n,
      fy = (0.5 - Math.log(Math.tan(Math.PI / 4 + (m.at[1] * Math.PI) / 360)) / (2 * Math.PI)) * n,
      x = Math.floor(fx),
      y = Math.floor(fy),
      lat = (Math.atan(Math.sinh(Math.PI - (2 * Math.PI * (y + 0.5)) / n)) * 180) / Math.PI,
      S = (C * Math.cos((lat * Math.PI) / 180)) / n,
      feature = (ring, h, id) => ({
        type: 3,
        id,
        props: { render_height: h },
        rings: [ring.flatMap(([e, no]) => [(fx - x + e / S) * 4096, (fy - y - no / S) * 4096])],
      }),
      list = SHAPES[m.id].map(([r, h], i) => feature(laid(r, turn, east, north), h, i + 1));
    for (const [r, h] of extra) list.push(feature(r, h, 900 + list.length));
    const city = buildCity(
      { building: { extent: 4096, features: list } },
      { z: Z, x, y },
      { landmarks: L, ...opt },
    );
    return { city, x: (fx - x - 0.5) * S, z: (fy - y - 0.5) * S };
  };

{
  const off = [];
  for (const m of L.LANDMARKS)
    for (const [d, e, n] of [
      [0, 0, 0],
      [17, 18, -12],
      [-23, -9, 21],
    ]) {
      if (m.fixed) continue;
      const turn = m.turn + (m.sym ? d : 0),
        { city, x, z } = build(m, turn, e, n),
        g = city.marks[0];
      if (!g || g.by !== 'map' || Math.hypot(g.x - x - e, g.z - z + n) > 4 || apart(g.turn, turn) > 3)
        off.push([
          m.id,
          d,
          g && [g.by, +(g.x - x).toFixed(1), +(z - g.z).toFixed(1), +g.turn.toFixed(1)],
          [e, n, turn],
        ]);
    }
  say('landmarks: each model lies on the outline of the map, moved and turned with it', !off.length, off);
}
{
  // only the three towers mapped, without the park on top: their middle is not the building's middle
  const m = L.LANDMARKS.find((q) => q.id === 'sands'),
    keep = SHAPES.sands.pop(),
    { city, x, z } = build(m, 24, 0, 0),
    g = city.marks[0];
  SHAPES.sands.push(keep);
  say(
    'landmarks: Marina Bay Sands finds its place from the three towers alone',
    Math.hypot(g.x - x, g.z - z) < 4 && apart(g.turn, 24) < 3,
    g,
  );
}
{
  // Petronas: the annexes tell front from back, even when the list has it the wrong way round
  const m = L.LANDMARKS.find((q) => q.id === 'petronas'),
    g = build(m, m.turn + 180, 0, 0).city.marks[0];
  say(
    'landmarks: the lower parts on the map turn a model the right way round',
    apart(g.turn, m.turn + 180) < 3,
    g,
  );
}
{
  const off = [];
  for (const m of L.LANDMARKS) {
    const side = m.id === 'opera' ? -1 : 1, // the map's tile ends just east of it
      far = [
        [230 * side, 0],
        [260 * side, 0],
        [260 * side, 30],
        [230 * side, 30],
      ],
      real = build(m, m.turn, 0, 0, [[far, 20]]).city,
      plain = build(m, m.turn, 0, 0, [[far, 20]], { plain: [m.id] }).city;
    if (real.stats.buildings !== 1) off.push([m.id, 'left standing', real.stats.buildings]);
    if (plain.stats.buildings !== SHAPES[m.id].length + 1 || plain.marks.length)
      off.push([m.id, 'plain', plain.stats.buildings]);
    if (real.solid.length < m.walls.length * 28) off.push([m.id, 'no walls to run into']);
  }
  say(
    'landmarks: the plain block makes way, its neighbours stay, and it comes back if the model is missing',
    !off.length,
    off,
  );
}
{
  const m = L.LANDMARKS.find((q) => q.id === 'shard'),
    keep = SHAPES.shard;
  SHAPES.shard = [];
  const { city, x, z } = build(m, 0, 0, 0),
    g = city.marks[0];
  SHAPES.shard = keep;
  say(
    'landmarks: with nothing on the map to go by, the place from the list is used',
    g.by === 'list' && Math.hypot(g.x - x, g.z - z) < 1,
    { g, x, z },
  );
}
{
  // walls face outwards, or a car would be pushed into them
  let bad = 0;
  for (const m of L.LANDMARKS) {
    const { city } = build(m, m.turn, 0, 0),
      s = city.solid;
    for (let i = 0; i < m.walls.length * 28; i += 28) {
      let cx = 0,
        cz = 0;
      for (let k = 0; k < 4; k++) {
        cx += s[i + k * 7] / 4;
        cz += s[i + k * 7 + 1] / 4;
      }
      for (let k = 0; k < 4; k++) {
        const o = i + k * 7;
        if (((s[o] + s[o + 2]) / 2 - cx) * s[o + 4] + ((s[o + 1] + s[o + 3]) / 2 - cz) * s[o + 5] <= 0) bad++;
      }
    }
  }
  say('landmarks: the walls a car can hit face outwards', !bad, bad);
}
