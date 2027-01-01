/* The Blender-made moving things (assets/photo/life/life.bin) as three.js geometry. tools/blender/life.py makes them and
   tools/models/optimise.mjs packs them with meshoptimizer: one set of vertices for each, and three lists of triangles to draw it
   with, from full detail to a rough shape for when it is a few pixels tall. */

/** px: length in pixels of the screen itself. Drawn smaller than this, the next rougher list will do. Of finer models (people) it will
    do at twice the size */
const ENOUGH = [42, 15];
export const lodFor = (px, fine = false) => {
  const size = fine ? px / 2 : px;
  return size > ENOUGH[0] ? 0 : size > ENOUGH[1] ? 1 : 2;
};

const get = async (base, name) => {
  const r = await fetch(`${base}/life/${name}${new URL(import.meta.url).search}`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const buf = await r.arrayBuffer(),
    dv = new DataView(buf),
    n = dv.getUint32(4, true);
  return {
    buf,
    tag: dv.getUint32(0, false),
    at: 8 + n,
    head: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))),
  };
};

/** how people move: a picture with the turn and place of every bone at every moment (tools/people/retarget.py) */
export async function loadMoves(T, base) {
  const { buf, tag, at, head } = await get(base, 'moves.bin');
  if (tag !== 0x4d4f5645) throw new Error('moves.bin is not a file of movements');
  const w = head.bones * 2,
    h = head.clips.length * (head.frames + 1),
    picture = new T.DataTexture(new Uint16Array(buf, at, w * h * 4), w, h, T.RGBAFormat, T.HalfFloatType);
  picture.minFilter = picture.magFilter = T.LinearFilter; // blends from moment to moment; across, only middles of points are read
  picture.needsUpdate = true;
  return {
    head,
    tMoves: { value: picture },
    uMoves: { value: new T.Vector4(1 / w, 1 / h, head.frames, 0.5 / Math.PI) },
    uIdle: { value: new T.Vector2(1 / head.clips[0].seconds, 1 / head.clips[1].seconds) },
  };
}

let file = null;
/** name → { scale, min, max (metres), attributes, index: [full, rougher, roughest] } */
export function loadModels(T, base) {
  return (file ||= (async () => {
    const [{ buf, tag, at: data, head }, { MeshoptDecoder }] = await Promise.all([
      get(base, 'life.bin'),
      import('three/addons/libs/meshopt_decoder.module.js'),
    ]);
    if (tag !== 0x4c494645) throw new Error('life.bin is not a model file');
    if (head.version !== 2) throw new Error(`life.bin is version ${head.version || 1}, not 2`);
    await MeshoptDecoder.ready;
    const part = ({ at, bytes }) => new Uint8Array(buf, data + at, bytes),
      out = {};
    for (const m of head.models) {
      const raw = new Uint8Array(m.verts * head.stride);
      MeshoptDecoder.decodeVertexBuffer(raw, m.verts, head.stride, part(m.v));
      // 24 bytes a vertex, as they lie in the file: position (and 2 bytes to spare), normal, colour + what it is, limb
      const short = new T.InterleavedBuffer(new Int16Array(raw.buffer), head.stride / 2),
        signed = new T.InterleavedBuffer(new Int8Array(raw.buffer), head.stride),
        plain = new T.InterleavedBuffer(raw, head.stride);
      out[m.name] = {
        ...m,
        attributes: {
          position: new T.InterleavedBufferAttribute(short, 3, 0, true),
          normal: new T.InterleavedBufferAttribute(signed, 3, 8, true),
          aC: new T.InterleavedBufferAttribute(plain, 4, 12, false),
          aL: new T.InterleavedBufferAttribute(short, 4, 8, false),
        },
        index: m.lods.map((l) => {
          const list = new Uint16Array(l.tris * 3);
          MeshoptDecoder.decodeIndexBuffer(new Uint8Array(list.buffer), list.length, 2, part(l));
          return new T.BufferAttribute(list, 1);
        }),
      };
    }
    return out;
  })().catch((e) => {
    file = null;
    throw e;
  }));
}
