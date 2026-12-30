/* Live news where you are, or wherever you tap.

   1. Name the place: OpenStreetMap Nominatim's reverse geocoder turns the point into a ladder of areas,
      from the neighbourhood up to the country ("Woodlands" → "Singapore"), plus the country code.
   2. Headlines for that country, at once: news/<cc>.json, published with the site by a GitHub Action every
      hour from Google News (tools/build_news.mjs). Same origin as the page, so no CORS, no API key and no
      per-network rate limit can stop it. Headlines that name the neighbourhood or city go on top.
   3. A live local search, as a bonus: the GDELT Project's DOC 2.0 API for stories mentioning the
      neighbourhood (or city), last 7 days, newest first. GDELT allows one request every 5 s per network and
      its 429 answer has no CORS header, so from busy mobile networks it often fails: then it is skipped for
      10 minutes and the headlines above still stand. Without a snapshot (site not yet deployed by the
      Action, or no feed for the country) GDELT is the only source, as before, widening area by area.

   Privacy: a tapped point is not personal. "Near me" is: it sends your position rounded to 2 decimals
   (about 1 km) to Nominatim to name the place, then that place name to GDELT, and the panel says so. */
import { $, norm, distM, createLimiter, nominatimLimiter, STALE } from './util.js';
import { NEWS } from './config.js';

/* ---------------- pure helpers (exported for tests) ---------------- */
const RANK = { local: 0, city: 1, region: 2, country: 3 };
const PICK = {
  // most specific first: a village inside a town is more local than the town
  local: ['suburb', 'quarter', 'village', 'hamlet', 'city_district', 'borough', 'town', 'municipality'],
  city: ['city', 'town', 'municipality', 'county'],
  region: ['state', 'province', 'region', 'state_district'],
};
const key = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKC')
    .trim();
const usable = (s) => s.length >= 3 && /[a-z]/i.test(s); // GDELT matches English (or translated-to-English) text
/** OSM admin names as people write them: "City of Birmingham" → "Birmingham" (Nominatim's own docs show this form) */
export const tidyName = (s) =>
  String(s || '')
    .replace(/^(city|town|municipality|borough|village) of\s+/i, '')
    .trim();
/** the broadest form, used only to pin a smaller place to its area: "New York City" → "New York", "Greater London" → "London".
    A shorter phrase matches strictly more text, so this only widens what the pin accepts. */
export const broadName = (s) => {
  const b = tidyName(s)
    .replace(/^greater\s+/i, '')
    .replace(/\s+city$/i, '')
    .trim();
  return usable(b) ? b : tidyName(s);
};

/** a planning or statistical area that headlines do not name, e.g. Singapore's "North Region" */
export const statistical = (name) => /\bregion\b/i.test(String(name || ''));

/** Nominatim address → [{kind, name}] from the most local to the country, without repeats */
export function placeTiers(address) {
  const a = address || {},
    out = [],
    seen = new Set();
  const first = (keys, not) => {
    for (const k of keys) {
      const v = tidyName(a[k]);
      if (v && usable(v) && !not.has(key(v))) return v;
    }
    return '';
  };
  const local = first(PICK.local, new Set());
  const city = first(PICK.city, new Set([key(local)]));
  const region = city ? '' : first(PICK.region, new Set([key(local)])); // a state/province only when there is no city
  for (const [kind, name] of [
    ['local', local],
    ['city', city],
    ['region', region],
    ['country', String(a.country || '').trim()],
  ]) {
    if (!name || !usable(name) || seen.has(key(name))) continue;
    seen.add(key(name));
    out.push({ kind, name });
  }
  return out;
}

/** which rung to start on: neighbourhood when zoomed in, city in between, country on the globe */
export function startTier(tiers, zoom) {
  const want = zoom >= 11 ? RANK.local : zoom >= 6 ? RANK.city : RANK.country;
  const i = tiers.findIndex((t) => RANK[t.kind] >= want);
  return i < 0 ? Math.max(0, tiers.length - 1) : i;
}

/** GDELT query for rung i. A neighbourhood, a region or a short city name also needs a wider area it
    belongs to, to cut namesakes ("Central" → "Central" "Hong Kong"; "Nice" → "Nice" "France"). A
    neighbourhood is pinned to its city, else its state, else its country, but never to a statistical
    region: news rarely names Singapore's "North Region", so "Woodlands" "North Region" would find nothing. */
