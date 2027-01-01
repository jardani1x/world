#!/usr/bin/env node
/* Checks the driving simulator without a browser: car physics (Jolt), streets and routes, the navigation mesh and the self-driver (Recast),
   hills, how traffic and people react, and the sound files. Prints one JSON line per check: [name, ok, detail]. Run on its own or
   through tests/run.py drive. Needs tools/fetch_vendor.sh. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as C from '../src/photo/citygen.js';
import { decodeTile } from '../src/photo/vt.js';
import * as life from '../src/photo/lifenet.js';
import { createSim } from '../src/photo/lifesim.js';
import { createPhysics, loadJolt } from '../src/drive/physics.js';
import { VEHICLES } from '../src/drive/vehicles.js';
import { createStreets, frameAt } from '../src/drive/streets.js';
import { createMesh, createPilot } from '../src/drive/nav.js';
import { plan, relief, GRID, CELL } from '../src/drive/relief.js';
import { createSound } from '../src/drive/sound.js';
import { EFFECTS, PICTURES, litWhite, unturn } from '../src/drive/fx.js';
import { clamp } from '../src/util.js';
import { createRough, HUMP } from '../src/drive/rough.js';
const CAR = VEHICLES.car,
  HERE = path.dirname(fileURLToPath(import.meta.url)),
  V = path.join(HERE, '..', 'vendor'),
  say = (n, ok, d = '') => console.log(JSON.stringify([`drive: ${n}`, !!ok, d])),
  f1 = (v) => +v.toFixed(1),
  f2 = (v) => +v.toFixed(2);
const J = await loadJolt(
  (await import(pathToFileURL(`${V}/jolt-physics@1.1.2/package/dist/jolt-physics.wasm-compat.js`))).default,
);
const { default: Noise } = await import(pathToFileURL(`${V}/fastnoise-lite@1.1.1/package/FastNoiseLite.js`));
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
const runner =
  (p) =>
  (s, f = () => {}) => {
    const c = p.P.car,
      n = Math.round(s * 60);
    for (let i = 0; i < n; i++) {
      p.ground(c.now.x, c.now.z);
      if (f(i / 60) === false) return i / 60;
      p.step(1 / 60 + 1e-9);
    }
    return s;
  };

/* ---------------- the car ---------------- */
{
  let surf = 'road';
  const hits = [],
    p = createPhysics(J, { surfaceAt: () => surf, onHit: (h) => hits.push(h) });
  p.ground(0, 0);
  const c = p.spawn(0, 0, 0, 1),
    go = runner(p),
    set = (o) => Object.assign(c.input, { throttle: 0, brake: 0, steer: 0, hand: 0 }, o);
  go(2);
  say(
    'the car settles on four wheels',
    c.touch.every(Boolean) && Math.abs(c.now.y - 0.58) < 0.02 && c.speed < 0.02,
    f2(c.now.y),
  );
  {
    set({ throttle: 0.4 });
    let spin = 0,
      high = 0;
    go(9, () => {
      if (Math.max(...c.slip) > 1.2) spin++;
      high = Math.max(high, c.rpm);
    });
    say(
      'it pulls away without spinning its wheels and changes up early with a light foot',
      spin < 12 && c.gear >= 2 && high < 4800,
      `${spin} of 540 steps, gear ${c.gear}, ${high | 0} rpm at most`,
    );
    p.place(0, 0, 0, 1);
    set({});
    go(1);
  }
  set({ throttle: 1 });
  const t = go(20, () => c.speed < 27.78);
  say('0 to 100 km/h in 5 to 9 s, straight ahead', t > 5 && t < 9 && Math.abs(c.now.x) < 1, `${f1(t)} s`);
  go(25);
  const top = c.speed * 3.6;
  say('it runs out of breath somewhere sensible', top > 170 && top < 280, `${top | 0} km/h, gear ${c.gear}`);
  p.place(0, 0, 0, 1);
  set({ throttle: 1 });
  go(20, () => c.speed < 27.78);
  set({ brake: 1 });
  const z0 = c.now.z;
  go(9, () => c.fwd > 0.3);
  say('100 to 0 in 32 to 55 m', c.now.z - z0 > 32 && c.now.z - z0 < 55, `${f1(c.now.z - z0)} m`);
  const stop = (k) => {
    surf = 'road';
    p.place(0, 0, 0, 1);
    set({ throttle: 1 });
    go(20, () => c.speed < 20);
    surf = k;
    set({ brake: 1 });
    const z = c.now.z;
    go(12, () => c.fwd > 0.3);
    return c.now.z - z;
  };
  const dry = stop('road'),
    grass = stop('off');
  surf = 'road';
  say('grass has less grip than the road', grass > dry * 1.2, `${f1(dry)} m and ${f1(grass)} m from 72 km/h`);
  p.place(0, 0, 0, 1);
  set({ throttle: 0.5 });
  go(4);
  const x0 = c.now.x;
  set({ throttle: 0.3, steer: 1 });
  let low = 1;
  go(3, () => {
    low = Math.min(low, c.upright ?? 1);
  });
  const right = c.now.x - x0;
  p.place(0, 0, 0, 1);
  set({ throttle: 0.5 });
  go(4);
  set({ throttle: 0.3, steer: -1 });
  const x1 = c.now.x;
  go(3);
  say(
    'steering right goes right, left goes left, and it does not roll over',
    right < -3 && c.now.x - x1 > 3 && low > 0.8,
    [f1(-right), f1(c.now.x - x1), f2(low)],
  ); // facing +z (south), right is −x (west)
  p.place(0, 0, 0, 1);
  go(1);
  set({ brake: 1 });
  go(3);
  say('the brake pedal reverses once stopped', c.fwd < -4 && c.gear < 0, `${f1(c.fwd * 3.6)} km/h`);
  p.addCell('w', [-20, 60, 20, 60, 0, -1, 12, -20, 80, 20, 80, 0, -1, 12], [40, 0, 9]);
  p.place(0, 0, 0, 1);
  set({ throttle: 1 });
  let far = 0;
  hits.length = 0;
  go(9, () => {
    far = Math.max(far, c.now.z);
  });
  say(
    'a building stops it at the wall',
    far < 60 - CAR.halfL + 0.35 && hits.some((h) => h.kind === 'wall' && h.speed > 5),
    [f2(far), hits.length],
  );
  say(
    'a ray finds the wall and nothing else',
    Math.abs(p.clear(0, 1, 40, 0, 0, 40) - 0.5) < 0.01 && p.clear(0, 1, 40, 0, 0, -40) === 1,
    [p.clear(0, 1, 40, 0, 0, 40), p.clear(0, 1, 40, 0, 0, -40)],
  );
  {
    const a = hits.find((h) => h.kind === 'wall').at;
    say(
      'a crash says where it happened and which way is out of the wall: there the sparks fly',
      Math.abs(a.z - 60) < 0.4 && Math.abs(a.x) + Math.abs(a.wx) < CAR.halfW + 0.1 && a.nz < -0.95,
      a,
    );
    // along the same wall, almost sideways on
    p.place(-20, 58.6, 1, 0.06, 15);
    set({ steer: 0.3, throttle: 0.4 });
    let rubs = 0;
    go(1.2, () => {
      if (p.P.rub && p.P.t - p.P.rub.t < 0.3 && Math.abs(c.now.z + p.P.rub.oz - 60) < 0.7) rubs++;
    });
    say('a car that slides along a wall says so for as long as it does', rubs > 24, rubs);
    set({});
  }
  p.dropCell('w');
  const other = { id: 7, x: 0, z: 40, hx: 0, hz: 1, v: 0, L: 4.6, W: 1.8, H: 1.5 };
  p.place(0, 0, 0, 1);
  set({ throttle: 1 });
  hits.length = 0;
  go(6, () => {
    p.traffic([other]);
  });
  const w = p.looseCars()[0];
  say(
    'a car you hit is knocked away',
    w && w.z > 41 && hits.some((h) => h.kind === 'car' && h.id === 7),
    w && f1(w.z - 40),
  );
  p.dropLoose(7);
  const lorry = { id: 8, x: 0, z: 14, hx: 1, hz: 0, v: 0, L: 6.5, W: 2.3, H: 3 };
  p.place(0, 0, 0, 1);
  set({ throttle: 0.5 });
  let tip = 1;
  go(5, () => {
    if (c.speed > 6) set({});
    p.traffic([lorry]);
    const q = p.P.others.get(8);
    if (q) {
      const r = q.body.GetRotation();
      tip = Math.min(tip, 1 - 2 * (r.GetX() ** 2 + r.GetZ() ** 2));
    }
  });
  say('a lorry struck in the side at 20 km/h stays on its wheels', tip > 0.9 && c.now.z > 8, f2(tip));
  p.dropLoose(8);
  p.shift(500, -300);
  say('moving the anchor moves the car with it', Math.abs(c.now.x - 500) < 30 && P0(p) === 0, [
    f1(c.now.x),
    f1(c.now.z),
  ]);
  p.destroy();
}
function P0(p) {
  return p.P.still.size;
}

