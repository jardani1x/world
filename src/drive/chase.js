/* The camera of a drive: behind the car, high and wide, or on the bonnet. It swings round with the way the car moves, keeps
   out of walls, shakes with a knock and widens with speed. Positions in drive metres (x east, y up, z south). */
import { clamp, RAD, reducedMotion, smooth } from '../util.js';
import { REST } from './carview.js';
import { cross, mix3, rot, sub, unit } from './vec.js';

/** heightAt(x, z): the ground; clear(x, y, z, dx, dy, dz): how much of that line is free, 0…1 */
export function createChase({ map, heightAt, clear }) {
  let C = null; // what it remembers from one frame to the next
  /** p: the pose to draw, c: the car, mode: 0 behind, 1 high and wide, 2 on the bonnet; from and t0: where a drive's first
      moments glide in from, and since when. Gives { eye, z (the way it looks), axes, fov (radians) } */
  function place(p, c, { mode, from, t0 }, dt, now) {
    const el = map.getContainer(),
      W = el.clientWidth || 1,
      H = el.clientHeight || 1,
      tall = H > W,
      f = rot(p.q, 0, 0, 1),
      sp = c.speed,
      fov0 = tall ? 64 : 50;
    let eye, look;
    C ||= { yaw: Math.atan2(f[0], f[2]), y: p.y, fov: fov0, arm: 1, cut: true, lean: 0 };
    if (Math.hypot(f[0], f[2]) > 0.3) {
      const slip = sp > 4 && c.fwd > 0 ? Math.atan2(c.v[0], c.v[2]) : Math.atan2(f[0], f[2]),
        body = Math.atan2(f[0], f[2]);
      const want = body + clamp(Math.atan2(Math.sin(slip - body), Math.cos(slip - body)), -0.7, 0.7) * 0.55;
      let d = want - C.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      C.yaw += d * (C.cut ? 1 : 1 - Math.exp(-dt * (2.6 + sp * 0.13)));
    }
    C.y += (p.y - C.y) * (C.cut ? 1 : 1 - Math.exp(-dt * 9));
    const sx = Math.sin(C.yaw),
      cz = Math.cos(C.yaw);
    if (mode === 2) {
      const e = rot(p.q, 0, (tall ? 1.2 : 1.12) - REST, tall ? 0.95 : 0.62),
        t = rot(p.q, 0, (tall ? 0.35 : 0.75) - REST, 12);
      eye = [p.x + e[0], p.y + e[1], p.z + e[2]];
      look = [p.x + t[0], p.y + t[1], p.z + t[2]];
    } else {
      const back = mode ? (tall ? 15 : 12) : (tall ? 7.7 : 5.9) + sp * 0.022,
        up = mode ? 6.2 : tall ? 2.55 : 2.0,
        top = [p.x, C.y + 0.75, p.z],
        want = [p.x - sx * back, C.y - REST + up, p.z - cz * back],
        g = heightAt(want[0], want[2]) + 0.6;
      want[1] = Math.max(want[1], g); // a wall behind: try a higher seat first, and in any case stop in front of the wall
      let pick = null;
      for (const lift of [0, 2.2, 5]) {
        const w = [want[0], want[1] + lift, want[2]],
          d = sub(w, top),
          l = Math.hypot(...d),
          k = clear(...top, ...d),
          free = k < 1 ? Math.max(k * l * 0.6, k * l - 0.45) : l;
        if (!pick || free > pick.free + 0.6) pick = { lift, free, l };
        if (free > 4) break;
      }
      C.lift = (C.lift || 0) + (pick.lift - (C.lift || 0)) * (C.cut ? 1 : 1 - Math.exp(-dt * 4));
      want[1] += C.lift;
      const d = sub(want, top),
        l = Math.hypot(...d),
        k = clear(...top, ...d),
        arm = k < 1 ? Math.max(k * 0.6, k - 0.45 / l) : 1;
      C.arm = arm < C.arm ? arm : C.arm + (arm - C.arm) * (1 - Math.exp(-dt * 2.5));
      eye = mix3(top, want, C.arm);
      eye[1] += (1 - C.arm) * 0.5;
      const a = 5 + sp * 0.12;
      look = [
        p.x + sx * a,
        C.y -
          REST +
          (mode ? 0.4 : tall ? 1.45 : 1.1) +
          (heightAt(p.x + sx * a, p.z + cz * a) - heightAt(p.x, p.z)) * 0.8,
        p.z + cz * a,
      ];
    }
    if (K.shake > 0.002 && !reducedMotion()) {
      const q = now / 1000;
      eye = [
        eye[0] + Math.sin(q * 61) * K.shake * 0.25,
        eye[1] + Math.sin(q * 73 + 1) * K.shake * 0.3,
        eye[2] + Math.sin(q * 67 + 2) * K.shake * 0.25,
      ];
    }
    K.shake *= Math.exp(-dt * 6);
    const fov = fov0 + (mode === 2 ? 4 : 0) + smooth(12, 50, sp) * (reducedMotion() ? 0 : 9);
    C.fov += (fov - C.fov) * (C.cut ? 1 : 1 - Math.exp(-dt * 3));
    const intro = from ? clamp((now - t0) / (reducedMotion() ? 1 : 1700), 0, 1) : 1;
    if (intro < 1) {
      const k = intro * intro * (3 - 2 * intro);
      eye = mix3(from, eye, k);
      look = mix3([p.x, p.y, p.z], look, k);
      C.fov = 37 + (fov0 - 37) * k;
    }
    C.cut = false;
    const z = unit(sub(look, eye)),
      x = unit(cross(z, [0, 1, 0])),
      y = cross(x, z);
    return { eye, z, axes: [x, y, z.map((v) => -v)], fov: C.fov * RAD };
  }
  const K = {
    shake: 0,
    place,
    /** a new place or another view: go there at once instead of gliding */
    cut() {
      if (C) C.cut = true;
    },
    /** forget everything, as at the start of a drive */
    reset() {
      C = null;
    },
  };
  return K;
}
