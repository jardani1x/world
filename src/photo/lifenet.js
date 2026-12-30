/* The network that traffic and people move on, cut from the same OpenStreetMap tile as the streets (runs in the worker).
   Output, all typed arrays in tile metres (x east, z south):
     p, c, q   points, distance along the edge, left-hand normals (widened at bends)
     e         per edge: first point, point count, node a, node b, driving class, flags
     w, len    width and length of each edge
     n, nOff, nE, sig   nodes; edges leaving each node (edge * 2 + 1 when it is left backwards); nodes with traffic lights
     spots     x, z, clear radius, habitat: open places where animals can stand */
export const CLASS = { service: 1, minor: 2, tertiary: 3, secondary: 4, primary: 5, trunk: 6, motorway: 7 };
export const F = { ONEWAY: 1, LEFT: 4, RIGHT: 8, PATH: 16 }; // LEFT/RIGHT: that side can be walked on, seen along the edge
export const HABITAT = { farm: 1, wood: 2, park: 3, yard: 4 };

/** where people drive on the left: country boxes, good to a few km at borders */
export function drivesLeft(lon, lat) {
  const inb = (w, s, e, n) => lon >= w && lon <= e && lat >= s && lat <= n;
  if (inb(-11, 49.8, 2, 61)) return lat > 49.4 + (lon + 6) * 0.2; // Great Britain and Ireland, not France
  if (inb(95, -11, 155, 7.5)) return !(lon > 116.9 && lat > 4.7) && !(lon > 105 && lon < 109 && lat > 8); // Singapore, Malaysia, Indonesia, Papua
  if (inb(97.3, 5.6, 105.7, 20.5))
    return (
      !(lon > 102.6 && lat > 9.5 && lat < 14.4) &&
      !(lon > 100.6 && lat > 17.95) &&
      !(lon < 98.6 && lat > 16.4 && lat < 18)
    ); // Thailand
  if (inb(113.5, 22.1, 114.5, 22.52)) return true; // Hong Kong, Macau
  if (inb(122.9, 24, 131, 30) || inb(129.3, 30, 146, 45.6))
    return !(lon < 130.9 && lat > 34.8) && !(lon < 139 && lat > 41); // Japan
  if (inb(61, 5, 97.4, 37))
    return (
      !(lon < 70 && lat > 31) &&
      !(lon > 78.5 && lat > 30.5) &&
      !(lon > 85.5 && lat > 28) &&
      !(lon > 92.7 && lat < 22) &&
      !(lon < 62.5 && lat > 26)
    ); // South Asia
  if (inb(110, -50, 180, -11)) return !inb(163, -23, 168.6, -13); // Australia, New Zealand
  if (inb(11.7, -35, 41.9, 4.6))
    return (
      !(lon < 24 && lat > -17.4) && !(lon < 29.5 && lat > -12.2) && !(lon < 30.9 && lat > -4.5 && lat < -1.05)
    ); // southern and eastern Africa
  if (inb(32.2, 34.5, 34.7, 35.8) || inb(14.1, 35.7, 14.7, 36.1)) return true; // Cyprus, Malta
  return (
    inb(-78.5, 17.6, -76.1, 18.6) ||
    inb(-79.5, 23.4, -72.7, 27.3) ||
    inb(-62, 10, -57.8, 14.2) ||
    inb(-60.2, 1.2, -54, 8.6)
  ); // Jamaica, Bahamas, Trinidad to Barbados, Guyana and Suriname
}

/** the pieces of a line inside the tile square -H…H */
function cutLine(l, H) {
  const out = [];
  let cur = null;
  for (let i = 0; i + 3 < l.length; i += 2) {
    const x0 = l[i],
      z0 = l[i + 1],
      dx = l[i + 2] - x0,
      dz = l[i + 3] - z0;
    let a = 0,
      b = 1;
    for (const [p, d] of [
      [x0, dx],
      [z0, dz],
    ]) {
      if (Math.abs(d) < 1e-9) {
        if (Math.abs(p) > H) b = -1;
        continue;
      }
      const t0 = (-H - p) / d,
        t1 = (H - p) / d;
      a = Math.max(a, Math.min(t0, t1));
      b = Math.min(b, Math.max(t0, t1));
    }
    if (b <= a) {
      cur = null;
      continue;
    }
    if (!cur || a > 0) out.push((cur = [x0 + dx * a, z0 + dz * a]));
    cur.push(x0 + dx * b, z0 + dz * b);
    if (b < 1) cur = null;
  }
  return out;
}

