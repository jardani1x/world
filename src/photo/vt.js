/* A small Mapbox Vector Tile reader: protobuf bytes → { layerName: { extent, features: [{ type, id, props, rings }] } }.
   rings: arrays of [x, y, x, y, …] in tile units. type: 1 point, 2 line, 3 polygon. No dependencies, runs in a worker or Node. */
export function decodeTile(buffer, wanted) {
  const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer),
    dv = new DataView(b.buffer, b.byteOffset, b.byteLength),
    utf = new TextDecoder();
  let p = 0;
  const varint = () => {
    let r = 0,
      m = 1,
      c;
    do {
      c = b[p++];
      r += (c & 0x7f) * m;
      m *= 128;
    } while (c >= 0x80);
    return r;
  };
  const zig = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
  const skip = (wire) => {
    if (wire === 0) varint();
    else if (wire === 1) p += 8;
    else if (wire === 2) {
      const n = varint();
      p += n;
    } else if (wire === 5) p += 4;
    else throw new Error('bad vector tile');
  };
  const out = {};
  const value = (end) => {
    let v = null;
    while (p < end) {
      const t = varint(),
        f = t >> 3;
      if (f === 1) {
        const n = varint();
        v = utf.decode(b.subarray(p, p + n));
        p += n;
      } else if (f === 2) {
        v = dv.getFloat32(p, true);
        p += 4;
      } else if (f === 3) {
        v = dv.getFloat64(p, true);
        p += 8;
      } else if (f === 4 || f === 5) v = varint();
      else if (f === 6) v = zig(varint());
      else if (f === 7) v = !!varint();
      else skip(t & 7);
    }
    return v;
  };
  const geometry = (end, type) => {
    const rings = [];
    let x = 0,
      y = 0,
      ring = null;
    while (p < end) {
      const c = varint(),
        cmd = c & 7,
        n = c >> 3;
      if (cmd === 7) continue;
      for (let i = 0; i < n; i++) {
        x += zig(varint());
        y += zig(varint());
        if (cmd === 1 && (type !== 1 || !ring)) {
          ring = [];
          rings.push(ring);
        }
        ring.push(x, y);
      }
    }
    return rings;
  };
  while (p < b.length) {
    const t = varint();
    if (t >> 3 !== 3) {
      skip(t & 7);
      continue;
    }
    const end = varint() + p,
      start = p;
    let name = '',
      extent = 4096;
    const keys = [],
      vals = [],
      feats = [];
    while (p < end) {
      const q = varint(),
        f = q >> 3;
      if (f === 1) {
        const n = varint();
        name = utf.decode(b.subarray(p, p + n));
        p += n;
      } else if (f === 2) {
        const n = varint();
        feats.push(p, p + n);
        p += n;
      } else if (f === 3) {
        const n = varint();
        keys.push(utf.decode(b.subarray(p, p + n)));
        p += n;
      } else if (f === 4) {
        const n = varint();
        vals.push(value(p + n));
      } else if (f === 5) extent = varint();
      else skip(q & 7);
    }
    void start;
    const after = p;
    if (!wanted || wanted.includes(name)) {
      const features = [];
      for (let i = 0; i < feats.length; i += 2) {
        p = feats[i];
        const fe = feats[i + 1];
        let id = 0,
          type = 0,
          g0 = 0,
          g1 = 0;
        const props = {};
        while (p < fe) {
          const q = varint(),
            f = q >> 3;
          if (f === 1) id = varint();
          else if (f === 2) {
            const e = varint() + p;
            while (p < e) {
              const k = keys[varint()];
              props[k] = vals[varint()];
            }
          } else if (f === 3) type = varint();
          else if (f === 4) {
            const n = varint();
            g0 = p;
            g1 = p + n;
            p += n;
          } else skip(q & 7);
        }
        p = g0;
        features.push({ type, id, props, rings: geometry(g1, type) });
      }
      out[name] = { extent, features };
    }
    p = after;
  }
  return out;
}