/* ---------------- the buses ---------------- */
{
  const bad = [];
  for (const [k, K] of Object.entries(VEHICLES)) {
    for (const q in VEHICLES.car) if (!(q in K)) bad.push(`${k}: no ${q}`);
    if (Math.abs(K.nose - K.tail - K.L) > 0.15) bad.push(`${k}: its ends are not its length apart`);
    if (!fs.existsSync(path.join(HERE, `../assets/drive/${K.file}.glb`))) bad.push(`${k}: no drawing`);
    const [x, y, z] = K.camera.seat;
    if (Math.abs(x) > K.halfW || y < 0.9 || y > K.H || z > K.nose || z < K.tail)
      bad.push(`${k}: nobody sits there`);
    if (K.hull.some(([, y, , , h, , r]) => y - h + K.rest < 0.25 || r > h))
      bad.push(`${k}: it scrapes the road`);
  }
  say('the car and the buses: whatever one of them tells, the others tell too', !bad.length, bad);
}
for (const k of ['bus2', 'bus']) {
  const K = VEHICLES[k],
    name = `the ${K.name.toLowerCase()}`,
    hits = [],
    p = createPhysics(J, { vehicle: K, onHit: (h) => hits.push(h) });
  p.ground(0, 0);
  const c = p.spawn(0, 0, 0, 1),
    go = runner(p),
    set = (o) => Object.assign(c.input, { throttle: 0, brake: 0, steer: 0, hand: 0 }, o);
  let lo = 9,
    hi = 0;
  go(4, (t) => {
    if (t < 2) return;
    lo = Math.min(lo, c.now.y);
    hi = Math.max(hi, c.now.y);
  });
  const sit = Math.max(
    ...c.now.w.map((w) => Math.abs(w.p[1] + c.now.y - K.wheelR)),
    Math.abs(c.now.y - K.rest) / 2,
  );
  say(
    `${name} stands still on its wheels, at the height it is drawn`,
    c.touch.every(Boolean) && hi - lo < 0.002 && sit < 0.02,
    { y: f2(c.now.y), 'wheels off by': f2(sit), moves: +(hi - lo).toFixed(4) },
  );
  set({ throttle: 1 });
  const t = go(30, () => c.speed < 13.89);
  go(40);
  const top = c.speed * 3.6;
  p.place(0, 0, 0, 1, 13.89);
  go(0.1);
  set({ brake: 1 });
  const z0 = c.now.z;
  go(12, () => c.fwd > 0.3);
  const d = c.now.z - z0;
  say(
    `${name} is as slow as a bus: 0 to 50 in 7 to 14 s, no faster than 100, and it stops from 50 in 13 to 24 m`,
    t > 7 && t < 14 && top > 85 && top < 101 && d > 13 && d < 24 && Math.abs(c.now.x) < 1,
    { 's to 50': f1(t), 'top km/h': f1(top), 'm to stop': f1(d) },
  );
  const turns = [];
  for (const v of [3, 8, 14, 20, 26]) {
    p.place(0, 0, 0, 1, v);
    set({});
    go(0.5);
    let up = 1,
      a = Math.atan2(c.f[0], c.f[2]),
      turned = 0,
      way = 0;
    go(6, () => {
      set({ throttle: clamp((v - c.fwd) * 0.5, 0, 1), steer: 1 });
      up = Math.min(up, c.upright);
      const b = Math.atan2(c.f[0], c.f[2]);
      turned += Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      way += c.speed / 60;
      a = b;
    });
    turns.push({ kmh: Math.round(v * 3.6), up: f2(up), radius: f1(way / turned) });
  }
  say(
    `${name} gets round a corner, and slides before it would tip over`,
    turns.every((q) => q.up > 0.95) && turns[0].radius < 11,
    turns,
  );
  p.destroy();
  const q = createPhysics(J, { vehicle: K, heightAt: (x) => x * 0.12 });
  q.ground(0, 0);
  const s = q.spawn(0, 0, 1, 0),
    climb = runner(q);
  climb(3);
  const x0 = s.now.x;
  climb(4);
  const rolled = Math.abs(s.now.x - x0);
  s.input.throttle = 0.8;
  climb(6);
  say(`${name} holds on a hill of 12 in 100, and climbs it`, rolled < 0.1 && s.now.x - x0 > 12, {
    rolled: f2(rolled),
    climbed: f1(s.now.x - x0),
  });
  q.destroy();
}

