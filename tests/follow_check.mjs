#!/usr/bin/env node
/* Checks "Follow me" without a browser: the real car physics (Jolt), navigation mesh (Recast) and streets (real OpenStreetMap
   tiles), and someone who walks or rides through them with a GPS that is wrong the way real ones are: a slow drift of several
   metres plus jitter, a report a second, half a second late. Prints one JSON line per check: [name, ok, detail].
   node tests/follow_check.mjs [-v]. Needs tools/fetch_vendor.sh. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as C from '../src/photo/citygen.js';
import { decodeTile } from '../src/photo/vt.js';
import * as life from '../src/photo/lifenet.js';
import { createPhysics, loadJolt } from '../src/drive/physics.js';
import { createStreets, frameAt } from '../src/drive/streets.js';
import { createMesh, createPilot } from '../src/drive/nav.js';
import { createTracker, createFollower } from '../src/drive/followme.js';
import { VEHICLES } from '../src/drive/vehicles.js';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  V = path.join(HERE, '..', 'vendor'),
  loud = process.argv.includes('-v'),
  kind = (process.argv.find((a) => a.startsWith('with=')) || 'with=car').slice(5), // with=bus2: the same trips in a bus
  say = (n, ok, d = '') => console.log(JSON.stringify([`follow: ${n}`, !!ok, d])),
  f1 = (v) => +(+v).toFixed(1);
const J = await loadJolt(
  (await import(pathToFileURL(`${V}/jolt-physics@1.1.2/package/dist/jolt-physics.wasm-compat.js`))).default,
);
const core = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rc-')), 'core.mjs');
fs.writeFileSync(
  core,
  fs
    .readFileSync(`${V}/@recast-navigation/core@0.44.0/package/dist/index.mjs`, 'utf8')
    .replace(
      "import('@recast-navigation/wasm')",
      `import(${JSON.stringify(pathToFileURL(`${V}/@recast-navigation/wasm@0.44.0/package/dist/recast-navigation.wasm-compat.js`).href)})`,
    ),
);
const R = await import(pathToFileURL(core));
await R.init();
const tiles = new Map();
for (const [x, y] of [
  [8424, 5406],
  [8424, 5407],
  [8425, 5406],
  [8425, 5407],
  [8426, 5406],
  [8426, 5407],
]) {
  const c = C.buildCity(
    decodeTile(fs.readFileSync(path.join(HERE, `real-tiles/14/${x}/${y}.pbf`)), C.TILE_LAYERS),
    { z: 14, x, y },
    { life },
  );
  tiles.set(`${x}/${y}`, { ...c, mx: (x + 0.5) / 16384, my: (y + 0.5) / 16384, trunks: c.trees });
}
const st = createStreets();
st.sync(tiles);
st.setFrame(frameAt(8425.62 / 16384, 5406.6 / 16384));
const rng = (s) => () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  },
  bell = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

/** a GPS: true place in, report out (or null when it is not time yet). drift, jitter: metres */
function gps({ seed = 1, drift = 4, jitter = 1.2, acc = 8, own = true, every = 1, late = 0.5 } = {}) {
  const r = rng(seed),
    q = [];
  let ex = bell(r) * drift,
    ez = bell(r) * drift,
    due = 0;
  return (t, p) => {
    if (t >= due) {
      due += every;
      const k = Math.exp(-every / 25),
        n = drift * Math.sqrt(1 - k * k);
      ex = ex * k + bell(r) * n;
      ez = ez * k + bell(r) * n;
      const v = Math.max(0, p.v + bell(r) * 0.15 * (p.v > 0.3)),
        h = ((Math.atan2(p.hx, -p.hz) * 180) / Math.PI + bell(r) * (p.v > 5 ? 3 : 12) + 360) % 360;
      q.push({
        x: p.x + ex + bell(r) * jitter,
        z: p.z + ez + bell(r) * jitter,
        acc: acc * (0.8 + r() * 0.5),
        speed: own ? v : null,
        course: own && p.v > 0.7 ? h : null,
        t,
      });
    }
    return q.length && t >= q[0].t + late ? q.shift() : null;
  };
}
/** someone moving along a line of points: { x, z, hx, hz, v } at any time. speed(s) m/s at s metres; side: metres to the right of it */
function mover(line, speed, { side = 0, acc = 1.6 } = {}) {
  let s = 0,
    v = 0,
    i = 0;
  const end = line[line.length - 1].s;
  return {
    line,
    get s() {
      return s;
    },
    get done() {
      return s >= end - 0.5;
    },
    step(dt) {
      const w = Math.min(speed(s), Math.sqrt(2 * acc * Math.max(0, end - s)));
      v += Math.max(-2.6 * dt, Math.min(acc * dt, w - v));
      s = Math.min(end, s + v * dt);
      while (i < line.length - 2 && line[i + 1].s < s) i++;
      const a = line[i],
        b = line[i + 1],
        l = b.s - a.s || 1,
        k = (s - a.s) / l,
        hx = (b.x - a.x) / l,
        hz = (b.z - a.z) / l;
      return { x: a.x + (b.x - a.x) * k - hz * side, z: a.z + (b.z - a.z) * k + hx * side, hx, hz, v };
    },
  };
}
const measureOf = (line) => {
  let s = 0;
  line.forEach((q, i) => {
    if (i) s += Math.hypot(q.x - line[i - 1].x, q.z - line[i - 1].z);
    q.s = s;
  });
  return line;
};
const offLine = (line, x, z) => {
  let d = 1e9;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i],
      b = line[i + 1],
      dx = b.x - a.x,
      dz = b.z - a.z,
      l = dx * dx + dz * dz || 1,
      t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l));
    d = Math.min(d, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
  }
  return d;
};

