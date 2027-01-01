/* The other traffic, as the car meets it: bodies for the physics, room ahead for the self-driver, red lights, and making way.
   The cars themselves live in ../photo/lifesim.js, in the coordinates of the street scene; off() is where our anchor is in those. */
import { clamp } from '../util.js';
import { rot } from './vec.js';

const TALL = { sedan: 1.45, hatch: 1.5, suv: 1.75, van: 2.0, truck: 3.0, bus: 3.1, bus2: 4.2 },
  WIDE = { sedan: 1.8, hatch: 1.75, suv: 1.9, van: 1.95, truck: 2.3, bus: 2.5, bus2: 2.5 };

/** shot: play a sound once; vehicle(): what you drive (vehicles.js) */
export function createOthers({ life, off, shot, vehicle }) {
  /** the cars near you get a body in the physics; the ones you have hit are drawn where the physics puts them */
  function sync(ph, x, z, dt) {
    const S = life.sim.S,
      o = off(),
      list = [];
    for (const c of S.cars) {
      if (c.x === undefined || c.fade < 0.5 || c.type === 'motorbike') continue;
      const px = c.x - o[0],
        pz = c.z - o[1];
      if (
        Math.abs(px - x) < 48 &&
        Math.abs(pz - z) < 48 &&
        Math.hypot(px - x, pz - z) > (ph.P.others.has(c.id) ? 0 : vehicle().L / 2 + 3.35)
      )
        list.push({
          id: c.id,
          x: px,
          z: pz,
          hx: c.hx,
          hz: c.hz,
          v: c.v,
          L: c.L,
          W: WIDE[c.type] || 1.8,
          H: TALL[c.type] || 1.5,
        });
    }
    ph.traffic(list);
    for (const q of ph.looseCars()) {
      const w = S.wrecks.find((c) => c.id === q.id) || life.sim.wreck(q.id);
      if (!w) {
        ph.dropLoose(q.id);
        continue;
      }
      const f = rot(q.q, 0, 0, 1),
        u = rot(q.q, 0, 1, 0),
        h = Math.atan2(f[2], f[0]),
        p = Math.asin(clamp(f[1], -1, 1)),
        O = ph.P.others.get(q.id).body,
        cg = O.GetPosition(),
        dn = TALL[w.type] / 2;
      w.x = cg.GetX() + o[0] - u[0] * dn;
      w.y = cg.GetY() - u[1] * dn || 0.01;
      w.z = cg.GetZ() + o[1] - u[2] * dn;
      w.h = h;
      w.pitch = p;
      w.roll = Math.atan2(
        u[2] * Math.cos(h) - u[0] * Math.sin(h),
        u[1] * Math.cos(p) - (u[0] * Math.cos(h) + u[2] * Math.sin(h)) * Math.sin(p),
      );
      const far = Math.hypot(cg.GetX() - x, cg.GetZ() - z);
      if ((q.t > 14 && far > 25) || far > 110) {
        w.fade -= dt;
        if (w.fade <= 0) {
          ph.dropLoose(q.id);
          S.wrecks = S.wrecks.filter((c) => c !== w);
        }
      }
    }
    for (const q of S.honks.splice(0)) {
      const d = Math.hypot(q.x - o[0] - x, q.z - o[1] - z);
      if (d < 40)
        shot('horn', 0.34 * (1 - d / 50), q.L > 6 ? 0.72 : 0.9 + ((((q.x * 7.3) % 1) + 1) % 1) * 0.3, 0.8);
    }
  }
  /** how far the road ahead is free, for the self-driver */
  function ahead(c, f) {
    const S = life.sim.S,
      o = off(),
      K = vehicle();
    let gap = 1e3,
      v = 0;
    const look = (px, pz, hx, hz, L, W, cv) => {
      const dx = px - c.x,
        dz = pz - c.z,
        d = dx * f[0] + dz * f[2],
        w = Math.abs(dx * f[2] - dz * f[0]);
      if (d < 0 || d > 60) return;
      const same = Math.abs(hx * f[0] + hz * f[2]),
        across = Math.sqrt(Math.max(0, 1 - same * same));
      if (w > K.W / 2 + 0.275 + (same * W + across * L) / 2) return;
      const g = d - K.nose - 0.07 - (same * L + across * W) / 2;
      if (g < gap) {
        gap = g;
        v = Math.max(0, cv * (hx * f[0] + hz * f[2]));
      }
    };
    for (const q of S.cars) if (q.x !== undefined) look(q.x - o[0], q.z - o[1], q.hx, q.hz, q.L, 1.8, q.v);
    for (const q of S.wrecks) look(q.x - o[0], q.z - o[1], Math.cos(q.h), Math.sin(q.h), q.L, 1.8, 0);
    return [gap, v];
  }
  /** metres to the next red light on the route P is on */
  function redLight(P) {
    if (!P.line || !P.line.stops) return 1e3;
    const s = P.line[P.i].s,
      stop = 7 + vehicle().nose; // from its middle to the middle of the junction
    for (const q of P.line.stops) {
      const d = q.s - s - stop;
      if (d < -3) continue;
      if (d > 60) break;
      const T = life.sim.S.tiles.get(q.key);
      if (T && life.sim.red({ T, e: q.e, dir: q.dir })) return Math.max(0, d);
      return 1e3;
    }
    return 1e3;
  }

  /** the traffic is made up and you are not: it makes way on the stretch you have already passed */
  function makeWay(P, speed) {
    const l = P.line,
      o = off();
    if (!l) return;
    const far = l[P.i].s + 24 + speed * 3.4,
      pts = [];
    for (let i = P.i, s = -1e9; i < l.length && l[i].s < far; i++)
      if (l[i].s - s > 3) {
        s = l[i].s;
        pts.push(l[i]);
      }
    for (const q of life.sim.S.cars) {
      if (q.off_ || q.x === undefined) continue;
      const x = q.x - o[0],
        z = q.z - o[1];
      if (
        pts.some(
          (p) =>
            Math.abs(p.x - x) < 4.2 &&
            Math.abs(p.z - z) < 4.2 &&
            Math.hypot(p.x - x, p.z - z) < vehicle().W / 2 + 0.7 + q.L / 2,
        )
      )
        q.off_ = true;
    }
  }
  return { sync, ahead, redLight, makeWay };
}
