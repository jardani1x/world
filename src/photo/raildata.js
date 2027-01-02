/* The railway as numbers: where its tracks, piers and stations are, and where its trains would be at a given moment. Pure, no drawing
   and no DOM: read by rail.js, by city.js for the background threads, and by the tests. tools/rail made the files.
   Tracks are chains of samples about ten metres apart. Plane frame: metres, x east, z south of (lon0, lat0).
   The trains are SIMULATED from a made-up timetable: this is not where the real ones are. */
export const RAILWAYS = [{ id: 'singapore', box: [103.6, 1.22, 104.02, 1.47] }];
export const GROUND = 1,
  VIADUCT = 2,
  DRAWN = 4,
  LEFT = 8,
  RIGHT = 16;
export const BAY = 11.4,
  EDGE = 2.6, // from the middle of a track to the parapet
  SOFFIT = -2.7; // the underside of a viaduct, from the top of the rails
const KY = 110574,
  kx = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

/** the railway whose box a place lies in, or null */
export const railwayAt = (lng, lat, edge = 0.03) =>
  RAILWAYS.find(
    ({ box: b }) => lng > b[0] - edge && lng < b[2] + edge && lat > b[1] - edge && lat < b[3] + edge,
  ) || null;

/** the two files → { chains, stations, x, z, h, way, left, right, kind, piers, … }, one number per sample */
export function unpack(head, buf) {
  const n = head.samples,
    p = head.piers;
  let at = 0;
  const take = (A, m) => {
      const a = new A(buf.slice(at, at + m * A.BYTES_PER_ELEMENT));
      at += m * A.BYTES_PER_ELEMENT;
      return a;
    },
    px = take(Int32Array, p),
    pz = take(Int32Array, p),
    bx = take(Int16Array, n),
    bz = take(Int16Array, n),
    hh = take(Uint16Array, n),
    ph = take(Uint16Array, p),
    turn = take(Int16Array, p),
    left = take(Uint8Array, n),
    right = take(Uint8Array, n),
    kind = take(Uint8Array, n),
    sort = take(Uint8Array, p);
  if (at !== buf.byteLength) throw new Error('the railway file has another length than its index says');
  const D = {
    ...head,
    x: new Float64Array(n),
    z: new Float64Array(n),
    h: Float32Array.from(hh, (v) => v / 100),
    way: new Float32Array(n),
    left: Float32Array.from(left, (v) => v / 25),
    right: Float32Array.from(right, (v) => v / 25),
    kind,
    of: new Uint8Array(n), // which chain
    poles: Array.from({ length: p }, (_, i) => ({
      x: px[i] / 100,
      z: pz[i] / 100,
      h: ph[i] / 100,
      turn: turn[i] / 1e4,
      two: (sort[i] & 3) === 1,
      hall: !!(sort[i] & 4),
    })),
  };
  for (const [ci, c] of head.chains.entries()) {
    let [x, z, dx, dz] = c.at;
    for (let i = 0; i < c.n; i++) {
      const o = c.first + i;
      if (i) {
        if (i > 1) {
          dx += bx[o];
          dz += bz[o];
        }
        x += dx;
        z += dz;
      }
      D.x[o] = x / 100;
      D.z[o] = z / 100;
      D.of[o] = ci;
    }
    for (let o = c.first, e = c.first + c.n - 1; o <= e; o++) {
      const a = Math.max(c.first, o - 1),
        b = Math.min(e, o + 1);
      D.way[o] = Math.atan2(D.z[b] - D.z[a], D.x[b] - D.x[a]);
    }
  }
  D.kx = kx(head.lat0);
  return D;
}
/** metres → a place on the world's square map (0 … 1), and back */
export const toMerc = (D, x, z) => {
  const lon = D.lon0 + x / D.kx,
    lat = D.lat0 - z / KY;
  return [lon / 360 + 0.5, 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)];
};
export const fromMerc = (D, mx, my) => [
  ((mx - 0.5) * 360 - D.lon0) * D.kx,
  (D.lat0 - (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI) * KY,
];
/** a place on a chain, s metres from its start → { x, z, h, way, kind, i } */
export function along(D, c, s) {
  const q = Math.min(c.n - 1.0001, Math.max(0, s / c.step)),
    i = Math.floor(q),
    f = q - i,
    a = c.first + i,
    b = a + 1;
  let turn = D.way[b] - D.way[a];
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn < -Math.PI) turn += 2 * Math.PI;
  return {
    x: D.x[a] + (D.x[b] - D.x[a]) * f,
    z: D.z[a] + (D.z[b] - D.z[a]) * f,
    h: D.h[a] + (D.h[b] - D.h[a]) * f,
    way: D.way[a] + turn * f,
    kind: D.kind[f < 0.5 ? a : b],
    i: a,
    f,
  };
}