/** plays one trip and returns how well the car kept up */
function trip(
  who,
  { sense = gps(), T = 240, after = 8, mute = () => false, walls = true, vehicle = VEHICLES[kind] } = {},
) {
  const hits = [],
    ph = createPhysics(J, {
      vehicle,
      surfaceAt: st.surface,
      onHit: (h) => h.kind === 'wall' && h.speed > 0.8 && hits.push(+h.speed.toFixed(1)),
    }),
    mesh = createMesh(R, st),
    pilot = createPilot({ mesh, vehicle }),
    me = createFollower({ streets: st, pilot, mesh, vehicle });
  let p = who.step(0);
  const r0 = st.spot(p.x, p.z, 200) || st.road(p.x, p.z, 300);
  ph.ground(r0.x, r0.z);
  const c = ph.spawn(r0.x, r0.z, r0.hx, r0.hz),
    done = new Set();
  const L = { gap: [], off: [], hops: [], v: [], states: {} };
  let t = 0,
    stop = 0,
    frame = 0,
    odo = 0;
  const car = () => {
    const f = c.f || [r0.hx, 0, r0.hz],
      l = Math.hypot(f[0], f[2]) || 1;
    return { x: c.now.x, z: c.now.z, hx: f[0] / l, hz: f[2] / l, v: c.fwd };
  };
  for (; t < T && stop < after; t += 1 / 60, frame++) {
    p = who.step(1 / 60);
    if (who.done) stop += 1 / 60;
    const g = sense(t, p);
    if (g && !mute(t)) me.fix(g, car(), t);
    const n = c.now;
    ph.ground(n.x, n.z);
    if (frame % 6 === 0) {
      mesh.around(n.x, n.z, 90, 2);
      if (walls && frame % 15 === 0)
        for (const q of st.cells(n.x, n.z, 60))
          if (!done.has(q.key)) {
            done.add(q.key);
            const s = st.solids(q);
            ph.addCell(q.key, s.walls, s.trunks);
          }
    }
    const o = me.tick(car(), 1 / 60, t);
    if (o.hop) {
      L.hops.push(+t.toFixed(1));
      if (loud)
        console.error(
          `  hop at ${t.toFixed(1)} s`,
          me.F.state,
          me.F.why,
          'gap',
          f1(me.F.gap),
          'away',
          f1(Math.hypot(p.x - n.x, p.z - n.z)),
        );
      ph.ground(o.hop.x, o.hop.z);
      ph.place(o.hop.x, o.hop.z, o.hop.hx, o.hop.hz, o.hop.v);
      c.f = [o.hop.hx, 0, o.hop.hz];
      me.landed({ x: o.hop.x, z: o.hop.z, hx: o.hop.hx, hz: o.hop.hz, v: o.hop.v }, t);
    }
    Object.assign(c.input, o.inp);
    ph.step(1 / 60 + 1e-9);
    odo += Math.max(0, c.fwd) / 60;
    if (t > 4) {
      L.gap.push(Math.hypot(p.x - c.now.x, p.z - c.now.z));
      if (frame % 20 === 0) L.off.push(offLine(who.line, c.now.x, c.now.z));
      L.v.push([p.v, c.fwd]);
    }
    L.states[me.F.state] = (L.states[me.F.state] || 0) + 1 / 60;
    if (loud && frame % 300 === 0)
      console.error(
        `  ${t.toFixed(0)} s you ${f1(p.v)} m/s at ${f1(who.s)} m, car ${f1(c.fwd)} m/s, ${f1(Math.hypot(p.x - c.now.x, p.z - c.now.z))} m apart, gap ${f1(me.F.gap)}, ${me.F.state}, plans ${me.F.plans}`,
      );
  }
  const srt = L.gap.slice().sort((a, b) => a - b),
    at = (k) => f1(srt[Math.floor((srt.length - 1) * k)]),
    end = Math.hypot(p.x - c.now.x, p.z - c.now.z),
    out = {
      s: f1(t),
      'your m': f1(who.s),
      'car m': f1(odo),
      'apart: usual': at(0.5),
      'worst 5%': at(0.95),
      end: f1(end),
      'off your way': f1(Math.max(...L.off)),
      'on it': +(L.off.filter((d) => d < 9).length / L.off.length).toFixed(3),
      hops: L.hops.length,
      hits: hits.length,
      plans: me.F.plans,
      turns: me.F.turns,
      states: Object.fromEntries(Object.entries(L.states).map(([k, v]) => [k, Math.round(v)])),
    };
  mesh.destroy();
  ph.destroy();
  return { ...out, L, me };
}
const brief = (r) => {
  const { L: _l, me: _me, ...o } = r;
  return o;
};
const route = (x0, z0, x1, z1) => {
  const a = st.road(x0, z0, 500, (k) => k >= 2),
    b = st.road(x1, z1, 500, (k) => k >= 2),
    w = st.way(a, 0, b);
  return st.lineOf(w.edges, a, w.whole ? b : null);
};

