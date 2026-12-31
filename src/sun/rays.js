/* The walls of a town, sorted so that a ray finds the ones in its way quickly. A grid of squares lies over the view; each square lists
   the walls that touch it. buildGrid() makes the two pictures the graphics chip reads (tracer.js); hit() walks them the same way in
   plain JavaScript, for the tests. Pure. */
export const SEG_W = 1024; // width of the picture with the walls; each wall takes two dots
export const CELL = 12; // metres

/** tiles: [{ x, z, rays }] with the tile's middle in the scene; colour(surface, tint) → [r, g, b] a wall throws back.
    → { x0, z0, cell, n, grid: n × n × (first, count, top, 0), segs: (x0, z0, x1, z1)(foot, top, colour, 0) …, top, walls } */
export function buildGrid(tiles, cx, cz, n, colour, cell = CELL) {
  const x0 = Math.round(cx / cell) * cell - (n * cell) / 2,
    z0 = Math.round(cz / cell) * cell - (n * cell) / 2,
    grid = new Float32Array(n * n * 4),
    count = new Uint32Array(n * n + 1);
  let top = 0,
    walls = 0;
  /* every square a wall passes through: Amanatides and Woo's walk */
  const walk = (ax, az, bx, bz, each) => {
    let u = (ax - x0) / cell,
      v = (az - z0) / cell;
    const du = (bx - ax) / cell,
      dv = (bz - az) / cell,
      m = Math.floor(u + du),
      k = Math.floor(v + dv);
    let i = Math.floor(u),
      j = Math.floor(v);
    const si = du > 0 ? 1 : -1,
      sj = dv > 0 ? 1 : -1,
      ti = du ? Math.abs(1 / du) : Infinity,
      tj = dv ? Math.abs(1 / dv) : Infinity;
    u = du ? (du > 0 ? i + 1 - u : u - i) * ti : Infinity;
    v = dv ? (dv > 0 ? j + 1 - v : v - j) * tj : Infinity;
    for (let left = Math.abs(m - i) + Math.abs(k - j) + 1; left > 0; left--) {
      if (i >= 0 && j >= 0 && i < n && j < n) each(j * n + i);
      if (u < v) {
        i += si;
        u += ti;
      } else {
        j += sj;
        v += tj;
      }
    }
  };
  const all = (each) => {
    for (const t of tiles) {
      const r = t.rays;
      for (let o = 0; o < r.length; o += 8) {
        const ax = r[o] + t.x,
          az = r[o + 1] + t.z,
          bx = r[o + 2] + t.x,
          bz = r[o + 3] + t.z,
          far = x0 + n * cell,
          deep = z0 + n * cell;
        if (
          (ax < x0 && bx < x0) ||
          (ax > far && bx > far) ||
          (az < z0 && bz < z0) ||
          (az > deep && bz > deep)
        )
          continue;
        each(ax, az, bx, bz, r, o);
      }
    }
  };
  all((ax, az, bx, bz) => {
    walls++;
    walk(ax, az, bx, bz, (c) => count[c + 1]++);
  });
  for (let c = 0; c < n * n; c++) count[c + 1] += count[c];
  const refs = count[n * n],
    rows = Math.max(1, Math.ceil((refs * 2) / SEG_W)),
    segs = new Float32Array(rows * SEG_W * 4),
    next = count.slice();
  all((ax, az, bx, bz, r, o) => {
    const c = colour(r[o + 7], r[o + 6]),
      q = c.map((v) => Math.min(255, Math.max(0, Math.round(Math.sqrt(v) * 255)))), // as square roots: dark walls need the finer steps
      packed = q[0] + q[1] * 256 + q[2] * 65536;
    top = Math.max(top, r[o + 5]);
    walk(ax, az, bx, bz, (k) => {
      segs.set([ax, az, bx, bz, r[o + 4], r[o + 5], packed, r[o + 7]], next[k]++ * 8);
      grid[k * 4 + 2] = Math.max(grid[k * 4 + 2], r[o + 5]);
    });
  });
  for (let c = 0; c < n * n; c++) {
    grid[c * 4] = count[c];
    grid[c * 4 + 1] = count[c + 1] - count[c];
  }
  return { x0, z0, cell, n, grid, segs, rows, top, walls, refs };
}

/** the first wall a ray meets: { t, seg } or null. o: start, d: direction (unit length), far: how far it may go */
export function hit(g, o, d, far = 4000, any = false) {
  const flat = Math.hypot(d[0], d[2]);
  if (flat < 1e-4) return null;
  let i = Math.floor((o[0] - g.x0) / g.cell),
    j = Math.floor((o[2] - g.z0) / g.cell),
    t = 0;
  const si = d[0] > 0 ? 1 : -1,
    sj = d[2] > 0 ? 1 : -1,
    ti = d[0] ? g.cell / Math.abs(d[0]) : Infinity,
    tj = d[2] ? g.cell / Math.abs(d[2]) : Infinity;
  let u = d[0] ? (g.x0 + (i + (si > 0 ? 1 : 0)) * g.cell - o[0]) / d[0] : Infinity,
    v = d[2] ? (g.z0 + (j + (sj > 0 ? 1 : 0)) * g.cell - o[2]) / d[2] : Infinity;
  let best = null;
  while (i >= 0 && j >= 0 && i < g.n && j < g.n) {
    const out = Math.min(u, v),
      k = (j * g.n + i) * 4,
      ya = o[1] + d[1] * t,
      yb = o[1] + d[1] * out;
    if (d[1] >= 0 && ya > g.top) return best;
    if (g.grid[k + 1] && Math.min(ya, yb) < g.grid[k + 2])
      for (let s = g.grid[k], e = s + g.grid[k + 1]; s < e; s++) {
        const q = s * 8,
          ex = g.segs[q + 2] - g.segs[q],
          ez = g.segs[q + 3] - g.segs[q + 1],
          ax = g.segs[q] - o[0],
          az = g.segs[q + 1] - o[2],
          den = d[0] * ez - d[2] * ex,
          T = (ax * ez - az * ex) / den,
          w = (ax * d[2] - az * d[0]) / den,
          y = o[1] + d[1] * T;
        if (T > 1e-3 && T < far && w >= 0 && w <= 1 && y > g.segs[q + 4] && y < g.segs[q + 5]) {
          if (any) return { t: T, seg: s };
          if (!best || T < best.t) best = { t: T, seg: s };
        }
      }
    if ((best && best.t <= out) || out > far) return best;
    t = out;
    if (u < v) {
      i += si;
      u += ti;
    } else {
      j += sj;
      v += tj;
    }
  }
  return best;
}
