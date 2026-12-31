/* Real landmarks in the photo view: which ones there are, and how a Blender model is laid on the building OpenStreetMap shows.
   Plain data and arithmetic, used by the background thread (citygen.js) and by the page (monuments.js).

   A model's own frame: x to its right, y ahead (`turn` is where "ahead" points: degrees clockwise from north), metres.
     clear   half width and half length of the rectangle in which generated buildings make way
     tall    only outlines at least this high count when the model is lined up; near: how far from `at` they may stand
     sym     2: the longest side of the outlines gives the direction (`long`: which way that is in the model); 3: three wings
             0: the direction is fixed, only the place is read off the map
     mids    how long the outlines are as a whole → where their middle lies along the model's long side, when that is not 0
     lower   on which side (y) the lower parts, over this height, stand: tells front from back where the shape alone does not
     walls   what a car runs into: rectangles x, y, half width, half length, and how far each is turned

   Measurements: tools/blender/landmarks.py. */
export const LANDMARKS = [
  {
    id: 'eiffel',
    name: 'Eiffel Tower',
    at: [2.2945, 48.85822],
    turn: 45,
    sym: 0,
    fixed: true,
    clear: [66, 66],
    walls: [
      [50, 50, 13, 13],
      [-50, 50, 13, 13],
      [50, -50, 13, 13],
      [-50, -50, 13, 13],
    ],
  },
  {
    id: 'sands',
    name: 'Marina Bay Sands',
    at: [103.8607, 1.2834],
    turn: 20,
    sym: 2,
    long: 'y',
    tall: 150,
    near: 200,
    mids: [
      [340, 0],
      [254, -20],
    ],
    clear: [44, 176],
    walls: [
      [16, 74, 31, 33],
      [12.5, -22, 28, 33],
      [9.5, -114, 25, 33],
    ],
  },
  {
    id: 'petronas',
    name: 'Petronas Towers',
    at: [101.7117, 3.1579],
    turn: 315,
    sym: 2,
    long: 'x',
    tall: 300,
    near: 90,
    lower: [100, -1],
    clear: [80, 42],
    walls: [[0, -2, 72, 28]],
  },
  {
    id: 'khalifa',
    name: 'Burj Khalifa',
    at: [55.2744, 25.1972],
    turn: 0,
    sym: 3,
    tall: 60,
    near: 60,
    clear: [64, 64],
    walls: [
      [0, 31, 11, 31],
      [-26.8, -15.5, 11, 31, 120],
      [26.8, -15.5, 11, 31, 240],
    ],
  },
  {
    id: 'opera',
    name: 'Sydney Opera House',
    at: [151.2153, -33.8568],
    turn: 12,
    sym: 2,
    long: 'y',
    tall: 0,
    near: 70,
    clear: [62, 93],
    walls: [[0, 10, 52, 78]],
  },
  {
    id: 'shard',
    name: 'The Shard',
    at: [-0.0865, 51.5045],
    turn: 0,
    sym: 0,
    tall: 200,
    near: 60,
    clear: [34, 32],
    walls: [[0, 0, 28, 27]],
  },
  {
    id: 'empire',
    name: 'Empire State Building',
    at: [-73.9857, 40.7484],
    turn: 29,
    sym: 2,
    long: 'x',
    tall: 200,
    near: 70,
    clear: [68, 32],
    walls: [[0, 0, 64.6, 28.5]],
  },
];

const D = Math.PI / 180;
/** a point of the model, in metres east and south of the landmark's middle; `turn` in degrees */
export const placed = (x, y, turn) => {
  const c = Math.cos(turn * D),
    s = Math.sin(turn * D);
  return [x * c + y * s, x * s - y * c];
};
/** and back: east and south → the model's x and y */
export const local = (e, s, turn) => {
  const c = Math.cos(turn * D),
    n = Math.sin(turn * D);
  return [e * c + s * n, e * n - s * c];
};

