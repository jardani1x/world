/* The four kinds of trees as meshes for the Unity project: trunk, limbs and leaf cards, in two levels of detail. Far away the pictures of
   tools/blender/trees.py stand in for them, so crowns have the same places here as there. Unity's frame (y up, triangles run clockwise
   seen from their front), a tree is 1 high and stands at 0.
   A corner: place 3, normal 3, picture 2, then: 1 = leaf 0 = bark, how much light gets there, how far the wind moves it, a number at random */
const { sin, cos, PI, sqrt, hypot, abs, min, max } = Math;
export const STRIDE = 12;

const random = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k],
  cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  unit = (a) => {
    const l = hypot(...a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** collects one mesh */
function mesh(seed) {
  const V = [],
    I = [],
    r = random(seed);
  const M = {
    V,
    I,
    r,
    gauss: () => sqrt(-2 * Math.log(1 - r() + 1e-12)) * cos(2 * PI * r()),
    corner(p, n, u, v, leaf, light, sway, any) {
      V.push(...p, ...n, u, v, leaf, light, sway, any);
      return V.length / STRIDE - 1;
    },
    /** a tapering limb from a to b */
    limb(a, b, ra, rb, sides, pieces, wobble = 0) {
      const dir = unit(add(b, a, -1)),
        s = unit(cross(dir, abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])),
        t = cross(dir, s);
      let last = null;
      for (let k = 0; k <= pieces; k++) {
        const f = k / pieces;
        let c = mix(a, b, f);
        if (k && k < pieces) c = c.map((v) => v + M.gauss() * wobble);
        // the trunk is wider at the root
        const R = (ra + (rb - ra) * f) * (a[1] === 0 && f < 0.2 ? 1 + 2.2 * (0.2 - f) : 1),
          ring = [];
        for (let q = 0; q <= sides; q++) {
          const w = (q / sides) * 2 * PI,
            n = add(
              s.map((v) => v * cos(w)),
              t,
              sin(w),
            );
          ring.push(
            M.corner(
              add(c, n, R),
              n,
              (q / sides) * 2,
              c[1] * 6,
              0,
              0.55 + 0.45 * min(1, abs(c[1] - 0.3) * 2),
              c[1] * 0.1,
              0,
            ),
          );
        }
        if (last)
          for (let q = 0; q < sides; q++)
            I.push(last[q], last[q + 1], ring[q + 1], last[q], ring[q + 1], ring[q]);
        last = ring;
      }
    },
    /** a leaf card: around its middle (or from its foot, for a branch) */
    card(p, along, across, long, wide, n, cell, light, sway, from = -0.5) {
      const any = r(),
        [cu, cv] = [(cell % 2) / 2, cell < 2 ? 0.5 : 0],
        flip = r() < 0.5,
        ids = [
          [-0.5, from],
          [0.5, from],
          [0.5, from + 1],
          [-0.5, from + 1],
        ].map(([x, y], i) => {
          const u = i === 1 || i === 2 ? 1 : 0;
          return M.corner(
            add(add(p, across, x * wide), along, y * long),
            n,
            cu + ((flip ? 1 - u : u) * 0.98 + 0.01) / 2,
            cv + ((i > 1 ? 1 : 0) * 0.98 + 0.01) / 2,
            1,
            light,
            sway * (i > 1 ? 1.3 : 1),
            any,
          );
        });
      I.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]);
    },
  };
  return M;
}

