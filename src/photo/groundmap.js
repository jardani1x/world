/* Sharp ground from a blurry satellite picture. The picture has one dot per 10 m, so near the ground it is a smear, and
   roofs and roads bleed into the lawns beside them. For one map tile this
     1. takes out what the 3D map draws itself (roofs, roads, building shadows) and fills those dots from open ground nearby
     2. decides what each dot is: tree canopy, grass, bare earth or paving, helped by the parks and woods on the map
     3. keeps a clean colour for each kind, so an edge between forest and earth can be drawn as an edge, not a gradient
   shaders.js (land) then draws the kinds with fine textures in the satellite's own colours. Pure functions, no DOM. */
const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v),
  ss = (a, b, v) => {
    const t = c01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
const EDGE = 8; // dots
export const KIND = { canopy: 0, grass: 1, soil: 2, paved: 3 };

/** fills the dots with little weight from their weighted surroundings (a pyramid, so any gap size costs the same) */
export function fillIn(rgb, w, n) {
  const lv = [{ c: rgb, w, n }];
  while (lv[lv.length - 1].n > 1) {
    const a = lv[lv.length - 1],
      m = a.n >> 1,
      c = new Float32Array(m * m * 3),
      v = new Float32Array(m * m);
    for (let y = 0; y < m; y++)
      for (let x = 0; x < m; x++) {
        let r = 0,
          g = 0,
          b = 0,
          s = 0;
        for (let k = 0; k < 4; k++) {
          const i = (y * 2 + (k >> 1)) * a.n + x * 2 + (k & 1),
            t = a.w[i];
          r += a.c[i * 3] * t;
          g += a.c[i * 3 + 1] * t;
          b += a.c[i * 3 + 2] * t;
          s += t;
        }
        const o = y * m + x;
        if (s > 1e-6) {
          c[o * 3] = r / s;
          c[o * 3 + 1] = g / s;
          c[o * 3 + 2] = b / s;
        }
        v[o] = Math.min(1, s);
      }
    lv.push({ c, w: v, n: m });
  }
  for (let l = lv.length - 2; l >= 0; l--) {
    const a = lv[l],
      p = lv[l + 1],
      m = p.n;
    for (let y = 0; y < a.n; y++)
      for (let x = 0; x < a.n; x++) {
        const o = y * a.n + x,
          t = a.w[o];
        if (t >= 1) continue;
        const fx = Math.max(0, Math.min(m - 1, x / 2 - 0.25)),
          fy = Math.max(0, Math.min(m - 1, y / 2 - 0.25)),
          x0 = fx | 0,
          y0 = fy | 0,
          x1 = Math.min(m - 1, x0 + 1),
          y1 = Math.min(m - 1, y0 + 1),
          tx = fx - x0,
          ty = fy - y0;
        const A = (y0 * m + x0) * 3,
          B = (y0 * m + x1) * 3,
          C = (y1 * m + x0) * 3,
          D = (y1 * m + x1) * 3,
          i = o * 3;
        for (let k = 0; k < 3; k++)
          a.c[i + k] =
            a.c[i + k] * t +
            (1 - t) *
              ((p.c[A + k] * (1 - tx) + p.c[B + k] * tx) * (1 - ty) +
                (p.c[C + k] * (1 - tx) + p.c[D + k] * tx) * ty);
      }
  }
  return rgb;
}
const blur = (a, n) => {
  const t = new Float32Array(n * n),
    o = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      t[i] = (a[y * n + Math.max(0, x - 1)] + 2 * a[i] + a[y * n + Math.min(n - 1, x + 1)]) / 4;
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      o[y * n + x] =
        (t[Math.max(0, y - 1) * n + x] + 2 * t[y * n + x] + t[Math.min(n - 1, y + 1) * n + x]) / 4;
  return o;
};

/** every dot joins the most even of its four corners, so a border three dots wide becomes one dot wide (Kuwahara's filter) */
export function crisp(c, n, share = 0.9) {
  const m = new Float32Array(n * n * 3),
    dev = new Float32Array(n * n),
    o = Float32Array.from(c),
    at = (v) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      // mean and spread of the 3 x 3 dots around each dot
      let r = 0,
        g = 0,
        b = 0,
        q = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const k = (at(y + j) * n + at(x + i)) * 3,
            R = c[k],
            G = c[k + 1],
            B = c[k + 2];
          r += R;
          g += G;
          b += B;
          q += R * R + G * G + B * B;
        }
      const k = y * n + x;
      m[k * 3] = r / 9;
      m[k * 3 + 1] = g / 9;
      m[k * 3 + 2] = b / 9;
      dev[k] = q / 9 - (r * r + g * g + b * b) / 81;
    }
  for (let y = 1; y < n - 1; y++)
    for (let x = 1; x < n - 1; x++) {
      let best = -1,
        v = Infinity;
      for (let d = 0; d < 4; d++) {
        const k = at(y + (d >> 1) * 2 - 1) * n + at(x + (d & 1) * 2 - 1);
        if (dev[k] < v) {
          v = dev[k];
          best = k;
        }
      }
      const k = (y * n + x) * 3,
        t = share * Math.min(1, Math.min(x, y, n - 1 - x, n - 1 - y) / EDGE);
      for (let z = 0; z < 3; z++) o[k + z] = c[k + z] * (1 - t) + m[best * 3 + z] * t;
    }
  return o;
}