/* ---------------- as a passenger ---------------- */
const pace = (line, top) => (s) => {
  let i = Math.min(line.length - 1, Math.floor((s / line[line.length - 1].s) * line.length));
  while (i > 0 && line[i].s > s) i--;
  while (i < line.length - 1 && line[i + 1].s < s) i++;
  return Math.max(1.2, Math.min(line[i].v || 1.2, top));
};
/** stops for a while at some places, as at traffic lights */
const halts = (who, at, secs = 12) => {
  const go = who.step,
    q = at.slice();
  let hold = 0;
  who.step = (dt) => {
    if (q.length && who.s > q[0]) {
      if (hold < secs) {
        hold += dt;
        const p = go(0);
        return { ...p, v: 0 };
      }
      hold = 0;
      q.shift();
    }
    return go(dt);
  };
  return who;
};
const only = process.argv.find((a) => a.startsWith('only=')),
  want = (k) => !only || only.slice(5).split(',').includes(k);
if (want('ride')) {
  const all = [];
  for (const [seed, a, b, c, d] of [
    [1, 0, 0, 520, 420],
    [2, 100, 700, -300, -380],
    [3, 610, -200, -420, 300],
    [4, -300, -380, 610, -200],
  ]) {
    const line = route(a, b, c, d),
      L = line[line.length - 1].s;
    all.push(trip(halts(mover(line, pace(line, 13)), [L * 0.2, L * 0.55]), { sense: gps({ seed }), T: 500 }));
  }
  say(
    'riding through town with stops, four trips: the car keeps to your streets, close behind you, touching nothing',
    all.every(
      (r) =>
        r['on it'] > 0.94 /* the rest is the other carriageway of the same road */ &&
        r['apart: usual'] < 36 &&
        r['worst 5%'] < 50 &&
        r.hops <= 4 &&
        r.end < 12 &&
        !r.hits,
    ) && all.reduce((n, r) => n + r.hops - 1, 0) <= 6,
    all.map(brief),
  );
}
if (want('noisy')) {
  const line = route(0, 0, 520, 420),
    r = trip(halts(mover(line, pace(line, 13)), [300]), {
      sense: gps({ seed: 5, drift: 9, jitter: 4, acc: 20, own: false }),
      T: 400,
    });
  say(
    'with a poor GPS that does not even report speed it still finds your way',
    r['on it'] > 0.75 && r['apart: usual'] < 40 && r.hops <= 7 && r.end < 20,
    brief(r),
  );
}
if (want('tunnel')) {
  const line = route(-300, -380, 610, -200),
    r = trip(mover(line, pace(line, 12)), { sense: gps({ seed: 6 }), T: 360, mute: (t) => t > 40 && t < 58 });
  say(
    '18 s without GPS, as in a tunnel: it drives on along the road and picks you up again',
    r['on it'] > 0.9 && r.hops <= 3 && r.end < 14,
    brief(r),
  );
}
if (want('walk')) {
  const all = [];
  for (const [seed, a, b, c, d, side] of [
    [11, 0, 0, 300, 260, 5],
    [12, 100, 700, -100, 400, -5],
    [13, 520, 420, 300, 200, 4],
  ]) {
    const line = route(a, b, c, d),
      cut = measureOf(line.filter((q) => q.s < 330).map((q) => ({ ...q })));
    all.push(
      trip(
        halts(
          mover(cut, () => 1.4, { side, acc: 0.8 }),
          [90, 210],
          15,
        ),
        { sense: gps({ seed, own: seed !== 12 }), T: 420 },
      ),
    );
  }
  say(
    'walking along the pavement: the car crawls along the road beside you',
    all.every(
      (r) =>
        r['on it'] > 0.95 &&
        r['apart: usual'] < 14 &&
        r['worst 5%'] < 30 &&
        r.hops <= 2 &&
        r.end < 14 &&
        !r.hits,
    ),
    all.map(brief),
  );
}
if (want('back')) {
  const line = route(0, 0, 520, 420)
      .filter((q) => q.s > 60 && q.s < 200)
      .map((q) => ({ ...q })),
    there = measureOf(line),
    and = measureOf([
      ...there.map((q) => ({ ...q })),
      ...there
        .slice(0, -1)
        .reverse()
        .map((q) => ({ ...q })),
    ]),
    r = trip(
      mover(and, () => 1.5, { side: 4, acc: 0.8 }),
      { sense: gps({ seed: 21 }), T: 300 },
    );
  say(
    'you turn round and walk back: the car turns too',
    (r.turns >= 1 || r.hops >= 2) && r['on it'] > 0.95 && r.end < 14 && r.hops <= 3,
    brief(r),
  );
}