/** the inside of outlines [ring, holes…] (x east, z south) as evenly spread points */
function dots(polys, step) {
  const out = [];
  for (const rings of polys) {
    const r = rings[0];
    let x0 = 1e9,
      x1 = -1e9,
      z0 = 1e9,
      z1 = -1e9;
    for (let i = 0; i < r.length; i += 2) {
      x0 = Math.min(x0, r[i]);
      x1 = Math.max(x1, r[i]);
      z0 = Math.min(z0, r[i + 1]);
      z1 = Math.max(z1, r[i + 1]);
    }
    for (let x = x0 + step / 2; x < x1; x += step)
      for (let z = z0 + step / 2; z < z1; z += step) {
        let odd = false;
        for (const q of rings)
          for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2)
            if (
              q[i + 1] > z !== q[j + 1] > z &&
              x < ((q[j] - q[i]) * (z - q[i + 1])) / (q[j + 1] - q[i + 1]) + q[i]
            )
              odd = !odd;
        if (odd) out.push([x, z]);
      }
  }
  return out;
}
const apart = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** Lay a landmark on the map. x, z: where the list puts it; outlines: [{ rings, h }] around it, same frame.
    → { x, z, turn, by }: by says whether the place came from the map's outlines or from the list. */
export function lay(m, x, z, outlines) {
  const plain = { x, z, turn: m.turn, by: 'list' };
  if (m.fixed) return plain;
  const middle = (r) => {
      let a = 0,
        b = 0;
      for (let i = 0; i < r.length; i += 2) {
        a += r[i];
        b += r[i + 1];
      }
      return [(2 * a) / r.length, (2 * b) / r.length];
    },
    close = outlines.filter((o) => {
      const [a, b] = middle(o.rings[0]);
      return Math.hypot(a - x, b - z) < m.near;
    }),
    P = dots(
      close.filter((o) => o.h >= m.tall).map((o) => o.rings),
      2,
    );
  if (P.length < 60) return plain; // under 240 m²: not the building we are after
  let cx = 0,
    cz = 0;
  for (const p of P) {
    cx += p[0] / P.length;
    cz += p[1] / P.length;
  }
  let turn = m.turn;
  if (m.sym) {
    // which way the points spread: twice or three times round the circle, so that opposite ends or all three wings add up
    let re = 0,
      im = 0,
      all = 0;
    for (const [px, pz] of P) {
      const r = Math.hypot(px - cx, pz - cz) ** m.sym,
        a = Math.atan2(px - cx, -(pz - cz)) * m.sym; // clockwise from north
      re += r * Math.cos(a);
      im += r * Math.sin(a);
      all += r;
    }
    if (Math.hypot(re, im) / all < 0.12) return plain; // as good as round: the outline says nothing about direction
    const a = Math.atan2(im, re) / D / m.sym - (m.long === 'x' ? 90 : 0);
    for (let k = 0, best = 1e9; k < m.sym; k++) {
      const t = (a + (k * 360) / m.sym + 720) % 360;
      if (apart(t, m.turn) < best) {
        best = apart(t, m.turn);
        turn = t;
      }
    }
  }
  if (m.sym !== 3) {
    // the middle of the whole length and width; a heavy end does not pull it aside
    let a0 = 1e9,
      a1 = -1e9,
      b0 = 1e9,
      b1 = -1e9;
    for (const [px, pz] of P) {
      const [a, b] = local(px - cx, pz - cz, turn);
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    const a = (a0 + a1) / 2;
    let b = (b0 + b1) / 2;
    if (m.mids)
      b -= m.mids.reduce((p, q) => (Math.abs(q[0] - (b1 - b0)) < Math.abs(p[0] - (b1 - b0)) ? q : p))[1];
    const [e, s] = placed(a, b, turn);
    cx += e;
    cz += s;
  }
  if (m.lower) {
    const low = dots(
      close.filter((o) => o.h >= m.lower[0] && o.h < m.tall).map((o) => o.rings),
      2,
    );
    let y = 0;
    for (const p of low) y += local(p[0] - cx, p[1] - cz, turn)[1];
    if (low.length > 60 && Math.abs(y / low.length) > 8 && Math.sign(y) !== m.lower[1])
      turn = (turn + 180) % 360;
  }
  return { x: cx, z: cz, turn, by: 'map' };
}
