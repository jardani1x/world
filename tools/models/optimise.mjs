#!/usr/bin/env node
/* Makes the site's 3D models light, with meshoptimizer (https://github.com/zeux/meshoptimizer): fewer triangles where nobody can
   see the difference, rougher copies for far away, vertices in the order a graphics chip likes, and small files.

     node tools/models/optimise.mjs starship SOURCE.glb    → assets/starship.glb and assets/starship-far.glb
     node tools/models/optimise.mjs car      SOURCE.glb    → assets/drive/car.glb
     node tools/models/optimise.mjs bus      FOLDER        → assets/drive/bus.glb and bus2.glb
     node tools/models/optimise.mjs life     SOURCE.bin    → assets/photo/life/life.bin
     node tools/models/optimise.mjs landmark NAME_raw.glb  → assets/photo/landmarks/NAME.glb
     node tools/models/optimise.mjs rail FOLDER            → the railway's models in assets/photo/rail/
     node tools/models/optimise.mjs sheet NAME.png         → one of its pictures, assets/photo/rail/NAME.ktx2
     node tools/models/optimise.mjs arch FOLDER            → every FAMILY_raw.bin in it → assets/photo/arch/FAMILY.bin

   The sources are what Blender wrote (tools/blender/drivecar.py, buses, life.py, landmarks.py), or for the Starship the file of its author. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, dequantize, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets');
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const kb = (f) => `${path.relative(ASSETS, f)} ${Math.round(fs.statSync(f).size / 1024)} KB`;

/* ---------------- glTF ---------------- */
/** fewer triangles, no point of the surface off by more than `error` (in the model's units); the outline and the shading are weighed */
function thin(doc, error) {
  let before = 0,
    after = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const index = new Uint32Array(prim.getIndices().getArray()),
        pos = new Float32Array(prim.getAttribute('POSITION').getArray()),
        nor = new Float32Array(prim.getAttribute('NORMAL').getArray()),
        uv = prim.getMaterial()?.getBaseColorTexture() && prim.getAttribute('TEXCOORD_0'),
        tone = prim.getAttribute('COLOR_0'),
        n = pos.length / 3,
        k = uv ? 5 : tone ? 6 : 3,
        att = new Float32Array(n * k);
      for (let i = 0; i < n; i++) {
        att.set(nor.subarray(i * 3, i * 3 + 3), i * k);
        if (uv) att.set(uv.getElement(i, []), i * k + 3);
        else if (tone) att.set(tone.getElement(i, []).slice(0, 3), i * k + 3);
      }
      const size = MeshoptSimplifier.getScale(pos, 3) * node.getWorldScale()[0],
        weights = uv ? [0.5, 0.5, 0.5, 1, 1] : tone ? [0.5, 0.5, 0.5, 1, 1, 1] : [0.5, 0.5, 0.5];
      const [out] = MeshoptSimplifier.simplifyWithAttributes(
        index,
        pos,
        3,
        att,
        k,
        weights,
        null,
        0,
        error / size,
        ['Permissive', 'Prune'],
      );
      before += index.length / 3;
      after += out.length / 3;
      if (out.length) prim.setIndices(prim.getIndices().clone().setArray(out));
      else prim.dispose();
    }
    if (!mesh.listPrimitives().length) mesh.dispose();
  }
  return `${before} → ${after} triangles`;
}
async function pack(doc, file, bits = 14, more = {}) {
  await doc.transform(
    prune({
      propertyTypes: [
        PropertyType.NODE,
        PropertyType.MESH,
        PropertyType.PRIMITIVE,
        PropertyType.ACCESSOR,
        PropertyType.MATERIAL,
        PropertyType.TEXTURE,
      ],
    }),
    dedup(),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: bits, quantizeNormal: 10, ...more }),
  );
  fs.writeFileSync(file, await io.writeBinary(doc));
}
const open = async (src) => {
  const doc = await io.read(src);
  await doc.transform(dequantize(), weld());
  return doc;
};

/* 25.1 units stand for 124 m. Drawn 100 px long it is seen from afar, and 1 px is then 0.25 units. */
async function starship(src) {
  for (const [name, error, px] of [
    ['starship.glb', 0.008, 0],
    ['starship-far.glb', 0.06, 128],
  ]) {
    const doc = await open(src),
      what = thin(doc, error),
      a = doc.getRoot().getAsset();
    a.extras = {
      ...a.extras,
      modifications: `Adapted for a web map: logo decal removed, meshes merged and simplified (glTF-Transform + meshoptimizer), ${what} in this copy.`,
    };
    if (px)
      await doc.transform(
        textureCompress({ encoder: (await import('sharp')).default, targetFormat: 'webp', resize: [px, px] }),
      );
    await pack(doc, path.join(ASSETS, name));
    console.log(kb(path.join(ASSETS, name)), what);
  }
}

