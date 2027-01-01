/* Follow me: the car goes where you go, on foot or as a passenger, from the position your device reports about once a second.
   Two parts, both without drawing or DOM, so that tests run them in Node:
     tracker   which road you are on, which way you are going and how fast. GPS is off by 5 to 20 m, so the nearest road is often
               the wrong one: it weighs several roads at once by distance, direction and whether you could have got there in the time
     follower  where the car should be on that road (a little behind you), and how to drive there: the self-driver does the steering
   Nothing in here sends your position anywhere. Positions: drive metres, x east, z south. */
import { clamp } from '../util.js';
import { VEHICLES } from './vehicles.js';

const RIDE = 3.4; // m/s: faster than this is not walking
const TOPV = [5, 5, 9, 12.5, 14, 16, 21, 27]; // the usual speed on each class of road

export function createTracker({ streets }) {
  const M = {
    v: 0,
    course: null,
    foot: true,
    at: null,
    acc: 0,
    still: true,
    weak: false,
    t: 0,
    off: 0,
    bad: 0,
    seen: 0,
    speed: 'none',
  };
  let fast = -1e9,
    past = [],
    paths = [],
    last = null,
    mark = null,
    rest = null;
  function reset() {
    Object.assign(M, {
      v: 0,
      course: null,
      foot: true,
      at: null,
      still: true,
      weak: false,
      t: 0,
      off: 0,
      bad: 0,
      seen: 0,
    });
    past = [];
    paths = [];
    last = mark = rest = null;
    fast = -1e9;
  }
  /** speed from positions over the last 8 s, when the device does not measure it. Less than the fixes' own error is standing still */
  function pace() {
    const a = past[0],
      b = past[past.length - 1],
      dt = b.t - a.t;
    if (!(dt >= 0.8)) return null;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    return d < 0.5 * (a.acc + b.acc) ? 0 : d / dt;
  }
  /** one report: { x, z, acc (m), speed (m/s or null), course (° or null), t (s) } → M.at, a place on a road (as streets.road) with dir and the
      way you travel (ux, uz); or { free: true, x, z } away from every road */
  function fix(f) {
    M.seen++;
    M.acc = f.acc;
    if (last && f.t <= last.t) return M;
    if (f.acc > 110) {
      M.weak = true;
      return M;
    }
    M.weak = f.acc > 45;
    const gap = last ? f.t - last.t : 0;
    if (last && (gap > 45 || Math.hypot(f.x - last.x, f.z - last.z) > 90 * gap + 60 + f.acc)) {
      past = [];
      paths = [];
      mark = rest = null;
      M.v = 0;
      M.course = null;
    } // a long silence or a jump: start over
    past.push(f);
    while (past.length > 2 && f.t - past[0].t > 8) past.shift();
    const own = Number.isFinite(f.speed),
      raw = own ? f.speed : pace();
    M.speed = own ? 'device' : 'positions';
    if (raw !== null) M.v = raw < 0.35 ? M.v * 0.25 : M.v + (raw - M.v) * (own ? 0.65 : 0.45);
    if (M.v < 0.25) M.v = 0;
    if (M.v > RIDE) fast = f.t;
    M.foot = f.t - fast > 45; /* a bus at its stop is still a bus */
    if (!mark) mark = f;
    const dx = f.x - mark.x,
      dz = f.z - mark.z,
      far = Math.hypot(dx, dz);
    if (Number.isFinite(f.course) && M.v > 0.9) {
      const a = (f.course * Math.PI) / 180;
      M.course = [Math.sin(a), -Math.cos(a)];
      if (far > 6) mark = f;
    } else if (far > Math.max(7, 0.7 * f.acc)) {
      M.course = [dx / far, dz / far];
      mark = f;
    }
    // standing still: the reports wander, you do not
    M.still = M.v < 0.4;
    if (!M.still) rest = null;
    else if (rest && M.at && Math.hypot(f.x - rest.x, f.z - rest.z) < Math.max(16, 1.6 * f.acc)) {
      last = f;
      M.t = f.t;
      return M;
    } else rest = f;
    match(f);
    last = f;
    M.t = f.t;
    return M;
  }
  function match(f) {
    const reach = clamp(f.acc * 1.5 + 16, 24, 90),
      sig = clamp(f.acc * 0.7, 5, 40),
      side = M.foot ? 4 : 0,
      moved = last ? Math.hypot(f.x - last.x, f.z - last.z) : 0,
      c = M.course,
      sure = clamp(M.v / 3, 0, 1),
      most = moved * 1.7 + 50,
      near = streets.roads(f.x, f.z, reach).slice(0, 14);
    for (const p of paths) p.D ||= null;
    const alive = paths.filter((p) => streets.S.tiles.get(p.at.T.key) === p.at.T);
    for (const p of alive) p.D = streets.reachOf(p.at, most);
    const next = [];
    for (const r of near) {
      const out = Math.max(0, r.dist - r.w / 2 - side),
        cos = c ? c[0] * r.hx + c[1] * r.hz : 0,
        one = r.flags & 1;
      let cost = 0.5 * (out / sig) ** 2;
      if (c) cost += sure * (one && !M.foot ? 1.9 * (1 - cos) : 3.4 * (1 - Math.abs(cos)));
      const usual = 1.6 * TOPV[r.cls] + 3;
      if (M.v > usual) cost += (M.v / usual - 1) * 5;
      let from = null,
        step = alive.length ? Infinity : 0;
      for (const p of alive) {
        const d = streets.apart(p.D, p.at, r),
          k =
            p.cost +
            (Number.isFinite(d) ? Math.min(6, Math.abs(d - moved) / (8 + 0.4 * f.acc + 0.15 * moved)) : 7);
        if (k < step) {
          step = k;
          from = p;
        }
      }
      cost += step;
      let dir;
      if (c && Math.abs(cos) > 0.25 && M.v > 0.5) dir = cos >= 0 ? 0 : 1;
      else if (from && from.at.T === r.T && from.at.e === r.e) dir = from.at.dir;
      else dir = one ? 0 : cos >= 0 ? 0 : 1;
      const s = dir ? -1 : 1;
      next.push({ cost, at: { ...r, dir, ux: r.hx * s, uz: r.hz * s, out } });
    }
    next.sort((a, b) => a.cost - b.cost);
    const low = next.length ? next[0].cost : 0;
    paths = next.slice(0, 8).map((p) => ({ cost: Math.min(9, p.cost - low), at: p.at }));
    const best = paths[0];
    const cross = best && c && !M.foot ? sure * (1 - Math.abs(c[0] * best.at.hx + c[1] * best.at.hz)) : 0,
      lost = !best || best.at.out > (M.foot ? 9 : 20) + 0.5 * f.acc || cross > 0.35;
    M.off = lost ? M.off + 1 : 0;
    M.bad += ((lost ? 1 : 0) - M.bad) * 0.2; // how much of the last few seconds fits no road
    if (best && !lost && (M.foot || M.bad < (M.at && M.at.free ? 0.3 : 0.75))) M.at = best.at;
    else if (M.off >= (M.foot ? 2 : 3) || !M.at || M.at.free) M.at = { free: true, x: f.x, z: f.z }; // on a train you cross roads, but you are not on them
  }
  /** the anchor moved: roads keep their own numbers, loose positions do not */
  function shift(dx, dz) {
    for (const p of past) {
      p.x += dx;
      p.z += dz;
    }
    for (const p of new Set([last, mark, rest]))
      if (p && !past.includes(p)) {
        p.x += dx;
        p.z += dz;
      }
    if (M.at) {
      M.at = { ...M.at, x: M.at.x + dx, z: M.at.z + dz };
    }
    for (const p of paths) p.at = { ...p.at, x: p.at.x + dx, z: p.at.z + dz };
  }
  return {
    M,
    fix,
    reset,
    shift,
    get last() {
      return last;
    },
  };
}