/* ---------------- off the roads ---------------- */
if (want('park')) {
  // on foot over open ground: the place in these tiles where a walk of 90 m stays furthest from any road, with room for a car
  const mesh = createMesh(R, st);
  let best = null;
  for (let x = -900; x <= 900; x += 90)
    for (let z = -900; z <= 900; z += 90) {
      const r = st.roads(x, z, 80)[0],
        d = r ? r.dist : 80;
      if (d < 32 || d > 78 || st.wet(x, z)) continue;
      mesh.around(x, z, 70, 40);
      const s = mesh.stand(x, z, 3);
      if (!s || !r) continue;
      const q = mesh.stand(r.x, r.z, 6),
        l = q && mesh.path(q.x, q.z, s.x, s.z);
      if (!l) continue;
      const n = l.slice(1).reduce((t, p, i) => t + Math.hypot(p.x - l[i].x, p.z - l[i].z), 0);
      if (n < 130 && (!best || d > best.d)) best = { d, l, n };
    }
  mesh.destroy();
  if (!best) say('there is open ground to walk on in the test town', false);
  else {
    const pts = [];
    best.l.forEach((q, i) => {
      if (!i) {
        pts.push({ ...q });
        return;
      }
      const p = best.l[i - 1],
        d = Math.hypot(q.x - p.x, q.z - p.z),
        k = Math.ceil(d / 3);
      for (let j = 1; j <= k; j++)
        pts.push({ x: p.x + ((q.x - p.x) * j) / k, z: p.z + ((q.z - p.z) * j) / k });
    });
    const r = trip(
      mover(measureOf(pts), () => 1.3, { acc: 0.8 }),
      { sense: gps({ seed: 31, drift: 3 }), T: 260, after: 25 },
    );
    say(
      'walking away from the roads, over open ground: the car comes along, round buildings and trees',
      r.end < 16 && r.hits <= 1 && (r.states.open || 0) > 15,
      { ...brief(r), 'metres from a road': f1(best.d) },
    );
  }
}
if (want('rail')) {
  const line = [];
  for (let i = 0; i <= 700; i++) line.push({ x: -900 + i * 3 * 0.86, z: -700 + i * 3 * 0.51 });
  const r = trip(
    mover(measureOf(line), () => 22),
    { sense: gps({ seed: 32 }), T: 95 },
  );
  say(
    'by train, straight across the streets: the car waits on roads near you and catches up in jumps',
    r.hits <= 2 && r.hops >= 2 && r.hops <= 12 && r['worst 5%'] < 420 && r.states.rail > 60,
    brief(r),
  );
}
if (want('leap')) {
  const a = route(0, 0, 520, 420)
      .filter((q) => q.s < 200)
      .map((q) => ({ ...q })),
    b = route(-300, -380, 610, -200)
      .filter((q) => q.s < 300)
      .map((q) => ({ ...q })),
    A = mover(measureOf(a), () => 10),
    B = mover(measureOf(b), () => 10);
  let t = 0;
  const who = {
      line: [...a, ...b],
      get s() {
        return t < 20 ? A.s : A.s + B.s;
      },
      get done() {
        return B.done;
      },
      step(dt) {
        t += dt;
        return t < 20 ? A.step(dt) : B.step(dt);
      },
    },
    r = trip(who, { sense: gps({ seed: 33 }), T: 90, mute: (t) => t > 18 && t < 22 });
  say(
    'when your position leaps, as when you come out of the underground, so does the car',
    r.end < 14 && r.hops >= 2 && r.hops <= 4,
    brief(r),
  );
}
if (want('fast')) {
  let best = null;
  for (const T of st.S.tiles.values())
    for (let e = 0; e < T.net.w.length; e++)
      if (T.net.e[e * 6 + 4] === 7 && T.net.len[e] > 150) {
        const g = [{ T, e, dir: 0 }],
          w = st.onward(g, 2500),
          l = st.lineOf(w, st.along(T, e, 1), null, 3);
        if (!best || l[l.length - 1].s > best[best.length - 1].s) best = l;
      }
  if (best && best[best.length - 1].s > 900) {
    const r = trip(mover(best, pace(best, 30), { acc: 2.2 }), { sense: gps({ seed: 34 }), T: 120, after: 3 });
    say(
      'on a motorway at up to 108 km/h it keeps up',
      r['on it'] > 0.95 && r.hops <= 2 && r['apart: usual'] < 95 && Math.max(...r.L.v.map((q) => q[1])) > 24,
      { ...brief(r), 'top km/h': Math.round(Math.max(...r.L.v.map((q) => q[1])) * 3.6) },
    );
  } else say('on a motorway at up to 108 km/h it keeps up', false, 'no motorway in the test tiles');
}
if (want('sit')) {
  const l = route(0, 0, 520, 420),
    p = l.find((q) => q.s > 80),
    q = l[l.indexOf(p) + 1],
    d = Math.hypot(q.x - p.x, q.z - p.z),
    who = {
      line: [p, q],
      s: 0,
      done: false,
      step: () => ({ x: p.x, z: p.z, hx: (q.x - p.x) / d, hz: (q.z - p.z) / d, v: 0 }),
    },
    r = trip(who, { sense: gps({ seed: 35, drift: 6, jitter: 3 }), T: 240 });
  say(
    'while you sit still the car stays parked, however much the GPS wanders',
    r['car m'] < 25 && r.hops === 1,
    brief(r),
  );
}