/* ---------------- stations ---------------- */
/** each storey of a station with what stands on it: { tracks: [{ c, s, off }], platforms: [{ a, b, side, gap }], lo, hi, h, … }. off: to
    the right of the station's direction; s: where on the chain the middle of the platform lies; dir: 1 if the chain runs along it */
export function storeys(D, st) {
  const [ux, uz] = st.dir,
    tracks = st.tracks.map(([ci, off]) => {
      const c = D.chains[ci],
        X = st.at[0] - uz * off,
        Z = st.at[1] + ux * off;
      let best = 1e9,
        at = 0;
      for (let i = 0; i < c.n; i++) {
        const d = (D.x[c.first + i] - X) ** 2 + (D.z[c.first + i] - Z) ** 2;
        if (d < best) [best, at] = [d, i];
      }
      const o = c.first + at,
        w = D.way[o],
        s = at * c.step + (X - D.x[o]) * Math.cos(w) + (Z - D.z[o]) * Math.sin(w);
      return { ci, c, off, s, h: D.h[o], dir: Math.cos(w) * ux + Math.sin(w) * uz > 0 ? 1 : -1 };
    }),
    out = [];
  for (const t of tracks) {
    const level = out.find((l) => Math.abs(l.h - t.h) < 2);
    if (level) level.tracks.push(t);
    else out.push({ h: t.h, tracks: [t], platforms: [] });
  }
  for (const l of out) {
    l.lo = Math.min(...l.tracks.map((t) => t.off)) - EDGE;
    l.hi = Math.max(...l.tracks.map((t) => t.off)) + EDGE;
  }
  for (const [ci, side, other] of st.platforms) {
    const a = tracks.find((t) => t.ci === ci),
      b = tracks.find((t) => t.ci === other) || null,
      l = out.find((q) => q.tracks.includes(a));
    l.platforms.push({ a, b, side, gap: b ? b.off - a.off : 0 });
    if (!b) {
      if (side > 0) l.hi = Math.max(l.hi, a.off + OUTER);
      else l.lo = Math.min(l.lo, a.off - OUTER);
    }
  }
  return out;
}
export const OUTER = 9.3; // a platform beside the tracks: from the middle of the track to its parapet

/* ---------------- what the background thread needs for one tile (citygen.js) ---------------- */
/** in metres from the tile's middle (x east, z south): lines [x, z, h, …] of drawn track, piers as boxes, halls as four corners, and the
    places where stations stand. null if the railway does not come near */
