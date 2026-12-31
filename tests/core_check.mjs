#!/usr/bin/env node
/* Checks the shared helpers (src/util.js) without a browser: map maths, dials, and fetching over a bad connection.
   Prints one JSON line per check: [name, ok, detail]. Run on its own, with tests/check.mjs, or through tests/run.py faults. */
import * as U from '../src/util.js';
const say = (n, ok, d = '') => console.log(JSON.stringify([`core: ${n}`, !!ok, d])),
  near = (a, b, e) => Math.abs(a - b) <= e;

{
  // against the textbook form of Web Mercator, written another way
  let worst = 0,
    back = 0;
  for (let lat = -85; lat <= 85; lat += 2.5) {
    const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
    worst = Math.max(worst, Math.abs(U.mercY(lat) - y));
    back = Math.max(back, Math.abs(U.latOf(U.mercY(lat)) - lat));
  }
  say(
    'latitude to map and back is exact to a millimetre',
    worst < 1e-12 && back < 1e-9 && U.mercY(0) === 0.5 && near(U.mercY(90), 0, 1e-6),
    { worst, back },
  );
  // one metre by mercPerM is one metre by the great-circle distance
  const off = [-70, -33, 0, 1.35, 52.1, 80].map((lat) => {
    const x = U.mercX(5) + 100 * U.mercPerM(lat);
    return Math.abs(U.distM([5, lat], [U.lonOf(x), lat]) - 100);
  });
  say('100 m on the map is 100 m on the ground, at any latitude', Math.max(...off) < 0.01, Math.max(...off));
  const w = [0, 180, -180, 181, -181, 540, 719, -725].map(U.wrap180);
  say(
    'angles wrap into −180 … 180, also after several turns',
    JSON.stringify(w) === '[0,-180,-180,-179,179,-180,-1,-5]',
    w,
  );
  say(
    'pixels and zoom agree with MapLibre: 512 px round the world at zoom 0',
    near(U.metresPerPx(0, 0) * 512, U.EARTH_ROUND, 1e-6) &&
      near(U.metresPerPx(60, 3), U.metresPerPx(0, 4), 1e-6),
    U.metresPerPx(0, 0),
  );
  say(
    'a dial starts, ends and goes the long way round where it should',
    U.dialArc(135, 405, 40) === 'M21.72 78.28A40 40 0 1 1 78.28 78.28' &&
      U.dialArc(-90, 0, 40) === 'M50 10A40 40 0 0 1 90 50',
    U.dialArc(135, 405, 40),
  );
}
{
  const m = new Map();
  for (let i = 0; i < 12; i++) U.remember(m, i % 8, i, 5);
  say('a small memory keeps the latest answers only', [...m.values()].join() === '7,8,9,10,11', [...m]);
}
{
  // a server that answers and then goes silent half-way through the body
  globalThis.fetch = (url, { signal }) =>
    Promise.resolve({
      json: () =>
        new Promise((ok, no) => {
          if (url === 'good') ok(7);
          signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError')));
        }),
    });
  const read = (r) => r.json(),
    name = (p) =>
      p.then(
        (v) => v,
        (e) => e.name,
      ),
    c = new AbortController(),
    t0 = performance.now(),
    slow = await name(U.fetchWithTimeout('stalls', { ms: 60 }, read)),
    took = performance.now() - t0,
    good = await name(U.fetchWithTimeout('good', { ms: 60 }, read));
  setTimeout(() => c.abort(), 10);
  const gone = await name(U.fetchWithTimeout('stalls', { ms: 5000, signal: c.signal }, read));
  say(
    'an answer that stalls half-way is given up on time, and told apart from one nobody wants any more',
    slow === 'TimeoutError' && took < 400 && good === 7 && gone === 'AbortError',
    { slow, took: Math.round(took), good, gone },
  );
}
{
  let tries = 0,
    works = false;
  const said = [],
    real = performance.now.bind(performance);
  let ahead = 0;
  performance.now = () => real() + ahead;
  const load = U.loadOnce(
    async () => {
      tries++;
      await U.sleep(5);
      if (!works) throw new Error(`no network ${tries}`);
    },
    (e) => said.push(e),
  );
  await Promise.all([load(), load(), load(true)]);
  const together = tries;
  await load();
  const soon = tries; // too soon after a failure
  ahead += 12001;
  await load();
  const later = tries;
  ahead += 12001;
  await load();
  const patient = tries; // the second pause is longer
  works = true;
  await load(true);
  const asked = tries;
  ahead += 1e7;
  await load();
  await load(true);
  performance.now = real;
  say(
    'a part that failed to load is asked for again, with longer pauses, at once when someone wants it, and never twice when it is there',
    together === 1 &&
      soon === 1 &&
      later === 2 &&
      patient === 2 &&
      asked === 3 &&
      tries === 3 &&
      said.join() === 'no network 1,no network 2',
    { together, soon, later, patient, asked, tries, said },
  );
}