/** leaf cards near the surface of a pile of bumpy balls, each [x, y, z, across, up, across] */
function crown(M, balls, many, size, cell, middle, inner) {
  const total = balls.reduce((a, b) => a + b[3] * b[4] * b[5], 0),
    bump = (d, b) =>
      1 +
      0.12 * sin(d[0] * 5.1 + b[0] * 40) * sin(d[1] * 4.7 + b[1] * 30) +
      0.1 * sin(d[2] * 7.3 + b[2] * 50);
  for (const b of balls) {
    const n = Math.round((many * b[3] * b[4] * b[5]) / total);
    for (let i = 0; i < n; i++) {
      const d = unit([M.gauss(), M.gauss(), M.gauss()]);
      if (d[1] < -0.55 && M.r() < 0.7) continue;
      const k = (inner + (1 - inner) * M.r() ** 0.35) * bump(d, b),
        p = [b[0] + d[0] * b[3] * k, b[1] + d[1] * b[4] * k, b[2] + d[2] * b[5] * k];
      // how deep inside the whole crown: there it is darker
      let deep = 0;
      for (const q of balls)
        deep = max(deep, 1 - hypot((p[0] - q[0]) / q[3], (p[1] - q[1]) / q[4], (p[2] - q[2]) / q[5]));
      const face = unit([d[0] + M.gauss() * 0.5, d[1] + 0.35 + M.gauss() * 0.5, d[2] + M.gauss() * 0.5]),
        a = unit(cross(face, [M.gauss(), M.gauss(), M.gauss()])),
        c = cross(face, a),
        s = size * (0.75 + 0.6 * M.r()),
        // light falls on the crown as on one round thing, not on each card by itself
        round = unit(add(unit(add(p, middle, -1)), d, 0.6));
      M.card(
        p,
        a,
        c,
        s,
        s,
        round,
        cell,
        max(0.25, 1 - deep * 1.5) * (0.72 + 0.28 * min(1, p[1] / 0.85)),
        0.5 + 0.5 * M.r(),
      );
    }
  }
}

function broadleaf(fine) {
  const M = mesh(7),
    balls = [[0, 0.62, 0, 0.3, 0.27, 0.3]];
  for (let i = 0; i < 6; i++) {
    const a = (i * 2 * PI) / 6;
    balls.push([0.24 * cos(a), 0.55 + 0.12 * sin(a * 2.3 + 1), 0.24 * sin(a), 0.19, 0.17, 0.19]);
  }
  balls.push([0.05, 0.8, -0.04, 0.19, 0.16, 0.19]);
  M.limb([0, 0, 0], [0.01, 0.5, 0], 0.024, 0.014, fine ? 9 : 5, fine ? 5 : 2, 0.003);
  for (const b of balls.slice(1, 7))
    M.limb([0, 0.3, 0], b.slice(0, 3), 0.011, 0.003, fine ? 5 : 3, fine ? 3 : 1, 0.008);
  if (fine) crown(M, balls, 1500, 0.098, 0, [0, 0.55, 0], 0.5);
  else crown(M, balls, 330, 0.21, 0, [0, 0.55, 0], 0.55);
  return M;
}
function raintree(fine) {
  const M = mesh(8),
    balls = [];
  M.limb([0, 0, 0], [0, 0.36, 0], 0.036, 0.024, fine ? 9 : 5, fine ? 4 : 1, 0.003);
  for (let i = 0; i < 15; i++) {
    const a = i * 2.399,
      q = 0.55 * sqrt((i + 0.5) / 15);
    balls.push([q * cos(a), 0.8 - 0.28 * q * q + (M.r() - 0.5) * 0.06, q * sin(a), 0.2, 0.095, 0.2]);
    if (fine || i % 2)
      M.limb([0, 0.32, 0], balls[i].slice(0, 3), 0.015, 0.003, fine ? 5 : 3, fine ? 4 : 1, 0.012);
  }
  if (fine) crown(M, balls, 1700, 0.1, 1, [0, 0.45, 0], 0.35);
  else crown(M, balls, 380, 0.21, 1, [0, 0.45, 0], 0.4);
  return M;
}
function conifer(fine) {
  const M = mesh(9),
    rows = fine ? 26 : 12;
  M.limb([0, 0, 0], [0, 0.97, 0], 0.017, 0.002, fine ? 7 : 4, fine ? 4 : 1);
  for (let k = 0; k < rows; k++) {
    const y = 0.09 + (0.87 * k) / rows,
      reach = 0.24 * max(0, 1 - (y - 0.08) / 0.94) ** 0.85 + 0.014,
      n = max(4, Math.round((fine ? 13 : 7) * (1 - y) + (fine ? 5 : 3)));
    for (let b = 0; b < n; b++) {
      const a = (2 * PI * b) / n + k * 1.3 + (M.r() - 0.5) * 0.3,
        long = reach * (0.8 + 0.35 * M.r()),
        out = [cos(a), 0, sin(a)],
        side = [-sin(a), 0, cos(a)],
        droop = 0.32 + 0.25 * (1 - y) + (M.r() - 0.5) * 0.2,
        along = unit([out[0], -droop, out[2]]),
        roll = (M.r() - 0.5) * 0.9,
        up = cross(side, along).map((v) => v * (cross(side, along)[1] < 0 ? -1 : 1)),
        across = unit(add(side, up, roll));
      M.card(
        add([0, y, 0], out, 0.004),
        along,
        across,
        long,
        max(0.05, long * (fine ? 0.52 : 0.85)),
        unit([out[0] * 0.8, 0.62, out[2] * 0.8]),
        2,
        0.55 + 0.45 * y,
        0.35,
        0,
      );
    }
  }
  // the tip
  for (const a of [0, PI / 2])
    M.card([0, 0.9, 0], [0, 1, 0], [cos(a), 0, sin(a)], 0.1, 0.04, [0, 1, 0], 2, 1, 0.4, 0);
  return M;
}
function palm(fine) {
  const M = mesh(10),
    top = [0.03, 0.74, 0.01],
    pieces = fine ? 7 : 3;
  M.limb([0, 0, 0], top, 0.019, 0.012, fine ? 8 : 5, fine ? 8 : 2, 0.003);
  for (let k = 0; k < (fine ? 26 : 16); k++) {
    const f = k / (fine ? 26 : 16),
      a = k * 2.399,
      rise = 1.15 - 1.5 * f,
      long = 0.3 + 0.08 * M.r(),
      out = [cos(a), 0, sin(a)],
      side = [-sin(a), 0, cos(a)],
      any = M.r(),
      rib = [];
    for (let q = 0; q <= pieces; q++) {
      const t = q / pieces,
        h = long * t * cos(min(1.2, rise * (1 - t * 0.4)) * 0.75);
      rib.push(
        add(add(top, out, h), [0, long * (sin(rise) * t - 0.95 * t * t * (0.62 + 0.25 * f)) + 0.02, 0]),
      );
    }
    for (const s of [-1, 1]) {
      let last = null;
      for (let q = 0; q <= pieces; q++) {
        const t = q / pieces,
          wide = 0.085,
          edge = add(add(rib[q], side, s * wide), [0, -wide * 0.55, 0]),
          n = unit([out[0] * 0.4 + side[0] * s * 0.4, 0.8, out[2] * 0.4 + side[2] * s * 0.4]),
          v = (t * 0.98 + 0.01) / 2,
          light = 0.6 + 0.4 * (1 - f),
          now = [
            M.corner(rib[q], n, 0.5 + 0.005, v, 1, light, t, any),
            M.corner(edge, n, 0.5 + 0.495, v, 1, light, t * 1.2, any),
          ];
        if (last)
          M.I.push(
            ...(s > 0
              ? [last[0], now[1], last[1], last[0], now[0], now[1]]
              : [last[0], last[1], now[1], last[0], now[1], now[0]]),
          );
        last = now;
      }
    }
  }
  return M;
}