/** what a colour is most likely to be, as four shares that add up to 1. town: 0…1, how built-up the place is */
export function kindOf(r, g, b, town, out = [0, 0, 0, 0]) {
  const s = r + g + b + 1e-3,
    lum = s / 3,
    green = (2 * g - r - b) / s,
    warm = (r - b) / s;
  const dark = 1 - ss(50, 86, lum),
    pond = ss(0.05, 0.13, -warm);
  const canopy =
    Math.max(dark * ss(0.03, 0.12, green), (1 - ss(34, 52, lum)) * ss(-0.01, 0.06, green)) * (1 - pond);
  const soil = (1 - canopy) * ss(0.08, 0.19, warm) * (1 - ss(0.07, 0.17, green)),
    grass = (1 - canopy - soil) * ss(0.015, 0.075, green) * (1 - 0.8 * ss(185, 225, lum)) * (1 - pond * dark),
    rest = Math.max(0, 1 - canopy - soil - grass);
  out[0] = canopy;
  out[1] = grass;
  const flat = Math.max(town, pond * dark);
  out[2] = soil + rest * (1 - flat);
  out[3] = rest * flat;
  return out; // grey in the open is rock or sand, in a town it is paving
}

/**
 * @param px   RGBA bytes of the satellite tile, n x n
 * @param occ  grid of the tile: 1 building, 2 road, 3 water
 * @param hint grid of the tile: 1 wood, 2 park or grass, 3 sand
 * @param town coarse grid, 1 near buildings
 * @returns { n, m, col, kind, pal }: clean colour (n², RGBA), shares of the four kinds (n², RGBA), colour of each kind (4 layers of m², RGBA)
 */
