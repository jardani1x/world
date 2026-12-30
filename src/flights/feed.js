/* Asks the relay (relay/flights.mjs) for the aircraft in view: every 6 s close in, every 14 s for a wide area, and not at all
   while the page is hidden. When the relay or the feeds have trouble it waits longer each time. */
/** a relay address as typed → a clean one, or '' when it cannot work from this page */
export function cleanAddress(s, secure = true) {
  let t = String(s || '').trim();
  if (!t || /\s/.test(t)) return '';
  if (!/^[a-z]+:\/\//i.test(t))
    t = (/^(localhost|127\.0\.0\.1)([:/]|$)/.test(t) ? 'http://' : 'https://') + t;
  let u;
  try {
    u = new URL(t);
  } catch (e) {
    return '';
  }
  const home = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && (home || !secure))))
    return '';
  if (!home && !u.hostname.includes('.')) return '';
  return u.origin + u.pathname.replace(/\/+$/, '');
}
export function createFeed({
  view,
  onRows,
  onState = () => {},
  get = (u, o) => fetch(u, o),
  now = () => Date.now(),
  hidden = () => document.hidden,
}) {
  const Q = {
    relay: '',
    on: false,
    state: 'off',
    src: [],
    at: 0,
    part: false,
    old: 0,
    tries: 0,
    wait: 0,
    error: '',
    asked: 0,
  };
  let timer = 0,
    ctrl = null,
    lastAsk = 0,
    lastView = null,
    turn = 0;
  const url = (v) =>
      `${Q.relay}?lat=${v.lat.toFixed(2)}&lon=${v.lon.toFixed(2)}&r=${Math.round(v.r)}` /* to about 1 km: enough for circles this wide */,
    set = (state, more) => {
      Object.assign(Q, { state }, more);
      onState(Q);
    };
  /** is there a relay at this address? */
  async function probe(address) {
    let r;
    try {
      r = await get(address, {
        cache: 'no-store',
        signal: AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined,
      });
    } catch (e) {
      return {
        ok: false,
        why: 'Nothing answered there. Check the address, that the relay is running, and that its ORIGINS list includes this site.',
      };
    }
    let j = null;
    try {
      j = await r.json();
    } catch (e) {
      /* not ours */
    }
    if (r.status === 403)
      return { ok: false, why: 'The relay refused this site. Add this site to its ORIGINS list.' };
    return j && j.v === 1 && j.relay
      ? { ok: true }
      : { ok: false, why: 'Something answered, but it is not the flights relay.' };
  }
  async function ask() {
    clearTimeout(timer);
    if (!Q.on || !Q.relay) return;
    if (hidden()) return;
    const v = view();
    if (!v) {
      set('far');
      timer = setTimeout(ask, 1500);
      return;
    }
    const me = ++turn;
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    const stop = setTimeout(() => ctrl.abort(), 15000);
    lastAsk = now();
    lastView = v;
    Q.asked++;
    if (Q.state !== 'live') set('asking');
    try {
      const r = await get(url(v), { cache: 'no-store', signal: ctrl.signal }),
        j = await r.json().catch(() => null);
      if (me !== turn) return;
      if (!j || j.v !== 1)
        throw Object.assign(new Error('relay'), { code: r.status === 403 ? 'refused' : 'relay' });
      if (!Array.isArray(j.ac))
        throw Object.assign(new Error('feeds'), {
          code: r.status === 403 ? 'refused' : 'feeds',
          wait: j.wait,
        });
      onRows(j.ac, now());
      Q.tries = 0;
      set('live', {
        at: now(),
        src: (j.src || [])
          .filter((s) => s && /^https:\/\//.test(s.url))
          .map((s) => ({ name: String(s.name), url: String(s.url) })),
        part: !!j.part,
        old: j.old || 0,
        error: '',
      });
      timer = setTimeout(ask, v.r > 390 ? 14000 : 6000);
    } catch (e) {
      if (me !== turn || !Q.on) return;
      Q.tries++;
      const w = Math.max((e.wait || 0) * 1000, Math.min(60000, 5000 * 1.7 ** (Q.tries - 1)));
      set('trouble', { error: e.code || 'offline', wait: now() + w });
      timer = setTimeout(ask, w);
    } finally {
      clearTimeout(stop);
    }
  }
  /** the map moved: ask at once when most of the new view was not covered, but not more than every 1.5 s */
  function moved() {
    if (!Q.on || !Q.relay || Q.state === 'trouble') return;
    const v = view();
    if (!v) {
      if (Q.state !== 'far') ask();
      return;
    }
    const l = lastView,
      far =
        !l ||
        Math.hypot((v.lat - l.lat) * 111, (v.lon - l.lon) * 111 * Math.cos((v.lat * Math.PI) / 180)) >
          l.r * 0.35 ||
        v.r > l.r * 1.4;
    if (!far) return;
    clearTimeout(timer);
    timer = setTimeout(ask, Math.max(250, 1500 - (now() - lastAsk)));
  }
  return {
    Q,
    ask,
    moved,
    probe,
    start(relay) {
      Q.relay = relay;
      Q.on = true;
      Q.tries = 0;
      ask();
    },
    stop() {
      Q.on = false;
      turn++;
      clearTimeout(timer);
      if (ctrl) ctrl.abort();
      lastView = null;
      set('off');
    },
    wake() {
      if (Q.on && !hidden()) ask();
    },
  };
}