/** → [{ vertices, index }], broadleaf, rain tree, conifer and palm, each fine and then coarse */
export const trees = () =>
  [broadleaf, raintree, conifer, palm].flatMap((make) =>
    [true, false].map((fine) => {
      const M = make(fine);
      return { vertices: Float32Array.from(M.V), index: Uint16Array.from(M.I) };
    }),
  );

/* ---------------- the leaves: four pictures of N x N in one, drawn as SVG ---------------- */
/** 0 a twig with broad leaves, 1 one with small ones, 2 a fir's branch, 3 half a palm frond (its rib on the left) → [leaves, ground] */
export function leafPictures(N = 512) {
  const r = random(21),
    hex = (c, k = 1) =>
      `rgb(${c.map((v) => Math.round(255 * min(1, max(0, v * k)) ** (1 / 2.2))).join(',')})`,
    out = [];
  const leaf = (x, y, a, long, wide, c) => {
    const s = sin(a),
      o = cos(a),
      at = (u, v) => `${(x + u * o - v * s).toFixed(1)},${(y + u * s + v * o).toFixed(1)}`;
    return (
      `<path d="M${at(0, 0)} C${at(long * 0.3, -wide)} ${at(long * 0.75, -wide * 0.8)} ${at(long, 0)} C${at(long * 0.75, wide * 0.8)} ${at(long * 0.3, wide)} ${at(0, 0)}Z" fill="${hex(c)}"/>` +
      `<path d="M${at(0, 0)} L${at(long * 0.9, 0)}" stroke="${hex(c, 1.5)}" stroke-width="${(wide * 0.12).toFixed(1)}"/>`
    );
  };
  const line = (x0, y0, x1, y1, w, c) =>
    `<path d="M${x0.toFixed(1)},${y0.toFixed(1)} L${x1.toFixed(1)},${y1.toFixed(1)}" stroke="${hex(c)}" stroke-width="${w}" stroke-linecap="round"/>`;
  const pick = (list) => list[Math.floor(r() * list.length)],
    wood = [0.09, 0.065, 0.04];
  {
    const greens = [
      [0.055, 0.115, 0.022],
      [0.085, 0.155, 0.032],
      [0.12, 0.19, 0.045],
      [0.045, 0.09, 0.02],
    ];
    let s = '';
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * 2 * PI + r() * 0.5,
        long = N * (0.3 + 0.12 * r()),
        x = N / 2 + cos(a) * long,
        y = N / 2 + sin(a) * long;
      s += line(N / 2, N / 2, x, y, N * 0.008, wood);
      for (let q = 1; q <= 7; q++) {
        const f = q / 7.4,
          sd = q % 2 ? 1 : -1;
        s += leaf(
          N / 2 + (x - N / 2) * f,
          N / 2 + (y - N / 2) * f,
          a + sd * (0.7 + 0.4 * r()),
          N * (0.12 + 0.05 * r()),
          N * 0.036,
          pick(greens),
        );
      }
      s += leaf(x, y, a, N * 0.09, N * 0.03, pick(greens));
    }
    out.push([s, hex([0.07, 0.13, 0.028])]);
  }
  {
    const greens = [
      [0.07, 0.125, 0.03],
      [0.1, 0.16, 0.04],
      [0.055, 0.1, 0.025],
      [0.14, 0.19, 0.06],
    ];
    let s = '';
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * 2 * PI + r() * 0.4,
        long = N * (0.28 + 0.17 * r()),
        x = N / 2 + cos(a) * long,
        y = N / 2 + sin(a) * long;
      s += line(N / 2, N / 2, x, y, N * 0.006, wood);
      for (let q = 1; q <= 12; q++)
        for (const sd of [-1, 1]) {
          const f = q / 12;
          s += leaf(
            N / 2 + (x - N / 2) * f,
            N / 2 + (y - N / 2) * f,
            a + sd * (1.15 + 0.2 * r()),
            N * (0.055 + 0.02 * r()),
            N * 0.015,
            pick(greens),
          );
        }
    }
    out.push([s, hex([0.085, 0.14, 0.035])]);
  }
  {
    const greens = [
      [0.028, 0.062, 0.026],
      [0.04, 0.08, 0.032],
      [0.055, 0.095, 0.04],
    ];
    let s = line(N / 2, N, N / 2, N * 0.04, N * 0.014, wood);
    for (let k = 0; k < 15; k++)
      for (const sd of [-1, 1]) {
        const y = N * (0.98 - 0.92 * (k / 15)),
          long = N * (0.44 * (1 - (k / 15) ** 1.6) + 0.05) * (0.85 + 0.25 * r()),
          a = -PI / 2 + sd * (0.95 + 0.15 * r()),
          x1 = N / 2 + cos(a) * long,
          y1 = y + sin(a) * long;
        s += line(N / 2, y, x1, y1, N * 0.007, wood);
        const m = Math.round(long / (N * 0.011));
        for (let q = 0; q < m; q++)
          for (const t of [-1, 1]) {
            const f = q / m,
              b = a + t * (0.75 + 0.3 * r()),
              l = N * (0.03 + 0.012 * r()),
              x = N / 2 + (x1 - N / 2) * f,
              v = y + (y1 - y) * f;
            s += line(x, v, x + cos(b) * l, v + sin(b) * l, N * 0.0075, pick(greens));
          }
      }
    out.push([s, hex([0.038, 0.078, 0.032])]);
  }
  {
    const greens = [
      [0.085, 0.145, 0.035],
      [0.12, 0.18, 0.05],
      [0.06, 0.11, 0.028],
    ];
    let s = line(0, N, 0, 0, N * 0.03, [0.16, 0.17, 0.06]);
    for (let k = 0; k < 34; k++) {
      const f = k / 34,
        y = N * (1 - f * 0.93),
        long = N * max(0.14, sin(PI * min(1, 0.14 + f * 0.86))) * 0.98;
      s += leaf(0, y, -0.42 - 0.5 * f + (r() - 0.5) * 0.05, long, N * 0.013, pick(greens));
    }
    out.push([s, hex([0.09, 0.15, 0.037])]);
  }
  return out.map(([s, back]) => [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}" fill="none">${s}</svg>`,
    back,
  ]);
}
