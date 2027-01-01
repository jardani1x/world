#!/usr/bin/env node
/* Makes what every city in the Unity project (unity/) is built with, from the site's own assets: façade parts, surfaces and trees.
   Only needed after something in assets/photo/arch, assets/photo/kit or trees.mjs has changed:  npm ci && node tools/unity/kit.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { L, LAYERS, PARTS } from '../../src/photo/citygen.js';
import { unpack } from '../../src/photo/facades.js';
import { pack } from './city.mjs';
import { leafPictures, STRIDE, trees } from './trees.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  FROM = path.join(ROOT, 'assets/photo'),
  TO = path.join(ROOT, 'unity/Assets/World'),
  two = (i) => String(i).padStart(2, '0');
const dir = (...p) => {
  const d = path.join(TO, ...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

/* ---------------- parts ---------------- */
async function parts() {
  await MeshoptDecoder.ready;
  const cells = [],
    vertices = [],
    index = [],
    // for each layer (L): where its 16 cells begin, its blank wall (the gable is the next one), its front door
    table = new Int32Array(LAYERS * 3).fill(-1),
    special = {};
  let verts = 0,
    many = 0;
  for (const name of [...Object.keys(PARTS), 'shop', 'blank', 'entry', 'roof']) {
    const b = fs.readFileSync(path.join(FROM, 'arch', `${name}.bin`)),
      f = unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), MeshoptDecoder),
      first = cells.length;
    if (f.stride !== 28) throw new Error(`${name}: ${f.stride} bytes a corner, not 28`);
    if (name in L) table[L[name] * 3] = first;
    else special[name] = first;
    if (name === 'blank' || name === 'entry')
      f.names.forEach((n, i) => {
        const at = L[n] * 3 + (name === 'blank' ? 1 : 2);
        if (n in L && table[at] < 0) table[at] = first + i;
      });
    for (const c of f.cells) {
      const lods = c.lod.flatMap((l) => {
        const o = [verts + l.first, l.n, many + l.at, l.m, l.g];
        return o;
      });
      cells.push([f.bw, f.sh, c.in || 0, c.out || 0, ...lods]);
    }
    vertices.push(f.data);
    // each cell's corners count from its own first one; and Unity's triangles run the other way round
    const own = new Uint16Array(f.index.length);
    for (const c of f.cells)
      for (const l of c.lod)
        for (let t = l.at; t < l.at + l.m + l.g; t += 3) {
          own[t] = f.index[t] - l.first;
          own[t + 1] = f.index[t + 2] - l.first;
          own[t + 2] = f.index[t + 1] - l.first;
        }
    index.push(own);
    verts += f.data.length / 28;
    many += own.length;
  }
  const joined = new Uint8Array(verts * 28),
    list = new Uint16Array(many);
  let v = 0,
    i = 0;
  for (const a of vertices) {
    joined.set(a, v);
    v += a.length;
  }
  for (const a of index) {
    list.set(a, i);
    i += a.length;
  }
  const bytes = pack({
    CELL: Float32Array.from(cells.flat()),
    TABL: table,
    ROOF: Int32Array.of(special.roof),
    VERT: joined,
    INDX: list,
  });
  fs.writeFileSync(path.join(dir('Kit'), 'parts.bytes'), bytes);
  console.log(
    `parts: ${cells.length} cells, ${verts} corners, ${(many / 3) | 0} triangles, ${bytes.length} bytes`,
  );
}

/* ---------------- surfaces ---------------- */
const jpg = (im, file, quality = 92) =>
  im.jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(file);
const raw = (file) => sharp(file).raw().toBuffer({ resolveWithObject: true });

