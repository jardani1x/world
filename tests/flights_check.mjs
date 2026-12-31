/* Checks for live flights that need no browser: the relay with stand-in feeds and a stand-in clock, the smoothing of
   positions, routes, names and the reader. Prints one JSON line per check: [name, passed, detail]. Run: node tests/flights_check.mjs */
const out = (name, ok, detail = '') => console.log(JSON.stringify([`flights: ${name}`, !!ok, detail]));
const near = (a, b, e) => Math.abs(a - b) <= e;

/* ---------------- a clock we move by hand ---------------- */
const realSet = globalThis.setTimeout;
let clock = 1.8e12,
  timers = [],
  ids = 0;
Date.now = () => clock;
globalThis.setTimeout = (fn, ms = 0) => {
  const id = ++ids;
  timers.push({ id, at: clock + ms, fn });
  return id;
};
globalThis.clearTimeout = (id) => {
  timers = timers.filter((t) => t.id !== id);
};
const settle = () => new Promise((r) => realSet(r, 0));
async function pass(ms) {
  const end = clock + ms;
  await settle();
  for (;;) {
    const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!t) break;
    timers = timers.filter((x) => x !== t);
    clock = Math.max(clock, t.at);
    t.fn();
    await settle();
  }
  clock = end;
  await settle();
}
/** wait for an answer while the clock runs */
async function on(p, limit = 60000) {
  let done = false,
    v,
    err;
  p.then(
    (x) => {
      done = true;
      v = x;
    },
    (e) => {
      done = true;
      err = e;
    },
  );
  for (let i = 0; !done && i < limit / 100; i++) await pass(100);
  if (err) throw err;
  if (!done) throw new Error('no answer');
  return v;
}