/* ---------------- nothing falls over ---------------- */
{
  // how far it leans away from straight up out of the ground, degrees
  const lean = (c, h) => {
      const { x, z, q } = c.now,
        nx = h(x - 1, z) - h(x + 1, z),
        nz = h(x, z - 1) - h(x, z + 1),
        u = [
          2 * (q[0] * q[1] - q[3] * q[2]),
          1 - 2 * (q[0] * q[0] + q[2] * q[2]),
          2 * (q[1] * q[2] + q[3] * q[0]),
        ];
      return (
        Math.acos(Math.min(1, (nx * u[0] + 2 * u[1] + nz * u[2]) / Math.hypot(nx, 2, nz))) * (180 / Math.PI)
      );
    },
    ALL = Object.entries(VEHICLES);
  const down = {};
  for (const [k, K] of ALL) {
    const w = (down[k] = { lean: 0, 'm/s': 0, hits: 0, off: 0 });
    for (const steep of [0, 0.05, 0.1, 0.2])
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 + 0.1,
          h = (x) => x * steep,
          p = createPhysics(J, { vehicle: K, heightAt: h, onHit: () => w.hits++ });
        p.ground(0, 0);
        const c = p.spawn(0, 0, Math.sin(a), Math.cos(a)),
          settle = () =>
            runner(p)(1.5, () => {
              w.lean = Math.max(w.lean, lean(c, h));
              w['m/s'] = Math.max(w['m/s'], c.speed);
            });
        settle();
        p.place(3, 4, -Math.sin(a), -Math.cos(a)); // and again, as when it is put back onto the road
        settle();
        w.off = Math.max(
          w.off,
          Math.abs(c.f[0] * Math.sin(a) + c.f[2] * Math.cos(a) + Math.hypot(c.f[0], c.f[2])),
        );
        p.destroy();
      }
  }
  say(
    'set down on a slope, whichever way it faces, each of them just stands there: nothing jumps or falls over',
    Object.values(down).every((w) => w.lean < 4 && w['m/s'] < 0.9 && !w.hits && w.off < 0.01),
    Object.fromEntries(
      Object.entries(down).map(([k, w]) => [
        k,
        Object.values(w)
          .map((v) => +v.toFixed(3))
          .join(' '),
      ]),
    ),
  );
  const wild = {};
  let seed = 7;
  const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [k, K] of ALL) {
    wild[k] = 0;
    for (const h of [
      (x, z) => 9 * Math.sin(x / 75) + 7 * Math.cos(z / 60 + x / 200), // hills, up to 18 in 100
      (x, z) => 5 * Math.sin(x / 24) + 4 * Math.cos(z / 20), // short and steep ones, up to 29 in 100
      (x) => x * 0.15,
    ])
      for (let i = 0; i < 4; i++) {
        const p = createPhysics(J, { vehicle: K, heightAt: h }),
          a = i * 1.57 + 0.4;
        p.ground(0, 0);
        const c = p.spawn(i * 3, i * 5, Math.sin(a), Math.cos(a));
        let n = 0;
        runner(p)(25, () => {
          if (n++ % 45 === 0) {
            const r = dice();
            Object.assign(c.input, {
              throttle: r < 0.65 ? 1 : 0,
              brake: r > 0.85 ? 1 : 0,
              steer: dice() < 0.45 ? 0 : dice() < 0.5 ? 1 : -1,
            });
          }
          wild[k] = Math.max(wild[k], lean(c, h));
        });
        p.destroy();
      }
  }
  say(
    'driven over hills without any sense, full pedals and full lock, each of them stays on its wheels',
    Object.values(wild).every((v) => v < 12),
    Object.fromEntries(Object.entries(wild).map(([k, v]) => [k, f1(v)])),
  );
}

