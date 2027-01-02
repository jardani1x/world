#!/usr/bin/env node
/* Checks the railway without a browser: that its file unpacks to a line trains can ride on, that every station has tracks and platforms,
   and that the made-up timetable moves trains like trains. Prints one JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import * as R from '../src/photo/raildata.js';

const A = new URL('../assets/photo/rail/', import.meta.url),
  say = (n, ok, d = '') => console.log(JSON.stringify([`rail: ${n}`, !!ok, d])),
  head = JSON.parse(fs.readFileSync(new URL('singapore.json', A))),
  raw = fs.readFileSync(new URL('singapore.bin', A)),
  buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length),
  D = R.unpack(head, buf),
  angle = (a) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));

say(
  'a place in Singapore has its railway, Utrecht and the open sea have none',
  R.railwayAt(103.87, 1.31)?.id === 'singapore' && !R.railwayAt(5.12, 52.09) && !R.railwayAt(100, 0),
);
{
  let cut = '';
  try {
    R.unpack(head, buf.slice(0, -4));
  } catch (e) {
    cut = e.message;
  }
  say('a file that was cut off is noticed', /length/.test(cut), cut);
}
{
  let step = 0,
    ends = 0,
    bend = 0,
    climb = 0,
    odd = 0;
  for (const c of D.chains)
    for (let i = 1; i < c.n; i++) {
      const o = c.first + i,
        d = Math.hypot(D.x[o] - D.x[o - 1], D.z[o] - D.z[o - 1]);
      // smoothing holds the first and the last sample still, so the two stretches beside them are up to a metre off
      if (i < 3 || i > c.n - 3) ends = Math.max(ends, Math.abs(d - c.step));
      else step = Math.max(step, Math.abs(d - c.step));
      climb = Math.max(climb, Math.abs(D.h[o] - D.h[o - 1]) / d);
      if (D.kind[o] & R.DRAWN) bend = Math.max(bend, angle(D.way[o] - D.way[o - 1]) / d);
      if (!Number.isFinite(D.x[o] + D.z[o] + D.h[o])) odd++;
    }
  say('the samples of a track lie as far apart as they should', step < 0.35 && ends < 1 && !odd, {
    step,
    ends,
    odd,
  });
  say('no track kinks: every bend is wider than 60 m', bend < 1 / 60, { radius: Math.round(1 / bend) });
  say('no track climbs more than 4 in 100', climb < 0.04, climb);
}
{
  // the lines run underground through the middle of the city: nothing of that may show in the streets above
  let under = 0,
    shown = 0,
    over = 0;
  for (const c of D.chains)
    for (let i = 0; i < c.n; i++) {
      const k = D.kind[c.first + i];
      if (k & (R.GROUND | R.VIADUCT)) over++;
      else {
        under++;
        if (k & R.DRAWN) shown++;
      }
    }
  say('tunnels are known, and none of them is drawn in the street', under > 4000 && !shown && over > 14000, {
    under,
    shown,
    over,
  });
}
{
  const lines = new Set(D.chains.filter((c) => c.halts).map((c) => c.name.slice(0, 2)));
  const names = new Set(D.stations.map((s) => s.name));
  say(
    'both lines are there, with their ends and the stations where they meet',
    lines.has('NS') &&
      lines.has('EW') &&
      ['Jurong East', 'Pasir Ris', 'Tuas Link', 'Kallang', 'Bishan', 'Yishun'].every((n) => names.has(n)),
    { lines: [...lines], stations: names.size },
  );
}
{
  const bad = [];
  let far = 0;
  for (const st of D.stations) {
    const all = R.storeys(D, st);
    if (!all.some((l) => l.platforms.length)) bad.push(`${st.name}: no platform`);
    for (const l of all) {
      if (!(l.hi > l.lo)) bad.push(`${st.name}: no width`);
      for (const p of l.platforms) if (p.b && p.gap < 6) bad.push(`${st.name}: platform of ${p.gap} m`);
      for (const t of l.tracks)
        if (t.c.halts) far = Math.max(far, Math.min(...t.c.halts.map((s) => Math.abs(s - t.s))));
    }
  }
  say('every station above ground has platforms between or beside its tracks', !bad.length, bad.slice(0, 6));
  say('trains halt at the middle of the platform, so that their doors meet its doors', far < 1, far);
}
{
  let back = 0,
    fast = 0,
    jerk = 0,
    lost = 0,
    near = 1e9,
    seen = 0;
  for (const [ci, c] of D.chains.entries()) {
    if (!c.halts) continue;
    const { all } = R.table(c);
    let was = null;
    for (let t = 0; t <= all; t += 0.5) {
      const r = R.run(c, t);
      if (!r || r.s < -0.01 || r.s > c.step * (c.n - 1) + 0.01) {
        lost++;
        continue;
      }
      if (was) {
        if (r.s < was.s - 1e-6) back++;
        fast = Math.max(fast, r.v);
        jerk = Math.max(jerk, Math.abs(r.v - was.v) / 0.5, Math.abs((r.s - was.s) / 0.5 - (r.v + was.v) / 2));
      }
      was = r;
    }
    const q = R.trainsOn(c, 1e6, ci)
      .map((r) => r.s)
      .sort((a, b) => a - b);
    seen += q.length;
    for (let i = 1; i < q.length; i++) near = Math.min(near, q[i] - q[i - 1]);
  }
  say('a train never runs backwards and never leaves its track', !back && !lost, { back, lost });
  say(
    'it keeps to 80 km/h and speeds up as gently as a train does',
    fast <= R.TOP_SPEED + 0.01 && jerk < 1.05,
    {
      fast: fast * 3.6,
      jerk,
    },
  );
  say('two trains on one track are always more than a train apart', near > 200, { near, seen });
  const c = D.chains.find((q) => q.halts);
  say(
    'the same moment always shows the same trains',
    JSON.stringify(R.trainsOn(c, 123456)) === JSON.stringify(R.trainsOn(c, 123456)),
  );
}
{
  let off = 0;
  for (const [x, z] of [
    [0, 0],
    [12000, -8000],
    [-20000, 5000],
  ]) {
    const [a, b] = R.fromMerc(D, ...R.toMerc(D, x, z));
    off = Math.max(off, Math.hypot(a - x, b - z));
  }
  say('metres to the map and back end at the same place', off < 0.001, off);
}
{
  const st = D.stations.find((s) => s.name === 'Kallang'),
    [mx, my] = R.toMerc(D, ...st.at),
    z = 14,
    n = 2 ** z,
    lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my))),
    size = (40075016.7 * Math.cos(lat)) / n,
    T = R.forTile(D, { z, x: Math.floor(mx * n), y: Math.floor(my * n) }, size),
    step = [];
  for (const l of T.lines)
    for (let i = 3; i < l.length; i += 3) step.push(Math.hypot(l[i] - l[i - 3], l[i + 1] - l[i - 2]));
  say(
    'a tile with a station knows its tracks, piers and halls, in its own metres',
    T.lines.length > 1 &&
      T.piers.length > 10 &&
      T.stops.length &&
      T.halls.length &&
      Math.max(...step) < 11 &&
      Math.min(...step) > 9,
    {
      lines: T.lines.length,
      piers: T.piers.length,
      halls: T.halls.length,
      step: [Math.min(...step), Math.max(...step)],
    },
  );
  say('a tile far from the railway costs nothing', R.forTile(D, { z, x: 0, y: n / 2 }, size) === null);
}
{
  const gaps = R.CARS.slice(1).map((c, i) => R.CARS[i].at - c.at);
  say(
    'six cars, a cab at either end, coupled without a gap or an overlap',
    R.CARS.length === 6 &&
      R.CARS[0].cab &&
      R.CARS[5].cab &&
      R.CARS.filter((c) => c.cab).length === 2 &&
      gaps.every((g) => g > 22 && g < 25),
    gaps,
  );
}
