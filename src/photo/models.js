/* The Blender-made moving things (assets/photo/life/life.bin, written by tools/blender/life.py) as three.js geometry. */
let file = null;
export function loadModels(T, base) {
  return (file ||= (async () => {
    const r = await fetch(`${base}/life/life.bin${new URL(import.meta.url).search}`);
    if (!r.ok) throw new Error(`life.bin: HTTP ${r.status}`);
    const buf = await r.arrayBuffer(),
      dv = new DataView(buf);
    if (dv.getUint32(0, false) !== 0x4c494645) throw new Error('life.bin is not a model file');
    const n = dv.getUint32(4, true),
      head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))),
      at = 8 + n,
      out = {};
    for (const m of head.models) {
      const k = m.verts,
        st = head.stride,
        p = new Int16Array(k * 4),
        nn = new Int8Array(k * 4),
        c = new Uint8Array(k * 4),
        l = new Int16Array(k * 4);
      for (let i = 0; i < k; i++) {
        const o = at + m.v + i * st;
        for (let q = 0; q < 4; q++) {
          p[4 * i + q] = q < 3 ? dv.getInt16(o + q * 2, true) : 0;
          nn[4 * i + q] = dv.getInt8(o + 8 + q);
          c[4 * i + q] = dv.getUint8(o + 12 + q);
          l[4 * i + q] = dv.getInt16(o + 16 + q * 2, true);
        }
      }
      out[m.name] = {
        ...m,
        attributes: {
          position: new T.BufferAttribute(p, 4, true),
          normal: new T.BufferAttribute(nn, 4, true),
          aC: new T.BufferAttribute(c, 4, false),
          aL: new T.BufferAttribute(l, 4, false),
        },
        index: new T.BufferAttribute(new Uint16Array(buf.slice(at + m.i, at + m.i + m.tris * 6)), 1),
      };
    }
    return out;
  })().catch((e) => {
    file = null;
    throw e;
  }));
}