/* The car, in metres. cast_* are rough copies that only throw the shadow. */
async function car(src) {
  const doc = await open(src),
    scene = doc.getRoot().listScenes()[0],
    casts = [];
  for (const node of doc.getRoot().listNodes())
    if (/^(body_paint|body_glass|wheel_tyre)$/.test(node.getName())) casts.push(node);
  const rough = await open(src);
  const roughly = thin(rough, 0.02),
    what = thin(doc, 0.0012),
    twin = Object.fromEntries(
      rough
        .getRoot()
        .listNodes()
        .map((n) => [n.getName(), n]),
    );
  for (const node of casts) {
    const from = twin[node.getName()].getMesh()?.listPrimitives()[0];
    if (!from) continue;
    const [index, pos] = compact(from.getIndices().getArray(), from.getAttribute('POSITION').getArray()),
      buffer = doc.getRoot().listBuffers()[0],
      acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer),
      name = node.getName().replace(/^\w+?_/, 'cast_');
    const prim = doc
      .createPrimitive()
      .setIndices(acc('SCALAR', index))
      .setAttribute('POSITION', acc('VEC3', pos));
    const copy = doc
      .createNode(name)
      .setMesh(doc.createMesh(name).addPrimitive(prim))
      .setMatrix(node.getMatrix());
    (node.getParentNode() || scene).addChild(copy);
  }
  await pack(doc, path.join(ASSETS, 'drive/car.glb'));
  console.log(kb(path.join(ASSETS, 'drive/car.glb')), what, '· the rough copy for the shadow:', roughly);
}
function compact(index, pos) {
  const seen = new Map(),
    out = [],
    I = new Uint16Array(index.length);
  index.forEach((v, i) => {
    const p = [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]],
      k = p.join();
    if (!seen.has(k)) {
      seen.set(k, seen.size);
      out.push(...p);
    }
    I[i] = seen.get(k);
  });
  return [I, new Float32Array(out)];
}

/* The buses, in metres: the painted parts get their picture sheet (colour, relief, gloss). Blender made the rough copy of the body. */
async function bus(dir) {
  for (const name of ['bus2', 'bus']) {
    const src = path.join(dir, `${name}_raw.glb`);
    if (!fs.existsSync(src)) continue;
    const doc = await open(src),
      root = doc.getRoot(),
      picture = (kind) =>
        doc
          .createTexture(kind)
          .setMimeType('image/png')
          .setImage(fs.readFileSync(path.join(dir, `${name}_${kind}.png`))),
      sheet = doc
        .createMaterial('sheet')
        .setBaseColorTexture(picture('colour'))
        .setNormalTexture(picture('normal'))
        .setMetallicRoughnessTexture(picture('orm'));
    for (const node of root.listNodes())
      if (/_(livery|led|dial|screenlit)$/.test(node.getName()))
        for (const p of node.getMesh().listPrimitives()) p.setMaterial(sheet);
    const rough = await open(src);
    thin(rough, 0.02);
    const what = thin(doc, 0.001);
    for (const node of rough.getRoot().listNodes()) {
      const end = /^(front|rear)_tyre$/.exec(node.getName())?.[1];
      if (!end) continue;
      const from = node.getMesh().listPrimitives()[0],
        [index, pos] = compact(from.getIndices().getArray(), from.getAttribute('POSITION').getArray()),
        acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(root.listBuffers()[0]),
        prim = doc
          .createPrimitive()
          .setIndices(acc('SCALAR', index))
          .setAttribute('POSITION', acc('VEC3', pos));
      root
        .listScenes()[0]
        .addChild(doc.createNode(`cast_${end}`).setMesh(doc.createMesh(end).addPrimitive(prim)));
    }
    const sharp = (await import('sharp')).default;
    await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 92 }));
    const file = path.join(ASSETS, `drive/${name}.glb`);
    await pack(doc, file, 14, { quantizeTexcoord: 14, quantizeColor: 8 });
    console.log(kb(file), what);
  }
}

/* ---------------- traffic, people, animals, aircraft: life.bin ---------------- */
/* in and out: "LIFE", length of a JSON head, the head, data. In: each model's vertices (24 bytes: position, normal, colour, limb) and
   triangles, plain. Out (version 2): the same, packed by meshoptimizer, and three lists of triangles over one set of vertices:
   full, about two fifths, about an eighth. */
const LODS = [0.42, 0.12],
  STRIDE = 24;
