/* What the car needs to know about the streets around it: what is under a wheel, which walls and trunks are near, which road it is on,
   and how the roads connect. Reads the tiles the map has already built. No drawing, no DOM: tests run it in Node.
   Everything outside works in one local frame: metres from an anchor point, x east, z south. */
import { F } from '../photo/lifenet.js';
import { clamp, latOf, mercPerM } from '../util.js';

export const BIN = 40; // metres: walls, trunks and pieces of road are sorted into squares this wide
/** a local frame: its anchor on the mercator map, and how many mercator units one metre is there */
export const frameAt = (mx, my) => ({ ax: mx, ay: my, s: mercPerM(latOf(my)) });
export const SPEEDS = [0, 5, 9, 12.5, 14, 16, 21, 27]; // m/s by road class: what the self-driver keeps to

export function createStreets() {
  const S = { tiles: new Map(), frame: null, version: 0 };
  let uid = 1;
  /** take over the map's tiles: key → { mx, my, size, net, solid, wet, trunks } */
  function sync(tiles) {
    let changed = false;
    for (const k of [...S.tiles.keys()])
      if (!tiles.has(k)) {
        S.tiles.delete(k);
        changed = true;
      }
    for (const [k, t] of tiles)
      if (!S.tiles.has(k) && t.net) {
        S.tiles.set(k, index(k, t));
        changed = true;
      }
    if (changed) {
      S.version++;
      place();
    }
    return changed;
  }
  function place() {
    if (!S.frame) return;
    for (const T of S.tiles.values()) {
      let d = T.mx - S.frame.ax;
      d -= Math.round(d);
      T.gx = d / S.frame.s;
      T.gz = (T.my - S.frame.ay) / S.frame.s;
    }
  }
  const setFrame = (f) => {
    S.frame = f;
    place();
  };
  function index(key, t) {
    const n = t.net,
      H = t.size / 2,
      W = Math.ceil(t.size / BIN),
      T = {
        key,
        id: uid++,
        mx: t.mx,
        my: t.my,
        size: t.size,
        H,
        W,
        net: n,
        solid: t.solid || new Float32Array(0),
        wet: t.wet,
        gx: 0,
        gz: 0,
        segs: new Map(),
        walls: new Map(),
        trees: new Map(),
      };
    const bin = (v) => Math.max(0, Math.min(W - 1, Math.floor((v + H) / BIN))),
      put = (m, k, v) => {
        const l = m.get(k);
        if (l) l.push(v);
        else m.set(k, [v]);
      },
      over = (m, x0, z0, x1, z1, pad, v) => {
        for (let j = bin(Math.min(z0, z1) - pad); j <= bin(Math.max(z0, z1) + pad); j++)
          for (let i = bin(Math.min(x0, x1) - pad); i <= bin(Math.max(x0, x1) + pad); i++)
            put(m, j * W + i, v);
      };
    for (let e = 0; e < n.w.length; e++) {
      const o = n.e[e * 6],
        c = n.e[e * 6 + 1];
      for (let i = o; i < o + c - 1; i++)
        over(
          T.segs,
          n.p[2 * i],
          n.p[2 * i + 1],
          n.p[2 * i + 2],
          n.p[2 * i + 3],
          n.w[e] / 2 + 3,
          i * 65536 + e,
        );
    }
    for (let i = 0; i < T.solid.length; i += 7)
      put(
        T.walls,
        bin((T.solid[i + 1] + T.solid[i + 3]) / 2) * W + bin((T.solid[i] + T.solid[i + 2]) / 2),
        i,
      );
    for (const a of t.trunks || [])
      for (let i = 0; i < a.length; i += 4)
        put(T.trees, bin(a[i + 1]) * W + bin(a[i]), [a[i], a[i + 1], a[i + 2]]);
    return T;
  }
  const tileAt = (x, z) => {
    for (const T of S.tiles.values()) if (Math.abs(x - T.gx) <= T.H && Math.abs(z - T.gz) <= T.H) return T;
    return null;
  };
  const isWet = (T, x, z) => {
    if (!T.wet) return false;
    const n = 550,
      i = Math.floor(((x + T.H) / T.size) * n),
      j = Math.floor(((z + T.H) / T.size) * n);
    if (i < 0 || j < 0 || i >= n || j >= n) return false;
    const k = j * n + i;
    return !!((T.wet[k >> 3] >> (k & 7)) & 1);
  };
  /** the nearest road to a place: { T, e, d along it, dist from its middle, off to the left, heading, class, width }. fit filters edges */
  function road(x, z, reach = 30, fit = (cls) => cls > 0) {
    let best = null,
      bd = reach;
    for (const T of S.tiles.values()) {
      const lx = x - T.gx,
        lz = z - T.gz;
      if (Math.abs(lx) > T.H + reach || Math.abs(lz) > T.H + reach) continue;
      const n = T.net,
        r = Math.ceil(reach / BIN),
        ci = Math.floor((lx + T.H) / BIN),
        cj = Math.floor((lz + T.H) / BIN),
        seen = new Set();
      for (let j = Math.max(0, cj - r); j <= Math.min(T.W - 1, cj + r); j++)
        for (let i = Math.max(0, ci - r); i <= Math.min(T.W - 1, ci + r); i++)
          for (const v of T.segs.get(j * T.W + i) || []) {
            if (seen.has(v)) continue;
            seen.add(v);
            const e = v % 65536,
              p = (v - e) / 65536;
            if (!fit(n.e[e * 6 + 4], n.e[e * 6 + 5], n.w[e])) continue;
            const x0 = n.p[2 * p],
              z0 = n.p[2 * p + 1],
              dx = n.p[2 * p + 2] - x0,
              dz = n.p[2 * p + 3] - z0,
              l = Math.hypot(dx, dz) || 1e-6,
              t = Math.max(0, Math.min(1, ((lx - x0) * dx + (lz - z0) * dz) / l / l)),
              ex = lx - x0 - dx * t,
              ez = lz - z0 - dz * t,
              d = Math.hypot(ex, ez);
            if (d < bd) {
              bd = d;
              best = {
                T,
                e,
                d: n.c[p] + l * t,
                dist: d,
                off: (ex * dz - ez * dx) / l,
                hx: dx / l,
                hz: dz / l,
                cls: n.e[e * 6 + 4],
                flags: n.e[e * 6 + 5],
                w: n.w[e],
                x: x0 + dx * t + T.gx,
                z: z0 + dz * t + T.gz,
              };
            }
          }
    }
    return best;
  }
  /** every road within reach, the nearest point of each: a list of what road() returns */
  function roads(x, z, reach = 40, fit = (cls) => cls > 0) {
    const got = new Map();
    for (const T of S.tiles.values()) {
      const lx = x - T.gx,
        lz = z - T.gz;
      if (Math.abs(lx) > T.H + reach || Math.abs(lz) > T.H + reach) continue;
      const n = T.net,
        r = Math.ceil(reach / BIN),
        ci = Math.floor((lx + T.H) / BIN),
        cj = Math.floor((lz + T.H) / BIN);
      for (let j = Math.max(0, cj - r); j <= Math.min(T.W - 1, cj + r); j++)
        for (let i = Math.max(0, ci - r); i <= Math.min(T.W - 1, ci + r); i++)
          for (const v of T.segs.get(j * T.W + i) || []) {
            const e = v % 65536,
              p = (v - e) / 65536;
            if (!fit(n.e[e * 6 + 4], n.e[e * 6 + 5], n.w[e])) continue;
            const x0 = n.p[2 * p],
              z0 = n.p[2 * p + 1],
              dx = n.p[2 * p + 2] - x0,
              dz = n.p[2 * p + 3] - z0,
              l = Math.hypot(dx, dz) || 1e-6,
              t = Math.max(0, Math.min(1, ((lx - x0) * dx + (lz - z0) * dz) / l / l)),
              d = Math.hypot(lx - x0 - dx * t, lz - z0 - dz * t),
              id = T.id * 65536 + e,
              was = got.get(id);
            if (d > reach || (was && was.dist <= d)) continue;
            got.set(id, {
              T,
              e,
              d: n.c[p] + l * t,
              dist: d,
              hx: dx / l,
              hz: dz / l,
              cls: n.e[e * 6 + 4],
              flags: n.e[e * 6 + 5],
              w: n.w[e],
              x: x0 + dx * t + T.gx,
              z: z0 + dz * t + T.gz,
            });
          }
    }
    return [...got.values()].sort((a, b) => a.dist - b.dist);
  }
  /** a place on a road, d metres along it, in the same shape as road() */
  function along(T, e, d) {
    const n = T.net,
      o = n.e[e * 6],
      c = n.e[e * 6 + 1];
    d = Math.max(0, Math.min(n.len[e], d));
    let i = o;
    while (i < o + c - 2 && n.c[i + 1] < d) i++;
    const x0 = n.p[2 * i],
      z0 = n.p[2 * i + 1],
      dx = n.p[2 * i + 2] - x0,
      dz = n.p[2 * i + 3] - z0,
      l = Math.hypot(dx, dz) || 1e-6,
      t = Math.max(0, Math.min(1, (d - n.c[i]) / l));
    return {
      T,
      e,
      d,
      dist: 0,
      off: 0,
      hx: dx / l,
      hz: dz / l,
      cls: n.e[e * 6 + 4],
      flags: n.e[e * 6 + 5],
      w: n.w[e],
      x: x0 + dx * t + T.gx,
      z: z0 + dz * t + T.gz,
    };
  }
  /** a good place to set a car down near (x, z): on a road, with a stretch of it ahead and behind, clear of junctions. Same shape as road() */
  function spot(x, z, reach = 150, fit = (cls) => cls >= 2) {
    let best = null,
      bd = reach;
    for (const T of S.tiles.values()) {
      const lx = x - T.gx,
        lz = z - T.gz;
      if (Math.abs(lx) > T.H + reach || Math.abs(lz) > T.H + reach) continue;
      const n = T.net;
      for (let e = 0; e < n.w.length; e++) {
        const L = n.len[e];
        if (L < 48 || !fit(n.e[e * 6 + 4], n.e[e * 6 + 5], n.w[e])) continue;
        const o = n.e[e * 6],
          c = n.e[e * 6 + 1];
        for (let i = o; i < o + c - 1; i++) {
          const x0 = n.p[2 * i],
            z0 = n.p[2 * i + 1],
            dx = n.p[2 * i + 2] - x0,
            dz = n.p[2 * i + 3] - z0,
            l = Math.hypot(dx, dz);
          if (l < 0.5 || Math.hypot(x0 + dx / 2 - lx, z0 + dz / 2 - lz) > bd + l) continue;
          const lo = (22 - n.c[i]) / l,
            hi = (L - 22 - n.c[i]) / l;
          if (lo > 1 || hi < 0) continue;
          const t = Math.max(0, lo, Math.min(1, hi, ((lx - x0) * dx + (lz - z0) * dz) / l / l)),
            d = Math.hypot(lx - x0 - dx * t, lz - z0 - dz * t);
          if (d < bd) {
            bd = d;
            best = {
              T,
              e,
              d: n.c[i] + l * t,
              dist: d,
              off: 0,
              hx: dx / l,
              hz: dz / l,
              cls: n.e[e * 6 + 4],
              flags: n.e[e * 6 + 5],
              w: n.w[e],
              x: x0 + dx * t + T.gx,
              z: z0 + dz * t + T.gz,
            };
          }
        }
      }
    }
    return best;
  }
  /** what a wheel stands on: road, pave (pavement, path, yard), off (grass, earth) or wet */
  function surface(x, z) {
    const T = tileAt(x, z);
    if (!T) return 'off';
    const lx = x - T.gx,
      lz = z - T.gz,
      n = T.net,
      l = T.segs.get(Math.floor((lz + T.H) / BIN) * T.W + Math.floor((lx + T.H) / BIN));
    let pave = false;
    if (l)
      for (const v of l) {
        const e = v % 65536,
          p = (v - e) / 65536,
          x0 = n.p[2 * p],
          z0 = n.p[2 * p + 1],
          dx = n.p[2 * p + 2] - x0,
          dz = n.p[2 * p + 3] - z0,
          q = dx * dx + dz * dz || 1e-6,
          t = Math.max(0, Math.min(1, ((lx - x0) * dx + (lz - z0) * dz) / q)),
          d = Math.hypot(lx - x0 - dx * t, lz - z0 - dz * t),
          hw = n.w[e] / 2,
          f = n.e[e * 6 + 5];
        if (d <= hw + 0.15) {
          if (n.e[e * 6 + 4] > 0) return 'road';
          pave = true;
        } else if (d < hw + 2.2 && f & (F.LEFT | F.RIGHT) && !(f & F.PATH)) pave = true;
      }
    return pave ? 'pave' : isWet(T, lx, lz) ? 'wet' : 'off';
  }
  /** cells of walls and trunks within r, for the physics: [{ key, walls: [...7], trunks: [...3] }] */
  function cells(x, z, r) {
    const out = [];
    for (const T of S.tiles.values()) {
      const lx = x - T.gx,
        lz = z - T.gz;
      if (Math.abs(lx) > T.H + r || Math.abs(lz) > T.H + r) continue;
      const c = (v) => Math.floor((v + T.H) / BIN);
      for (let j = Math.max(0, c(lz - r)); j <= Math.min(T.W - 1, c(lz + r)); j++)
        for (let i = Math.max(0, c(lx - r)); i <= Math.min(T.W - 1, c(lx + r)); i++) {
          const k = j * T.W + i;
          if (T.walls.has(k) || T.trees.has(k)) out.push({ key: `${T.id}:${k}`, T, k });
        }
    }
    return out;
  }
  function solids({ T, k }) {
    const walls = [],
      trunks = [];
    for (const i of T.walls.get(k) || []) {
      const w = T.solid;
      walls.push(
        w[i] + T.gx,
        w[i + 1] + T.gz,
        w[i + 2] + T.gx,
        w[i + 3] + T.gz,
        w[i + 4],
        w[i + 5],
        w[i + 6],
      );
    }
    for (const [x, z, h] of T.trees.get(k) || []) trunks.push(x + T.gx, z + T.gz, h);
    return { walls, trunks };
  }
  /** is there room here, between walls and trunks, for something facing (hx, hz) with these half sizes? */
  function room(x, z, hx, hz, halfL, halfW) {
    for (const c of cells(x, z, Math.hypot(halfL, halfW) + 1)) {
      const { walls, trunks } = solids(c);
      for (let i = 0; i < walls.length; i += 7) {
        // the wall, seen from there: how far ahead and how far aside. What is left of it inside the rectangle?
        const ax = walls[i] - x,
          az = walls[i + 1] - z,
          bx = walls[i + 2] - x,
          bz = walls[i + 3] - z;
        let lo = 0,
          hi = 1;
        for (const [a, b, h] of [
          [ax * hx + az * hz, bx * hx + bz * hz, halfL],
          [ax * hz - az * hx, bx * hz - bz * hx, halfW],
        ]) {
          const d = b - a;
          if (Math.abs(d) < 1e-9) {
            if (Math.abs(a) > h) hi = -1;
            continue;
          }
          const p = (-h - a) / d,
            q = (h - a) / d;
          lo = Math.max(lo, Math.min(p, q));
          hi = Math.min(hi, Math.max(p, q));
        }
        if (lo < hi) return false;
      }
      for (let i = 0; i < trunks.length; i += 3) {
        const dx = trunks[i] - x,
          dz = trunks[i + 1] - z;
        if (Math.abs(dx * hx + dz * hz) < halfL + 0.4 && Math.abs(dx * hz - dz * hx) < halfW + 0.4)
          return false;
      }
    }
    return true;
  }
  /** where on road r, on the proper side and travelling in direction s (1 or -1), something of this size (a vehicle, vehicles.js) has
      room: as close to d metres along it as can be. { x, z, hx, hz } */
  function berth(r, d, s, { L, W }) {
    const len = r.T.net.len[r.e],
      a = Math.min(L / 2 + 1, len / 2),
      most = Math.max(len - a, len / 2),
      at = (d, k) => {
        const p = along(r.T, r.e, clamp(d, Math.min(a, most), most)),
          side = p.flags & F.ONEWAY ? 0 : (p.w / 4) * (p.T.net.left ? 1 : -1) * k,
          hx = p.hx * s,
          hz = p.hz * s;
        return { x: p.x + hz * side, z: p.z - hx * side, hx, hz };
      };
    for (const k of [1, 0.4])
      for (let i = 0; i <= 20; i++) {
        const q = at(d + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 3, k);
        if (room(q.x, q.z, q.hx, q.hz, L / 2 + 0.3, W / 2 + 0.25)) return q;
      }
    return at(d, 1);
  }
  /** road pieces in a rectangle: x0, z0, x1, z1, half width … */
  function pieces(x0, z0, x1, z1) {
    const out = [];
    for (const T of S.tiles.values()) {
      if (x1 < T.gx - T.H || x0 > T.gx + T.H || z1 < T.gz - T.H || z0 > T.gz + T.H) continue;
      const n = T.net,
        seen = new Set(),
        c = (v) => Math.max(0, Math.min(T.W - 1, Math.floor((v + T.H) / BIN)));
      for (let j = c(z0 - T.gz); j <= c(z1 - T.gz); j++)
        for (let i = c(x0 - T.gx); i <= c(x1 - T.gx); i++)
          for (const v of T.segs.get(j * T.W + i) || []) {
            if (seen.has(v)) continue;
            seen.add(v);
            const e = v % 65536,
              p = (v - e) / 65536;
            out.push({
              x0: n.p[2 * p] + T.gx,
              z0: n.p[2 * p + 1] + T.gz,
              x1: n.p[2 * p + 2] + T.gx,
              z1: n.p[2 * p + 3] + T.gz,
              w: n.w[e],
              cls: n.e[e * 6 + 4],
              path: !!(n.e[e * 6 + 5] & F.PATH),
            });
          }
    }
    return out;
  }

  /* ---------------- how roads connect ---------------- */
  function border(T) {
    if (T.edgeNodes) return T.edgeNodes;
    const n = T.net.n,
      o = [];
    for (let i = 0; i < n.length / 2; i++)
      if (Math.max(Math.abs(n[2 * i]), Math.abs(n[2 * i + 1])) > T.H - 0.6) o.push(i);
    return (T.edgeNodes = o);
  }
  /** edges that leave a node, also into the next tile when the node is on the border: { T, e, dir } */
  function arms(T, node, any = false) {
    // any: also against one-way streets
    const out = [],
      from = (Q, k) => {
        const n = Q.net;
        for (let i = n.nOff[k]; i < n.nOff[k + 1]; i++) {
          const v = n.nE[i],
            e = v >> 1,
            dir = v & 1;
          if (n.e[e * 6 + 4] > 0 && (any || !(dir && n.e[e * 6 + 5] & F.ONEWAY))) out.push({ T: Q, e, dir });
        }
      };
    from(T, node);
    const x = T.net.n[2 * node],
      z = T.net.n[2 * node + 1];
    if (Math.max(Math.abs(x), Math.abs(z)) > T.H - 0.6)
      for (const Q of S.tiles.values()) {
        if (Q === T) continue;
        const lx = x + T.gx - Q.gx,
          lz = z + T.gz - Q.gz;
        if (Math.max(Math.abs(lx), Math.abs(lz)) > Q.H + 4) continue;
        let best = 3.5,
          k = -1;
        for (const i of border(Q)) {
          const d = Math.hypot(Q.net.n[2 * i] - lx, Q.net.n[2 * i + 1] - lz);
          if (d < best) {
            best = d;
            k = i;
          }
        }
        if (k >= 0) from(Q, k);
      }
    return out;
  }
  const endOf = (g) => g.T.net.e[g.e * 6 + (g.dir ? 2 : 3)],
    startOf = (g) => g.T.net.e[g.e * 6 + (g.dir ? 3 : 2)],
    at = (T, k) => [T.net.n[2 * k] + T.gx, T.net.n[2 * k + 1] + T.gz];
  /** the quickest legal way from a road (a = result of road(), going dir) to a place on a road: { edges, whole }.
      When no street leads there, it ends as near as the streets go and whole is false. v: how fast you are going, so that it does
      not ask for a turn you can no longer make. any: one-way streets may be taken backwards, as someone on foot does */
  function way(a, dir, b, v = 0, any = false) {
    const head = (g, end) => {
      const n = g.T.net,
        o = n.e[g.e * 6],
        c = n.e[g.e * 6 + 1],
        i = (end ? !g.dir : !!g.dir) ? o + c - 2 : o,
        k = g.dir ? -1 : 1,
        dx = (n.p[2 * i + 2] - n.p[2 * i]) * k,
        dz = (n.p[2 * i + 3] - n.p[2 * i + 1]) * k,
        l = Math.hypot(dx, dz) || 1;
      return [dx / l, dz / l];
    };
    const swing = (g, h) => {
      const p = head(g, true),
        q = head(h, false),
        d = p[0] * q[0] + p[1] * q[1];
      return d > 0.8 ? 0 : d > -0.3 ? 2.5 : d > -0.85 ? 7 : 25;
    }; // seconds a turn costs
    const goal = [b.x, b.z],
      open = [],
      best = new Map(),
      id = (T, k) => T.id * 1e6 + k,
      h = (T, k) => {
        const [x, z] = at(T, k);
        return Math.hypot(x - goal[0], z - goal[1]) / 27;
      },
      push = (n) => {
        let i = open.length;
        open.push(n);
        while (i) {
          const p = (i - 1) >> 1;
          if (open[p].f <= n.f) break;
          open[i] = open[p];
          i = p;
        }
        open[i] = n;
      },
      pop = () => {
        const t = open[0],
          n = open.pop();
        if (open.length) {
          let i = 0;
          for (;;) {
            let c = 2 * i + 1;
            if (c >= open.length) break;
            if (c + 1 < open.length && open[c + 1].f < open[c].f) c++;
            if (open[c].f >= n.f) break;
            open[i] = open[c];
            i = c;
          }
          open[i] = n;
        }
        return t;
      };
    const cost = (g, part = 1) => (g.T.net.len[g.e] * part) / SPEEDS[g.T.net.e[g.e * 6 + 4]] + 1.5,
      start = { T: a.T, e: a.e, dir },
      first = dir ? a.d : a.T.net.len[a.e] - a.d;
    if (a.T === b.T && a.e === b.e && (dir ? b.d < a.d : b.d > a.d)) return { edges: [start], whole: true };
    {
      const k = endOf(start),
        g = cost(start, dir ? a.d / a.T.net.len[a.e] : 1 - a.d / a.T.net.len[a.e]);
      best.set(id(a.T, k), g);
      push({ T: a.T, k, g, f: g + h(a.T, k), via: start, from: null, m: first });
    }
    const back = (c, whole) => {
      const out = [];
      for (let q = c; q; q = q.from) out.push(q.via);
      return { edges: out.reverse(), whole };
    };
    let n = 0,
      near = null,
      nd = Infinity;
    while (open.length && n++ < 60000) {
      const c = pop();
      if (c.done) return back(c, true);
      if (c.g > best.get(id(c.T, c.k)) + 1e-6) continue;
      {
        const q = c.f - c.g;
        if (q < nd) {
          nd = q;
          near = c;
        }
      }
      for (const g of arms(c.T, c.k, any)) {
        if (g.T === c.via.T && g.e === c.via.e) continue;
        if (g.T === b.T && g.e === b.e)
          push({
            done: true,
            f: c.g + swing(c.via, g) + cost(g, g.dir ? 1 - b.d / b.T.net.len[b.e] : b.d / b.T.net.len[b.e]),
            via: g,
            from: c,
          });
        const k = endOf(g),
          sw = swing(c.via, g),
          G = c.g + cost(g) + sw + (sw && c.m < 9 + v * 1.6 ? 150 : 0),
          i = id(g.T, k);
        if (G < (best.has(i) ? best.get(i) : Infinity) - 1e-6) {
          best.set(i, G);
          push({ T: g.T, k, g: G, f: G + h(g.T, k), via: g, from: c, m: c.m + g.T.net.len[g.e] });
        }
      }
    }
    return near ? back(near, false) : null;
  }
  /** metres by road from a place on a road to every node nearby, whichever way traffic goes: Map of tile id × 1e6 + node → metres */
  function reachOf(a, most) {
    const D = new Map(),
      open = [],
      put = (T, k, d) => {
        const i = T.id * 1e6 + k;
        if (d <= most && d < (D.has(i) ? D.get(i) : Infinity) - 1e-6) {
          D.set(i, d);
          open.push([d, T, k]);
        }
      },
      n = a.T.net;
    put(a.T, n.e[a.e * 6 + 2], a.d);
    put(a.T, n.e[a.e * 6 + 3], n.len[a.e] - a.d);
    while (open.length) {
      let m = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[m][0]) m = i;
      const [d, T, k] = open.splice(m, 1)[0];
      if (d > D.get(T.id * 1e6 + k) + 1e-6) continue;
      for (const g of arms(T, k, true)) {
        put(g.T, startOf(g), d);
        put(g.T, endOf(g), d + g.T.net.len[g.e]);
      }
    }
    return D;
  }
  /** metres by road between two places on roads, given reachOf(a) */
  function apart(D, a, b) {
    const n = b.T.net,
      p = D.get(b.T.id * 1e6 + n.e[b.e * 6 + 2]),
      q = D.get(b.T.id * 1e6 + n.e[b.e * 6 + 3]);
    return Math.min(
      a.T === b.T && a.e === b.e ? Math.abs(a.d - b.d) : Infinity,
      p === undefined ? Infinity : p + b.d,
      q === undefined ? Infinity : q + n.len[b.e] - b.d,
    );
  }
  /** carry on along the straightest road for so many metres beyond the last edge */
  function onward(edges, metres, any = false) {
    const out = edges.slice(),
      seen = new Set(out.map((g) => g.T.id * 65536 + g.e));
    let left = metres;
    const head = (g, end) => {
      const n = g.T.net,
        o = n.e[g.e * 6],
        c = n.e[g.e * 6 + 1],
        i = (end ? !g.dir : !!g.dir) ? o + c - 2 : o,
        k = g.dir ? -1 : 1,
        dx = (n.p[2 * i + 2] - n.p[2 * i]) * k,
        dz = (n.p[2 * i + 3] - n.p[2 * i + 1]) * k,
        l = Math.hypot(dx, dz) || 1;
      return [dx / l, dz / l];
    };
    while (left > 0 && out.length < 60) {
      const g = out[out.length - 1],
        h = head(g, true),
        cls = g.T.net.e[g.e * 6 + 4];
      let best = null,
        bs = -0.2;
      for (const q of arms(g.T, endOf(g), any)) {
        if ((q.T === g.T && q.e === g.e) || seen.has(q.T.id * 65536 + q.e)) continue;
        const p = head(q, false),
          s = h[0] * p[0] + h[1] * p[1] - Math.abs(q.T.net.e[q.e * 6 + 4] - cls) * 0.04;
        if (s > bs) {
          bs = s;
          best = q;
        }
      }
      if (!best) break;
      out.push(best);
      seen.add(best.T.id * 65536 + best.e);
      left -= best.T.net.len[best.e];
    }
    return out;
  }
  /** the line to drive along a list of edges (from place a, to place b if the way is whole), on the correct side: [{ x, z, v }] every few metres, corners rounded */
  function lineOf(edges, a, b, free = 0, calm = 2.3) {
    // free: no speed limits, only bends slow it down, to this many m/s² sideways; calm: the same where it keeps to the limits
    const raw = [];
    edges.forEach((g, q) => {
      const n = g.T.net,
        o = n.e[g.e * 6],
        c = n.e[g.e * 6 + 1],
        w = n.w[g.e],
        one = n.e[g.e * 6 + 5] & F.ONEWAY,
        off = one ? 0 : (w / 4) * (n.left ? 1 : -1),
        v = free ? 42 : SPEEDS[n.e[g.e * 6 + 4]],
        L = n.len[g.e];
      let from = 0,
        to = L;
      if (q === 0 && a) {
        if (g.dir) to = a.d;
        else from = a.d;
      }
      if (q === edges.length - 1 && b) {
        if (g.dir) from = b.d;
        else to = b.d;
      }
      const pts = [];
      for (let i = 0; i < c; i++) {
        const s = n.c[o + i];
        const add = (S0) => {
          const j = Math.max(0, Math.min(c - 2, i - (S0 < s ? 1 : 0))),
            l = n.c[o + j + 1] - n.c[o + j] || 1,
            t = Math.max(0, Math.min(1, (S0 - n.c[o + j]) / l)),
            k = g.dir ? -off : off,
            mx = (A) => A[2 * (o + j)] * (1 - t) + A[2 * (o + j) + 2] * t,
            mz = (A) => A[2 * (o + j) + 1] * (1 - t) + A[2 * (o + j) + 3] * t;
          pts.push({ x: mx(n.p) + mx(n.q) * k + g.T.gx, z: mz(n.p) + mz(n.q) * k + g.T.gz, v });
        };
        if (i && n.c[o + i - 1] < from && s > from) add(from);
        if (s >= from && s <= to) {
          const t0 = {
            x: n.p[2 * (o + i)] + n.q[2 * (o + i)] * (g.dir ? -off : off) + g.T.gx,
            z: n.p[2 * (o + i) + 1] + n.q[2 * (o + i) + 1] * (g.dir ? -off : off) + g.T.gz,
            v,
          };
          pts.push(t0);
        }
        if (i && n.c[o + i - 1] < to && s > to) add(to);
      }
      if (g.dir) pts.reverse();
      raw.push(...pts);
    });
    let p = [raw[0]];
    for (const q of raw.slice(1)) {
      const l = p[p.length - 1],
        d = Math.hypot(q.x - l.x, q.z - l.z);
      if (d < 0.4) continue;
      const k = Math.ceil(d / 7);
      for (let i = 1; i <= k; i++)
        p.push({ x: l.x + ((q.x - l.x) * i) / k, z: l.z + ((q.z - l.z) * i) / k, v: q.v });
    }
    for (let r = 0; r < 2 && p.length > 2; r++) {
      const o = [p[0]];
      for (let i = 0; i + 1 < p.length; i++) {
        const A = p[i],
          B = p[i + 1];
        o.push(
          { x: A.x * 0.75 + B.x * 0.25, z: A.z * 0.75 + B.z * 0.25, v: A.v },
          { x: A.x * 0.25 + B.x * 0.75, z: A.z * 0.25 + B.z * 0.75, v: B.v },
        );
      }
      o.push(p[p.length - 1]);
      p = o;
    }
    let s = 0;
    p.forEach((q, i) => {
      if (i) s += Math.hypot(q.x - p[i - 1].x, q.z - p[i - 1].z);
      q.s = s;
    }); // slow down for bends, and early enough to do it gently
    for (let i = 2; i + 2 < p.length; i++) {
      const a0 = Math.atan2(p[i].z - p[i - 2].z, p[i].x - p[i - 2].x),
        a1 = Math.atan2(p[i + 2].z - p[i].z, p[i + 2].x - p[i].x),
        da = Math.abs(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0))),
        R = (p[i + 2].s - p[i - 2].s) / 2 / Math.max(da, 1e-4);
      p[i].v = Math.min(p[i].v, Math.max(free ? 3.4 : 2.6, Math.sqrt((free || calm) * R)));
    }
    p[p.length - 1].v = 0;
    for (let i = p.length - 2; i >= 0; i--)
      p[i].v = Math.min(p[i].v, Math.sqrt(p[i + 1].v ** 2 + 2 * (free ? 3.6 : 2.0) * (p[i + 1].s - p[i].s)));
    // where the line reaches a junction with traffic lights: { s, key of the tile, e, dir }
    p.stops = [];
    {
      let i = 0;
      for (const g of edges.slice(0, -1)) {
        const n = g.T.net,
          k = endOf(g);
        if (!n.sig[k] || n.e[g.e * 6 + 4] < 2) continue;
        const [x, z] = at(g.T, k);
        let b = i,
          bd = 1e9;
        for (let j = i; j < p.length; j++) {
          const d = Math.hypot(p[j].x - x, p[j].z - z);
          if (d < bd) {
            bd = d;
            b = j;
          } else if (d > bd + 60) break;
        }
        i = b;
        p.stops.push({ s: p[b].s, key: g.T.key, e: g.e, dir: g.dir });
      }
    }
    return p;
  }
  return {
    S,
    sync,
    setFrame,
    road,
    roads,
    along,
    reachOf,
    apart,
    onward,
    tileAt,
    spot,
    surface,
    cells,
    solids,
    room,
    berth,
    pieces,
    way,
    lineOf,
    arms,
    endOf,
    at,
    wet: (x, z) => {
      const T = tileAt(x, z);
      return T ? isWet(T, x - T.gx, z - T.gz) : false;
    },
  };
}
