/* Reads the plain PNG pictures that heights come in: 8 bits a colour, not interlaced, no palette. No dependencies. */
import zlib from 'node:zlib';

export function readPng(b) {
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let at = 8,
    width = 0,
    height = 0,
    channels = 0;
  const parts = [];
  while (at < b.length) {
    const n = b.readUInt32BE(at),
      type = b.toString('latin1', at + 4, at + 8),
      d = b.subarray(at + 8, at + 8 + n);
    if (type === 'IHDR') {
      width = d.readUInt32BE(0);
      height = d.readUInt32BE(4);
      channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[d[9]];
      if (d[8] !== 8 || !channels || d[12]) throw new Error('a kind of PNG that is not read here');
    } else if (type === 'IDAT') parts.push(d);
    else if (type === 'IEND') break;
    at += n + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)),
    row = width * channels,
    data = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const kind = raw[y * (row + 1)],
      o = y * row;
    for (let i = 0; i < row; i++) {
      const a = i >= channels ? data[o + i - channels] : 0,
        u = y ? data[o + i - row] : 0,
        c = y && i >= channels ? data[o + i - row - channels] : 0;
      let p = 0;
      if (kind === 1) p = a;
      else if (kind === 2) p = u;
      else if (kind === 3) p = (a + u) >> 1;
      else if (kind === 4) {
        const q = a + u - c,
          da = Math.abs(q - a),
          du = Math.abs(q - u),
          dc = Math.abs(q - c);
        p = da <= du && da <= dc ? a : du <= dc ? u : c;
      }
      data[o + i] = raw[y * (row + 1) + 1 + i] + p;
    }
  }
  return { width, height, channels, data };
}