function life(src) {
  const b = fs.readFileSync(src),
    n = b.readUInt32LE(4),
    head = JSON.parse(b.subarray(8, 8 + n));
  if (head.version)
    throw new Error(`${src} is packed already: start from the file that tools/blender/life.py wrote`);
  const parts = [],
    models = [];
  let at = 0;
  const add = (u8) => {
    const o = { at, bytes: u8.length };
    parts.push(u8);
    at += u8.length;
    return o;
  };
  const totals = [0, 0, 0];
  for (const { v, i, verts, tris, ...m } of head.models) {
    const raw = b.subarray(8 + n + v, 8 + n + v + verts * STRIDE),
      pos = new Float32Array(verts * 3),
      att = new Float32Array(verts * 8);
    let full = Uint32Array.from({ length: tris * 3 }, (_, k) => b.readUInt16LE(8 + n + i + 2 * k));
    for (let k = 0; k < verts; k++)
      for (let q = 0; q < 3; q++) {
        pos[3 * k + q] = raw.readInt16LE(k * STRIDE + q * 2) / 32767;
        att[8 * k + q] = raw.readInt8(k * STRIDE + 8 + q) / 127;
        att[8 * k + 3 + q] = raw[k * STRIDE + 12 + q] / 255;
        att[8 * k + 6] = raw[k * STRIDE + 15]; // which tint or lamp
        const limb = raw.readInt16LE(k * STRIDE + 16); // which limb; of people, which bone
        att[8 * k + 7] = limb === 5 ? 5 + (raw.readInt16LE(k * STRIDE + 18) & 15) / 8 : limb;
      }
    const reach = (list) => {
        const r = [9, 9, 9, -9, -9, -9];
        for (const k of list)
          for (let q = 0; q < 3; q++) {
            r[q] = Math.min(r[q], pos[3 * k + q]);
            r[q + 3] = Math.max(r[q + 3], pos[3 * k + q]);
          }
        return r;
      },
      size = reach(full);
    const rougher = (part) => {
      for (; ; part *= 1.15) {
        const [list] = MeshoptSimplifier.simplifyWithAttributes(
          full,
          pos,
          3,
          att,
          8,
          [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 1, 1],
          null,
          Math.floor(tris * part) * 3,
          1,
          ['Permissive'],
        );
        // a wing tip or a tail may not go missing: more triangles until it fills the same space
        if (part > 0.6 || reach(list).every((c, q) => Math.abs(c - size[q]) < 0.08)) return list;
      }
    };
    const lists = [full, ...LODS.map(rougher)];
    // one order of vertices for all: as the full list meets them
    full = lists[0] = lists[0].slice();
    const [remap, used] = MeshoptEncoder.reorderMesh(full, true, true),
      sorted = new Uint8Array(used * STRIDE);
    for (let k = 0; k < verts; k++)
      if (remap[k] < used) sorted.set(raw.subarray(k * STRIDE, (k + 1) * STRIDE), remap[k] * STRIDE);
    for (let l = 1; l < lists.length; l++) {
      lists[l] = lists[l].map((k) => remap[k]);
      const [back, m2] = MeshoptEncoder.reorderMesh(lists[l], true, true), // best order of triangles …
        undo = new Uint32Array(m2);
      back.forEach((to, from) => to < m2 && (undo[to] = from));
      lists[l] = lists[l].map((k) => undo[k]); // … with the vertices left where they are
    }
    lists.forEach((l, k) => (totals[k] += l.length / 3));
    models.push({
      ...m,
      verts: used,
      v: add(MeshoptEncoder.encodeVertexBufferLevel(sorted, used, STRIDE, 3, 0)),
      lods: lists.map((l) => ({
        tris: l.length / 3,
        ...add(MeshoptEncoder.encodeIndexBuffer(new Uint8Array(new Uint16Array(l).buffer), l.length, 2)),
      })),
    });
  }
  let j = Buffer.from(JSON.stringify({ version: 2, stride: STRIDE, models }));
  j = Buffer.concat([j, Buffer.alloc((4 - ((j.length + 8) % 4)) % 4, ' ')]);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(j.length);
  const out = path.join(ASSETS, 'photo/life/life.bin');
  fs.writeFileSync(out, Buffer.concat([Buffer.from('LIFE'), len, j, ...parts]));
  console.log(kb(out), `${models.length} models, triangles: ${totals.join(' / ')}`);
}

