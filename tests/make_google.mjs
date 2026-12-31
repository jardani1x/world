#!/usr/bin/env node
/* A stand-in for Google's Photorealistic 3D Tiles, for the offline tests: a ball the size of the Earth and one invented town at
   52.0714, 5.1220, 45 m over the ellipsoid, packed the same way (nested tile sets, a session, Draco, unlit, credits in each file).
     node tests/make_google.mjs OUT_DIR */
import fs from 'node:fs';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression, KHRMaterialsUnlit } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';

const OUT = process.argv[2] || 'tests/google-tiles',
  LAT = (52.0714 * Math.PI) / 180,
  LON = (5.122 * Math.PI) / 180,
  GROUND = 45,
  A = 6378137,
  B = 6356752.314245;
fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.encoder': await draco3d.createEncoderModule(),
  'draco3d.decoder': await draco3d.createDecoderModule(),
});
function ecef(lat, lon, h) {
  const e2 = 1 - (B * B) / (A * A),
    N = A / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [
    (N + h) * Math.cos(lat) * Math.cos(lon),
    (N + h) * Math.cos(lat) * Math.sin(lon),
    (N * (1 - e2) + h) * Math.sin(lat),
  ];
}
const O = ecef(LAT, LON, GROUND),
  E = [-Math.sin(LON), Math.cos(LON), 0],
  N = [-Math.sin(LAT) * Math.cos(LON), -Math.sin(LAT) * Math.sin(LON), Math.cos(LAT)],
  U = [Math.cos(LAT) * Math.cos(LON), Math.cos(LAT) * Math.sin(LON), Math.sin(LAT)];
const yUp = ([x, y, z]) => [x, z, -y], // glTF has y up; the tile renderer turns it back
  local = (e, n, u) => yUp([0, 1, 2].map((i) => e * E[i] + n * N[i] + u * U[i]));

async function write(name, parts, at, credit) {
  const doc = new Document(),
    buffer = doc.createBuffer(),
    mesh = doc.createMesh(),
    unlit = doc.createExtension(KHRMaterialsUnlit).createUnlit();
  doc.createExtension(KHRDracoMeshCompression).setRequired(true);
  doc.getRoot().getAsset().copyright = credit;
  for (const { pos, idx, colour } of parts)
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute(
          'POSITION',
          doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer),
        )
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buffer))
        .setMaterial(
          doc
            .createMaterial()
            .setBaseColorFactor([...colour, 1])
            .setExtension('KHR_materials_unlit', unlit),
        ),
    );
  doc.createScene().addChild(doc.createNode().setTranslation(yUp(at)).setMesh(mesh));
  fs.writeFileSync(path.join(OUT, name), await io.writeBinary(doc));
}
{
  const pos = [],
    idx = [],
    m = 48;
  for (let i = 0; i <= m; i++)
    for (let j = 0; j <= 2 * m; j++)
      pos.push(...yUp(ecef((i / m - 0.5) * Math.PI, (j / m - 1) * Math.PI, -3000)));
  for (let i = 0; i < m; i++)
    for (let j = 0; j < 2 * m; j++) {
      const a = i * (2 * m + 1) + j,
        b = a + 2 * m + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  await write('globe.glb', [{ pos, idx, colour: [0.12, 0.25, 0.5] }], [0, 0, 0], 'Google;Stand-in Ocean');
}
{
  const plate = { pos: [], idx: [0, 1, 2, 0, 2, 3], colour: [0.35, 0.5, 0.3] },
    walls = { pos: [], idx: [], colour: [0.75, 0.45, 0.3] },
    tower = { pos: [], idx: [], colour: [0.9, 0.1, 0.1] };
  for (const [e, n] of [
    [-1500, -1500],
    [1500, -1500],
    [1500, 1500],
    [-1500, 1500],
  ])
    plate.pos.push(...local(e, n, 0));
  const box = (p, e, n, w, h) => {
    const k = p.pos.length / 3;
    for (const u of [0, h])
      for (const [x, y] of [
        [-w, -w],
        [w, -w],
        [w, w],
        [-w, w],
      ])
        p.pos.push(...local(e + x, n + y, u));
    for (const [a, b, c, d] of [
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
      [4, 5, 6, 7],
    ])
      p.idx.push(k + a, k + b, k + c, k + a, k + c, k + d);
  };
  for (let i = -8; i <= 8; i++)
    for (let j = -8; j <= 8; j++)
      if (i || j) box(walls, i * 60, j * 60, 14, 8 + ((i * 7 + j * 13 + 400) % 9) * 3);
  box(tower, 300, 0, 10, 120); // a red tower 300 m to the east
  await write('town.glb', [plate, walls, tower], O, 'Google;Stand-in Town;Stand-in Ocean');
}
const ball = { sphere: [0, 0, 0, 6.6e6] },
  files = '/v1/3dtiles/datasets/CgA/files/';
fs.writeFileSync(
  path.join(OUT, 'root.json'),
  JSON.stringify({
    asset: { version: '1.0' },
    geometricError: 1e7,
    root: {
      boundingVolume: ball,
      geometricError: 1e7,
      refine: 'REPLACE',
      children: [
        {
          boundingVolume: ball,
          geometricError: 5e6,
          content: { uri: `${files}first.json?session=SESSION-1` },
        },
      ],
    },
  }),
);
fs.writeFileSync(
  path.join(OUT, 'first.json'),
  JSON.stringify({
    asset: { version: '1.0' },
    geometricError: 5e6,
    root: {
      boundingVolume: ball,
      geometricError: 60000,
      refine: 'ADD',
      content: { uri: `${files}globe.glb` },
      children: [
        { boundingVolume: { sphere: [...O, 2300] }, geometricError: 0, content: { uri: `${files}town.glb` } },
      ],
    },
  }),
);
console.log('made', fs.readdirSync(OUT).join(' '), 'in', OUT);