/* ---------------- hills ---------------- */
{
  const mx = 0.52,
    my = 0.33,
    p = plan(mx, my, 13),
    n = 2 ** 13 * 256,
    H = (X, Y) => 200 + 30 * Math.sin((X / n - mx) * 90000) + 18 * Math.cos((Y / n - my) * 70000),
    pics = new Map(); // waves about 1 km long
  for (const { x, y } of p.tiles) {
    const d = new Uint8ClampedArray(256 * 256 * 4);
    for (let j = 0; j < 256; j++)
      for (let i = 0; i < 256; i++) {
        const spike = i % 97 === 5 && j % 89 === 7,
          v = (spike ? 4000 : H(x * 256 + i + 0.5, y * 256 + j + 0.5)) + 32768,
          o = (j * 256 + i) * 4;
        d[o] = v >> 8;
        d[o + 1] = v & 255;
        d[o + 2] = (v % 1) * 256;
        d[o + 3] = 255;
      }
    pics.set(`${x}/${y}`, d);
  }
  const r = relief(p, pics);
  let worst = 0,
    sum = 0,
    k = 0,
    jump = 0;
  for (let j = 40; j < GRID - 40; j += 3)
    for (let i = 40; i < GRID - 40; i += 3) {
      const e = Math.abs(r.data[j * r.n + i] - H((r.mx0 + i * r.cm) * n, (r.my0 + j * r.cm) * n));
      worst = Math.max(worst, e);
      sum += e;
      k++;
      jump = Math.max(jump, Math.abs(r.data[j * r.n + i] - r.data[j * r.n + i + 1]));
    }
  say(
    'heights follow the elevation tiles, without their wild dots',
    worst < 5 && sum / k < 2 && jump < 3,
    `mean ${f2(sum / k)} m, worst ${f2(worst)} m, steepest step ${f2(jump)} m in ${CELL} m`,
  );
  say('no elevation tiles: no hills, no error', relief(p, new Map()) === null);
  const slope = createPhysics(J, { heightAt: (x) => x * 0.12 });
  slope.ground(0, 0);
  const c = slope.spawn(0, 0, 1, 0),
    go = runner(slope);
  go(2);
  const at = c.now.x;
  go(4);
  const held = Math.abs(c.now.x - at);
  c.input.throttle = 0.7;
  go(5);
  say(
    'it holds on a 12 % slope and can climb it',
    held < 0.5 && c.now.x > 25 && Math.abs(c.now.y - c.now.x * 0.12 - 0.58) < 0.25,
    [f2(held), f1(c.now.x), f1(c.now.y)],
  );
  slope.destroy();
}

