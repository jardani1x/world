#!/usr/bin/env node
/* Checks the real sun without a browser: where sun and moon stand against published moments, clock times around the world, the light they
   give, and the rays against a slow but simple search through every wall. Prints one JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../src/sun/sky.js';
import * as K from '../src/sun/clock.js';
import { buildGrid, hit } from '../src/sun/rays.js';
import * as C from '../src/photo/citygen.js';
import { decodeTile } from '../src/photo/vt.js';

const say = (n, ok, d = '') => console.log(JSON.stringify([n, !!ok, d])),
  T = (s) => Date.parse(s),
  R = Math.PI / 180,
  r2 = (v) => Math.round(v * 100) / 100;
const between = (a, b) =>
  Math.acos(
    Math.min(
      1,
      Math.sin(a.el * R) * Math.sin(b.el * R) +
        Math.cos(a.el * R) * Math.cos(b.el * R) * Math.cos((a.az - b.az) * R),
    ),
  ) / R;

{
  // the two worked examples of Meeus' book (chapters 25 and 47), given in the time of the orbits, 59 s ahead of the clocks then
  const s = S.sunRaDec(T('1992-10-13T00:00Z') - 59e3),
    m = S.moonRaDec(T('1992-04-12T00:00Z') - 59e3),
    d = [s.ra - 198.38083, s.dec + 7.78507, m.ra - 134.688, m.dec - 13.768];
  say(
    'sun: sun and moon match the worked examples in Meeus',
    Math.abs(d[0]) < 0.01 && Math.abs(d[1]) < 0.01 && Math.abs(d[2]) < 0.1 && Math.abs(d[3]) < 0.1,
    d.map((v) => +v.toFixed(4)),
  );
}
{
  // published moments of 2026: equinox 20 March 14:46, solstice 21 June 08:24, full moon 24 December 01:28 (UTC)
  const eq = S.sunRaDec(T('2026-03-20T14:46Z')).dec,
    so = [-20, 0, 20].map((d) => S.sunRaDec(T('2026-06-21T08:24Z') + d * 864e5).dec),
    full = S.moonRaDec(T('2026-12-24T01:28Z')).lit;
  say(
    'sun: equinox, solstice and full moon of 2026 fall when the almanac says',
    Math.abs(eq) < 0.01 && so[1] > so[0] && so[1] > so[2] && Math.abs(so[1] - 23.436) < 0.01 && full > 0.995,
    [eq, so, full].flat().map(r2),
  );
}
{
  // 12 August 2026: a total eclipse. Seen from Burgos the moon covers the sun at about 18:29 UTC, low in the west; from Singapore it does not
  const at = T('2026-08-12T18:29Z'),
    there = [S.sunAt(at, -3.7, 42.34), S.moonAt(at, -3.7, 42.34)],
    apart = between(...there),
    later = between(S.sunAt(at + 36e5, -3.7, 42.34), S.moonAt(at + 36e5, -3.7, 42.34));
  say(
    'sun: the total eclipse of 12 August 2026 happens in Spain, at the right minute',
    apart < 0.12 &&
      later > 0.3 &&
      there[0].el > 5 &&
      there[0].el < 12 &&
      there[0].az > 270 &&
      there[0].az < 290,
    { apart: r2(apart), later: r2(later), sun: there[0] },
  );
}
{
  const noon = S.sunAt(T('2026-12-31T05:08Z'), 103.82, 1.35),
    pole = S.sunTimes(T('2026-06-20T22:00Z'), 25.78, 71.17),
    dark = S.sunTimes(T('2026-12-20T23:00Z'), 25.78, 71.17),
    o = S.overhead(T('2026-12-31T05:08Z')),
    v = [
      Math.cos(1.35 * R) * Math.sin(103.82 * R),
      Math.sin(1.35 * R),
      Math.cos(1.35 * R) * Math.cos(103.82 * R),
    ],
    el = Math.asin(o[0] * v[0] + o[1] * v[1] + o[2] * v[2]) / R;
  say(
    'sun: south of straight up at noon in Singapore in December; no sunset at the North Cape in June, no sunrise in December',
    Math.abs(noon.az - 180) < 3 &&
      Math.abs(noon.el - 65.5) < 0.5 &&
      pole.up &&
      !pole.set &&
      !dark.up &&
      !dark.rise,
    { noon, pole, dark },
  );
  say('sun: the globe and the streets agree on where the sun is', Math.abs(el - noon.true) < 0.02, [
    el,
    noon.true,
  ]);
}
{
  const z = [
      [103.8, 1.35, 'Asia/Singapore'],
      [2.29, 48.86, 'Europe/Paris'],
      [-73.99, 40.75, 'America/New_York'],
      [77.2, 28.6, 'Asia/Kolkata'],
      [151.2, -33.87, 'Australia/Sydney'],
    ],
    off = z.filter(([a, b, n]) => K.zoneAt(a, b) !== n).map((q) => [q[2], K.zoneAt(q[0], q[1])]);
  let bad = 0;
  for (const [, , n] of z)
    for (const d of ['2026-01-15', '2026-03-29', '2026-07-04', '2026-10-25', '2026-11-01', '2024-02-29'])
      for (const m of [0, 45, 545, 1439]) {
        const w = K.wall(K.moment(d, m, n), n);
        if (w.date !== d || w.min !== m) bad++;
      }
  const gap = K.wall(K.moment('2026-03-29', 150, 'Europe/Paris'), 'Europe/Paris').min; // 02:30 does not exist that night
  say(
    'sun: the clock of the place on the map, summer time and half hours included',
    !off.length &&
      !bad &&
      (gap === 210 || gap === 90) &&
      K.hm(T('2026-12-31T07:06Z'), 'Asia/Singapore') === '15:06' &&
      K.offsetName(330) === 'UTC+5:30',
    { off, bad, gap },
  );
  const sea = [K.zoneAt(-150, -40), K.zoneAt(180, 0), K.zoneAt(-180, 89.9), K.zoneAt(540, -90)];
  say(
    'sun: open sea, the date line and the poles have a time too',
    sea.every((q) => typeof q === 'string' && q.length > 2),
    sea,
  );
}

const day = {
    sun: [5.1, 4.45, 3.55],
    sky: [0.6, 0.68, 0.8],
    env: 0.62,
    haze: [0.5, 0.6, 0.72],
    hazeK: 0.00015,
    exposure: 0.78,
    amb: 0.47,
  },
  night = {
    sun: [0.13, 0.16, 0.24],
    sky: [0.055, 0.062, 0.085],
    env: 1.8,
    haze: [0.026, 0.028, 0.045],
    exposure: 1.12,
    amb: 0.62,
  },
  moon = { el: 40, az: 100, lit: 0.9 };
{
  const L = S.lightFor({ el: 41, az: 228 }, moon, day, night),
    d = [0, 1, 2].map((k) =>
      Math.max(Math.abs(L.sun[k] / day.sun[k] - 1), Math.abs(L.sky[k] / day.sky[k] - 1)),
    );
  say(
    'sun: at the height the streets were tuned to, the computed light equals the tuned one',
    Math.max(...d) < 0.02 && L.night === 0 && Math.abs(L.amb - day.amb) < 0.02 && Math.abs(L.dim - 1) < 0.03,
    d.map(r2),
  );
}
{
  let jump = 0,
    bad = 0,
    last = null;
  const lum = (c) => 0.27 * c[0] + 0.67 * c[1] + 0.06 * c[2];
  for (let el = 90; el >= -30; el -= 0.5) {
    const L = S.lightFor({ el, az: 10 }, moon, day, night),
      all = [...L.sun, ...L.sky, ...L.haze, L.env, L.exposure, L.amb, L.dim, ...L.warm, ...L.cool];
    if (!all.every((v) => Number.isFinite(v) && v >= 0)) bad++;
    const v = [lum(L.sky), L.amb, L.dim, L.exposure];
    if (last) jump = Math.max(jump, ...v.map((q, i) => Math.abs(q - last[i])));
    last = v;
  }
  const at = (el, m = moon) => S.lightFor({ el, az: 10 }, m, day, night),
    red = (L) => L.sun[0] / L.sun[2],
    dark = at(-15, { el: -20, az: 0, lit: 1 });
  say(
    'sun: light changes smoothly from noon to night, reddens towards the horizon, and the moon takes over only when it is up',
    !bad &&
      jump < 0.1 &&
      red(at(3)) > 2 * red(at(20)) &&
      red(at(20)) > red(at(60)) &&
      at(-15).byMoon &&
      !dark.byMoon &&
      Math.max(...dark.sun) === 0,
    { bad, jump: r2(jump) },
  );
}
{
  const L = S.lightFor({ el: 6, az: 270 }, moon, day, night),
    p = S.skyPicture(L, 270),
    px = (az, up) => {
      const x = Math.floor((((((az + 180) % 360) + 360) % 360) / 360) * S.SKY_W),
        y = Math.floor((up / 180 + 0.5) * S.SKY_H),
        o = (y * S.SKY_W + x) * 4;
      return p[o] + p[o + 1] + p[o + 2];
    };
  say(
    'sun: the sky is brightest where the sun is',
    p.every((v) => Number.isFinite(v) && v >= 0) &&
      px(270, 6) > 1.6 * px(90, 6) &&
      px(270, 6) > 1.6 * px(270, 80),
    [px(270, 6), px(90, 6), px(270, 80)].map(r2),
  );
}
{
  // rays through real Utrecht, against a search through every wall
  const HERE = path.dirname(fileURLToPath(import.meta.url)),
    build = (x, y) =>
      C.buildCity(
        decodeTile(fs.readFileSync(path.join(HERE, `real-tiles/14/${x}/${y}.pbf`)), C.TILE_LAYERS),
        { z: 14, x, y },
      ),
    a = build(8425, 5406),
    b = build(8426, 5406),
    tiles = [
      { x: 0, z: 0, rays: a.rays },
      { x: a.size, z: 0, rays: b.rays },
    ],
    t0 = performance.now(),
    g = buildGrid(tiles, a.size / 2, 0, 128, () => [0.5, 0.5, 0.5]),
    ms = performance.now() - t0,
    walls = [];
  for (const t of tiles)
    for (let i = 0; i < t.rays.length; i += 8)
      walls.push([
        t.rays[i] + t.x,
        t.rays[i + 1] + t.z,
        t.rays[i + 2] + t.x,
        t.rays[i + 3] + t.z,
        t.rays[i + 4],
        t.rays[i + 5],
      ]);
  const simple = (o, d, far) => {
    let best = Infinity;
    for (const [x0, z0, x1, z1, y0, y1] of walls) {
      const ex = x1 - x0,
        ez = z1 - z0,
        den = d[0] * ez - d[2] * ex,
        t = ((x0 - o[0]) * ez - (z0 - o[2]) * ex) / den,
        u = ((x0 - o[0]) * d[2] - (z0 - o[2]) * d[0]) / den,
        y = o[1] + d[1] * t;
      if (t > 1e-3 && t < Math.min(best, far) && u >= 0 && u <= 1 && y > y0 && y < y1) best = t;
    }
    return best;
  };
  let s = 7,
    wrong = 0,
    hits = 0;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1500; i++) {
    const o = [a.size / 2 + (rnd() - 0.5) * 600, rnd() * 12, (rnd() - 0.5) * 600],
      f = rnd() * 6.283,
      up = (rnd() - 0.5) * 0.25,
      c = Math.sqrt(1 - up * up),
      d = [Math.cos(f) * c, up, Math.sin(f) * c],
      far = 300,
      h = hit(g, o, d, far),
      w = simple(o, d, far);
    if (Number.isFinite(w)) hits++;
    if (!!h !== Number.isFinite(w) || (h && Math.abs(h.t - w) > 0.01)) wrong++;
    if (!!hit(g, o, d, far, true) !== !!h) wrong++;
  }
  say(
    'sun: 1,500 rays through real streets meet the same wall as a search through all of them',
    !wrong && hits > 200,
    { wrong, hits, walls: walls.length, ms: Math.round(ms) },
  );
}
{
  // one tower 100 m tall: its shadow is as long as the sun's height says
  const box = [-10, -10, 10, -10, 10, -10, 10, 10, 10, 10, -10, 10, -10, 10, -10, -10],
    rays = Float32Array.from([0, 1, 2, 3].flatMap((k) => [...box.slice(k * 4, k * 4 + 4), -1, 100, 0, 0])),
    g = buildGrid([{ x: 0, z: 0, rays }], 0, 0, 64, () => [1, 1, 1]),
    off = [];
  for (const el of [10, 30, 45, 70]) {
    const L = 100 / Math.tan(el * R),
      d = [-Math.cos(el * R), Math.sin(el * R), 0]; // the sun in the west, the shadow runs east
    const dark = (x) => !!hit(g, [x, 0, 0], d, 2000, true);
    if (10 + L < 380 && (!dark(10 + L - 0.5) || dark(10 + L + 0.5))) off.push([el, L]);
  }
  say('sun: a 100 m tower throws a shadow of 100 m ÷ tan(height of the sun)', !off.length, off);
}
