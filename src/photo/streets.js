/* What belongs to a street besides its asphalt: kerbs that stop where another street comes in, and zebra crossings where streets meet.
   The map knows neither, so these are worked out from how the streets lie, and are made up in that sense. Pure: used by the worker. */

const CELL = 24;
/** every stretch of carriageway, so that "is this place on another street?" is quick. roads: [{ l: [x, z, …], w, kind }] */
export function carriageways(roads) {
  const bins = new Map();
  roads.forEach((r, id) => {
    if (!(r.kind > 0 && r.kind < 6)) return;
    for (let i = 2; i < r.l.length; i += 2) {
      const s = [r.l[i - 2], r.l[i - 1], r.l[i], r.l[i + 1], r.w / 2, id],
        m = r.w / 2;
      for (
        let a = Math.floor((Math.min(s[0], s[2]) - m) / CELL);
        a <= Math.floor((Math.max(s[0], s[2]) + m) / CELL);
        a++
      )
        for (
          let b = Math.floor((Math.min(s[1], s[3]) - m) / CELL);
          b <= Math.floor((Math.max(s[1], s[3]) + m) / CELL);
          b++
        ) {
          const k = a * 65536 + b;
          let q = bins.get(k);
          if (!q) bins.set(k, (q = []));
          q.push(s);
        }
    }
  });
  /** does (x, z) lie on a street other than number id? */
  return (x, z, id) => {
    const q = bins.get(Math.floor(x / CELL) * 65536 + Math.floor(z / CELL));
    if (!q) return false;
    for (const [ax, az, bx, bz, half, other] of q) {
      if (other === id) continue;
      const dx = bx - ax,
        dz = bz - az,
        l = dx * dx + dz * dz || 1,
        t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) < half - 0.1) return true;
    }
    return false;
  };
}

/** A street's line with points added where a side street's mouth begins and ends, and for every point whether its right and its left
    edge is open there → { p: [x, z, …], open: [right, left, …] (0 or 1) } */
export function mouths(line, w, taken, id) {
  const p = [],
    open = [],
    half = w / 2 + 0.45,
    put = (x, z, r, l) => {
      p.push(x, z);
      open.push(r, l);
    };
  for (let i = 2; i < line.length; i += 2) {
    const ax = line[i - 2],
      az = line[i - 1],
      dx = line[i] - ax,
      dz = line[i + 1] - az,
      len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = (-dz / len) * half,
      nz = (dx / len) * half,
      at = (t) => [
        taken(ax + dx * t + nx, az + dz * t + nz, id) ? 1 : 0,
        taken(ax + dx * t - nx, az + dz * t - nz, id) ? 1 : 0,
      ],
      n = Math.max(1, Math.ceil(len / 1.5));
    let was = at(0);
    put(ax, az, ...was);
    for (let k = 1; k <= n; k++) {
      const now = at(k / n);
      if (now[0] !== was[0] || now[1] !== was[1]) {
        let a = (k - 1) / n,
          b = k / n;
        for (let j = 0; j < 4; j++) {
          const m = (a + b) / 2,
            q = at(m);
          if (q[0] === was[0] && q[1] === was[1]) a = m;
          else b = m;
        }
        put(ax + dx * a, az + dz * a, ...was);
        if (k < n) put(ax + dx * b, az + dz * b, ...now);
        was = now;
      }
    }
    if (i === line.length - 2) put(line[i], line[i + 1], ...was);
  }
  return { p, open };
}

/** part of a line, from so many metres along it to so many */
function part(l, from, to) {
  const o = [];
  let s = 0;
  for (let i = 2; i < l.length; i += 2) {
    const ax = l[i - 2],
      az = l[i - 1],
      dx = l[i] - ax,
      dz = l[i + 1] - az,
      d = Math.hypot(dx, dz);
    if (d > 0.01 && s + d > from && s < to) {
      const a = Math.max(0, (from - s) / d),
        b = Math.min(1, (to - s) / d);
      if (!o.length) o.push(ax + dx * a, az + dz * a);
      o.push(ax + dx * b, az + dz * b);
    }
    s += d;
  }
  return { l: o, whole: s };
}
const turned = (l) => {
  const o = [];
  for (let i = l.length - 2; i >= 0; i -= 2) o.push(l[i], l[i + 1]);
  return o;
};

/** zebra crossings on the larger streets, just outside the places where three or more ways meet → [{ l, w }] and the stop lines */
export function crossings(roads) {
  const at = new Map(),
    key = (x, z) => `${Math.round(x * 2)},${Math.round(z * 2)}`,
    arm = (r, i, dir) => {
      const k = key(r.l[i], r.l[i + 1]);
      if (!at.has(k)) at.set(k, []);
      at.get(k).push({ r, i, dir });
    };
  for (const r of roads) {
    if (!(r.kind > 0 && r.kind < 6)) continue;
    for (let i = 0; i < r.l.length; i += 2) {
      if (i) arm(r, i, -1);
      if (i < r.l.length - 2) arm(r, i, 1);
    }
  }
  const zebra = [],
    stop = [];
  for (const arms of at.values()) {
    if (arms.length < 3) continue;
    for (const a of arms) {
      if (a.r.kind < 3 || a.r.kind > 4 || !a.r.pave) continue;
      const others = arms.filter((b) => b.r !== a.r && b.r.w >= 6);
      if (!others.length) continue;
      const out = a.dir > 0 ? a.r.l.slice(a.i) : turned(a.r.l.slice(0, a.i + 2)),
        from = Math.max(...others.map((b) => b.r.w / 2)) + 2.6,
        z = part(out, from, from + 3);
      if (z.whole < from + 9 || z.l.length < 4) continue;
      zebra.push({ l: z.l, w: a.r.w - 0.5 });
      const s = part(out, from + 4.2, from + 4.55);
      if (s.l.length >= 4) stop.push({ l: s.l, w: a.r.w - 0.5, ow: a.r.ow });
    }
  }
  return { zebra, stop };
}