/* ---------------- streets, routes and the self-driver, on real OpenStreetMap tiles ---------------- */
const tiles = new Map();
for (const [x, y] of [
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
{
  let ok = 0,
    n = 0,
    wall = 0;
  for (let i = 0; i < 400; i++) {
    const a = i * 2.4,
      r = st.road(Math.cos(a) * i, Math.sin(a) * i, 60);
    if (!r) continue;
    n++;
    if (st.surface(r.x, r.z) === 'road') ok++;
  }
  say('the middle of a road is road', n > 300 && ok === n, `${ok} of ${n}`);
  for (const T of st.S.tiles.values()) for (const list of T.walls.values()) wall += list.length;
  const near = st.cells(0, 0, 90),
    got = near.map(st.solids).reduce((q, s) => q + s.walls.length / 7, 0);
  say(
    'walls are found around the car, and only there',
    wall > 20000 && got > 50 && got < 3000 && near.length < 40,
    [wall, got, near.length],
  );
  {
    let n2 = 0,
      bad = 0;
    for (let i = 0; i < 60; i++) {
      const s = st.spot(Math.cos(i * 2.4) * i * 9, Math.sin(i * 2.4) * i * 9, 260);
      if (!s) continue;
      n2++;
      const L = s.T.net.len[s.e],
        near = st.road(s.x, s.z, 5, (k) => k >= 2);
      if (s.d < 21.9 || L - s.d < 21.9 || s.cls < 2 || !near || near.dist > 0.1) bad++;
    }
    say('the car is set down on a clear stretch of road, never in a junction', n2 > 50 && !bad, [n2, bad]);
  }
  const a = st.road(0, 0, 60, (k) => k >= 2),
    goals = [
      [520, 420],
      [-300, -380],
      [610, -200],
      [-420, 300],
      [100, 700],
    ];
  let legal = true,
    joined = true,
    whole = 0,
    turned = 0;
  for (const [x, z] of goals) {
    const b = st.road(x, z, 120, (k) => k >= 2),
      w = b && st.way(a, 0, b);
    if (!w) continue;
    if (w.whole) whole++;
    w.edges.forEach((g, i) => {
      if (g.dir && g.T.net.e[g.e * 6 + 5] & 1) legal = false;
      if (g.T.net.e[g.e * 6 + 4] < 1) legal = false;
      if (i) {
        const p = w.edges[i - 1],
          [x0, z0] = st.at(p.T, st.endOf(p)),
          k = g.T.net.e[g.e * 6 + (g.dir ? 3 : 2)],
          [x1, z1] = st.at(g.T, k);
        if (Math.hypot(x0 - x1, z0 - z1) > 4) joined = false;
        turned++;
      }
    });
  }
  say(
    'routes keep to driveable streets, never against a one-way street, without gaps',
    legal && joined && whole >= 3 && turned > 60,
    [whole, turned],
  );
  const mesh = createMesh(R, st),
    b = st.road(520, 420, 80, (k) => k >= 2),
    w = st.way(a, 0, b),
    line = st.lineOf(w.edges, a, w.whole ? b : null),
    t0 = performance.now();
  mesh.around(a.x, a.z, 130, 200);
  const ms = (performance.now() - t0) / mesh.Q.tiles.size;
  say(
    'the navigation mesh builds, tile by tile',
    mesh.Q.tiles.size > 40 && !mesh.Q.failed && ms < 40,
    `${mesh.Q.tiles.size} tiles, ${f1(ms)} ms each`,
  );
  let town = a,
    most = 0;
  for (let x = -500; x < 700; x += 60)
    for (let z = -500; z < 700; z += 60) {
      const n = st.cells(x, z, 60).reduce((q, c) => q + (c.T.walls.get(c.k) || []).length, 0),
        q = n > most && st.road(x, z, 40, (k) => k >= 2);
      if (q) {
        most = n;
        town = q;
      }
    }
  mesh.around(town.x, town.z, 130, 200); // the most built-up spot
  {
    // the mesh goes round buildings: a path between two sides of a block is longer than the straight line and never crosses a wall
    const cross = (p, q) => {
      for (const c of st.cells((p.x + q.x) / 2, (p.z + q.z) / 2, Math.hypot(p.x - q.x, p.z - q.z) / 2 + 2)) {
        const s = st.solids(c).walls;
        for (let i = 0; i < s.length; i += 7) {
          const [x0, z0, x1, z1] = s.slice(i, i + 4),
            d = (q.x - p.x) * (z1 - z0) - (q.z - p.z) * (x1 - x0);
          if (Math.abs(d) < 1e-9) continue;
          const u = ((x0 - p.x) * (z1 - z0) - (z0 - p.z) * (x1 - x0)) / d,
            v = ((x0 - p.x) * (q.z - p.z) - (z0 - p.z) * (q.x - p.x)) / d;
          if (u > 0 && u < 1 && v > 0 && v < 1) return true;
        }
      }
      return false;
    };
    let tried = 0,
      blocked = 0,
      bad = 0,
      longer = 0;
    for (let i = 0; i < 120; i++) {
      const p = mesh.stand(
          town.x + Math.cos(i * 2.1) * (15 + (i % 60)),
          town.z + Math.sin(i * 2.1) * (15 + (i % 60)),
          12,
        ),
        q = mesh.stand(
          town.x + Math.cos(i * 2.1 + 1.3) * (85 - (i % 60)),
          town.z + Math.sin(i * 2.1 + 1.3) * (85 - (i % 60)),
          12,
        );
      if (!p || !q) continue;
      const l = mesh.path(p.x, p.z, q.x, q.z);
      if (!l) continue;
      tried++;
      if (cross(p, q)) blocked++;
      let L = 0;
      for (let k = 1; k < l.length; k++) {
        L += Math.hypot(l[k].x - l[k - 1].x, l[k].z - l[k - 1].z);
        if (cross(l[k - 1], l[k])) {
          bad++;
          break;
        }
      }
      if (L > Math.hypot(p.x - q.x, p.z - q.z) + 1) longer++;
    }
    say(
      'its paths lead round buildings, never through a wall',
      tried > 30 && blocked > 10 && bad === 0 && longer >= blocked * 0.6,
      { tried, blocked, bad, longer },
    );
  }
  // the self-driver in the real car, among real walls and trunks; after: seconds to go on once it says it is there
  const drive = (x, z, hx, hz, l, T, until = () => false, after = 0, vehicle = CAR) => {
    const hits = [],
      ph = createPhysics(J, {
        vehicle,
        surfaceAt: st.surface,
        onHit: (h) => h.kind !== 'ground' && hits.push(h),
      }),
      done = new Set();
    ph.ground(x, z);
    const c = ph.spawn(x, z, hx, hz),
      pilot = createPilot({ mesh, vehicle });
    pilot.follow(l);
    let t = 0,
      off = 0,
      top = 0,
      there = 0;
    for (; t < T; t += 1 / 60) {
      const n = c.now;
      ph.ground(n.x, n.z);
      if (Math.round(t * 60) % 15 === 0) {
        mesh.around(n.x, n.z, 110, 2);
        for (const q of st.cells(n.x, n.z, 70))
          if (!done.has(q.key)) {
            const s = st.solids(q);
            ph.addCell(q.key, s.walls, s.trunks);
            done.add(q.key);
          }
      }
      if (c.f)
        Object.assign(
          c.input,
          pilot.steer({ x: n.x, z: n.z, hx: c.f[0], hz: c.f[2], v: Math.max(0, c.fwd), u: c.fwd }, 1 / 60),
        );
      ph.step(1 / 60 + 1e-9);
      off = Math.max(off, t > 3 ? pilot.P.off : 0);
      top = Math.max(top, c.speed);
      if (pilot.P.state === 'there') there += 1 / 60;
      if (there > after || until(pilot, t)) break;
    }
    const out = {
      t: t | 0,
      state: pilot.P.state,
      off: f1(off),
      kmh: Math.round(top * 3.6),
      hits: hits.length,
      hard: f1(Math.max(0, ...hits.map((h) => h.speed))),
      stuck: pilot.P.tries,
      end: f1(Math.hypot(c.now.x - l[l.length - 1].x, c.now.z - l[l.length - 1].z)),
      last: f2(c.speed),
    };
    ph.destroy();
    return out;
  };
  const d0 = line[0],
    d1 = line[3],
    hl = Math.hypot(d1.x - d0.x, d1.z - d0.z),
    r1 = drive(d0.x, d0.z, (d1.x - d0.x) / hl, (d1.z - d0.z) / hl, line, 300, undefined, 12);
  say(
    `the self-driver covers ${Math.round(line[line.length - 1].s)} m of town without touching a thing`,
    r1.state === 'there' && !r1.hits && r1.off < 3.5 && line[line.length - 1].s > 1500,
    r1,
  );
  say('at the end of its route it stops, and stays there', r1.end < 6 && r1.last < 0.1, [r1.end, r1.last]);
  let back = 0,
    tries = 0,
    shut = 0;
  mesh.around(town.x, town.z, 130, 200);
  for (let i = 0; i < 200 && tries < 5; i++) {
    const x = town.x + Math.cos(i * 1.7) * (20 + (i % 80)),
      z = town.z + Math.sin(i * 1.7) * (20 + (i % 80)),
      s = mesh.stand(x, z, 6);
    if (!s) continue;
    const r = st.road(s.x, s.z, 60, (k) => k >= 2);
    if (!r || r.dist < 9 || r.dist > 40) continue;
    const go = st.road(520, 420, 80, (k) => k >= 2),
      way = st.way(r, 0, go);
    if (!way) continue;
    const ln = st.lineOf(way.edges, r, null);
    if (ln[ln.length - 1].s < 100) continue;
    const out = mesh.path(s.x, s.z, ln[4].x, ln[4].z),
      e = out && out[out.length - 1];
    if (!e || Math.hypot(e.x - ln[4].x, e.z - ln[4].z) > 3) {
      shut++;
      continue;
    }
    tries++;
    mesh.around(s.x, s.z, 100, 100);
    const q = drive(s.x, s.z, Math.cos(i), Math.sin(i), ln, 60, (p) => p.P.off < 1.2 && p.P.i > 4);
    if (q.t < 59) back++;
  }
  say(
    'from a yard beside the road it finds its way back',
    tries >= 3 && back >= tries - 1,
    `${back} of ${tries} (and ${shut} yards with no way out)`,
  );
  // the same in a bus: it needs more room than a car, so first of all a place to stand
  {
    let n = 0,
      tight = 0,
      far = 0;
    const { L, W } = VEHICLES.bus2;
    for (let x = -700; x <= 700; x += 70)
      for (let z = -700; z <= 700; z += 70) {
        const r = st.spot(x, z, 60);
        if (!r) continue;
        const q = st.berth(r, r.d, n % 2 ? 1 : -1, VEHICLES.bus2);
        n++;
        if (!st.room(q.x, q.z, q.hx, q.hz, L / 2, W / 2)) tight++;
        if (Math.hypot(q.x - r.x, q.z - r.z) > 35) far++;
      }
    say(
      'a bus is put down where it has room, close to where it was wanted',
      n > 100 && tight < n * 0.05 && !far,
      {
        places: n,
        tight,
        far,
      },
    );
  }
  for (const [k, x0, z0, x1, z1] of [
    ['bus2', 0, 0, 520, 420],
    ['bus', 100, 700, -300, -380],
  ]) {
    const a = st.spot(x0, z0, 300),
      b = st.road(x1, z1, 300, (k) => k >= 2),
      way = st.way(a, 0, b),
      l = st.lineOf(way.edges, a, way.whole ? b : null, 0, VEHICLES[k].bend[0]),
      q = drive(l[0].x, l[0].z, a.hx, a.hz, l, 400, undefined, 2, VEHICLES[k]);
    say(
      `the self-driver takes the ${VEHICLES[k].name.toLowerCase()} through ${Math.round(l[l.length - 1].s)} m of town`,
      q.state === 'there' && q.hits <= 1 && q.hard < 1.5 && q.off < 5 && q.end < 9,
      q,
    );
  }
  const turns = createPilot();
  turns.follow(line);
  const first = turns.turn();
  say(
    'it can say where the next turn is',
    first && /left|right|on/.test(first.dir) && first.m > 0 && first.m <= 900,
    first,
  );
  mesh.destroy();
}

/* ---------------- how the street reacts ---------------- */
{
  const sim = createSim({ seed: 3 });
  for (const [k, t] of tiles) sim.addTile(k, t.net, st.S.tiles.get(k).gx, st.S.tiles.get(k).gz, t.region);
  const r = st.road(0, 0, 60, (k) => k >= 3),
    you = { x: r.x, z: r.z, hx: r.hx, hz: r.hz, v: 0, L: 4.3, W: 1.85 },
    caps = { cars: 200, people: 250, animals: 10, flocks: 0, planes: 0 },
    air = { r: 2000, alt: 600, bird: 30, rush: 1 };
  sim.S.player = you;
  sim.look({ cx: r.x, cz: r.z, r: 260, rp: 200, night: 0, caps, air });
  sim.step(0.05);
  say(
    'no car appears on top of yours',
    sim.S.cars.length > 40 && sim.S.cars.every((c) => Math.hypot(c.x - r.x, c.z - r.z) > 20),
    sim.S.cars.length,
  );
  sim.clearAround(r.x, r.z, 16);
  const box = (c, gap) => {
    const dx = c.x - you.x,
      dz = c.z - you.z,
      f = Math.abs(dx * you.hx + dz * you.hz),
      w = Math.abs(dx * you.hz - dz * you.hx),
      same = Math.abs(c.hx * you.hx + c.hz * you.hz),
      ac = Math.sqrt(1 - Math.min(1, same * same));
    return f < (you.L + c.L * same + 1.8 * ac) / 2 + gap && w < (you.W + 1.8 * same + c.L * ac) / 2 + gap;
  };
  let touch = 0,
    queue = 0,
    honks = 0;
  const bikes = sim.S.cars.filter((c) => c.type === 'motorbike').length;
  for (let t = 0; t < 40; t += 1 / 30) {
    sim.step(1 / 30);
    for (const c of sim.S.cars) if (c.x !== undefined && c.fade > 0.9 && box(c, -0.45)) touch++;
    if (sim.S.cars.some((c) => c.held > 1)) queue++;
    honks += sim.S.honks.splice(0).length;
  }
  say(
    'traffic stops for your car, honks, and nobody drives into it',
    touch === 0 && queue > 20 && honks > 0,
    { touch, queue, honks },
  );
  say('no motorbikes about while you drive', bikes === 0 && !sim.S.cars.some((c) => c.type === 'motorbike'));
  let near = 1e9,
    passed = 0,
    ran = 0,
    glides = 0;
  const o = {};
  sim.S.cars = [];
  for (let k = 0; k < 60; k++) {
    const a = sim.S.people[(k * 3) % sim.S.people.length];
    sim.pose(a, a.d, o);
    you.hx = o.hx;
    you.hz = o.hz;
    you.v = 14;
    you.x = o.x - o.hx * 25;
    you.z = o.z - o.hz * 25;
    for (let t = 0; t < 3; t += 1 / 30) {
      you.x += (you.hx * you.v) / 30;
      you.z += (you.hz * you.v) / 30;
      sim.S.cx = you.x;
      sim.S.cz = you.z;
      const was = new Map(sim.S.people.map((q) => [q, [q.ox || 0, q.oz || 0]]));
      sim.step(1 / 30);
      for (const q of sim.S.people) {
        const w0 = was.get(q);
        if (w0 && Math.hypot((q.ox || 0) - w0[0], (q.oz || 0) - w0[1]) * 30 > 1) {
          ran++;
          if (q.amp < 0.6) glides++;
        }
        sim.pose(q, q.d, o);
        const dx = o.x + (q.ox || 0) - you.x,
          dz = o.z + (q.oz || 0) - you.z,
          f = Math.abs(dx * you.hx + dz * you.hz),
          w = Math.abs(dx * you.hz - dz * you.hx);
        if (f < you.L / 2) {
          near = Math.min(near, w);
          if (w < 4) passed++;
        }
      }
    }
  }
  say(
    'people step aside, even at 50 km/h along the pavement: nobody is ever hit',
    passed > 20 && near > you.W / 2 + 0.2,
    `${passed} close passes, nearest ${f2(near)} m from the middle of the car`,
  );
  // the odd one is pushed back just as fast as they were walking on, and stands
  say('whoever steps aside does so with their legs: nobody glides', ran > 100 && glides < ran / 1000, {
    ran,
    glides,
  });
  sim.S.player = null;
  for (let t = 0; t < 8; t += 0.1) sim.step(0.1);
  say(
    'and they go back to their way',
    sim.S.people.every((q) => Math.hypot(q.ox || 0, q.oz || 0) < 0.05),
    Math.max(...sim.S.people.map((q) => Math.hypot(q.ox || 0, q.oz || 0))),
  );
}

/* ---------------- uneven ground ---------------- */
{
  /** drives straight on at a steady speed and measures how the body shakes */
  const ride = (kind, rough, kmh, move = 0) => {
    const p = createPhysics(J, { surfaceAt: () => kind, rough });
    p.ground(0, 0);
    const c = p.spawn(0, 0, 0, 1),
      go = runner(p),
      want = kmh / 3.6,
      hold = () =>
        Object.assign(c.input, { throttle: clamp((want - c.fwd) * 0.5, 0, 1), brake: 0, steer: 0, hand: 0 });
    p.place(0, 0, 0, 1, want);
    go(3, hold);
    if (move) p.shift(-c.now.x, -c.now.z);
    const was = [c.now.y],
      up = [],
      tilt = [];
    let low = 1,
      hops = 0,
      most = 0;
    go(8, () => {
      hold();
      was.push(c.now.y);
      const n = was.length;
      if (n > 2) up.push((was[n - 1] - 2 * was[n - 2] + was[n - 3]) * 3600);
      const [a, b, d, w] = c.now.q;
      tilt.push((2 * (a * w - b * d) * 180) / Math.PI);
      low = Math.min(low, c.upright);
      if (!c.touch.some(Boolean)) hops++;
      most = Math.max(most, ...c.bump.map(Math.abs));
    });
    const rms = (l) => {
        const m = l.reduce((x, y) => x + y, 0) / l.length;
        return Math.sqrt(l.reduce((x, y) => x + (y - m) ** 2, 0) / l.length);
      },
      o = { up: f2(rms(up)), tilt: f2(rms(tilt)), low: f2(low), hops, kmh: f1(c.fwd * 3.6), most: f2(most) };
    p.destroy();
    return o;
  };
  const rough = createRough(Noise),
    road = ride('road', rough, 50),
    flat = ride('road', null, 50),
    grass = ride('off', rough, 50),
    slow = ride('off', rough, 15),
    smooth = ride('off', null, 50);
  say(
    'grass shakes the car, a road does not: FastNoise Lite’s humps go through the springs',
    grass.up > 1 && grass.up > 8 * smooth.up && grass.tilt > 0.3 && road.up === flat.up && road.most === 0,
    { road, grass, smooth },
  );
  say(
    'but it stays on its wheels, and slowly it is a gentle ride',
    grass.low > 0.97 && grass.hops < 10 && grass.up < 4 && slow.up < 0.6 * grass.up && grass.kmh > 40,
    { slow },
  );
  let most = 0,
    jump = 0,
    sum = 0;
  for (let i = 0; i < 20000; i++) {
    const h = rough(i * 0.05, 7);
    most = Math.max(most, Math.abs(h));
    sum += h;
    jump = Math.max(jump, Math.abs(rough(i * 0.05 + 0.05, 7) - h));
  }
  say(
    'the humps are a few centimetres high, without steps, and level on the whole',
    most <= HUMP && most > HUMP / 2 && jump < 0.008 && Math.abs(sum / 20000) < 0.004,
    { most: f2(most), jump: +jump.toFixed(4), mean: +(sum / 20000).toFixed(4) },
  );
  {
    const p = createPhysics(J, { surfaceAt: () => 'off', rough });
    p.ground(0, 0);
    const c = p.spawn(0, 0, 0, 1),
      go = runner(p);
    p.place(0, 0, 0, 1, 10);
    go(3);
    const before = [...c.bump];
    p.shift(-c.now.x, -c.now.z);
    p.ground(0, 0);
    p.step(1 / 60 + 1e-9);
    const step = Math.max(...c.bump.map((b, k) => Math.abs(b - before[k])));
    say(
      'when the middle of the drive moves, the humps stay where they are',
      step < 0.012,
      f2(step * 100) + ' cm',
    );
    p.destroy();
  }
}

/* ---------------- sounds ---------------- */
{
  const dir = path.join(HERE, '../assets/drive/sound'),
    info = JSON.parse(fs.readFileSync(`${dir}/sounds.json`, 'utf8')),
    wav = (k) => {
      const b = fs.readFileSync(`${dir}/${k}.wav`);
      let o = 12;
      let rate = 0,
        bits = 0,
        ch = 0;
      for (;;) {
        const id = b.toString('ascii', o, o + 4),
          n = b.readUInt32LE(o + 4);
        if (id === 'fmt ') {
          ch = b.readUInt16LE(o + 10);
          rate = b.readUInt32LE(o + 12);
          bits = b.readUInt16LE(o + 22);
        }
        if (id === 'data') {
          const a = new Float64Array(n / (bits / 8) / ch);
          for (let i = 0; i < a.length; i++) a[i] = b.readInt16LE(o + 8 + i * ch * 2) / 32768;
          return { a, rate };
        }
        o += 8 + n + (n & 1);
      }
    };
  const all = Object.keys(info).map((k) => [k, wav(k)]),
    peak = all.map(([k, w]) => [k, Math.max(...w.a.map(Math.abs))]);
  say(
    'every sound is there, audible and not clipped',
    all.length >= 18 && peak.every(([, p]) => p > 0.15 && p < 0.999),
    peak.filter(([, p]) => p <= 0.15 || p >= 0.999),
  );
  const tone = (w, f) => {
      let s = 0,
        c = 0;
      for (let i = 0; i < w.a.length; i++) {
        const t = (2 * Math.PI * f * i) / w.rate;
        s += w.a[i] * Math.sin(t);
        c += w.a[i] * Math.cos(t);
      }
      return Math.hypot(s, c) / w.a.length;
    },
    bad = [];
  for (const [k, w] of all) {
    const rpm = info[k].rpm;
    if (!rpm) continue;
    const f0 = (rpm / 60) * 2,
      here = tone(w, f0),
      beside = Math.max(tone(w, f0 * 1.13), tone(w, f0 * 0.89));
    if (here < beside * 3) bad.push([k, f2(here / beside)]);
  }
  say('each engine loop sounds at its own revs (four cylinders: two firings a turn)', !bad.length, bad);
  const seam = all
    .filter(([k]) => info[k].loop)
    .map(([k, w]) => {
      const a = w.a,
        step = Math.abs(a[0] - a[a.length - 1]);
      let m = 0;
      for (let i = 1; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1]));
      return [k, step / m];
    });
  say(
    'loops join without a click',
    seam.every(([, r]) => r <= 1.01),
    seam.filter(([, r]) => r > 1.01),
  );
  const { blend } = createSound(),
    rows = [900, 1800, 3000, 4500, 6300].map((rpm) => ({ k: rpm, rpm }));
  let ok = true;
  for (let r = 700; r < 7200; r += 37) {
    const b = blend(rows, r),
      v = Object.values(b),
      e = v.reduce((q, x) => q + x * x, 0);
    if (Math.abs(e - 1) > 1e-6 || v.length > 2) ok = false;
  }
  say('the engine glides through its loops at an even loudness', ok && blend(rows, 1800)[1800] === 1);
}
process.exit(0);