/* ---------------- stand-in feeds ---------------- */
const plane = (o = {}) => ({
  hex: '4CA1B2',
  type: 'adsb_icao',
  flight: 'KLM88X  ',
  r: 'PH-BXA',
  t: 'B738',
  alt_baro: 37000,
  gs: 451.3,
  track: 92.41,
  baro_rate: -640,
  squawk: '1000',
  category: 'A3',
  lat: 52.123456789,
  lon: 5.1,
  seen_pos: 1.2,
  rssi: -9,
  messages: 3,
  dbFlags: 0,
  ...o,
});
let feeds, calls;
const reply = (body, status = 200, headers = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
globalThis.fetch = async (url, o) => {
  const u = String(url),
    id = /flyitalyadsb/.test(u) ? 'fly' : /adsb\.fi/.test(u) ? 'fi' : 'lol';
  calls.push({ id, u, h: o.headers, t: clock });
  await new Promise((r) => setTimeout(r, 120));
  const f = feeds[id];
  if (f === 'down') throw new TypeError('fetch failed');
  return typeof f === 'function' ? f(u) : f;
};
let copy = 0;
async function relay(env = {}) {
  for (const k of ['ORIGINS', 'FLYITALYADSB_KEY', 'ADSBLOL_KEY']) delete process.env[k];
  Object.assign(process.env, env);
  calls = [];
  clock += 3600e3;
  return import(`../relay/flights.mjs?copy=${++copy}`);
}
const SITE = 'https://jardani1x.github.io',
  req = (q = '', o = {}) =>
    new Request(`http://relay/${q}`, {
      method: o.method || 'GET',
      headers: {
        ...(o.origin === null ? {} : { origin: o.origin || SITE }),
        ...(o.ip ? { 'x-forwarded-for': o.ip } : {}),
        ...(o.cf ? { 'cf-connecting-ip': o.cf } : {}),
      },
    }),
  ask = async (m, q, o) => {
    const r = await on(m.handle(req(q, o), o && o.ip));
    const t = await r.text();
    return {
      status: r.status,
      cors: r.headers.get('access-control-allow-origin'),
      j: t ? JSON.parse(t) : null,
    };
  };
const HERE = '?lat=52.1&lon=5.1&r=80';

{
  const m = await relay();
  feeds = {
    fi: () =>
      reply({
        ac: [
          plane(),
          plane({ hex: 'ABC', lat: undefined }),
          plane({
            hex: '~2A',
            alt_baro: 'ground',
            gs: 12,
            track: undefined,
            true_heading: 180,
            type: 'tisb_icao',
            squawk: '7700',
          }),
          plane({ hex: 'c0', category: 'C2' }),
          plane({ hex: 'pia', dbFlags: 8 }),
          plane({ hex: 'old', seen_pos: 61 }),
          plane({ hex: 'txt', flight: '<b>X</b>\u0007é' }),
        ],
        now: 1,
      }),
    lol: 'down',
  };
  const r = await ask(m, HERE),
    [a, g, v, x] = r.j.ac;
  out(
    'the relay hands on what the feed says, in short form, and says whose data it is',
    r.status === 200 &&
      r.cors === SITE &&
      r.j.v === 1 &&
      a.join() === '4ca1b2,52.12346,5.1,37000,451,92.4,-640,KLM88X,PH-BXA,B738,A3,1000,1.2,0' &&
      r.j.src[0].name === 'adsb.fi' &&
      r.j.src[0].url === 'https://adsb.fi',
    a,
  );
  out(
    'ground traffic, estimated positions, emergencies and privacy wishes are marked; cars, old and broken reports are left out',
    r.j.ac.length === 4 &&
      g[13] === 7 &&
      g[3] === 0 &&
      g[5] === 180 &&
      v[13] === 8 &&
      v[7] === '' &&
      v[8] === '' &&
      !/[^\x20-\x7e]/.test(x[7]),
    r.j.ac.map((q) => [q[0], q[13], q[7]]),
  );
  const said = calls[0];
  out(
    'the feed is asked for the right circle and told who is asking',
    /adsb\.fi\/api\/v3\/lat\/52\.\d+\/lon\/4\.\d+\/dist\/54$/.test(said.u) &&
      /World3D-relay/.test(said.h['User-Agent']) &&
      calls.length === 1,
    said.u,
  );
  const b = await ask(m, '?lat=52.12&lon=5.08&r=75', { ip: '2' });
  out(
    'a neighbour a moment later gets the same answer without a new question to the feed',
    b.j.ac.length === 4 && calls.length === 1 && b.j.ac[0][12] >= 1.2,
    calls.length,
  );
  await pass(6000);
  await ask(m, HERE);
  out('after 5 seconds it asks again', calls.length === 2, calls.length);
}

{
  const m = await relay();
  feeds = { fi: () => reply('busy', 429, { 'retry-after': '30' }), lol: () => reply({ ac: [plane()] }) };
  const r = await ask(m, HERE),
    n = calls.filter((c) => c.id === 'fi').length;
  await pass(6000);
  await ask(m, HERE);
  const still = calls.filter((c) => c.id === 'fi').length;
  await pass(31000);
  await ask(m, HERE);
  const back = calls.filter((c) => c.id === 'fi').length;
  out(
    'told to slow down, it leaves that feed alone for as long as asked and uses the next one',
    r.j.src[0].name === 'adsb.lol' && n === 1 && still === 1 && back === 2,
    { asked: [n, still, back], from: r.j.src },
  );
}
{
  const m = await relay({ FLYITALYADSB_KEY: 'k1', ADSBLOL_KEY: 'k2' });
  feeds = { fly: () => reply({ ac: [] }), fi: 'down', lol: 'down' };
  const r = await ask(m, HERE),
    h = await ask(m, '');
  out(
    'with a FlyItalyADSB key that feed comes first, the key goes to nobody else and is never shown',
    calls.length === 1 &&
      calls[0].id === 'fly' &&
      calls[0].h['X-Api-Key'] === 'k1' &&
      r.status === 200 &&
      r.j.ac.length === 0 &&
      !JSON.stringify(h.j).includes('k1') &&
      h.j.relay &&
      h.j.feeds.length === 3,
    calls[0].u,
  );
  feeds.fly = () => reply('no', 401);
  feeds.fi = () => reply({ ac: [] });
  feeds.lol = 'down';
  await pass(6000);
  await ask(m, HERE);
  out(
    'a refused key does not leak to the next feed',
    calls[calls.length - 1].id === 'fi' && !calls[calls.length - 1].h['X-Api-Key'],
    calls.map((c) => c.id),
  );
}
{
  const m = await relay();
  feeds = { fi: 'down', lol: 'down' };
  const r = await ask(m, HERE);
  out(
    'with every feed down it says so and how long to wait, instead of an empty sky',
    r.status === 503 && r.cors === SITE && r.j.error && !r.j.ac && r.j.wait >= 5 && r.j.feeds.length === 2,
    r.j,
  );
}
{
  const m = await relay();
  feeds = { fi: () => reply({ ac: [plane()] }), lol: 'down' };
  await ask(m, HERE);
  feeds.fi = 'down';
  await pass(12000);
  const r = await ask(m, HERE);
  await pass(90000);
  const late = await ask(m, HERE);
  out(
    'when the feeds drop out the last answer is shown with its true age, and not for longer than 90 s',
    r.status === 200 && r.j.old >= 12 && r.j.ac[0][12] >= 13 && late.status === 503,
    { old: r.j.old, age: r.j.ac[0][12], late: late.status },
  );
}
{
  const m = await relay();
  feeds = {
    fi: (u) => {
      const la = +/lat\/([-\d.]+)/.exec(u)[1],
        lo = +/lon\/([-\d.]+)/.exec(u)[1];
      return reply({
        ac: [
          plane({ hex: 'aaa', seen_pos: la > 50 ? 3 : 20, lat: la > 50 ? 50.5 : 50.4, lon: 5 }),
          plane({ hex: `f${Math.round(la * 10)}${Math.round(lo * 10)}`, lat: la, lon: lo }),
        ],
      });
    },
    lol: 'down',
  };
  const r = await ask(m, '?lat=50&lon=5&r=700'),
    t = calls.map((c) => c.t),
    gaps = t.slice(1).map((x, i) => x - t[i]),
    a = r.j.ac.find((x) => x[0] === 'aaa');
  const cs = m.cover(50, 5, 700),
    KM = 111.195;
  let miss = 0;
  for (let i = 0; i < 4000; i++) {
    const an = i * 2.4,
      d = 700 * Math.sqrt((i % 400) / 400),
      la = 50 + (Math.cos(an) * d) / KM,
      lo = 5 + (Math.sin(an) * d) / KM / Math.cos((50 * Math.PI) / 180);
    if (
      !cs.some(
        (c) =>
          Math.hypot((la - c.lat) * KM, (lo - c.lon) * KM * Math.cos((((la + c.lat) / 2) * Math.PI) / 180)) <=
          c.R,
      )
    )
      miss++;
  }
  out(
    'a wide view is seven circles, asked one by one no faster than the feed allows',
    calls.length === 7 && gaps.every((g) => g >= 1100),
    { gaps, circles: cs.length },
  );
  out(
    'the seven circles leave under 2% of the wide view uncovered',
    miss / 4000 < 0.02,
    `${(miss / 40).toFixed(1)}%`,
  );
  out(
    'an aircraft in two circles appears once, with its latest position',
    r.j.ac.filter((x) => x[0] === 'aaa').length === 1 && a[1] === 50.5,
    a && a.slice(0, 3),
  );
}
{
  const m = await relay();
  feeds = { fi: () => reply({ ac: [] }), lol: 'down' };
  const [a, b] = await on(Promise.all([m.handle(req(HERE), '1'), m.handle(req(HERE), '2')]));
  out(
    'two visitors at the same moment cost one question',
    a.status === 200 && b.status === 200 && calls.length === 1,
    calls.length,
  );
  const no = await ask(m, HERE, { origin: 'https://other.example' }),
    dev = await ask(m, HERE, { origin: 'http://localhost:8000' }),
    direct = await ask(m, HERE, { origin: null }),
    pre = await ask(m, HERE, { method: 'OPTIONS' }),
    post = await ask(m, HERE, { method: 'POST' });
  out(
    'only this site and local copies may use it',
    no.status === 403 &&
      no.cors === null &&
      dev.cors === 'http://localhost:8000' &&
      direct.status === 200 &&
      pre.status === 204 &&
      pre.cors === SITE &&
      post.status === 405,
    [no.status, dev.cors, direct.status, pre.status, post.status],
  );
  const bad = [];
  for (const q of ['?lat=x&lon=5', '?lat=91&lon=5', '?lat=5', '?lat=5&lon=999', '?lat=NaN&lon=NaN'])
    bad.push((await ask(m, q)).status);
  out(
    'nonsense is refused',
    bad.every((s) => s === 400),
    bad,
  );
  let last = 0;
  for (let i = 0; i < 61; i++) last = (await ask(m, HERE, { ip: '9.9.9.9' })).status;
  const other = await ask(m, HERE, { ip: '8.8.8.8' });
  out(
    'one caller cannot flood it: 60 questions a minute, others are not affected',
    last === 429 && other.status === 200,
    [last, other.status],
  );
}
{
  const m = await relay();
  feeds = { fi: () => reply({ ac: [plane()] }), lol: 'down' };
  let last = 0;
  // behind Cloudflare, one caller who claims a new address every time
  for (let i = 0; i < 61; i++) last = (await ask(m, HERE, { ip: `10.0.0.${i}`, cf: '9.9.9.9' })).status;
  const other = (await ask(m, HERE, { ip: '10.0.0.1', cf: '8.8.8.8' })).status;
  out('a made-up forwarding address does not get round that limit', last === 429 && other === 200, [
    last,
    other,
  ]);
  Object.assign(m.LIMITS, { callers: 20, circles: 6 });
  let bad = 0;
  for (let i = 0; i < 40; i++) {
    const r = await ask(m, `?lat=${(i % 16) * 5 - 40}&lon=${i * 4}&r=60`, { ip: `11.0.0.${i}` });
    if (r.status !== 200) bad++;
  }
  const size = m.sizes();
  out(
    'it forgets the oldest places and callers, so its memory stays small however many ask',
    !bad && size.callers <= 20 && size.circles <= 6,
    { bad, ...size },
  );
}
{
  const m = await relay({ ORIGINS: 'https://a.example/, https://b.example' });
  feeds = { fi: () => reply({ ac: [] }), lol: 'down' };
  const a = await ask(m, '', { origin: 'https://a.example' }),
    b = await ask(m, '', { origin: 'https://b.example' }),
    c = await ask(m, '', { origin: SITE });
  out('ORIGINS decides which sites may use it', a.status === 200 && b.status === 200 && c.status === 403, [
    a.status,
    b.status,
    c.status,
  ]);
}
{
  const m = await relay();
  feeds = { fi: () => reply('<html>'), lol: () => reply({ hello: 1 }) };
  const r = await ask(m, HERE);
  out(
    'an answer that is not flight data is not passed on',
    r.status === 503 && /unreadable/.test(r.j.feeds[0]) && /unexpected/.test(r.j.feeds[1]),
    r.j.feeds,
  );
}

/* ---------------- smooth movement from reports a few seconds apart ---------------- */
const { createTraffic, distKm, bearing, greatCircle, legOf, words, LOST } =
    await import('../src/flights/traffic.js'),
  { createRoutes, shape, typeName, airline, flightNo, TYPES, AIRLINES } =
    await import('../src/flights/names.js'),
  { cleanAddress, createFeed } = await import('../src/flights/feed.js');
const row = (o) => {
  const d = {
    hex: 'abc123',
    lat: 1,
    lon: 103,
    ft: 36000,
    kt: 480,
    track: 90,
    fpm: 0,
    call: 'SIA321',
    reg: '9V-SMA',
    type: 'A359',
    cat: 'A5',
    sq: '2000',
    age: 0,
    fl: 0,
    ...o,
  };
  return [d.hex, d.lat, d.lon, d.ft, d.kt, d.track, d.fpm, d.call, d.reg, d.type, d.cat, d.sq, d.age, d.fl];
};
{
  const T = createTraffic();
  T.take([row({})], 0);
  const a = T.S.all.get('abc123'),
    p = T.where(a, 10000, {}),
    d = distKm([103, 1], [p.lon, p.lat]);
  out(
    'between reports an aircraft flies on at its own speed and course (480 kt for 10 s = 2.47 km)',
    near(d, (480 * 0.514444 * 10) / 1000, 0.01) &&
      near(bearing([103, 1], [p.lon, p.lat]), 90, 0.1) &&
      near(p.alt, 10972.8, 0.1),
    d.toFixed(3),
  );
  let worst = 0,
    q = { ...T.where(a, 9984, {}) };
  T.take([row({ lon: 103.024, lat: 1.004 })], 10000);
  for (let t = 10000; t < 14000; t += 16) {
    const n = T.where(a, t, {});
    worst = Math.max(worst, distKm([q.lon, q.lat], [n.lon, n.lat]) * 1000);
    q = { ...n };
  }
  const end = T.where(a, 14000, {}),
    want = [103.024 + (480 * 0.514444 * 4) / 111195 / Math.cos(Math.PI / 180), 1.004];
  out(
    'a new report is eased in: no jump, and on the reported track 4 s later',
    worst < 16 && distKm([end.lon, end.lat], want) < 0.02,
    {
      'largest step in m per frame': +worst.toFixed(1),
      'off by m': +(distKm([end.lon, end.lat], want) * 1000).toFixed(1),
    },
  );
}
{
  const T = createTraffic(),
    step = 3,
    R0 = 4000;
  let t = 0;
  const at = (th) => ({
      lat: 1 + (Math.sin(th) * R0) / 111195,
      lon: 103 + (Math.cos(th) * R0) / 111195 / Math.cos(Math.PI / 180),
    }),
    v = 100,
    w = v / R0;
  for (let i = 0; i < 6; i++, t += step) {
    const th = -w * t;
    T.take(
      [
        row({
          ...at(th),
          kt: v / 0.514444,
          track: ((Math.atan2(Math.sin(th), -Math.cos(th)) * 180) / Math.PI + 360) % 360,
          ft: 3000,
        }),
      ],
      t * 1000,
    );
  }
  const a = T.S.all.get('abc123'),
    m = t - step + 6,
    p = T.where(a, m * 1000, {}),
    q = at(-w * m),
    off = distKm([p.lon, p.lat], [q.lon, q.lat]) * 1000;
  out(
    'in a turn it follows the curve and banks into it',
    off < 60 && Math.abs(p.roll) > 9 && Math.abs(p.roll) < 20,
    { 'off by m after 6 s': Math.round(off), bank: +p.roll.toFixed(1) },
  );
}
{
  const T = createTraffic();
  T.take([row({})], 0);
  T.take([row({ age: 4 })], 4000);
  const a = T.S.all.get('abc123');
  const same = a.fix.t;
  T.take([], 30000);
  const kept = T.S.all.size,
    f1 = T.where(a, 30000, {}).fade,
    f2 = T.where(a, 60000, {}).fade;
  T.take([], (LOST + 1) * 1000);
  out(
    'the same report twice changes nothing; without reports it fades and is gone after 75 s',
    same === 0 && kept === 1 && f1 === 1 && f2 > 0 && f2 < 0.6 && T.S.all.size === 0,
    { f1, f2 },
  );
}
{
  const T = createTraffic();
  let ok = true;
  try {
    T.take(
      [
        row({ lat: null }),
        row({ hex: 7 }),
        row({ hex: 'fast', kt: 5000 }),
        row({ hex: 'high', ft: 200000 }),
        row({ hex: 'noalt', ft: null, track: null, kt: null }),
      ],
      0,
    );
  } catch (e) {
    ok = e.message;
  }
  const a = T.S.all.get('noalt'),
    p = a && T.where(a, 5000, {});
  out(
    'missing or impossible values are not drawn as facts',
    ok === true && T.S.all.size === 1 && Object.values(p).every(Number.isFinite),
    [...T.S.all.keys()],
  );
}
{
  const T = createTraffic();
  T.take([row({ lon: 179.99, lat: 60 })], 0);
  const a = T.S.all.get('abc123');
  const p = { ...T.where(a, 10000, {}) };
  T.take([row({ lon: -179.96, lat: 60 })], 10000);
  let bad = 0;
  for (let t = 10000; t < 13000; t += 100) {
    const n = T.where(a, t, {});
    if (Math.abs(n.lon) < 179) bad++;
  }
  T.take([row({ hex: 'pole', lat: 89.95, track: 0 })], 0);
  const q = T.where(T.S.all.get('pole'), 60000, {});
  out(
    'crossing the date line or passing a pole does not throw an aircraft across the map',
    p.lon < -179.9 && !bad && Number.isFinite(q.lon) && q.lat <= 90,
    p.lon.toFixed(3),
  );
}
{
  const T = createTraffic();
  let lon = 103;
  for (let i = 0; i < 1400; i++) {
    lon += 0.02;
    T.take([row({ lon })], i * 6000);
  }
  const l = T.S.all.get('abc123').trail;
  out(
    'the trail stays a bounded size, in order, up to the last report',
    l.length > 200 &&
      l.length <= 421 &&
      l.every((p, i) => !i || p.lon > l[i - 1].lon) &&
      near(l[l.length - 1].lon, lon, 1e-9),
    l.length,
  );
}
{
  const T = createTraffic();
  T.take([row({ fl: 8 })], 0);
  const a = T.S.all.get('abc123');
  out(
    'an aircraft that asked for privacy stays nameless even if a name slips through',
    a.call === '' && a.reg === '' && a.veiled,
  );
}

/* rows as the real feed sent them on 30 December 2026: speed, course and climb missing, blank callsigns */
{
  const T = createTraffic(),
    at = (s) => {
      const d = (90 * s) / 1000 / 111.195;
      return { lat: 1.48 - d * Math.cos(0.4), lon: 104.03 + d * Math.sin(0.4) };
    },
    miss = { ft: 4550, kt: null, track: null, fpm: null };
  T.take([row({ ...at(0), ...miss })], 0);
  const a = T.S.all.get('abc123'),
    first = [words.speed(a), words.climb(a), words.speedKt(a)],
    still = T.where(a, 5000, {});
  T.take([row({ ...at(6), ...miss })], 6000);
  const v = a.fix.v,
    tr = a.fix.track,
    later = words.speed(a);
  out(
    'a missing speed is not shown as 0: a dash first, then worked out from its positions, and marked so',
    first.join() === '–,–,not reported' &&
      near(still.lat, 1.48, 1e-6) &&
      near(v, 90, 2) &&
      near(tr, 180 - (0.4 * 180) / Math.PI, 2) &&
      /^About 32\d km\/h$/.test(later),
    { first, v: Math.round(v), track: Math.round(tr), later },
  );
  T.take([row({ ...at(12), kt: 175, track: 157, ft: 4300, fpm: -700 })], 12000);
  const full = words.speed(a);
  T.take([row({ ...at(18), ...miss, ft: null })], 18000);
  out(
    'reported values take over, and one gap does not wipe them',
    full === '324 km/h' && words.alt(a) === '1,310 m' && a.fix.v > 80 && T.S.all.size === 1,
    [full, words.speed(a), words.alt(a)],
  );
}
{
  const T = createTraffic(),
    c = (call) => {
      T.S.all.clear();
      T.take([row({ call })], 0);
      return T.S.all.get('abc123').call;
    },
    got = ['@@@@@@@@', '.G-EJCH', '00000000', 'SIA321', '9V-SMA', 'AXM6049', ''].map(c);
  out('blank and dotted callsigns are tidied', got.join('|') === '|G-EJCH||SIA321|9V-SMA|AXM6049|', got);
}

/* ---------------- routes ---------------- */
const SIN = { code: 'SIN', ll: [103.989, 1.359] },
  LHR = { code: 'LHR', ll: [-0.4614, 51.4706] },
  SYD = { code: 'SYD', ll: [151.177, -33.946] };
{
  const d = distKm(SIN.ll, LHR.ll),
    g = greatCircle(SIN.ll, LHR.ll, 60),
    sum = g.slice(1).reduce((s, p, i) => s + distKm(g[i], p), 0);
  out(
    'Singapore to London is 10,880 km along the great circle',
    near(d, 10880, 25) && near(sum, d, 1) && g.length === 61,
    Math.round(d),
  );
  const fine = greatCircle(SIN.ll, LHR.ll, 130, 2),
    one = distKm(fine[0], fine[1]);
  out(
    'the dashes to the destination are short next to the aircraft and still reach the airport',
    near(one, 2, 0.1) &&
      distKm(fine[130], LHR.ll) < 1 &&
      fine.every((p, i) => !i || distKm(fine[i - 1], p) > 0.5),
    +one.toFixed(2),
  );
  const mid = g[30],
    tr = bearing(mid, LHR.ll),
    a = legOf([SIN, LHR], mid, tr),
    b = legOf([SIN, LHR], [-74, 40.7], 200),
    c = legOf([SIN, LHR], mid, (tr + 180) % 360),
    l = legOf(
      [SYD, SIN, LHR],
      greatCircle(SYD.ll, SIN.ll, 10)[5],
      bearing(greatCircle(SYD.ll, SIN.ll, 10)[5], SIN.ll),
    );
  out(
    'a listed route is only shown when the aircraft is on it and flying the right way; the right leg is picked',
    a && near(a.done, d / 2, 5) && b === null && c === null && l && l.to === SIN,
    {
      half: a && Math.round(a.done),
      'over New York': b,
      'going back': c,
      leg: l && l.from.code + '-' + l.to.code,
    },
  );
}
{
  const VRS = {
      callsign: 'SIA321',
      _airports: [
        { name: 'Changi', iata: 'SIN', location: 'Singapore', lat: 1.35, lon: 103.99 },
        { name: 'Heathrow', iata: 'LHR', location: 'London', lat: 51.47, lon: -0.46 },
      ],
    },
    DB = {
      response: {
        flightroute: {
          airline: { name: 'KLM' },
          origin: {
            iata_code: 'AMS',
            municipality: 'Amsterdam',
            name: 'Schiphol',
            latitude: 52.31,
            longitude: 4.76,
          },
          destination: {
            iata_code: 'JFK',
            municipality: 'New York',
            name: 'JFK',
            latitude: 40.64,
            longitude: -73.78,
          },
        },
      },
    };
  const asked = [];
  const get = async (u) => {
      asked.push(u);
      if (u.includes('/SI/SIA321.json')) return reply(VRS);
      if (u.includes('callsign/KLM641')) return reply(DB);
      return reply('{}', 404);
    },
    find = createRoutes({ get });
  const a = await find('SIA321');
  await find('SIA321');
  const n = asked.length,
    b = await find('KLM641'),
    c = await find('ZZZ999'),
    before = asked.length,
    d = await find('N123AB'),
    e = await find('../../x'),
    f = await find('');
  out(
    'routes come from the open list, then the second one, each asked once; odd callsigns are not sent anywhere',
    a.airports.length === 2 &&
      a.airports[1].code === 'LHR' &&
      a.airports[1].ll[0] === -0.46 &&
      n === 1 &&
      b.airline === 'KLM' &&
      b.airports[0].city === 'Amsterdam' &&
      c === null &&
      d === null &&
      e === null &&
      f === null &&
      asked.length === before,
    asked,
  );
  let tries = 0;
  const flaky = createRoutes({
    get: async () => {
      tries++;
      throw new Error('offline');
    },
  });
  await flaky('SIA1').catch(() => 0);
  const t1 = tries;
  await flaky('SIA1').catch(() => 0);
  out(
    'a failed lookup is tried again next time instead of being remembered as "no route"',
    tries > t1,
    tries,
  );
  const empty = createRoutes({
    get: async () =>
      reply({
        _airports: [
          { iata: 'SIN', lat: null, lon: null },
          { iata: 'LHR', lat: 51, lon: 0 },
        ],
      }),
  });
  out('an airport without a position is not placed at 0°, 0°', (await empty('SIA2')) === null);
}

/* ---------------- names and words ---------------- */
{
  const s = (type, cat = '') => shape({ type, cat });
  out(
    'types become the right shape and size',
    s('A388').kind === 'jet' &&
      s('A388').L === 72.7 &&
      s('C172').kind === 'light' &&
      s('EC35').kind === 'heli' &&
      s('', 'A7').kind === 'heli' &&
      s('ZZZZ', 'A1').kind === 'light' &&
      s('', '').kind === 'jet' &&
      Object.values(TYPES).every(([n, l]) => n && l > 5 && l < 85),
    Object.keys(TYPES).length,
  );
  out(
    'airlines are named only from real airline callsigns',
    airline({ call: 'SIA321' }) === 'Singapore Airlines' &&
      airline({ call: 'GABCD' }) === '' &&
      airline({ call: '' }) === '' &&
      typeName({ type: 'A359' }) === 'Airbus A350-900' &&
      typeName({ type: '', cat: '' }) === 'Unknown type' &&
      Object.entries(AIRLINES).every(
        ([k, v]) => /^[A-Z]{3}$/.test(k) && /^([A-Z0-9]{2})?$/.test(v.iata) && v.name.length > 1,
      ),
    Object.keys(AIRLINES).length,
  );
  out(
    'ticket numbers are only shown where the callsign is one',
    flightNo({ call: 'SIA321' }) === 'SQ321' &&
      flightNo({ call: 'EZY0081' }) === 'U281' &&
      flightNo({ call: 'BAW9KT' }) === '' &&
      flightNo({ call: 'NJE123' }) === '' &&
      flightNo({ call: '9VABC' }) === '',
    flightNo({ call: 'SIA321' }),
  );
  const a = {
    ground: false,
    fix: { alt: 36000 * 0.3048, v: 480 * 0.514444, up: -8.2, k: { v: 2, alt: 2, up: 2, track: 2 } },
  };
  out(
    'numbers read correctly in metric and in aviation units',
    words.alt(a) === '10,970 m' &&
      words.altFt(a) === '36,000 ft' &&
      words.speed(a) === '889 km/h' &&
      words.speedKt(a) === '480 kt' &&
      words.climb(a) === 'Descending 8 m/s' &&
      words.time(5400) === '1 h 30 min' &&
      words.head(359.7) === 'north (0°)' &&
      /7700/.test(words.alarm('7700')) &&
      words.alarm('1000') === '',
    [words.alt(a), words.speed(a), words.head(359.7)],
  );
}

/* ---------------- the reader ---------------- */
{
  const c = cleanAddress,
    ok = [
      ['flights.example.com', 'https://flights.example.com'],
      ['https://pi.tail1234.ts.net/', 'https://pi.tail1234.ts.net'],
      ['https://x.supabase.co/functions/v1/flights/', 'https://x.supabase.co/functions/v1/flights'],
      ['localhost:8788', 'http://localhost:8788'],
      ['http://127.0.0.1:8788', 'http://127.0.0.1:8788'],
      ['https://x.example.com/?a=1#b', 'https://x.example.com'],
    ],
    no = [
      '',
      ' ',
      'http://pi.example.com',
      'javascript:alert(1)',
      'https://u:p@x.com',
      'flights',
      'two words',
      'data:text/html,x',
    ];
  out(
    'relay addresses are tidied; ones that cannot work from an https page are refused',
    ok.every(([a, b]) => c(a) === b) && no.every((x) => c(x) === ''),
    [ok.filter(([a, b]) => c(a) !== b), no.filter((x) => c(x) !== '')],
  );
}
{
  const hits = [];
  let view = { lat: 1, lon: 103, r: 100 },
    mode = 'ok',
    rows = 0,
    hidden = false;
  const get = async (u) => {
    hits.push({ u, t: clock });
    if (mode === 'down') throw new TypeError('x');
    if (mode === 'feeds') return reply({ v: 1, error: 'no feed is answering', wait: 40 }, 503);
    if (mode === 'other') return reply('<html>hi');
    return reply({
      v: 1,
      src: [
        { name: 'adsb.fi', url: 'https://adsb.fi' },
        { name: 'x', url: 'javascript:1' },
      ],
      ac: [row({})],
    });
  };
  const F = createFeed({
    view: () => view,
    onRows: () => {
      rows++;
    },
    get,
    now: () => clock,
    hidden: () => hidden,
  });
  F.start('https://relay.example');
  await pass(20000);
  const n = hits.length,
    q = hits[0].u;
  out(
    'it asks every 6 s for what is in view',
    n === 4 &&
      q === 'https://relay.example?lat=1.00&lon=103.00&r=100' &&
      rows === 4 &&
      F.Q.state === 'live' &&
      F.Q.src.length === 1,
    [n, q],
  );
  hidden = true;
  await pass(60000);
  const quiet = hits.length;
  hidden = false;
  F.wake();
  await pass(10);
  out('hidden, it asks nothing; back in view, at once', quiet - n <= 0 && hits.length === quiet + 1, [
    n,
    quiet,
    hits.length,
  ]);
  view = { lat: 1, lon: 104, r: 100 };
  await pass(2000);
  const b = hits.length;
  F.moved();
  F.moved();
  await pass(300);
  out(
    'after a big move it asks at once, and only once',
    hits.length === b + 1 && /lon=104/.test(hits[b].u),
    hits.length - b,
  );
  view = null;
  await pass(8000);
  const far = F.Q.state,
    h = hits.length;
  await pass(20000);
  out('zoomed out to the globe it stops asking and says so', far === 'far' && hits.length === h, far);
  view = { lat: 1, lon: 103, r: 100 };
  mode = 'down';
  await pass(2000);
  const s = F.Q.state,
    e = F.Q.error,
    i0 = hits.length;
  await pass(120000);
  const many = hits.length - i0;
  mode = 'ok';
  await pass(61000);
  out(
    'when the relay is gone it waits longer each time and recovers by itself',
    s === 'trouble' && e === 'offline' && many < 9 && F.Q.state === 'live',
    { tries: many, now: F.Q.state },
  );
  mode = 'feeds';
  await pass(7000);
  const w = hits.length;
  await pass(30000);
  out(
    'when the feeds rest it waits as long as the relay says',
    F.Q.error === 'feeds' && hits.length === w,
    F.Q.error,
  );
  F.stop();
  mode = 'ok';
  const z = hits.length;
  await pass(100000);
  out('switched off, it asks nothing', hits.length === z && F.Q.state === 'off');
  const P = async (g) =>
    createFeed({ view: () => view, onRows() {}, get: g, now: () => clock, hidden: () => false }).probe(
      'https://r.example',
    );
  const a = await P(async () => reply({ v: 1, relay: 'World 3D live flights' })),
    b2 = await P(async () => reply('<html>')),
    c = await P(async () => {
      throw new TypeError();
    }),
    d = await P(async () => reply({ v: 1, error: 'x' }, 403));
  out(
    'testing an address tells a relay from something else, from nothing, and from a refusal',
    a.ok &&
      !b2.ok &&
      /not the flights relay/.test(b2.why) &&
      !c.ok &&
      /Nothing answered/.test(c.why) &&
      !d.ok &&
      /ORIGINS/.test(d.why),
    [b2.why, d.why],
  );
}

/* ---------------- the cockpit display's number wheels ---------------- */
{
  const { wheels } = await import('../src/flights/pfd.js');
  const read = (v, step, n) => {
    const w = wheels(v, step, n),
      per = (step < 10 ? 10 : 100) / step;
    return w.slice(0, -1).reduce((s, d) => s * 10 + d[0], 0) * (step * per) + w[w.length - 1][0] * step;
  };
  let bad = 0;
  for (let v = 0; v < 999; v += 0.37) if (read(v, 1, 3) !== Math.floor(v)) bad++;
  for (let v = 0; v < 45000; v += 13.7) if (read(v, 20, 4) !== Math.floor(v / 20) * 20) bad++;
  out(
    'the number wheels show the right speed at every knot and the right height at every 20 ft',
    bad === 0,
    bad,
  );
  const near = (a, b) => Math.abs(a - b) < 1e-6,
    w = wheels(299.5, 1, 3),
    q = wheels(9990, 20, 4),
    z = wheels(294.5, 1, 3);
  out(
    'a wheel turns only while the one to its right goes past nine',
    near(w[2][2], 0.5) &&
      near(w[1][2], 0.5) &&
      near(w[0][2], 0.5) &&
      near(z[2][2], 0.5) &&
      !z[1][2] &&
      !z[0][2] &&
      near(q[0][2], 0.5) &&
      q[0][0] === 0 &&
      q[0][1] === 1,
    { w, q, z },
  );
}