/** pilot: createPilot(); mesh: createMesh() or null; vehicle: what follows you (vehicles.js) */
export function createFollower({ streets, pilot, mesh = null, vehicle = VEHICLES.car }) {
  const BEND = vehicle.bend[1] /* brisk, so that it can catch up after a bend */,
    T = createTracker({ streets }),
    M = T.M,
    F = { state: 'wait', gap: null, line: null, end: 0, v: 0, hops: 0, plans: 0, turns: 0, why: '' };
  let heard = -1e9,
    late = 0,
    stuck = 0,
    blind = 0,
    turning = 0,
    first = true,
    pull = 0,
    jump = false,
    calm = 0;
  const anyWay = () => M.foot,
    back = () => (M.still ? 0 : 3 + pull * 2.3); // how far behind you the car stays: enough to see which way you turn before it gets there
  /** car: { x, z, hx, hz, v }; now: s, on the same clock as fix.t */
  function fix(f, car, now) {
    const was = T.last;
    T.fix(f);
    if (T.last === was) return;
    heard = now - clamp(now - f.t, 0, 3);
    if (M.at && !first) plan(car, now);
  }
  const here = (car) => {
    let best = null,
      bs = Infinity;
    for (const r of streets.roads(car.x, car.z, 40)) {
      const s = Math.max(0, r.dist - r.w / 2) + 7 * (1 - Math.abs(r.hx * car.hx + r.hz * car.hz));
      if (s < bs) {
        bs = s;
        best = r;
      }
    }
    return best;
  };
  const lengthOf = (edges, a, b) =>
    edges.reduce((s, g, i) => {
      const L = g.T.net.len[g.e];
      let from = 0,
        to = L;
      if (i === 0) {
        if (g.dir) to = a.d;
        else from = a.d;
      }
      if (i === edges.length - 1) {
        if (g.dir) from = b.d;
        else to = b.d;
      }
      return s + Math.max(0, to - from);
    }, 0);
  /** where along the line the car and you are */
  const sOf = (car) => {
    const l = pilot.P.line,
      i = pilot.P.i,
      q = l[i],
      n = l[Math.min(l.length - 1, i + 1)],
      d = Math.hypot(n.x - q.x, n.z - q.z) || 1;
    return q.s + clamp(((car.x - q.x) * (n.x - q.x) + (car.z - q.z) * (n.z - q.z)) / d, -3, 6);
  };
  function find(at, lo, near = null, wide = at.w / 2 + 4.5) {
    const l = pilot.P.line;
    let best = -1,
      bd = wide;
    for (let i = lo; i < l.length; i++) {
      const d =
        Math.hypot(l[i].x - at.x, l[i].z - at.z) + (near === null ? 0 : Math.abs(l[i].s - near) * 0.06);
      if (d < bd) {
        const a = l[Math.max(0, i - 1)],
          b = l[Math.min(l.length - 1, i + 1)];
        if (!M.still && (b.x - a.x) * at.ux + (b.z - a.z) * at.uz < 0) continue;
        bd = d;
        best = i;
      }
    }
    return best;
  }
  function measure(g, force) {
    if (F.gap === null || force || Math.abs(g - F.gap) > 28) F.gap = g;
    else F.gap += (g - F.gap) * (M.acc < 12 ? 0.4 : 0.25);
  }
  function plan(car, now) {
    const at = M.at,
      lead = M.still ? 0 : M.v * clamp(now - M.t, 0, 2);
    if (at.free) return planFree(car, at);
    F.free = false;
    if (F.line === 'road' && pilot.P.line) {
      const i = find(at, Math.max(0, pilot.P.i - 14));
      if (i >= 0 && pilot.P.line[pilot.P.line.length - 1].s - pilot.P.line[i].s > Math.max(30, M.v * 9)) {
        F.end = pilot.P.line[i].s + lead;
        measure(F.end - sOf(car));
        blind = 0;
        return;
      }
    }
    // another line: from the road under the car to where you are, and on from there
    const a = here(car);
    if (!a) {
      blind++;
      return;
    }
    const any = anyWay(),
      face = a.hx * car.hx + a.hz * car.hz >= 0 ? 0 : 1,
      room = Math.max(90, M.v * 17) /* road enough for a while without GPS */,
      D = streets.reachOf(a, 60),
      close = streets.apart(D, a, at),
      along = at.ux * car.hx + at.uz * car.hz,
      behind = (at.x - car.x) * car.hx + (at.z - car.z) * car.hz < 0;
    if (close < 45 && behind && (along > 0.2 || M.still)) {
      const w = streets.onward([{ T: a.T, e: a.e, dir: face }], room, any);
      draw(streets.lineOf(w, a, null, BEND));
      F.end = 0;
      measure(-close, true);
      return;
    } // the car is in front of you: wait there
    let best = null;
    const look = (any) => {
      for (const dir of [face, 1 - face]) {
        if (dir !== face && !any && a.flags & 1) continue;
        const w = streets.way(a, dir, at, dir === face ? car.v : 0, any);
        if (!w || !w.whole) continue;
        const len = lengthOf(w.edges, a, at),
          k = len + (dir === face ? 0 : 45);
        if (!best || k < best.k) best = { k, len, w, flip: dir !== face };
      }
    };
    look(any);
    if (!any && (!best || best.len > 2.2 * Math.min(close, 400) + 60)) look(true); // you got there somehow, so there is a way
    const astray = !M.foot && M.v > 3 && (!best || best.flip || best.len > 2.5 * close + 80); // the car took another turn than you
    if (astray && F.line === 'road' && pilot.P.line) {
      const i = find(at, Math.max(0, pilot.P.i - 14), null, 22),
        l = pilot.P.line;
      if (i >= 0 && l[l.length - 1].s - l[i].s > 12) {
        F.end = l[i].s + lead;
        measure(F.end - sOf(car));
        blind = 0;
        F.beside = (F.beside || 0) + 1;
        return;
      }
    } // only the road beside it: GPS cannot tell them apart, so stay until they part
    if (!best) {
      blind++;
      F.why = 'no way there';
      return;
    }
    const line = streets.lineOf(streets.onward(best.w.edges, room, any), a, null, BEND);
    if (line.length < 3) {
      blind++;
      return;
    }
    blind = 0;
    if (best.flip) {
      F.turns++;
      turning = 9;
    }
    // turning round in traffic takes too long, and a bus cannot do it in a street at all: it is put down the other way
    jump = astray || (best.flip && !vehicle.wild);
    draw(line);
    const i = find(at, 0, best.len);
    F.end = (i >= 0 ? line[i].s : best.len) + lead;
    measure(F.end, true);
    F.why = '';
  }
  function draw(line) {
    line.stops = [];
    if (F.line === 'road' && pilot.P.line) pilot.swap(line);
    else pilot.follow(line);
    F.line = 'road';
    F.plans++;
  }
  /** away from the roads, on foot: straight over open ground, round buildings and trees */
  function planFree(car, at) {
    F.free = true;
    if (!M.foot || !mesh || !vehicle.wild) {
      blind++;
      F.why = 'off the roads';
      return;
    }
    const to = mesh.stand(at.x, at.z, 18);
    if (!to) {
      blind++;
      return;
    }
    const d = Math.hypot(to.x - car.x, to.z - car.z);
    if (d < 5) {
      F.gap = 0;
      F.end = 0;
      if (F.line !== 'free') {
        pilot.follow(null);
        F.line = null;
      }
      blind = 0;
      return;
    }
    const p = mesh.path(car.x, car.z, to.x, to.z);
    if (!p || Math.hypot(p[p.length - 1].x - to.x, p[p.length - 1].z - to.z) > 6) {
      blind++;
      return;
    }
    const l = [{ x: p[0].x, z: p[0].z, v: 4, s: 0 }];
    for (const q of p.slice(1)) {
      const b = l[l.length - 1],
        n = Math.hypot(q.x - b.x, q.z - b.z),
        k = Math.max(1, Math.ceil(n / 2.5));
      for (let i = 1; i <= k; i++)
        l.push({
          x: b.x + ((q.x - b.x) * i) / k,
          z: b.z + ((q.z - b.z) * i) / k,
          v: 4,
          s: b.s + (n * i) / k,
        });
    }
    l[l.length - 1].v = 0;
    l.stops = [];
    pilot.follow(l);
    F.line = 'free';
    F.plans++;
    F.end = l[l.length - 1].s;
    measure(F.end, true);
    blind = 0;
  }
  /** one frame. → { inp: pedals and wheel, hop: null or { x, z, hx, hz, v } to be put down there at once } */
  function tick(car, dt, now) {
    const rest = { throttle: 0, brake: 0, steer: 0, hand: 1 };
    if (!M.at) {
      F.state = 'wait';
      return { inp: rest, hop: null };
    }
    pull =
      M.v > pull
        ? pull + (M.v - pull) * Math.min(1, dt * 1.5)
        : pull + (M.v - pull) * Math.min(1, dt / (M.still ? 1 : 7));
    const quiet = now - heard; // no news: a tunnel, a lift, a pocket. Carry on for a while, then stop
    const v = (F.v = M.v * clamp(1 - (quiet - (M.foot ? 5 : 9)) / 6, 0, 1));
    F.state =
      quiet > (M.still ? 60 : 12) /* a phone lying still has little to report */
        ? 'silent'
        : M.at.free
          ? M.foot && vehicle.wild
            ? 'open'
            : 'rail'
          : v < 0.3
            ? 'still'
            : M.foot
              ? 'foot'
              : 'ride';
    if (first) {
      const h = spot();
      if (h) first = false;
      return { inp: rest, hop: h };
    }
    if (F.gap !== null) {
      F.gap += (v - Math.max(0, car.v)) * dt;
      if (quiet > 3 && pilot.P.line)
        F.gap = Math.min(F.gap, pilot.P.line[pilot.P.line.length - 1].s - sOf(car));
    }
    const want = v < 0.3 ? 0 : back(),
      g = F.gap === null ? 0 : F.gap - want;
    let top = v + 0.45 * g;
    if (g > 0) top = Math.min(top, v + Math.sqrt(2 * 1.9 * g));
    top = clamp(top, 0, Math.max(5.5, v * 1.7 + 4));
    if (v < 0.3 && F.gap !== null && F.gap < 3.5) top = 0;
    if (turning > 0) {
      turning -= dt;
      top = Math.max(top, F.gap > 6 ? 2.6 : 0);
    }
    F.far = M.at.free && Math.hypot(M.at.x - car.x, M.at.z - car.z) > 60;
    F.top = top;
    let inp = rest;
    if (pilot.P.line)
      inp = pilot.steer(
        { x: car.x, z: car.z, hx: car.hx, hz: car.hz, v: Math.max(0, car.v), u: car.v },
        dt,
        1e3,
        0,
        false,
        top,
      );
    else if (car.v > 0.5) inp = { throttle: 0, brake: 0.4, steer: 0, hand: 0 };
    if (M.foot && inp.throttle > 0 && car.v > 0.3)
      inp.throttle = Math.min(inp.throttle, clamp(0.05 + (top - car.v) * 0.16, 0.05, 0.5)); // a light foot at walking pace
    // when driving there takes too long, it is simply put down where you are
    const away = Math.hypot(M.at.x - car.x, M.at.z - car.z);
    late = g > Math.max(F.free ? 40 : 75, v * 8) && quiet < 6 ? late + dt : 0;
    stuck =
      pilot.P.line && quiet < 12 && top > 1.2 && Math.abs(car.v) < 0.3
        ? stuck + dt
        : Math.max(0, stuck - dt * 2);
    const lost = blind >= 3 && away > (F.free && !(M.foot && vehicle.wild) ? 260 : 45);
    calm -= dt;
    if (
      (jump && calm < 0) ||
      (late > (turning > 0 ? 6 : 1.5) && calm < 2) ||
      stuck > 7 ||
      lost ||
      pilot.P.stuck
    ) {
      const only = lost && !jump && late < 1 && stuck < 7 && !pilot.P.stuck,
        h = spot();
      if (
        h &&
        only &&
        (Math.hypot(h.x - car.x, h.z - car.z) < 25 || Math.hypot(h.x - M.at.x, h.z - M.at.z) > away - 10)
      ) {
        // it already waits at the nearest road
        F.hops--;
        return { inp: rest, hop: null };
      }
      if (h) return { inp: rest, hop: h };
      blind = Math.min(blind, 1);
    }
    return { inp, hop: null };
  }
  /** the place to put the car down: on your road, on the proper side, a little behind you and already moving as you do */
  function spot() {
    const at = M.at;
    let r = at,
      d = back();
    if (at.free) {
      r =
        streets.road(at.x, at.z, M.foot ? 90 : 400, (c) => c >= 1) ||
        streets.road(at.x, at.z, 900, (c) => c >= 1);
      if (!r) return null;
      r = { ...r, dir: 0, ux: r.hx, uz: r.hz };
      d = 0;
    }
    const p = streets.berth(r, r.d + (r.dir ? d : -d), r.dir ? -1 : 1, vehicle);
    late = stuck = blind = turning = 0;
    jump = false;
    calm = 6;
    pilot.P.stuck = 0;
    pilot.follow(null);
    F.line = null;
    F.gap = null;
    F.hops++;
    return { ...p, v: at.free || M.still ? 0 : M.v };
  }
  /** after the car was put down */
  function landed(car, now) {
    if (M.at) plan(car, now);
  }
  function shift(dx, dz) {
    T.shift(dx, dz);
  }
  /** the part of the line between the car and you, to be drawn */
  function trail() {
    const l = pilot.P.line;
    if (!l || F.gap === null) return null;
    const s = l[pilot.P.i].s + Math.max(0, F.gap),
      out = [];
    for (let i = pilot.P.i; i < l.length && l[i].s <= s; i++) out.push(l[i]);
    return out.length > 1 ? out : null;
  }
  return {
    M,
    F,
    T,
    fix,
    tick,
    landed,
    shift,
    trail,
    reset() {
      T.reset();
      first = true;
      late = stuck = blind = turning = 0;
      heard = -1e9;
      Object.assign(F, { state: 'wait', gap: null, line: null, free: false });
    },
  };
}
