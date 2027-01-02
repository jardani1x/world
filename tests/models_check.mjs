#!/usr/bin/env node
/* Checks the packed 3D models in assets/ (tools/models/optimise.mjs made them): that they unpack, that the rough copies keep the
   shape, and that nobody ships a heavy file by accident. Prints one JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import { VEHICLES } from '../src/drive/vehicles.js';
import { ROUND } from '../src/photo/lifesim.js';

const A = new URL('../assets/', import.meta.url),
  say = (n, ok, d = '') => console.log(JSON.stringify([`models: ${n}`, !!ok, d])),
  size = (f) => fs.statSync(new URL(f, A)).size;
await MeshoptDecoder.ready;

{
  const b = fs.readFileSync(new URL('photo/life/life.bin', A)),
    n = b.readUInt32LE(4),
    head = JSON.parse(b.subarray(8, 8 + n)),
    part = ({ at, bytes }) => b.subarray(8 + n + at, 8 + n + at + bytes),
    bad = [],
    off = [];
  for (const m of head.models) {
    const v = new Uint8Array(m.verts * head.stride);
    MeshoptDecoder.decodeVertexBuffer(v, m.verts, head.stride, part(m.v));
    const dv = new DataView(v.buffer),
      box = (list) => {
        const lo = [9, 9, 9],
          hi = [-9, -9, -9];
        for (const i of list)
          for (let q = 0; q < 3; q++) {
            const p = dv.getInt16(i * head.stride + q * 2, true) / 32767;
            lo[q] = Math.min(lo[q], p);
            hi[q] = Math.max(hi[q], p);
          }
        return [...lo, ...hi];
      };
    let full;
    m.lods.forEach((l, k) => {
      const list = new Uint16Array(l.tris * 3);
      MeshoptDecoder.decodeIndexBuffer(new Uint8Array(list.buffer), list.length, 2, part(l));
      if (list.some((i) => i >= m.verts) || (k && l.tris > m.lods[k - 1].tris)) bad.push(`${m.name} ${k}`);
      const x = box(list);
      full ||= x;
      off.push([+Math.max(...x.map((c, q) => Math.abs(c - full[q]))).toFixed(3), `${m.name} ${k}`]);
    });
    // as Blender measured it, in metres
    const want = [...m.min, ...m.max];
    if (full.some((c, q) => Math.abs(c * m.scale - want[q]) > 0.002)) bad.push(`${m.name} size`);
  }
  off.sort((p, q) => q[0] - p[0]);
  say(
    'every vehicle, person, animal and aircraft unpacks, at its true size',
    head.models.length === 21 && !bad.length,
    bad,
  );
  say(
    'the rough copies fill the same space, to a tenth of half their length',
    off[0][0] < 0.1,
    off.slice(0, 4),
  );
}
{
  // people: the bones of every moment, and that a foot on the ground stays where it is while the body goes on
  const b = fs.readFileSync(new URL('photo/life/moves.bin', A)),
    n = b.readUInt32LE(4),
    head = JSON.parse(b.subarray(8, 8 + n)),
    R = head.frames + 1,
    half = (at) => {
      const h = b.readUInt16LE(8 + n + at * 2),
        e = (h >> 10) & 31,
        m = h & 1023;
      return (h >> 15 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : (2 ** -14 * m) / 1024);
    },
    point = (row, bone, x, y, z) => {
      const o = (row * head.bones * 2 + bone * 2) * 4,
        [a, c, d, w] = [0, 1, 2, 3].map((k) => half(o + k)),
        q = [c * z - d * y + w * x, d * x - a * z + w * y, a * y - c * x + w * z];
      return [
        x + 2 * (c * q[2] - d * q[1]) + half(o + 4),
        y + 2 * (d * q[0] - a * q[2]) + half(o + 5),
        z + 2 * (a * q[1] - c * q[0]) + half(o + 6),
      ];
    },
    // the balls of the feet, on the bones foot.L and foot.R (tools/people/bones.py)
    balls = (row) => [point(row, 11, 0.085, 0, -0.096), point(row, 12, 0.085, 0, 0.096)],
    slip = {};
  let under = 0,
    turn = 0;
  head.clips.forEach((c, k) => {
    for (let f = 0; f < head.frames; f++) {
      const p = balls(k * R + f),
        q = balls(k * R + f + 1);
      for (const s of [0, 1]) {
        under = Math.min(under, p[s][1]);
        if (p[s][1] < 0.006 && q[s][1] < 0.006)
          slip[c.name] = Math.max(
            slip[c.name] || 0,
            Math.abs(q[s][0] - p[s][0] + (c.stride || 0) / head.frames),
          );
      }
      for (let i = 0; i < head.bones; i++) {
        const o = ((k * R + f) * head.bones * 2 + i * 2) * 4;
        turn = Math.max(turn, Math.abs(Math.hypot(half(o), half(o + 1), half(o + 2), half(o + 3)) - 1));
      }
    }
  });
  say(
    'people stand, talk, walk and jog: four movements, whole turns, and no foot below the street',
    head.clips.map((c) => c.name).join() === 'idle,talk,walk,jog' && turn < 0.002 && under > -0.012,
    { turn: +turn.toFixed(4), under: +under.toFixed(4) },
  );
  say(
    'a foot on the ground does not slide: less than 2 cm from moment to moment, at the step length the streets use',
    Math.max(...Object.values(slip)) < 0.02 &&
      Object.entries(ROUND).every(([k, v]) => head.clips.find((c) => c.name === k).stride === v),
    slip,
  );
}
{
  const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder }),
    read = async (f) => {
      const doc = await io.read(new URL(f, A).pathname),
        r = doc.getRoot();
      let tris = 0;
      r.listMeshes().forEach((m) =>
        m.listPrimitives().forEach((p) => (tris += p.getIndices().getCount() / 3)),
      );
      const { min, max } = getBounds(r.listScenes()[0]);
      return { r, tris, box: [...min, ...max] };
    },
    [far, near, car] = await Promise.all(['starship-far.glb', 'starship.glb', 'drive/car.glb'].map(read)),
    names = car.r.listNodes().map((x) => x.getName());
  say(
    'the rough Starship is the same ship: size, credit, and the tiles that show which side is down',
    far.box.every((c, q) => Math.abs(c - near.box[q]) < 0.25) &&
      [far, near].every(
        (m) =>
          m.r.listMaterials().some((x) => x.getName() === 'Heatshield_Tiles') &&
          /Clarence365/.test(m.r.getAsset().extras.author),
      ) &&
      far.tris < 20000,
    [far.tris, near.tris],
  );
  say(
    'the car has its parts, and rough copies for its shadow',
    ['body_paint', 'body_glass', 'wheel_tyre', 'wheel_rim', 'cast_paint', 'cast_glass', 'cast_tyre'].every(
      (k) => names.includes(k),
    ) && names.some((k) => k.startsWith('steer_')),
    names,
  );
  for (const k of ['bus2', 'bus']) {
    const K = VEHICLES[k],
      m = await read(`drive/${K.file}.glb`),
      has = m.r.listNodes().map((x) => x.getName()),
      need =
        'body_livery body_glass body_screen body_inside body_head body_tail body_mirror body_dial body_led front_tyre rear_tyre steer_ speed_needle revs_needle cast_'.split(
          ' ',
        ),
      missing = need.filter((n) => !has.some((h) => h.startsWith(n))),
      [x0, y0, z0, x1, y1, z1] = m.box;
    say(
      `the ${K.name.toLowerCase()} has its parts and livery, and is as long, wide and high as the physics thinks`,
      !missing.length &&
        m.r.listTextures().length >= 3 &&
        m.tris < 45000 &&
        Math.abs(z0 + K.L) < 0.15 && // its drawing begins at the nose and goes back from there
        z1 < 0.8 && // the mirrors reach ahead
        Math.abs(y1 - K.H) < 0.2 && // the city bus carries its air conditioner on the roof
        y0 > -0.7 &&
        x1 - x0 < K.W + 0.7,
      { missing, tris: m.tris, box: m.box.map((v) => +v.toFixed(2)), size: [K.L, K.W, K.H], has },
    );
  }
}
{
  const folder = (f) => fs.readdirSync(new URL(f, A)).reduce((s, n) => s + size(f + n), 0),
    kit = (px) =>
      fs.readdirSync(new URL(`photo/kit/${px}/`, A)).reduce((s, f) => s + size(`photo/kit/${px}/${f}`), 0),
    kb = {
      life: size('photo/life/life.bin'),
      car: size('drive/car.glb'),
      bus: size('drive/bus.glb'),
      bus2: size('drive/bus2.glb'),
      'starship-far': size('starship-far.glb'),
      starship: size('starship.glb'),
      'kit, computer': kit(1024),
      'kit, phone': kit(512),
      railway: folder('photo/rail/'),
      streets: folder('photo/street/1024/'),
      'streets, phone': folder('photo/street/512/'),
      clouds: folder('photo/sky/'),
    },
    most = {
      life: 400,
      car: 200,
      bus: 560,
      bus2: 660,
      'starship-far': 180,
      starship: 620,
      'kit, computer': 4100,
      'kit, phone': 1350,
      railway: 5800, // fetched only where there is a railway
      streets: 1600,
      'streets, phone': 500,
      clouds: 900,
    };
  for (const k in kb) kb[k] = Math.round(kb[k] / 1024);
  say(
    'nothing has grown heavy',
    Object.keys(most).every((k) => kb[k] <= most[k]),
    kb,
  );
}
