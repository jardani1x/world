#!/usr/bin/env node
/* Checks the moving things without a browser: the road network and the simulation, on real tiles of Utrecht and hand-made ones.
   Prints one JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../src/photo/citygen.js';
import { decodeTile } from '../src/photo/vt.js';
import * as life from '../src/photo/lifenet.js';
import { createSim, ROUND } from '../src/photo/lifesim.js';
import { schedule, onRoute } from '../src/photo/flights.js';
const { drivesLeft, F } = life,
  HERE = path.dirname(fileURLToPath(import.meta.url)),
  say = (n, ok, d = '') => console.log(JSON.stringify([n, !!ok, d])),
  Z = 14,
  X0 = 8425,
  Y0 = 5406,
  TILES = [
    [8425, 5406],
    [8425, 5407],
    [8426, 5406],
    [8426, 5407],
  ];
const cities = TILES.map(([x, y]) =>
    C.buildCity(
      decodeTile(fs.readFileSync(path.join(HERE, 'real-tiles', `${Z}/${x}/${y}.pbf`)), C.TILE_LAYERS),
      { z: Z, x, y },
      { life },
    ),
  ),
  AIR = { r: 2500, alt: 500, bird: 60, rush: 1 },
  CAPS = { cars: 260, people: 260, animals: 40, flocks: 3, planes: 3 };
const world = (over = {}, region) => {
  const sim = createSim();
  cities.forEach((c, i) =>
    sim.addTile(
      TILES[i].join('/'),
      { ...c.net, ...over },
      (TILES[i][0] - X0) * c.size,
      (TILES[i][1] - Y0) * c.size,
      region || c.region,
    ),
  );
  sim.look({ cx: 300, cz: 650, r: 700, caps: CAPS, night: 0, air: AIR });
  return sim;
};

{
  let bad = 0,
    out = 0,
    link = 0,
    sig = 0;
  for (const { net: n } of cities) {
    for (let e = 0; e < n.w.length; e++) {
      const [f, c, a, b] = n.e.slice(e * 6, e * 6 + 4);
      if (!(n.len[e] > 0) || c < 2) bad++;
      for (let i = f; i < f + c; i++)
        if (Math.abs(n.p[2 * i]) > n.H + 0.01 || Math.abs(n.p[2 * i + 1]) > n.H + 0.01) out++;
      for (const [k, v] of [
        [a, e * 2],
        [b, e * 2 + 1],
      ])
        if (![...n.nE.slice(n.nOff[k], n.nOff[k + 1])].includes(v)) link++;
    }
    sig += n.sig.reduce((q, v) => q + v, 0);
  }
  say(
    'life: the road network from real tiles is sound: every edge has length, stays in its tile and is joined at both ends',
    !bad && !out && !link && sig > 50,
    { bad, out, link, junctionsWithLights: sig },
  );
}

{
  const sim = world(),
    o = {},
    last = new Map();
  let jump = 0,
    nan = 0,
    off = 0,
    wrong = 0,
    two = 0,
    worst = 0,
    crossed = 0,
    inside = 0,
    onroad = 0,
    ms;
  const dt = 1 / 30,
    home = new Map();
  for (let k = 0; k < 1800; k++) {
    const a = performance.now();
    sim.step(dt);
    ms = (ms || 0) + performance.now() - a;
    for (const c of [...sim.S.cars, ...sim.S.people]) {
      sim.pose(c, c.d, o);
      if (!Number.isFinite(o.x + o.z + o.hx + o.hz)) nan++;
      const p = last.get(c.id);
      if (p && Math.hypot(o.x - p[0], o.z - p[1]) > c.v * dt * 1.9 + 0.35) jump++;
      last.set(c.id, [o.x, o.z]);
      if (home.has(c.id) && home.get(c.id) !== c.T) crossed++;
      home.set(c.id, c.T);
    }
  }
  for (const c of sim.S.cars) {
    const w = c.T.net.w[c.e],
      one = c.T.net.e[c.e * 6 + 5] & F.ONEWAY;
    if (Math.abs(c.off) > w / 2) off++;
    if (!one) {
      two++;
      if (c.off > 0) wrong++;
    }
  }
  for (const a of sim.S.people) {
    const f = a.T.net.e[a.e * 6 + 5],
      w = a.T.net.w[a.e];
    if (!(f & F.PATH) && Math.abs(a.off) < w / 2) onroad++;
    if (!(f & (a.off * (a.dir ? -1 : 1) > 0 ? F.LEFT : F.RIGHT))) inside++;
  }
  // steps: as many as the way needs, whatever the size and the speed; talking only while standing
  let skid = 0,
    talked = 0,
    slid = 0,
    jogged = 0;
  {
    const was = sim.S.people.map((a) => [a, a.phase, a.mate && a.mate.phase]);
    sim.step(dt);
    for (const [a, p, q] of was) {
      if (a.top === 2 && a.amp > 1.9) jogged++;
      if (a.amp < 0.98 || (a.top === 2 && a.amp < 1.98)) continue;
      const one = a.top === 2 ? ROUND.jog : ROUND.walk,
        of = (now, then, scale) => ((now - then) / 6.28319) * one * scale - a.v * dt;
      skid = Math.max(skid, Math.abs(of(a.phase, p, a.scale)));
      if (q && a.mate.type !== 'dog') skid = Math.max(skid, Math.abs(of(a.mate.phase, q, a.mate.scale)));
    }
    for (let i = 0; i < 1200; i++) {
      sim.step(dt);
      for (const a of sim.S.people) {
        if (a.chat > 0.9) talked++;
        if (a.chat > 0 && a.v > 0.2) slid++;
      }
    }
  }
  say(
    'life: every step covers the ground it should, pairs who stop turn to each other and talk, a few people jog',
    skid < 0.004 && talked > 100 && !slid && jogged > 1,
    { skid: +skid.toFixed(4), talked, slid, jogged },
  );
  for (let k = 0; k < 40; k++) {
    for (let i = 0; i < 30; i++) sim.step(dt);
    const q = sim.S.cars.map((c) => ({ ...sim.pose(c, c.d, {}), L: c.L }));
    let h = 0;
    for (let i = 0; i < q.length; i++)
      for (let j = i + 1; j < q.length; j++) {
        const a = q[i],
          b = q[j],
          dx = b.x - a.x,
          dz = b.z - a.z;
        if (
          Math.abs(dx * a.hx + dz * a.hz) < ((a.L + b.L) / 2) * 0.85 &&
          Math.abs(dx * a.hz - dz * a.hx) < 1.4 &&
          Math.abs(a.hx * b.hx + a.hz * b.hz) > 0.7
        )
          h++;
      }
    worst = Math.max(worst, h);
  }
  const v = (sim.S.cars.reduce((a, c) => a + c.v, 0) / sim.S.cars.length) * 3.6,
    stood = sim.S.cars.filter((c) => c.v < 0.2).length;
  say(
    'life: a minute of traffic and people runs smoothly: nothing jumps, nothing is lost',
    !nan && jump < 12 && sim.S.cars.length > 240 && sim.S.people.length > 240,
    { nan, jumps: jump, cars: sim.S.cars.length, people: sim.S.people.length },
  );
  say('life: cars stay in their lane and, in the Netherlands, on the right', !off && !wrong && two > 50, {
    offRoad: off,
    wrongSide: wrong,
    twoWay: two,
  });
  say(
    'life: traffic flows, stops at lights and does not pile up',
    v > 12 && v < 70 && stood > 3 && stood < sim.S.cars.length * 0.4 && worst <= 4,
    { kmh: +v.toFixed(1), standing: stood, overlapsAtWorst: worst },
  );
  say('life: people keep to pavements and paths, on sides not blocked by buildings', !onroad && inside <= 3, {
    onRoad: onroad,
    blockedSide: inside,
  });
  say('life: cars and people carry on across tile borders', crossed > 3, crossed);
  say(
    'life: the simulation is light (under 4 ms a frame for 500 movers)',
    ms / 1800 < 4,
    `${(ms / 1800).toFixed(2)} ms`,
  );
  const far = sim.S.animals.filter((a) => Math.hypot(a.x - a.hx, a.z - a.hz) > a.r + 0.01).length,
    kinds = [...new Set(sim.S.animals.map((a) => a.type))];
  say(
    'life: animals stay on their patch, and Utrecht has cats and dogs but no junglefowl',
    !far && sim.S.animals.length > 10 && kinds.includes('cat') && !kinds.includes('fowl'),
    { n: sim.S.animals.length, kinds },
  );
  const hot = world({}, 'SG');
  for (let k = 0; k < 60; k++) hot.step(dt);
  const there = [...new Set(hot.S.animals.map((a) => a.type))];
  say(
    'life: the same streets in the tropics have junglefowl, and no cows or sheep',
    there.includes('fowl') && !there.includes('cow') && !there.includes('sheep'),
    there,
  );
}

{
  const sim = world({ left: true });
  for (let k = 0; k < 90; k++) sim.step(1 / 30);
  const two = sim.S.cars.filter((c) => !(c.T.net.e[c.e * 6 + 5] & F.ONEWAY));
  say(
    'life: where people drive on the left, so do the cars',
    two.length > 50 && two.every((c) => c.off > 0),
    two.length,
  );
}

{
  // a one-way loop, a footpath and a field, made by hand, in France
  const E = 4096,
    line = (cls, pts, p = {}) => ({ type: 2, props: { class: cls, ...p }, rings: [pts] }),
    sq = (a, b, c, d) => [[a, b, c, b, c, d, a, d, a, b]];
  const t = {
    transportation: {
      extent: E,
      features: [
        line('secondary', [500, 500, 3500, 500], { oneway: 1 }),
        line('secondary', [3500, 500, 3500, 3500], { oneway: 1 }),
        line('secondary', [500, 3500, 3500, 3500], { oneway: -1 }),
        line('secondary', [500, 3500, 500, 500], { oneway: 1 }),
        line('path', [500, 500, 3500, 3500]),
      ],
    },
    landcover: {
      extent: E,
      features: [{ type: 3, props: { class: 'farmland' }, rings: sq(700, 2000, 1700, 3300) }],
    },
  };
  const c = C.buildCity(t, { z: Z, x: 8299, y: 5636 }, { life }),
    sim = createSim();
  sim.addTile('a', c.net, 0, 0, c.region);
  sim.look({ cx: 0, cz: 0, r: 1600, caps: { ...CAPS, cars: 40 }, night: 0, air: AIR });
  let back = 0;
  const seen = new Map();
  for (let k = 0; k < 5400; k++) {
    sim.step(1 / 30);
    for (const a of sim.S.cars) {
      if (a.dir) back++;
      const s = seen.get(a.id) || seen.set(a.id, new Set()).get(a.id);
      s.add(a.e);
    }
  }
  const lap = Math.max(...[...seen.values()].map((s) => s.size));
  const kinds = [...new Set(sim.S.animals.map((a) => a.type))];
  say('life: one-way streets are only driven one way, whichever way the map drew them', !back && lap >= 3, {
    backwards: back,
    streetsDriven: lap,
  });
  say(
    'life: farmland in France has cows and sheep on it',
    kinds.some((k) => k === 'cow' || k === 'sheep') && !kinds.includes('fowl'),
    kinds,
  );
}

{
  const L = {
    Singapore: [103.82, 1.35],
    KL: [101.69, 3.14],
    Jakarta: [106.8, -6.2],
    Bangkok: [100.5, 13.75],
    HongKong: [114.17, 22.3],
    Tokyo: [139.7, 35.7],
    Sapporo: [141.35, 43.06],
    Naha: [127.7, 26.2],
    Delhi: [77.2, 28.6],
    Mumbai: [72.87, 19.07],
    Karachi: [67, 24.86],
    Colombo: [79.86, 6.93],
    Dhaka: [90.4, 23.8],
    Kathmandu: [85.3, 27.7],
    London: [-0.12, 51.5],
    Dover: [1.31, 51.13],
    Dublin: [-6.26, 53.35],
    Sydney: [151.2, -33.87],
    Auckland: [174.76, -36.85],
    CapeTown: [18.42, -33.92],
    Nairobi: [36.82, -1.29],
    Lusaka: [28.3, -15.4],
    Kingston: [-76.8, 18.0],
    Nicosia: [33.37, 35.17],
    Valletta: [14.51, 35.9],
  };
  const R = {
    Calais: [1.85, 50.95],
    Paris: [2.35, 48.85],
    Brussels: [4.35, 50.85],
    Berlin: [13.4, 52.5],
    Busan: [129.07, 35.18],
    Seoul: [127, 37.5],
    Shenzhen: [114.06, 22.54],
    Shanghai: [121.5, 31.2],
    Taipei: [121.5, 25],
    Vladivostok: [131.9, 43.1],
    Manila: [121, 14.6],
    HoChiMinh: [106.7, 10.8],
    PhnomPenh: [104.9, 11.55],
    Yangon: [96.2, 16.8],
    Kabul: [69.2, 34.5],
    Dubai: [55.27, 25.2],
    Cairo: [31.24, 30.04],
    AddisAbaba: [38.75, 9],
    Luanda: [13.23, -8.84],
    Kinshasa: [15.3, -4.3],
    NewYork: [-74, 40.7],
    Miami: [-80.2, 25.8],
    Havana: [-82.4, 23.1],
    SaoPaulo: [-46.6, -23.5],
    Moscow: [37.6, 55.75],
  };
  const wrong = [
    ...Object.entries(L).filter(([, v]) => !drivesLeft(...v)),
    ...Object.entries(R).filter(([, v]) => drivesLeft(...v)),
  ].map(([k]) => k);
  say('life: 50 cities drive on the correct side of the road', !wrong.length, wrong);
}

{
  const { list } = schedule(95),
    unit = (p) => Math.abs(Math.hypot(...p) - 1) < 1e-6,
    near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6;
  const bad = list.filter(
    (f) =>
      !unit(onRoute(f, f.u)) ||
      !near(onRoute(f, 0), f.a) ||
      !near(onRoute(f, 1), f.b) ||
      f.from === f.to ||
      f.w * 6371 < 700,
  ).length;
  say(
    'life: flights follow great circles between real airports',
    !bad && new Set(list.map((f) => f.from)).size > 25,
    { flights: list.length, bad },
  );
}
