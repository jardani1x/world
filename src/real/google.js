/* Google's Photorealistic 3D Tiles: the key, the session and the credits. One request for the root starts a session, and only that
   one is billed; the session's own tiles are free for at least three hours. So a root is never asked for twice without need. */
export const ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json';
const SESSION_MS = 2.9 * 3600e3;

/** what to tell someone whose key did not work */
export function whyNot(status) {
  if (status === 400) return 'Google does not know this key. Check that all of it was copied.';
  if (status === 403)
    return 'Google refused this key. Check that the Map Tiles API is enabled, that billing is on, and that the key allows this website.';
  if (status === 429) return 'The daily limit for 3D scenes on this key is used up. Try again tomorrow.';
  if (status) return `Google’s 3D scenes are not answering right now (${status}).`;
  return 'Google’s 3D scenes could not be reached. Check the connection and try again.';
}

/** the session is named in the addresses of the first tiles */
export function sessionIn(tile) {
  const uri = tile && tile.content && (tile.content.uri || tile.content.url);
  const found = uri && new URL(uri, ROOT).searchParams.get('session');
  if (found) return found;
  for (const c of (tile && tile.children) || []) {
    const s = sessionIn(c);
    if (s) return s;
  }
  return null;
}
/** the credits of every tile on the screen, those of most tiles first */
export function creditLine(lines) {
  const n = new Map();
  for (const line of lines)
    for (const c of line.split(';').map((x) => x.trim()))
      if (c && c !== 'Google') n.set(c, (n.get(c) || 0) + 1);
  return ['Google', ...[...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map((x) => x[0])].join(
    '; ',
  );
}

/** a plugin for 3d-tiles-renderer; failed(status): the root did not come */
export function createFeed({ key, failed, now = () => performance.now(), get = (...a) => fetch(...a) }) {
  let session = null,
    since = 0,
    renewing = null;
  const F = {
    name: 'GOOGLE_FEED',
    roots: 0,
    rootURL: ROOT,
    init(tiles) {
      tiles.rootURL = ROOT;
    },
    preprocessURL(uri) {
      if (!/^https:\/\/tile\.googleapis\.com\//.test(uri)) return uri; // the key goes to Google and nowhere else
      const u = new URL(uri);
      u.searchParams.set('key', key);
      if (session && !u.pathname.endsWith('/root.json') && !u.searchParams.has('session'))
        u.searchParams.set('session', session);
      return u.toString();
    },
    async fetchData(uri, options) {
      if (new URL(uri).pathname === new URL(ROOT).pathname) return root(uri, options);
      const r = await get(uri, options);
      if (r.status < 400 || r.status > 499 || now() - since < SESSION_MS) return r;
      // the session has run out (a page left open for hours): one new root for everybody who is waiting
      await (renewing ||= root(F.preprocessURL(ROOT)).finally(() => (renewing = null)));
      const u = new URL(uri);
      u.searchParams.set('session', session);
      return get(u.toString(), options);
    },
  };
  async function root(uri, options) {
    F.roots++;
    let r;
    try {
      r = await get(uri, options);
    } catch (e) {
      failed(0);
      throw e;
    }
    if (!r.ok) {
      failed(r.status);
      return r;
    }
    const json = await r.json();
    session = sessionIn(json.root);
    since = now();
    return { ok: true, status: 200, json: async () => json };
  }
  return F;
}