/* ---------------- and with a bus: slower, longer, and never off the road ---------------- */
if (want('bus') && kind === 'car') {
  for (const [k, seed, a, b, c, d] of [
    ['bus2', 2, 100, 700, -300, -380],
    ['bus', 1, 0, 0, 520, 420],
  ]) {
    const line = route(a, b, c, d),
      name = VEHICLES[k].name.toLowerCase(),
      L = line[line.length - 1].s,
      r = trip(halts(mover(line, pace(line, 12)), [L * 0.2, L * 0.55]), {
        sense: gps({ seed }),
        T: 500,
        vehicle: VEHICLES[k],
      });
    say(
      `the ${name} comes along on a ride through town`,
      r['on it'] > 0.9 &&
        r['apart: usual'] < 45 &&
        r['worst 5%'] < 75 &&
        r.hops <= 4 &&
        r.end < 45 &&
        r.hits <= 1,
      brief(r),
    );
  }
  const line = route(0, 0, 300, 260),
    r = trip(
      mover(measureOf(line.filter((q) => q.s < 250).map((q) => ({ ...q }))), () => 1.4, {
        side: 5,
        acc: 0.8,
      }),
      { sense: gps({ seed: 11 }), T: 260, vehicle: VEHICLES.bus2 },
    );
  say(
    'the double-decker creeps along beside someone who walks',
    r['on it'] > 0.9 && r['apart: usual'] < 20 && r['worst 5%'] < 45 && r.hops <= 3 && r.hits <= 1,
    brief(r),
  );
}