/* ---------------- what flies off the car ---------------- */
{
  const dir = path.join(HERE, '..', 'assets', 'drive', 'fx'),
    there = fs.readdirSync(dir).sort(),
    want = [...EFFECTS.map((n) => `${n}.efkefc`), ...PICTURES.map((n) => `${n}.png`)].sort(),
    asks = new Set();
  let whole = true;
  for (const n of EFFECTS) {
    const b = fs.readFileSync(path.join(dir, `${n}.efkefc`));
    whole &&= b.toString('latin1', 0, 4) === 'EFKE' && b.includes('BIN_') && b.includes('EDIT');
    for (const m of b.toString('utf16le', b.length % 2).matchAll(/([a-z]+)\.png/g)) asks.add(m[1]);
    for (const m of b.toString('utf16le').matchAll(/([a-z]+)\.png/g)) asks.add(m[1]);
  }
  say(
    'every effect is there, can be opened in the Effekseer editor, and finds its pictures',
    String(there) === String(want) && whole && asks.size > 3 && [...asks].every((n) => PICTURES.includes(n)),
    [there.length, [...asks]],
  );
  const day = litWhite([0.5, 0.55, 0.62], [3, 2.8, 2.5], 0.78),
    night = litWhite([0.02, 0.025, 0.04], [0.05, 0.06, 0.09], 1.12),
    lamps = litWhite([0.02, 0.025, 0.04], [0.05, 0.06, 0.09], 1.12, 1);
  say(
    'smoke is white by day, dim by night and warm under street lamps',
    Math.min(...day) > 190 && Math.max(...night) < 110 && lamps[0] > lamps[2] && lamps[0] > night[0] + 30,
    { day, night, lamps },
  );
  // a camera that looks south-east and a little down, with its turn inside the projection, as the map gives it
  const mul = (A, B) => {
      const o = new Array(16).fill(0);
      for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[r + 4 * c] += A[r + 4 * k] * B[k + 4 * c];
      return o;
    },
    f = [0.6, -0.48, 0.64],
    l = Math.hypot(f[0], f[2]),
    x = [-f[2] / l, 0, f[0] / l],
    y = [x[1] * -f[2] - x[2] * -f[1], x[2] * -f[0] - x[0] * -f[2], x[0] * -f[1] - x[1] * -f[0]],
    R = [x[0], y[0], -f[0], 0, x[1], y[1], -f[1], 0, x[2], y[2], -f[2], 0, 0, 0, 0, 1],
    [n, far, w, h] = [0.5, 900, 1.3, 1.9],
    P = [w, 0, 0, 0, 0, h, 0, 0, 0, 0, -(far + n) / (far - n), -1, 0, 0, (-2 * far * n) / (far - n), 0],
    Pi = [
      1 / w,
      0,
      0,
      0,
      0,
      1 / h,
      0,
      0,
      0,
      0,
      0,
      (far - n) / (-2 * far * n),
      0,
      0,
      -1,
      (far + n) / (2 * far * n),
    ],
    Rt = [R[0], R[4], R[8], 0, R[1], R[5], R[9], 0, R[2], R[6], R[10], 0, 0, 0, 0, 1],
    u = unturn(mul(P, R), mul(Rt, Pi)),
    off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  say(
    'the camera turn is taken out of the map projection exactly, so smoke faces the viewer',
    off(u.R, R) < 1e-6 && off([...u.P], P) < 1e-5,
    [off(u.R, R), off([...u.P], P)],
  );
}