async function surfaces() {
  const walls = dir('Textures', 'Layers~', 'Walls'),
    arch = dir('Textures', 'Layers~', 'Parts');
  for (let i = 0; i < LAYERS; i++) {
    await jpg(sharp(path.join(FROM, `kit/1024/a_${two(i)}.webp`)), path.join(walls, `a_${two(i)}.jpg`), 88);
    await jpg(sharp(path.join(FROM, `kit/1024/b_${two(i)}.webp`)), path.join(walls, `b_${two(i)}.jpg`));
  }
  for (let i = 0; i < 16; i++) {
    const a = await raw(path.join(FROM, `arch/1024/pbr_a_${two(i)}.webp`)),
      b = await raw(path.join(FROM, `arch/1024/pbr_b_${two(i)}.webp`)),
      n = a.info.width,
      m = b.info.width,
      bn = b.info.channels,
      grey = (k, q) => b.data[(k * m * m + q) * bn], // four grey pictures, one on top of the other
      rgb = Buffer.alloc(n * n * 3),
      bump = Buffer.alloc(m * m * 3),
      rest = Buffer.alloc(n * n * 3);
    for (let q = 0; q < n * n; q++) {
      for (let k = 0; k < 3; k++) rgb[q * 3 + k] = a.data[q * a.info.channels + k];
      rest[q * 3] = a.data[q * a.info.channels + 3];
      const at = Math.floor((Math.floor(q / n) * m) / n) * m + Math.floor(((q % n) * m) / n);
      rest[q * 3 + 1] = grey(3, at);
    }
    for (let q = 0; q < m * m; q++) for (let k = 0; k < 3; k++) bump[q * 3 + k] = grey(k, q);
    const pic = (d, s) => sharp(d, { raw: { width: s, height: s, channels: 3 } });
    await jpg(pic(rgb, n), path.join(arch, `a_${two(i)}.jpg`)); // √(shade ÷ 4)
    await jpg(pic(bump, m), path.join(arch, `b_${two(i)}.jpg`)); // bump right, bump up, roughness
    await jpg(pic(rest, n), path.join(arch, `c_${two(i)}.jpg`), 85); // light that reaches it, metal
  }
  const w = await raw(path.join(FROM, 'arch/1024/wear.webp')),
    m = w.info.width,
    out = Buffer.alloc(m * m * 4);
  for (let q = 0; q < m * m; q++)
    for (let k = 0; k < 4; k++) out[q * 4 + k] = w.data[(k * m * m + q) * w.info.channels];
  await sharp(out, { raw: { width: m, height: m, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(dir('Textures'), 'wear.png'));
}

/* ---------------- trees ---------------- */
async function forest() {
  const list = trees(),
    cells = [],
    V = [],
    I = [];
  for (const t of list) {
    cells.push(V.length / STRIDE, t.vertices.length / STRIDE, I.length, t.index.length);
    for (const v of t.vertices) V.push(v);
    for (const v of t.index) I.push(v);
  }
  fs.writeFileSync(
    path.join(dir('Kit'), 'trees.bytes'),
    pack({ CELL: Int32Array.from(cells), VERT: Float32Array.from(V), INDX: Uint16Array.from(I) }),
  );
  console.log('trees:', list.map((t) => t.index.length / 3).join(', '), 'triangles');
  const N = 512,
    to = dir('Textures'),
    out = Buffer.alloc(N * N * 16);
  for (const [i, [svg, back]] of leafPictures(N).entries()) {
    const im = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer(),
      // the colour goes on under the clear parts, so that small copies of the picture get no dark edge
      full = await sharp(Buffer.from(svg)).flatten({ background: back }).raw().toBuffer();
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const o = ((y + (i > 1 ? N : 0)) * N * 2 + x + (i % 2 ? N : 0)) * 4,
          q = y * N + x;
        for (let k = 0; k < 3; k++) out[o + k] = full[q * 3 + k];
        out[o + 3] = im[q * 4 + 3];
      }
  }
  await sharp(out, { raw: { width: N * 2, height: N * 2, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(to, 'leaves.png'));
  await sharp(path.join(FROM, 'kit/512/trees_a.webp'))
    .png({ compressionLevel: 9 })
    .toFile(path.join(to, 'far_a.png'));
  await jpg(sharp(path.join(FROM, 'kit/1024/trees_n.webp')), path.join(to, 'far_n.jpg'));
}
await parts();
await surfaces();
await forest();