export function groundMap(px, n, { occ, hint, town }) {
  const N = n * n,
    B = new Float32Array(N),
    R = new Float32Array(N),
    W = new Float32Array(N),
    T = new Float32Array(N),
    per = new Float32Array(N),
    k = n / occ.n;
  for (let j = 0; j < occ.n; j++) {
    const y = (j * k) | 0;
    for (let i = 0; i < occ.n; i++) {
      const o = y * n + ((i * k) | 0),
        v = occ.a[j * occ.n + i];
      per[o]++;
      if (v === 1) B[o]++;
      else if (v === 2) R[o]++;
      else if (v === 3) W[o]++;
    }
  }
  for (let i = 0; i < N; i++) {
    const q = 1 / (per[i] || 1);
    B[i] *= q;
    R[i] *= q;
    W[i] *= q;
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      T[y * n + x] = town.a[((((y + 0.5) / n) * town.n) | 0) * town.n + ((((x + 0.5) / n) * town.n) | 0)]
        ? 1
        : 0;
  const b1 = blur(B, n),
    r1 = blur(R, n),
    w1 = blur(W, n),
    b2 = blur(b1, n),
    b3 = blur(b2, n),
    tw = blur(blur(T, n), n),
    w = new Float32Array(N);
  let c = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const r = (c[i * 3] = px[i * 4]),
      g = (c[i * 3 + 1] = px[i * 4 + 1]),
      b = (c[i * 3 + 2] = px[i * 4 + 2]),
      s = r + g + b + 1e-3;
    let v = c01(1 - 1.4 * b1[i] - 1.2 * b2[i] - 1.6 * b3[i] - 0.95 * r1[i] - 1.2 * w1[i]);
    v = v ** 4;
    if (b3[i] > 0.02 && s < 190 && (2 * g - r - b) / s < 0.14) v *= 0.12; // a building's shadow, not dark ground
    const x = i % n,
      y = (i / n) | 0,
      e = Math.min(x, y, n - 1 - x, n - 1 - y);
    if (e < EDGE) v = Math.max(v, (1 - e / EDGE) ** 2); // towards its border a tile keeps the picture as it is, so neighbouring tiles meet
    w[i] = Math.max(1e-5, v);
  }
  const own = Float32Array.from(w);
  fillIn(c, w, n);
  c = crisp(crisp(c, n), n, 0.7);

  const kind = new Uint8Array(N * 4),
    K = [0, 1, 2, 3].map(() => new Float32Array(N)),
    q = [0, 0, 0, 0],
    hk = hint.n / n;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x,
        h = hint.a[(((y + 0.5) * hk) | 0) * hint.n + (((x + 0.5) * hk) | 0)];
      kindOf(
        c[i * 3],
        c[i * 3 + 1],
        c[i * 3 + 2],
        0.5 + (tw[i] - 0.5) * Math.min(1, Math.min(x, y, n - 1 - x, n - 1 - y) / EDGE),
        q,
      ); // a tile cannot see the town next door
      const move = (to, from, share) => {
        for (const f of from) {
          const d = q[f] * share;
          q[f] -= d;
          q[to] += d;
        }
      };
      if (h === 1) move(0, [1, 3], 0.85);
      else if (h === 2) move(1, [2, 3], 0.7);
      else if (h === 3) move(2, [0, 1, 3], 0.9); // the map knows woods, parks and beaches better than one dot does
      for (let t = 0; t < 4; t++) {
        K[t][i] = q[t];
        kind[i * 4 + t] = Math.round(q[t] * 255);
      }
    }
  // each kind's own colour nearby, taken from the dots that are clearly that kind
  const m = n >> 1,
    pal = new Uint8Array(m * m * 16),
    mean = [0, 0, 0];
  for (let i = 0; i < N; i++) for (let t = 0; t < 3; t++) mean[t] += c[i * 3 + t] / N;
  for (let t = 0; t < 4; t++) {
    const pc = new Float32Array(m * m * 3),
      pw = new Float32Array(m * m);
    let any = 0;
    for (let y = 0; y < m; y++)
      for (let x = 0; x < m; x++) {
        let s = 0;
        const o = y * m + x;
        for (let d = 0; d < 4; d++) {
          const i = (y * 2 + (d >> 1)) * n + x * 2 + (d & 1),
            v = (0.004 + ss(0.5, 0.97, K[t][i])) * K[t][i] * (0.1 + 0.9 * own[i]);
          s += v;
          for (let z = 0; z < 3; z++) pc[o * 3 + z] += c[i * 3 + z] * v;
        }
        if (s > 1e-6) for (let z = 0; z < 3; z++) pc[o * 3 + z] /= s;
        pw[o] = Math.min(0.9, s);
        any += s;
      }
    if (any > 0.5) fillIn(pc, pw, m);
    else for (let i = 0; i < m * m * 3; i++) pc[i] = mean[i % 3];
    for (let y = 0; y < m; y++)
      for (let x = 0; x < m; x++) {
        const i = y * m + x,
          o = (t * m * m + i) * 4,
          j = (y * 2 * n + x * 2) * 3,
          u = Math.min(1, (Math.min(x, y, m - 1 - x, m - 1 - y) * 2) / EDGE);
        for (let z = 0; z < 3; z++) pal[o + z] = pc[i * 3 + z] * u + c[j + z] * (1 - u);
        pal[o + 3] = 255;
      }
  }
  const col = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    col[i * 4] = c[i * 3];
    col[i * 4 + 1] = c[i * 3 + 1];
    col[i * 4 + 2] = c[i * 3 + 2];
    col[i * 4 + 3] = 255;
  }
  return { n, m, col, kind, pal };
}

/** four independent smooth random patterns that repeat, n² RGBA: the irregular borders and patches of the ground (spread evenly over 0…255) */
export function reliefNoise(n = 256, seed = 7) {
  const out = new Uint8Array(n * n * 4),
    rnd = (i, j, s) => {
      let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(s, 83492791);
      h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
      return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
    };
  const layer = (c, sd) => {
    const a = new Float32Array(n * n),
      q = n / c;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = (x / q) | 0,
          j = (y / q) | 0,
          u = x / q - i,
          v = y / q - j,
          U = u * u * (3 - 2 * u),
          V = v * v * (3 - 2 * v),
          f = (p, r) => rnd(p % c, r % c, sd);
        a[y * n + x] =
          (f(i, j) * (1 - U) + f(i + 1, j) * U) * (1 - V) + (f(i, j + 1) * (1 - U) + f(i + 1, j + 1) * U) * V;
      }
    return a;
  };
  [
    [8, 16, 32, 64],
    [8, 16, 32, 64],
    [4, 8, 16, 32, 64],
    [16, 32, 64, 128],
  ].forEach((cells, ch) => {
    const a = new Float32Array(n * n);
    cells.forEach((c, i) => {
      const l = layer(c, seed + ch * 11 + i);
      for (let k = 0; k < a.length; k++) a[k] += (l[k] - 0.5) * 0.62 ** i;
    });
    let m = 0,
      v = 0;
    for (const x of a) m += x / a.length;
    for (let k = 0; k < a.length; k++) {
      a[k] -= m;
      v += a[k] * a[k];
    }
    v = Math.sqrt(v / a.length);
    for (let k = 0; k < a.length; k++) out[k * 4 + ch] = Math.max(0, Math.min(255, 127.5 + (a[k] / v) * 62));
  });
  return out;
}