export function gdeltQuery(tiers, i, english) {
  const t = tiers[i],
    phrase = (s) => `"${s.replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim()}"`;
  const parts = [phrase(t.name)];
  const parentKinds =
    t.kind === 'local'
      ? ['city', 'region', 'country']
      : t.kind === 'region' || (t.kind === 'city' && t.name.length < 5)
        ? ['country']
        : [];
  const parent = tiers
    .slice(i + 1)
    .find((x) => parentKinds.includes(x.kind) && !(x.kind === 'region' && statistical(x.name)));
  if (parent) parts.push(phrase(broadName(parent.name)));
  if (english) parts.push('sourcelang:english');
  return parts.join(' ');
}

/** GDELT seendate "20261210T013000Z" → Date */
export function parseSeen(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(s || ''));
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}
export function ago(d, now = Date.now()) {
  if (!d) return '';
  const min = Math.floor((now - d.getTime()) / 60000); // whole units elapsed, as clocks count
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const dd = Math.floor(h / 24);
  return `${dd} day${dd === 1 ? '' : 's'} ago`;
}

/** GDELT answers JSON, or plain text for errors and rate limits; an empty search can be "{}" */
export function parseGdelt(text) {
  const t = String(text || '').trim();
  if (!t) return { articles: [] };
  if (t[0] !== '{')
    return /limit requests|too many/i.test(t) ? { rateLimited: true } : { error: t.slice(0, 160) };
  for (const s of [t, t.replace(/[\u0000-\u001f]+/g, ' ')]) {
    // its JSON occasionally carries raw control characters
    try {
      const j = JSON.parse(s);
      return { articles: Array.isArray(j.articles) ? j.articles : [] };
    } catch (e) {
      /* next */
    }
  }
  return { error: 'The news service sent an answer that could not be read.' };
}

const safeUrl = (u, httpsOnly) => {
  try {
    const x = new URL(String(u));
    return x.protocol === 'https:' || (!httpsOnly && x.protocol === 'http:') ? x.href : '';
  } catch (e) {
    return '';
  }
};
const decode = (s) =>
  new DOMParser().parseFromString(String(s || ''), 'text/html').documentElement.textContent || ''; // inert: nothing runs or loads
/** fetch that gives up after ms; a timeout rejects with name 'TimeoutError', the caller's abort with 'AbortError' */
export async function fetchWithTimeout(url, { signal, ms, headers } = {}) {
  const c = new AbortController();
  let timedOut = false;
  const t = setTimeout(() => {
    timedOut = true;
    c.abort();
  }, ms);
  const onAbort = () => c.abort();
  if (signal) {
    if (signal.aborted) c.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { signal: c.signal, headers });
  } catch (e) {
    if (timedOut) {
      const err = new Error('timeout');
      err.name = 'TimeoutError';
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(t);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}
const remember = (map, k, v, max = 100) => {
  map.delete(k);
  map.set(k, v);
  if (map.size > max) map.delete(map.keys().next().value);
};
const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
};

/** keep http(s) links with a title, newest first, and drop repeats (the same link, or the same headline
    syndicated elsewhere: the newest copy is the one kept). `seen` carries over between sections. */
export function cleanArticles(list, seen = new Set()) {
  const all = [];
  for (const a of list || []) {
    const url = safeUrl(a && a.url),
      title = decode(a && a.title)
        .replace(/\s+/g, ' ')
        .trim();
    if (url && title)
      all.push({
        url,
        title,
        domain: String(a.domain || hostOf(url)),
        country: String(a.sourcecountry || ''),
        when: parseSeen(a.seendate),
        image: safeUrl(a.socialimage, true),
      });
  }
  all.sort((x, y) => (y.when ? y.when.getTime() : 0) - (x.when ? x.when.getTime() : 0));
  const out = [];
  for (const a of all) {
    const tk = norm(a.title); // empty for titles with no Latin letters: those are matched by link only
    if (seen.has(a.url) || (tk && seen.has('t:' + tk))) continue;
    seen.add(a.url);
    if (tk) seen.add('t:' + tk);
    out.push(a);
  }
  return out;
}

