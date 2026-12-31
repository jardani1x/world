/* The Blender-made moving things (assets/photo/life/life.bin) as three.js geometry. tools/blender/life.py makes them and
   tools/models/optimise.mjs packs them with meshoptimizer: one set of vertices for each, and three lists of triangles to draw it
   with, from full detail to a rough shape for when it is a few pixels tall. */

/** px: length in pixels of the screen itself. Drawn smaller than this, the next rougher list will do */
const ENOUGH = [42, 15];
export const lodFor = (px) => (px > ENOUGH[0] ? 0 : px > ENOUGH[1] ? 1 : 2);

let file = null;
/** name → { scale, min, max (metres), attributes, index: [full, rougher, roughest] } */
export function loadModels(T, base) {
  return (file ||= (async () => {
    const [r, { MeshoptDecoder }] = await Promise.all([
      fetch(`${base}/life/life.bin${new URL(import.meta.url).search}`),
      import('three/addons/libs/meshopt_decoder.module.js'),
    ]);
    if (!r.ok) throw new Error(`life.bin: HTTP ${r.status}`);
    const buf = await r.arrayBuffer(),
      dv = new DataView(buf);
    if (dv.getUint32(0, false) !== 0x4c494645) throw new Error('life.bin is not a model file');
    const n = dv.getUint32(4, true),
      head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
    if (head.version !== 2) throw new Error(`life.bin is version ${head.version || 1}, not 2`);
    await MeshoptDecoder.ready;
    const part = ({ at, bytes }) => new Uint8Array(buf, 8 + n + at, bytes),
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