export function buildNet({ lines, occ, land, town, H, lat, lon, rand }) {
  const key = (x, z) => `${Math.round(x * 5)},${Math.round(z * 5)}`,
    parts = [],
    uses = new Map();
  for (const r of lines) {
    const cls = CLASS[r.c] || 0,
      walk = r.c === 'path' || r.pave || r.c === 'service';
    if ((!cls && !walk) || r.kind === 6 || r.tunnel) continue;
    for (const l0 of cutLine(r.l, H)) {
      const l = [l0[0], l0[1]];
      for (let i = 2; i < l0.length; i += 2)
        if (Math.hypot(l0[i] - l[l.length - 2], l0[i + 1] - l[l.length - 1]) > 0.3) l.push(l0[i], l0[i + 1]);
      if (l.length < 4) continue;
      if (r.back) {
        const b = [];
        for (let i = l.length - 2; i >= 0; i -= 2) b.push(l[i], l[i + 1]);
        l.splice(0, l.length, ...b);
      }
      parts.push({ l, r, cls, walk });
      for (let i = 0; i < l.length; i += 2) {
        const k = key(l[i], l[i + 1]);
        uses.set(k, (uses.get(k) || 0) + (i === 0 || i === l.length - 2 ? 2 : 1));
      }
    }
  }
  const P = [],
    C = [],
    Q = [],
    E = [],
    W = [],
    LEN = [],
    N = [],
    ids = new Map(),
    arms = [];
  const node = (x, z) => {
    const k = key(x, z);
    let i = ids.get(k);
    if (i === undefined) {
      i = N.length / 2;
      ids.set(k, i);
      N.push(x, z);
      arms.push([]);
    }
    return i;
  };
  const add = (l, { r, cls, walk }) => {
    const n = l.length / 2,
      first = P.length / 2,
      e = W.length;
    const ok = [0, 0];
    let s = 0,
      tot = 0;
    const dirs = [];
    for (let i = 0; i < n - 1; i++) {
      const dx = l[2 * i + 2] - l[2 * i],
        dz = l[2 * i + 3] - l[2 * i + 1],
        d = Math.hypot(dx, dz);
      dirs.push([dx / d, dz / d, d]);
    }
    for (let i = 0; i < n; i++) {
      P.push(l[2 * i], l[2 * i + 1]);
      C.push(s);
      const a = dirs[Math.max(0, i - 1)],
        b = dirs[Math.min(n - 2, i)];
      let tx = a[0] + b[0],
        tz = a[1] + b[1];
      const t = Math.hypot(tx, tz) || 1;
      tx /= t;
      tz /= t;
      const m = 1 / Math.max(0.6, tx * b[0] + tz * b[1]);
      Q.push(tz * m, -tx * m);
      if (i < n - 1) s += dirs[i][2]; // left of travel, seen from above
    }
    // can each side be walked? sample the pavement line against the buildings and water
    const po = r.c === 'path' ? 0.45 : r.w / 2 + (r.pave ? 1.4 : 0.5);
    if (walk)
      for (let i = 0; i < n - 1; i++)
        for (let d = 1; d < dirs[i][2]; d += 4) {
          tot++;
          [1, -1].forEach((sd, k) => {
            const v = occ.at(
              l[2 * i] + dirs[i][0] * d + dirs[i][1] * po * sd,
              l[2 * i + 1] + dirs[i][1] * d - dirs[i][0] * po * sd,
            );
            if (v === 1 || (v === 3 && r.c !== 'path')) ok[k]++;
          });
        }
    const flags =
        (r.ow && cls ? F.ONEWAY : 0) |
        (walk && ok[0] <= tot * 0.12 ? F.LEFT : 0) |
        (walk && ok[1] <= tot * 0.12 ? F.RIGHT : 0) |
        (r.c === 'path' ? F.PATH : 0),
      a = node(l[0], l[1]),
      b = node(l[2 * n - 2], l[2 * n - 1]);
    E.push(first, n, a, b, cls, flags);
    W.push(r.w);
    LEN.push(s);
    arms[a].push(e * 2);
    arms[b].push(e * 2 + 1);
  };
  for (const q of parts) {
    let from = 0;
    for (let i = 2; i < q.l.length; i += 2)
      if (i === q.l.length - 2 || uses.get(key(q.l[i], q.l[i + 1])) > 1) {
        add(q.l.slice(from, i + 2), q);
        from = i;
      }
  }
  const nOff = new Int32Array(arms.length + 1),
    nE = [],
    sig = new Uint8Array(arms.length);
  arms.forEach((a, i) => {
    nOff[i] = nE.length;
    nE.push(...a);
    const c = a.map((v) => E[(v >> 1) * 6 + 4]).filter((v) => v > 0);
    sig[i] = c.length >= 3 && c.filter((v) => v >= 3).length >= 2 ? 1 : 0;
  });
  nOff[arms.length] = nE.length;

  // open spots for animals: nothing built, paved or wet around them
  const spots = [],
    step = 21,
    clear = (x, z, r) => {
      for (let k = 0; k < 8; k++)
        if (occ.at(x + Math.cos(k * 0.785) * r, z + Math.sin(k * 0.785) * r)) return false;
      return true;
    };
  for (let j = Math.ceil(-H / step); j * step < H; j++)
    for (let i = Math.ceil(-H / step); i * step < H; i++) {
      const s = Math.imul(i, 9176) ^ Math.imul(j, 51787),
        x = (i + rand(s, 1) * 0.8) * step,
        z = (j + rand(s, 2) * 0.8) * step;
      if (Math.abs(x) > H - 6 || Math.abs(z) > H - 6 || occ.at(x, z) || !clear(x, z, 3)) continue;
      let k = land.at(x, z);
      if (!k && town.at(x, z)) {
        let near = false;
        for (let q = 0; q < 8 && !near; q++)
          near = occ.at(x + Math.cos(q * 0.785) * 11, z + Math.sin(q * 0.785) * 11) === 1;
        if (near) k = HABITAT.yard;
      }
      if (!k || (k === HABITAT.yard && rand(s, 3) > 0.3)) continue;
      spots.push(x, z, clear(x, z, 14) && clear(x, z, 8) ? 12 : clear(x, z, 7) ? 6 : 2.6, k);
    }
  return {
    p: Float32Array.from(P),
    c: Float32Array.from(C),
    q: Float32Array.from(Q),
    e: Int32Array.from(E),
    w: Float32Array.from(W),
    len: Float32Array.from(LEN),
    n: Float32Array.from(N),
    nOff,
    nE: Int32Array.from(nE),
    sig,
    spots: Float32Array.from(spots),
    left: drivesLeft(lon, lat),
    H,
  };
}
