#!/usr/bin/env node
/* Checks the packed 3D models in assets/ (tools/models/optimise.mjs made them): that they unpack, that the rough copies keep the
   shape, and that nobody ships a heavy file by accident. Prints one JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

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
    head.models.length === 19 && !bad.length,
    bad,
  );
  say(
    'the rough copies fill the same space, to a tenth of half their length',
    off[0][0] < 0.1,
    off.slice(0, 4),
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
    ),
    names,
  );
}
{
  const kit = (px) =>
      fs.readdirSync(new URL(`photo/kit/${px}/`, A)).reduce((s, f) => s + size(`photo/kit/${px}/${f}`), 0),
    kb = {
      life: size('photo/life/life.bin'),
      car: size('drive/car.glb'),
      'starship-far': size('starship-far.glb'),
      starship: size('starship.glb'),
      'kit, computer': kit(1024),
      'kit, phone': kit(512),
    },
    most = {
      life: 200,
      car: 200,
      'starship-far': 180,
      starship: 620,
      'kit, computer': 3500,
      'kit, phone': 1350,
    };
  for (const k in kb) kb[k] = Math.round(kb[k] / 1024);
  say(
    'nothing has grown heavy',
    Object.keys(most).every((k) => kb[k] <= most[k]),
    kb,
  );
}