/* ---------------- the tracker alone ---------------- */
if (want('unit')) {
  const T = createTracker({ streets: st }),
    l = route(0, 0, 520, 420);
  T.fix({ x: l[3].x, z: l[3].z, acc: 400, speed: null, course: null, t: 1 });
  const vague = T.M.at === null && T.M.weak;
  T.fix({ x: l[3].x, z: l[3].z, acc: 6, speed: 0, course: null, t: 2 });
  const near = T.M.at && !T.M.at.free,
    was = { ...T.M.at };
  T.fix({ x: 9e3, z: 9e3, acc: 6, speed: 0, course: null, t: 1.5 });
  say(
    'a position that is only good to 400 m is not used; one that arrives late is ignored',
    vague && near && T.M.at.x === was.x,
    [vague, near],
  );
  T.shift(700, -300);
  say(
    'when the anchor moves, your place moves with it',
    Math.abs(T.M.at.x - was.x - 700) < 1e-6 && Math.abs(T.M.at.z - was.z + 300) < 1e-6,
  );
  const w = createTracker({ streets: st }),
    at = (s) => l.reduce((b, k) => (Math.abs(k.s - 60 - s) < Math.abs(b.s - 60 - s) ? k : b));
  for (let t = 0; t < 30; t++) {
    const k = at(t * 1.4);
    w.fix({ x: k.x, z: k.z, acc: 5, speed: null, course: null, t });
  }
  const slow = w.M.v,
    foot = w.M.foot;
  for (let t = 30; t < 45; t++) {
    const k = at(42 + (t - 30) * 12);
    w.fix({ x: k.x, z: k.z, acc: 5, speed: 12, course: null, t });
  }
  const ride = !w.M.foot;
  for (let t = 45; t < 60; t++) {
    const k = at(210);
    w.fix({ x: k.x, z: k.z, acc: 5, speed: 0, course: null, t });
  }
  say(
    'it tells walking from riding, also without a measured speed, and a bus at its stop is still a bus',
    Math.abs(slow - 1.4) < 0.5 && foot && ride && !w.M.foot && w.M.still,
    [f1(slow), foot, ride, w.M.foot],
  );
  const D = st.reachOf(
      st.along(
        ...(() => {
          const r = st.road(l[5].x, l[5].z, 10);
          return [r.T, r.e, r.d];
        })(),
      ),
      400,
    ),
    a = st.road(l[5].x, l[5].z, 10);
  let bad = 0,
    n = 0;
  for (let i = 6; i < l.length && l[i].s - l[5].s < 300; i += 4) {
    const b = st.road(l[i].x, l[i].z, 10);
    if (!b) continue;
    n++;
    const m = st.apart(D, a, b),
      s = Math.hypot(b.x - a.x, b.z - a.z);
    if (m < s - 0.5 || m > (l[i].s - l[5].s) * 1.15 + 14) bad++;
  }
  say(
    'distances by road are never shorter than the straight line, nor longer than the way driven',
    n > 8 && bad <= 1,
    [n, bad],
  );
}
process.exit(0);
