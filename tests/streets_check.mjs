#!/usr/bin/env node
/* Checks what the site works out about streets by itself (kerbs that stop at a side street, zebra crossings), the clouds' light and the
   soft shadows, without a browser. Prints one JSON line per check: [name, ok, detail]. */
import fs from 'node:fs';
import { carriageways, crossings, mouths } from '../src/photo/streets.js';
import { cloudLight, overcast, planeFor, PLANES } from '../src/photo/clouds.js';
import { radiusFor } from '../src/photo/softshadow.js';
import * as C from '../src/photo/citygen.js';
import { decodeTile } from '../src/photo/vt.js';

const say = (n, ok, d = '') => console.log(JSON.stringify([`ground plan: ${n}`, !!ok, d])),
  road = (l, w, kind = 4, more = {}) => ({ l, w, kind, pave: true, ow: 0, ...more });

{
  // a street from west to east, 8 m wide, with a side street of 6 m that comes in from the south at x = 50
  const roads = [road([0, 0, 50, 0, 100, 0], 8), road([50, 0, 50, 60], 6)],
    taken = carriageways(roads),
    m = mouths(roads[0].l, 8, taken, 0);
  let open = 0,
    other = 0,
    from = 1e9,
    to = -1e9;
  for (let i = 2; i < m.p.length; i += 2) {
    const a = m.open.slice(i - 2, i),
      b = m.open.slice(i, i + 2),
      d = m.p[i] - m.p[i - 2];
    if (a[0] && b[0]) {
      open += d;
      from = Math.min(from, m.p[i - 2]);
      to = Math.max(to, m.p[i]);
    }
    if (a[1] || b[1]) other += d;
  }
  say(
    'the kerb opens where a side street comes in, as wide as that street, and only on its side',
    open > 4.5 && open < 6.5 && Math.abs((from + to) / 2 - 50) < 0.4 && !other,
    { open, other, from, to },
  );
  const whole = mouths(roads[1].l, 6, taken, 1);
  say(
    'the side street itself ends open, in the middle of the main street',
    whole.open[0] && whole.open[1] && !whole.open.at(-1),
    whole.open.slice(0, 4),
  );
  say(
    'a street alone has kerbs all along, and its line stays what it was',
    (() => {
      const one = [road([0, 0, 40, 30], 8)],
        q = mouths(one[0].l, 8, carriageways(one), 0);
      return !q.open.some(Boolean) && q.p[0] === 0 && q.p.at(-2) === 40 && q.p.at(-1) === 30;
    })(),
  );
}
{
  const cross = [road([-80, 0, 0, 0, 80, 0], 9), road([0, -80, 0, 0, 0, 80], 9)],
    { zebra, stop } = crossings(cross),
    far = zebra.map((z) => Math.hypot(z.l[0], z.l[1])),
    line = stop.map((z) => Math.hypot(z.l[0], z.l[1]));
  say(
    'a crossing of two streets gets four zebra crossings, each outside the junction and with a stop line behind it',
    zebra.length === 4 &&
      stop.length === 4 &&
      far.every((d) => d > 4.5 && d < 12) &&
      line.every((d, i) => d > far[i] + 3),
    { far, line },
  );
  say(
    'a street that only bends gets none',
    !crossings([road([-80, 0, 0, 0], 9), road([0, 0, 50, 50], 9)]).zebra.length,
  );
  say(
    'footpaths and lanes get none',
    !crossings([road([-80, 0, 0, 0, 80, 0], 4, 1), road([0, -80, 0, 0, 0, 80], 2, 7)]).zebra.length,
  );
}
{
  // a real tile of Utrecht, with and without what was worked out
  const id = { z: 14, x: 8425, y: 5406 },
    tile = () =>
      decodeTile(
        fs.readFileSync(new URL(`real-tiles/${id.z}/${id.x}/${id.y}.pbf`, import.meta.url)),
        C.TILE_LAYERS,
      ),
    a = C.buildCity(tile(), id),
    b = C.buildCity(tile(), id, { streets: { carriageways, mouths, crossings } });
  let odd = 0,
    range = 0;
  for (const k of b.chunks) {
    for (const v of k.p) if (!Number.isFinite(v)) odd++;
    for (const v of k.i) if (v >= k.p.length / 3) range++;
  }
  say(
    'a real town keeps its houses whether or not kerbs are worked out, and nothing comes out broken',
    a.stats.buildings === b.stats.buildings && a.stats.buildings > 500 && !odd && !range,
    { houses: [a.stats.buildings, b.stats.buildings], odd, range },
  );
  // the stones along the edge of a flat roof: once around the house, with their outside to the street
  const round = new Map();
  let out = 0,
    all = 0;
  for (let o = 0; o < b.rims.length; o += C.RIM) {
    const [x, z, l, turn, , , cx, cz] = b.rims.subarray(o, o + C.RIM),
      c = Math.cos(turn),
      s = Math.sin(turn),
      k = `${cx},${cz}`,
      q = round.get(k) || [0, 0, 0];
    round.set(k, [q[0] + c * l, q[1] + s * l, q[2] + l]);
    all++;
    if ((x + (c * l) / 2 - cx) * -s + (z + (s * l) / 2 - cz) * c > 0) out++;
  }
  const open = [...round.values()].filter((q) => Math.hypot(q[0], q[1]) > 1.2 + q[2] * 0.02).length;
  say(
    'flat roofs have an edge all the way round, and it faces outwards',
    round.size > 300 && open / round.size < 0.01 && out / all > 0.85 && !a.rims.length,
    { roofs: round.size, open, outwards: +(out / all).toFixed(3) },
  );
}
{
  const at = [-5, 0, 10, 40, 85].map((e) => planeFor(e));
  say(
    'every height of the sun has a picture of the clouds',
    at.every((p) => JSON.stringify(p).match(/null|NaN/) === null) && PLANES > 2,
    at,
  );
  const L = (sun, el) => ({ sun, el, true: el, byMoon: false }),
    sum = (v) => v.reduce((a, b) => a + b, 0),
    noon = cloudLight(L([5, 4.8, 4.4], 50), [0.2, 0.35, 0.6]),
    dusk = cloudLight(L([1.4, 0.7, 0.25], 3), [0.1, 0.12, 0.2]);
  say(
    'clouds are white at noon, and orange and darker when the sun goes down',
    noon.sun[0] / noon.sun[2] < 1.25 && dusk.sun[0] / dusk.sun[2] > 2 && sum(dusk.sun) < sum(noon.sun),
    { noon, dusk },
  );
  // a clear sky of one grey under a cloud picture that covers everything, and under one that covers nothing
  const w = 32,
    h = 32,
    sky = () => new Float32Array(w * h * 4).fill(0.3),
    under = (cover) => {
      const d = sky(),
        small = new Float32Array(128 * 64 * PLANES);
      small.fill(cover, 0, 128 * 64);
      overcast(d, w, h, small, noon, 120);
      return d;
    },
    clear = under(0),
    dark = under(1);
  say(
    'clouds are laid over the sky only: none leaves it as it was, full cover hides it, and the ground half stays',
    clear.every((v) => Math.abs(v - 0.3) < 1e-6) &&
      dark.slice(0, (w * h * 4) / 2).every((v) => Math.abs(v - 0.3) < 1e-6) &&
      dark[(h - 4) * w * 4] < 0.01,
    [clear[0], dark[0], dark[(h - 4) * w * 4]],
  );
  say(
    'shadows soften with the distance: half a degree of sun, whatever the size of the map',
    radiusFor(400, 0.1) > radiusFor(200, 0.1),
    [radiusFor(400, 0.1), radiusFor(200, 0.1)],
  );
}