/** a news/<cc>.json snapshot → the panel's article shape (http(s) links only, newest first) */
export function snapshotArticles(snap, seen) {
  const items = snap && Array.isArray(snap.items) ? snap.items : [];
  // ISO "2026-12-10T09:36:25.000Z" → GDELT's "20261210T093625Z", so one cleaner handles both sources
  const stamp = (iso) => (typeof iso === 'string' ? iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') : '');
  return cleanArticles(
    items.map((x) => ({
      url: x && x.u,
      title: x && x.t,
      domain: x && x.s,
      sourcecountry: '',
      seendate: stamp(x && x.p),
      socialimage: '',
    })),
    seen,
  );
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** headlines that name any of these places, as whole words ("Woodlands" matches "Woodlands Checkpoint", not "Woodlandsville") */
export function mentioning(articles, names) {
  const res = names
    .filter(Boolean)
    .map((n) => new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(n)}(?=$|[^\\p{L}\\p{N}])`, 'iu'));
  return res.length ? articles.filter((a) => res.some((r) => r.test(a.title))) : [];
}
const fmtAge = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? ago(d) : 'at an unknown time';
};

/* ---------------- the panel ---------------- */
export function createNews({ map, loc, store, onOpen = () => {} }) {
  const panel = $('#news'),
    btn = $('#btnNews'),
    list = $('#newsList'),
    statusEl = $('#newsStatus'),
    whereEl = $('#newsWhere');
  const chips = $('#newsTiers'),
    english = $('#newsEnglish'),
    privacy = $('#newsPrivacy'),
    liveNote = $('#newsLive');
  const gdelt = createLimiter(NEWS.gapMs);
  const placeCache = new Map(),
    storyCache = new Map(),
    snapCache = new Map();
  const N = {
    open: false,
    mode: null,
    ll: null,
    zoom: 0,
    tiers: [],
    cc: '',
    snap: null,
    pick: null,
    sections: [],
    seq: 0,
    ctrl: null,
    loadedAt: 0,
    waitingNear: false,
    gdeltDownUntil: 0,
  };
  english.checked = store.get().newsEnglish !== false;

  const pinEl = document.createElement('div');
  pinEl.className = 'news-pin';
  pinEl.setAttribute('aria-hidden', 'true');
  pinEl.innerHTML =
    '<svg viewBox="0 0 28 36" width="28" height="36"><path d="M14 35s11-11.2 11-20A11 11 0 0 0 3 15c0 8.8 11 20 11 20z" fill="#FF9F0A" stroke="#fff" stroke-width="2"/><rect x="8.5" y="9" width="11" height="10" rx="1.5" fill="#fff"/><path d="M10.5 12h7M10.5 14.5h7M10.5 17h4.5" stroke="#FF9F0A" stroke-width="1.4" stroke-linecap="round"/></svg>';
  const pin = new maplibregl.Marker({ element: pinEl, anchor: 'bottom' });

  function status(text, kind) {
    statusEl.textContent = text || '';
    statusEl.className = kind || '';
  }
  function retryButton() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'linkbtn';
    b.textContent = 'Try again';
    b.addEventListener('click', () => {
      N.gdeltDownUntil = 0;
      run({ fresh: true });
    });
    statusEl.append(' ', b);
  }
  function setLive(text) {
    liveNote.textContent = text || '';
    liveNote.hidden = !text;
  }

  function setOpen(open) {
    N.open = open;
    panel.hidden = !open;
    btn.setAttribute('aria-pressed', String(open));
    document.body.classList.toggle('news-open', open);
    if (open) {
      hint.done();
      onOpen();
      return;
    }
    N.seq++;
    if (N.ctrl) N.ctrl.abort(); // drop anything in flight
    N.mode = null;
    N.waitingNear = false;
    pin.remove();
  }

  /* ---- 1. name the place ---- */
  async function reverse(ll, mode, isStale, signal) {
    const dp = mode === 'near' ? NEWS.nearRoundDp : 3;
    const lat = +ll[1].toFixed(dp),
      lon = +ll[0].toFixed(dp),
      k = `${lat},${lon}`;
    if (placeCache.has(k)) return placeCache.get(k);
    const data = await nominatimLimiter.run(async () => {
      const res = await fetchWithTimeout(
        `${NEWS.reverse}?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1&accept-language=en`,
        { signal, ms: NEWS.timeoutMs, headers: { Accept: 'application/json' } },
      );
      if (!res.ok) throw new Error(`The place lookup (OpenStreetMap) answered HTTP ${res.status}.`);
      return res.json();
    }, isStale);
    const ok = data && !data.error && data.address;
    const place = {
      tiers: ok ? placeTiers(data.address) : [],
      cc:
        ok && /^[a-z]{2}$/i.test(data.address.country_code || '')
          ? data.address.country_code.toLowerCase()
          : '',
    };
    remember(placeCache, k, place);
    return place;
  }

  /* ---- 2. the country's headlines, published with the site ---- */
  let indexHit = null; // news/index.json: which countries have headlines, so missing ones are not even requested
  async function snapshotIndex({ fresh, signal }) {
    if (indexHit && !fresh && Date.now() - indexHit.t < NEWS.snapshotCacheMs) return indexHit.countries;
    let countries = null;
    try {
      const res = await fetchWithTimeout(new URL(`${NEWS.snapshots}/index.json`, location.href).href, {
        signal,
        ms: 10000,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const j = await res.json();
        if (j && j.countries && typeof j.countries === 'object') countries = j.countries;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
    }
    indexHit = { t: Date.now(), countries };
    return countries;
  }
  async function snapshot(cc, { fresh, signal }) {
    if (!cc) return null;
    const listed = await snapshotIndex({ fresh, signal });
    if (!listed || !listed[cc]) return null;
    const hit = snapCache.get(cc);
    if (hit && !fresh && Date.now() - hit.t < NEWS.snapshotCacheMs) return hit.snap;
    let snap = null;
    try {
      const res = await fetchWithTimeout(new URL(`${NEWS.snapshots}/${cc}.json`, location.href).href, {
        signal,
        ms: 10000,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const j = await res.json();
        if (j && Array.isArray(j.items) && j.items.length) snap = j;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
    } // missing or unreachable: the live search is the fallback
    remember(snapCache, cc, { t: Date.now(), snap });
    return snap;
  }

  /* ---- 3. live search: GDELT (cached, rate-limited, retried once only when it is the only source) ---- */
  async function stories(query, { fresh, isStale, signal, attempts }) {
    const hit = storyCache.get(query);
    if (hit && !fresh && Date.now() - hit.t < NEWS.cacheMs) return hit.articles;
    const url = `${NEWS.api}?query=${encodeURIComponent(query)}&mode=ArtList&format=json&sort=DateDesc&timespan=${NEWS.timespan}&maxrecords=${NEWS.maxRecords}`;
    let last = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (gdelt.wait() > 800)
        setLive('Live search: waiting for GDELT (it takes one request every 5 seconds)…');
      let r;
      try {
        r = await gdelt.run(async () => {
          const res = await fetchWithTimeout(url, {
            signal,
            ms: NEWS.timeoutMs,
            headers: { Accept: 'application/json' },
          });
          if (res.status === 429) return { rateLimited: true };
          const text = await res.text();
          return res.ok ? parseGdelt(text) : { error: `GDELT answered HTTP ${res.status}.` };
        }, isStale);
      } catch (e) {
        if ((e && e.message === STALE) || (e && e.name === 'AbortError')) throw e;
        r = { busy: true }; // no answer, a timeout, or its 429 (which carries no CORS header, so the browser only sees a failure)
      }
      if (r.articles) {
        remember(storyCache, query, { t: Date.now(), articles: r.articles });
        return r.articles;
      }
      if (r.error) throw new Error(r.error);
      last = r;
    }
    const e = new Error(
      last && last.rateLimited
        ? 'GDELT is limiting requests from your network right now.'
        : 'GDELT did not answer (it often refuses busy mobile networks).',
    );
    e.gdeltDown = true;
    throw e;
  }
  const gdeltUp = () => Date.now() >= N.gdeltDownUntil;

  /* ---- the whole lookup for the current point ---- */
  async function run({ fresh = false } = {}) {
    if (!N.open || !N.ll) return;
    const seq = ++N.seq;
    if (N.ctrl) N.ctrl.abort();
    const ctrl = (N.ctrl = new AbortController()),
      isStale = () => seq !== N.seq;
    const near = N.mode === 'near';
    privacy.hidden = !near;
    setLive('');
    N.cc = '';
    N.snap = null;
    whereEl.textContent = near ? 'Near you' : 'Here';
    status('Finding the place…');
    if (!N.sections.length) list.textContent = '';
    try {
      const place = await reverse(N.ll, N.mode, isStale, ctrl.signal);
      if (isStale()) return;
      N.tiers = place.tiers;
      N.cc = place.cc;
      if (!N.tiers.length) {
        N.sections = [];
        N.snap = null;
        renderChips();
        list.textContent = '';
        status('There is no named place here (open sea?). Tap on land, or zoom in a little.', 'warn');
        return;
      }
      status('Loading headlines…');
      const snap = (N.snap = await snapshot(N.cc, { fresh, signal: ctrl.signal }));
      if (isStale()) return;
      const sIdx = snapIndex();
      let i = N.pick != null && N.pick < N.tiers.length ? N.pick : startTier(N.tiers, N.zoom);
      if (snap && N.pick == null && i === sIdx && sIdx > 0 && N.zoom >= 6) i = 0; // zoomed in on a city-state: still look for the neighbourhood
      // the place line skips statistical regions ("North Region") when there is a country to name instead
      const hasCountry = N.tiers.some((t) => t.kind === 'country');
      whereEl.textContent = `${near ? 'Near you · ' : ''}${N.tiers
        .slice(Math.min(i, sIdx < 0 ? i : sIdx))
        .filter((t) => !(hasCountry && t.kind === 'region' && statistical(t.name)))
        .map((t) => t.name)
        .join(', ')}`;

      const seen = new Set(),
        sections = [];
      const top = snap ? snapshotArticles(snap, new Set()) : [];
      // headlines naming the area: only when the tap is about somewhere smaller than the country (not a globe tap),
      // and only for names headlines use (neighbourhood, city), not statistical regions
      const localNames = N.tiers
        .filter(
          (t, j) =>
            j !== sIdx && (t.kind === 'local' || t.kind === 'city') && (N.pick == null || j === N.pick),
        )
        .map((t) => t.name);
      const named = snap && i !== sIdx ? mentioning(top, localNames) : [];
      const showTop = snap && (N.pick == null || N.pick === sIdx);
      const pushSnapshot = () => {
        if (named.length)
          sections.push({
            kind: 'named',
            title: `In the headlines: ${localNames.join(', ')}`,
            articles: named.filter((a) => !seen.has(a.url) && seen.add(a.url)),
            note: `Google News · ${snap.name}`,
          });
        if (showTop) {
          const rest = top.filter((a) => !seen.has(a.url) && seen.add(a.url));
          sections.push({
            kind: 'top',
            tier: sIdx,
            title: `Top stories · ${snap.name}`,
            articles: rest,
            note: `Google News · updated ${fmtAge(snap.updated)}${snap.stale ? ' (the latest fetch failed; showing the last good one)' : ''}`,
          });
        }
      };
      if (snap) {
        pushSnapshot();
        N.sections = sections.slice();
        renderChips();
        renderList();
      }

      // live search: the picked or starting rung, unless the snapshot already is that rung
      const wantLive = !(snap && i === sIdx);
      let liveCount = 0,
        liveFailed = null;
      if (wantLive && (gdeltUp() || !snap)) {
        const liveSections = [];
        let j = i;
        for (;;) {
          renderChips(j);
          status(
            snap
              ? `${countAll(sections)} headlines · searching live for ${N.tiers[j].name}…`
              : `Loading news for ${N.tiers[j].name}…`,
          );
          const query = gdeltQuery(N.tiers, j, english.checked);
          let raw;
          try {
            raw = await stories(query, { fresh, isStale, signal: ctrl.signal, attempts: snap ? 1 : 2 });
          } catch (e) {
            if (isStale() || (e && (e.message === STALE || e.name === 'AbortError'))) return;
            if (!e.gdeltDown && !snap) throw e;
            liveFailed = e;
            N.gdeltDownUntil = Date.now() + NEWS.gdeltPauseMs;
            break;
          }
          if (isStale()) return;
          const arts = cleanArticles(raw, seen);
          liveSections.push({
            kind: 'live',
            tier: j,
            title: `${N.tiers[j].name} · live search`,
            articles: arts,
            note: 'GDELT · last 7 days',
          });
          liveCount += arts.length;
          N.sections = [...liveSections, ...sections];
          renderList();
          // only widen when the live search is the sole source; the headlines already cover the country
          if (snap || N.pick != null || liveCount >= NEWS.minStories || j >= N.tiers.length - 1) break;
          j++;
        }
        N.sections = [...liveSections, ...sections];
      } else if (wantLive)
        liveFailed = { message: 'GDELT did not answer a few minutes ago, so the live search is paused.' };

      if (!N.sections.length && liveFailed && !snap) throw liveFailed;
      renderChips();
      renderList();
      N.loadedAt = Date.now();
      const t = new Date(N.loadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const total = countAll(N.sections);
      status(
        total
          ? `${total} ${total === 1 ? 'story' : 'stories'} · newest first · checked ${t}`
          : `No stories found for ${N.tiers[i].name}. Checked ${t}.`,
      );
      if (liveFailed && snap)
        setLive(
          `Live local search: ${liveFailed.message} Showing the latest headlines for ${snap.name}${named.length ? ', and the ones that name this area' : ''}. It will try again in 10 minutes, or tap ↻.`,
        );
    } catch (e) {
      if (isStale() || (e && (e.message === STALE || e.name === 'AbortError'))) return;
      const msg =
        e && e.name === 'TimeoutError'
          ? 'The place lookup (OpenStreetMap) did not answer in time.'
          : e && e.message
            ? e.message
            : 'Something went wrong while loading news.';
      status(
        msg + (N.cc && !N.snap ? ' No headlines are published for this country yet either.' : ''),
        'err',
      );
      retryButton();
    }
  }
  const countAll = (secs) => secs.reduce((n, s) => n + s.articles.length, 0);
  /** which rung the country headlines stand for: the country, or a city-state's city ("Singapore") */
  function snapIndex() {
    if (!N.snap) return -1;
    const byKind = N.tiers.findIndex((t) => t.kind === 'country');
    if (byKind >= 0) return byKind;
    const k = key(N.snap.name);
    return N.tiers.findIndex((t) => key(t.name) === k);
  }

  function renderChips(active = -1) {
    chips.textContent = '';
    const sIdx = snapIndex();
    N.tiers.forEach((t, i) => {
      if (t.kind === 'region' && statistical(t.name)) return; // "North Region": no chip, headlines do not use it
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = t.name;
      const shown = N.sections.some((s) => s.tier === i) || i === active;
      b.setAttribute('aria-pressed', String(N.pick != null ? N.pick === i : shown));
      b.title = i === sIdx ? `Top stories for ${t.name} only` : `Live search for ${t.name} only`;
      b.addEventListener('click', () => {
        N.pick = i;
        N.sections = [];
        if (i !== sIdx) N.gdeltDownUntil = 0;
        run();
      });
      chips.appendChild(b);
    });
  }

  function renderList() {
    list.textContent = '';
    const now = Date.now();
    for (const s of N.sections) {
      const h = document.createElement('h3');
      h.textContent = s.title;
      const n = document.createElement('small');
      n.textContent = s.articles.length ? ` · ${s.articles.length}` : ' · none';
      h.appendChild(n);
      list.appendChild(h);
      if (s.note) {
        const p = document.createElement('p');
        p.className = 'src';
        p.textContent = s.note;
        list.appendChild(p);
      }
      const ul = document.createElement('ul');
      for (const a of s.articles) {
        const li = document.createElement('li'),
          link = document.createElement('a');
        link.href = a.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        if (a.image) {
          const img = document.createElement('img');
          img.src = a.image;
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => img.remove());
          link.appendChild(img);
        }
        const tx = document.createElement('span');
        tx.className = 'tx';
        const ti = document.createElement('span');
        ti.className = 'ti';
        ti.textContent = a.title;
        const me = document.createElement('span');
        me.className = 'meta'; // source · its country · how long ago
        me.textContent = [a.domain, a.country].filter(Boolean).join(' · ');
        if (a.when) {
          const ag = document.createElement('time');
          ag.dateTime = a.when.toISOString();
          ag.textContent = ago(a.when, now);
          ag.title = a.when.toLocaleString();
          me.append(' · ', ag);
        }
        tx.append(ti, me);
        link.appendChild(tx);
        li.appendChild(link);
        ul.appendChild(li);
      }
      list.appendChild(ul);
    }
  }

  /* ---- a one-time hint, so the tap-for-news gesture is discoverable ---- */
  const hint = (() => {
    const el = $('#newsHint');
    let t = 0;
    const done = () => {
      if (!el.hidden) el.hidden = true;
      clearTimeout(t);
      store.set({ newsHintSeen: true });
    };
    return {
      done,
      show() {
        if (store.get().newsHintSeen) return;
        setTimeout(() => {
          if (store.get().newsHintSeen || N.open) return;
          el.hidden = false;
          t = setTimeout(done, 9000);
        }, 1500);
      },
    };
  })();
  $('#newsHint').addEventListener('click', () => {
    hint.done();
    btn.click();
  });

  /* ---- entry points ---- */
  function showAt(ll, mode, zoom) {
    if (!N.open) setOpen(true);
    Object.assign(N, { mode, ll, zoom, pick: null, sections: [] });
    if (mode === 'point') pin.setLngLat(ll).addTo(map);
    else pin.remove();
    run();
  }
  function nearMe() {
    if (!N.open) setOpen(true);
    const fix = loc.getFix();
    if (fix) {
      N.waitingNear = false;
      showAt(fix.ll, 'near', 14);
      return;
    }
    Object.assign(N, { mode: 'near', ll: null, tiers: [], sections: [], waitingNear: true });
    pin.remove();
    chips.textContent = '';
    list.textContent = '';
    privacy.hidden = false;
    setLive('');
    whereEl.textContent = 'Near you';
    status('Finding your location…');
    loc.ensureOn();
  }
  loc.onFix((fix) => {
    if (!fix || !N.open || N.mode !== 'near') return; // null: location was switched off
    if (N.waitingNear) {
      N.waitingNear = false;
      showAt(fix.ll, 'near', 14);
      return;
    }
    // moved a fair way: re-check, but not more often than every couple of minutes
    if (N.ll && distM(N.ll, fix.ll) > NEWS.nearMoveM && Date.now() - N.loadedAt > NEWS.nearEveryMs) {
      N.ll = fix.ll;
      N.pick = null;
      run();
    }
  });

  /* tap the map: news there. Waits a moment so a double-click zoom is not also a news lookup; a tap that only
     closes the search suggestions, or lands on the sky or on space around the globe, does nothing. */
  let clickT = 0,
    dismissing = false;
  document.addEventListener(
    'pointerdown',
    (e) => {
      dismissing = !$('#results').hidden && !e.target.closest('.search');
    },
    true,
  );
  map.on('click', (e) => {
    if (e.defaultPrevented) {
      dismissing = false;
      return;
    } // the tap was on an aircraft (flights/index.js)
    if (dismissing) {
      dismissing = false;
      return;
    }
    const tr = map.transform;
    if (typeof tr.isPointOnMapSurface === 'function' && !tr.isPointOnMapSurface(e.point)) return;
    const ll = e.lngLat.wrap().toArray(),
      zoom = map.getZoom();
    clearTimeout(clickT);
    clickT = setTimeout(() => showAt(ll, 'point', zoom), NEWS.clickMs);
  });
  map.on('dblclick', () => clearTimeout(clickT));
  map.on('zoomstart', (e) => {
    if (e && e.originalEvent) clearTimeout(clickT);
  });

  btn.addEventListener('click', () => {
    if (N.open) return setOpen(false);
    if (loc.getFix()) return nearMe();
    setOpen(true);
    Object.assign(N, { mode: null, ll: null, tiers: [], sections: [] });
    chips.textContent = '';
    list.textContent = '';
    privacy.hidden = true;
    whereEl.textContent = '';
    setLive('');
    status('Tap anywhere on the map for news from there, or use Near me.');
  });
  $('#newsClose').addEventListener('click', () => setOpen(false));
  $('#newsNear').addEventListener('click', nearMe);
  $('#newsRefresh').addEventListener('click', () => {
    N.gdeltDownUntil = 0;
    run({ fresh: true });
  });
  english.addEventListener('change', () => {
    store.set({ newsEnglish: english.checked });
    N.sections = [];
    run();
  });

  // live: re-check every 10 minutes while the panel is open and the page is visible; keep "x min ago" current
  function tick() {
    if (!N.open || document.visibilityState !== 'visible') return;
    if (N.loadedAt && Date.now() - N.loadedAt > NEWS.refreshMs) run({ fresh: true });
    else for (const t of list.querySelectorAll('time')) t.textContent = ago(new Date(t.dateTime));
  }
  setInterval(tick, 60e3);
  hint.show();

  return {
    toggle: () => btn.click(),
    showAt,
    nearMe,
    close: () => setOpen(false),
    N,
    limiter: gdelt,
    run,
    tick,
  };
}