/* ---------------- landmarks ---------------- */
/* materials keep their names (the page dresses them) and corners their place along the wall (it draws the windows) */
async function landmark(src) {
  const doc = await io.read(src),
    file = path.join(ASSETS, 'photo/landmarks', path.basename(src).replace('_raw', ''));
  await doc.transform(
    weld(),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'high',
      quantizePosition: 16,
      quantizeNormal: 10,
      quantizeTexcoord: 16,
    }),
  );
  fs.writeFileSync(file, await io.writeBinary(doc));
  console.log(kb(file));
}
/* ---------------- the architecture kit ---------------- */
/* in: what tools/blender/archkit/modules.py writes. Out (version 1): vertices and triangles packed, in an order the chip likes */
async function arch(dir) {
  const S = 28;
  for (const f of fs.readdirSync(dir).filter((q) => q.endsWith('_raw.bin'))) {
    const b = fs.readFileSync(path.join(dir, f)),
      n = b.readUInt32LE(4),
      head = JSON.parse(b.subarray(8, 8 + n)),
      v0 = 8 + n,
      i0 = v0 + head.verts * S,
      parts = [];
    let at = 0;
    const add = (u8) => {
      parts.push(u8);
      at += u8.length;
      return [at - u8.length, u8.length];
    };
    for (const c of head.cells)
      for (const l of c.lod) {
        const raw = b.subarray(v0 + l.v * S, v0 + (l.v + l.n) * S),
          list = Uint32Array.from({ length: l.m + l.g }, (_, k) => b.readUInt16LE(i0 + (l.i + k) * 2)),
          [remap, used] = MeshoptEncoder.reorderMesh(list.slice(), false, true), // only the vertices: the see-through panes stay last
          sorted = new Uint8Array(used * S);
        for (let k = 0; k < l.n; k++)
          if (remap[k] < used) sorted.set(raw.subarray(k * S, (k + 1) * S), remap[k] * S);
        const idx = new Uint16Array(list.map((k) => remap[k]));
        l.n = used;
        l.v = add(MeshoptEncoder.encodeVertexBufferLevel(sorted, used, S, 3, 0));
        l.i = add(MeshoptEncoder.encodeIndexBuffer(new Uint8Array(idx.buffer), idx.length, 2));
      }
    delete head.verts;
    delete head.index;
    let j = Buffer.from(JSON.stringify({ version: 1, stride: S, ...head }));
    j = Buffer.concat([j, Buffer.alloc((4 - ((j.length + 8) % 4)) % 4, ' ')]);
    const len = Buffer.alloc(4);
    len.writeUInt32LE(j.length);
    const out = path.join(ASSETS, 'photo/arch', f.replace('_raw', ''));
    fs.writeFileSync(out, Buffer.concat([Buffer.from('ARCH'), len, j, ...parts]));
    console.log(kb(out));
  }
}
/* ---------------- the railway ---------------- */
/* in: what tools/blender/rail writes. The models only: the pictures go through `sheet`, one at a time, as each takes a while */
async function rail(dir) {
  const to = path.join(ASSETS, 'photo/rail');
  for (const name of ['line', 'station', 'trains']) {
    const from = path.join(dir, `${name}_raw.glb`);
    if (!fs.existsSync(from)) continue;
    const doc = await open(from),
      file = path.join(to, `${name}.glb`);
    for (const m of doc.getRoot().listMaterials()) m.dispose(); // the page dresses them
    await pack(doc, file, 14, { quantizeTexcoord: 14, quantizeColor: 8 });
    console.log(kb(file));
  }
  const light = path.join(dir, 'hall.hdr');
  if (fs.existsSync(light)) fs.copyFileSync(light, path.join(to, 'hall.hdr'));
}
/** a picture as KTX2 (Basis Universal): it stays packed on the graphics chip, where it takes a quarter of the memory. Colours go the
    small way (ETC1S); normals, roughness and metal the exact way (UASTC), as blocks would show in every reflection */
async function sheet(file) {
  const { encodeToKTX2 } = await import('ktx2-encoder'),
    sharp = (await import('sharp')).default,
    name = path.basename(file, '.png'),
    colour = name.endsWith('colour'),
    pic = sharp(file),
    { width } = await pic.metadata();
  if (!colour && width > 1536) pic.resize(width / 2);
  const source = await pic.png().toBuffer(),
    say = console.log;
  console.log = () => {}; // the encoder talks a lot
  const out = await encodeToKTX2(new Uint8Array(source), {
    ...(colour
      ? { isUASTC: false, qualityLevel: 235, compressionLevel: 2 }
      : { isUASTC: true, enableRDO: true, rdoQualityLevel: 1.5, needSupercompression: true }),
    generateMipmap: true,
    isPerceptual: colour,
    isSetKTX2SRGBTransferFunc: colour,
    isNormalMap: false,
    imageDecoder: async (b) => {
      const { data, info } = await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      return { data: new Uint8Array(data), width: info.width, height: info.height };
    },
  });
  console.log = say;
  const to = path.join(ASSETS, 'photo/rail', `${name}.ktx2`);
  fs.writeFileSync(to, out);
  console.log(kb(to));
}
const [what, src] = process.argv.slice(2);
if (!src || !{ starship, car, bus, life, landmark, arch, rail, sheet }[what]) {
  console.error('usage: optimise.mjs starship|car|bus|life|landmark|arch|rail|sheet SOURCE');
  process.exit(1);
}
await { starship, car, bus, life, landmark, arch, rail, sheet }[what](path.resolve(src));