export function forTile(D, { z, x, y }, size) {
  const n = 2 ** z,
    half = size / 2 + 60,
    [x0, z0] = fromMerc(D, (x + 0.5) / n, (y + 0.5) / n),
    // the tile's metres are those of a ball and ours are not: up to 0.7 % apart
    [mx, mz] = toMerc(D, x0 + 1000, z0 + 1000),
    fx = ((mx * n - x - 0.5) * size) / 1000,
    fz = ((mz * n - y - 0.5) * size) / 1000,
    lines = [],
    piers = [],
    halls = [],
    stops = [];
  for (const c of D.chains) {
    let run = null;
    for (let i = 0; i < c.n; i++) {
      const o = c.first + i,
        X = (D.x[o] - x0) * fx,
        Z = (D.z[o] - z0) * fz;
      if (D.kind[o] & DRAWN && Math.abs(X) < half && Math.abs(Z) < half) {
        if (!run) lines.push((run = []));
        run.push(X, Z, D.h[o]);
      } else run = null;
    }
  }
  for (const p of D.poles) {
    const X = (p.x - x0) * fx,
      Z = (p.z - z0) * fz;
    if (Math.abs(X) < half && Math.abs(Z) < half)
      piers.push([X, Z, p.turn, p.two ? 1.15 : 0.85, p.two ? 1 : 0.85, p.h]);
  }
  for (const st of D.stations) {
    const X = (st.at[0] - x0) * fx,
      Z = (st.at[1] - z0) * fz;
    if (Math.abs(X) > half + 120 || Math.abs(Z) > half + 120) continue;
    const [ux, uz] = st.dir,
      lo = st.tracks[0][1] - EDGE - 1,
      hi = st.tracks.at(-1)[1] + EDGE + 1,
      box = (a, b, l, r) =>
        [
          [a, l],
          [b, l],
          [b, r],
          [a, r],
        ].map(([u, v]) => [X + ux * u - uz * v, Z + uz * u + ux * v]);
    stops.push(box(-st.len / 2, st.len / 2, lo, hi));
    if (st.hall)
      halls.push({
        h: st.h,
        ring: box(st.hall[0] * BAY, (st.hall[0] + st.hall[1]) * BAY, lo + 1.5, hi - 1.5),
      });
  }
  return lines.length || stops.length ? { lines, piers, halls, stops } : null;
}

/* ---------------- the made-up timetable ---------------- */
export const TOP_SPEED = 80 / 3.6,
  PULL = 1.0, // m/s², also when braking
  STOP = 32, // s at a platform
  HEADWAY = 180; // s from one train to the next
/** when a train that left at 0 is where: [{ t, s, stop }] per halt, t = arrival */
export function table(c) {
  if (c.table) return c.table;
  const rows = [];
  let t = 0;
  c.halts.forEach((s, i) => {
    if (i) t += STOP + ride(s - c.halts[i - 1]);
    rows.push({ t, s });
  });
  return (c.table = { rows, all: t + STOP });
}
const ride = (d) => {
  const ramp = TOP_SPEED ** 2 / PULL; // speeding up and braking together
  return d >= ramp ? (d - ramp) / TOP_SPEED + (2 * TOP_SPEED) / PULL : 2 * Math.sqrt(d / PULL);
};
/** how far a train is after t seconds of a ride of d metres, and how fast */
function ridden(d, t) {
  const all = ride(d);
  if (t <= 0) return [0, 0];
  if (t >= all) return [d, 0];
  const top = Math.min(TOP_SPEED, Math.sqrt(d * PULL)),
    up = top / PULL;
  if (t < up) return [(PULL * t * t) / 2, PULL * t];
  if (t > all - up) return [d - (PULL * (all - t) ** 2) / 2, PULL * (all - t)];
  return [(top * up) / 2 + top * (t - up), top];
}
/** place and speed on its chain, `age` seconds after it stood at its first platform; null when it is not in service */
export function run(c, age) {
  const { rows, all } = table(c);
  if (age < 0 || age > all) return null;
  let i = 0;
  while (i + 1 < rows.length && rows[i + 1].t <= age) i++;
  const r = rows[i],
    from = i + 1 < rows.length ? age - (rows[i].t + STOP) : 0;
  if (from <= 0 || i + 1 >= rows.length) return { s: r.s, v: 0, stop: i };
  const [d, v] = ridden(rows[i + 1].s - r.s, from);
  return { s: r.s + d, v, stop: -1 };
}
/** the trains of a chain at a moment (seconds): { s, v, stop, id } */
export function trainsOn(c, now, ci = 0) {
  const { all } = table(c),
    out = [],
    shift = (ci * 47) % HEADWAY,
    first = Math.ceil((now - shift - all) / HEADWAY),
    last = Math.floor((now - shift) / HEADWAY);
  for (let k = first; k <= last; k++) {
    const r = run(c, now - shift - k * HEADWAY);
    if (r) out.push({ ...r, id: ci * 1009 + (((k % 997) + 997) % 997) });
  }
  return out;
}
/** six cars, from the first to the last: how far behind the middle of the train each one's middle lies, and whether it has a cab.
    Doors stand 5.7 m apart along the whole train, so that they meet the doors of the platform */
export const CARS = [58.05, 34.2, 11.4, -11.4, -34.2, -58.05].map((at, i) => ({ at, cab: !i || i === 5 }));
