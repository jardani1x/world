#!/usr/bin/env node
/* Checks how the site talks to Google's 3D tiles (src/real/google.js), without a browser. The key is invented. */
import { createFeed, creditLine, sessionIn, whyNot, ROOT } from '../src/real/google.js';
const say = (n, ok, d = '') => console.log(JSON.stringify([`real: ${n}`, !!ok, d]));
const FILE = 'https://tile.googleapis.com/v1/3dtiles/datasets/CgA/files/x.glb';

say(
  'the session is found however deep it lies',
  sessionIn({ children: [{ children: [{ content: { uri: '/v1/a.json?session=S9' } }] }] }) === 'S9' &&
    sessionIn({}) === null,
);
say(
  'credits: Google first, then by how much of the picture is theirs, each once',
  creditLine(['Google;B', 'A;Google', 'B; C', 'B']) === 'Google; B; A; C',
  creditLine(['Google;B', 'A;Google', 'B; C', 'B']),
);
{
  let t = 0,
    n = 0,
    ran = false;
  const seen = [],
    get = async (u) => {
      seen.push(u);
      if (u.includes('root.json'))
        return {
          ok: true,
          status: 200,
          json: async () => ({ root: { content: { uri: `/a.json?session=S${++n}` } } }),
        };
      return ran && u.includes('session=S1') ? { ok: false, status: 400 } : { ok: true, status: 200 };
    },
    f = createFeed({ key: 'K', failed: () => {}, now: () => t, get });
  await f.fetchData(f.preprocessURL(ROOT));
  const u = f.preprocessURL(FILE);
  say(
    'tiles carry key and session; other addresses never see the key',
    /key=K/.test(u) &&
      /session=S1/.test(u) &&
      f.preprocessURL('https://cdn.example/x.wasm') === 'https://cdn.example/x.wasm',
    u,
  );
  ran = true;
  t = 60e3;
  const early = await f.fetchData(u);
  const rootsEarly = f.roots;
  t = 3 * 3600e3;
  const late = await Promise.all([1, 2, 3].map(() => f.fetchData(u)));
  say(
    'a refused tile never buys a new session early; after three hours one new session serves everybody waiting',
    !early.ok && rootsEarly === 1 && late.every((r) => r.ok) && f.roots === 2,
    [rootsEarly, f.roots],
  );
}
{
  const said = [];
  const f = createFeed({
    key: 'K',
    failed: (s) => said.push(s),
    get: async () => ({ ok: false, status: 429 }),
  });
  await f.fetchData(f.preprocessURL(ROOT));
  const g = createFeed({
    key: 'K',
    failed: (s) => said.push(s),
    get: async () => {
      throw new TypeError('no network');
    },
  });
  await g.fetchData(g.preprocessURL(ROOT)).catch(() => {});
  say(
    'every way to fail has words of its own',
    said.join() === '429,0' && new Set([400, 403, 429, 500, 0].map(whyNot)).size === 5,
    said,
  );
}
