/* Heights of the ground around the car, from the same elevation tiles the map's mountains use. Pure functions; run in the worker.
   The tiles hold one height per ~19 m and, in towns, bumps from roofs and trees, so they are cleaned and smoothed first. */
const EARTH = 40030173.6; // metres round the equator, as in the rest of the map (2π × 6371008.8)
export const GRID = 768,
  CELL = 8; // samples per side, metres apart: a square of about 6 km

/** which elevation tiles are needed for a square centred on a mercator point */
export function plan(mx, my, zoom) {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my))),
    s = 1 / (EARTH * Math.cos(lat)),
    cm = CELL * s,
    i0 = Math.round(mx / cm) - GRID / 2,
    j0 = Math.round(my / cm) - GRID / 2,
    n = 2 ** zoom,
    pad = 120 * s,
    t = (v) => Math.floor(v * n);
  const x0 = t(i0 * cm - pad),
    x1 = t((i0 + GRID) * cm + pad),
    y0 = Math.max(0, t(j0 * cm - pad)),
    y1 = Math.min(n - 1, t((j0 + GRID) * cm + pad)),
    tiles = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push({ x, y });
  return { cm, i0, j0, x0, x1, y0, y1, zoom, tiles, lat };
}
/** pictures: Map "x/y" → RGBA bytes of a 256 px Terrarium tile */
export function relief(p, pictures) {
  const W = (p.x1 - p.x0 + 1) * 256,
    H = (p.y1 - p.y0 + 1) * 256,
    a = new Float32Array(W * H).fill(NaN);
  let got = 0;
  for (const { x, y } of p.tiles) {
    const d = pictures.get(`${x}/${y}`);
    if (!d) continue;
    got++;
    const ox = (x - p.x0) * 256,
      oy = (y - p.y0) * 256;
    for (let j = 0; j < 256; j++)
      for (let i = 0; i < 256; i++) {
        const o = (j * 256 + i) * 4;
        a[(oy + j) * W + ox + i] = d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768;
      }
  }
  if (!got) return null;
  let mean = 0,
    k = 0;
  for (const v of a)
    if (v === v) {
      mean += v;
      k++;
    }
  mean /= k;
  for (let i = 0; i < a.length; i++) if (a[i] !== a[i]) a[i] = mean;
  // single wild dots (a damaged tile, a browser that blurs pictures it reads) are replaced by their neighbours' middle value
  const b = Float32Array.from(a),
    m = new Float32Array(9);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x,
        e = (a[i - 1] + a[i + 1] + a[i - W] + a[i + W]) / 4;
      if (Math.abs(a[i] - e) < 25) continue;
      let q = 0;
      for (let j = -1; j <= 1; j++) for (let l = -1; l <= 1; l++) m[q++] = a[i + j * W + l];
      m.sort();
      b[i] = Math.abs(a[i] - m[4]) > 25 ? m[4] : a[i];
    }
  // smoothing about 40 m wide: three box blurs are close to a bell curve
  const px = (EARTH * Math.cos(p.lat)) / 2 ** p.zoom / 256,
    r = Math.max(1, Math.round(40 / px));
  const c = b,
    t = new Float32Array(W * H);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < H; y++) {
      let s = 0;
      for (let i = -r; i <= r; i++) s += c[y * W + Math.min(W - 1, Math.max(0, i))];
      for (let x = 0; x < W; x++) {
        t[y * W + x] = s / (2 * r + 1);
        s += c[y * W + Math.min(W - 1, x + r + 1)] - c[y * W + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) s += t[Math.min(H - 1, Math.max(0, i)) * W + x];
      for (let y = 0; y < H; y++) {
        c[y * W + x] = s / (2 * r + 1);
        s += t[Math.min(H - 1, y + r + 1) * W + x] - t[Math.max(0, y - r) * W + x];
      }
    }
  }
  // onto the grid, with a smooth (cubic B-spline) reading so wheels feel no facets
  const out = new Float32Array(GRID * GRID),
    n = 2 ** p.zoom * 256,
    w = (f) => [
      (1 - f) ** 3 / 6,
      (3 * f ** 3 - 6 * f * f + 4) / 6,
      (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6,
      f ** 3 / 6,
    ],
    col = [];
  for (let i = 0; i < GRID; i++) {
    const X = (p.i0 + i) * p.cm * n - p.x0 * 256 - 0.5,
      x = Math.floor(X);
    col.push([x, w(X - x)]);
  }
  for (let j = 0; j < GRID; j++) {
    const Y = (p.j0 + j) * p.cm * n - p.y0 * 256 - 0.5,
      y = Math.floor(Y),
      wy = w(Y - y);
    for (let i = 0; i < GRID; i++) {
      const [x, wx] = col[i];
      let v = 0;
      for (let q = 0; q < 4; q++) {
        const o = Math.min(H - 1, Math.max(0, y - 1 + q)) * W;
        let h = 0;
        for (let l = 0; l < 4; l++) h += c[o + Math.min(W - 1, Math.max(0, x - 1 + l))] * wx[l];
        v += h * wy[q];
      }
      out[j * GRID + i] = v;
    }
  }
  return { data: out, n: GRID, cm: p.cm, mx0: p.i0 * p.cm, my0: p.j0 * p.cm };
}
