/* Live news where you are, or wherever you tap.

   1. Name the place: OpenStreetMap Nominatim's reverse geocoder turns the point into a ladder of areas,
      from the neighbourhood up to the country ("Sembawang" → "Singapore"; "Shinjuku" → "Tokyo" → "Japan").
   2. Pick a rung to suit the zoom: a tap on the globe gets the country's news, a tap on a street gets the
      neighbourhood's. Too few stories (under NEWS.minStories)? Widen one rung at a time.
   3. Ask the GDELT Project's DOC 2.0 API for the newest stories that mention the place (last 7 days,
      newest first). Its index is updated every 15 minutes; the panel re-checks every 10 minutes while open.

   GDELT allows one request every 5 seconds per visitor and sometimes answers "too many requests" even so:
   requests go through a limiter (only the latest waiting request is sent), get one retry, and answers are
   cached for 5 minutes. Nominatim allows one request a second, shared with search.

   Privacy: a tapped point is not personal. "Near me" is: it sends your position rounded to 2 decimals
   (about 1 km) to Nominatim to name the place, then that place name to GDELT, and the panel says so. */
import { $, norm, distM, createLimiter, nominatimLimiter, STALE } from './util.js';
import { NEWS } from './config.js';

/* ---------------- pure helpers (exported for tests) ---------------- */
const RANK = { local: 0, city: 1, region: 2, country: 3 };
const PICK = { // most specific first: a village inside a town is more local than the town
  local: ['suburb', 'quarter', 'village', 'hamlet', 'city_district', 'borough', 'town', 'municipality'],
  city: ['city', 'town', 'municipality', 'county'],
  region: ['state', 'province', 'region', 'state_district'],
};
const key = (s) => String(s || '').toLowerCase().normalize('NFKC').trim();
const usable = (s) => s.length >= 3 && /[a-z]/i.test(s); // GDELT matches English (or translated-to-English) text
/** OSM admin names as people write them: "City of Birmingham" → "Birmingham" (Nominatim's own docs show this form) */
export const tidyName = (s) => String(s || '').replace(/^(city|town|municipality|borough|village) of\s+/i, '').trim();
/** the broadest form, used only to pin a smaller place to its area: "New York City" → "New York", "Greater London" → "London".
    A shorter phrase matches strictly more text, so this only widens what the pin accepts. */
export const broadName = (s) => { const b = tidyName(s).replace(/^greater\s+/i, '').replace(/\s+city$/i, '').trim(); return usable(b) ? b : tidyName(s); };

/** Nominatim address → [{kind, name}] from the most local to the country, without repeats */
export function placeTiers(address) {
  const a = address || {}, out = [], seen = new Set();
  const first = (keys, not) => { for (const k of keys) { const v = tidyName(a[k]); if (v && usable(v) && !not.has(key(v))) return v; } return ''; };
  const local = first(PICK.local, new Set());
  const city = first(PICK.city, new Set([key(local)]));
  const region = city ? '' : first(PICK.region, new Set([key(local)])); // a state/province only when there is no city
  for (const [kind, name] of [['local', local], ['city', city], ['region', region], ['country', String(a.country || '').trim()]]) {
    if (!name || !usable(name) || seen.has(key(name))) continue;
    seen.add(key(name)); out.push({ kind, name });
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
    belongs to, to cut namesakes ("Central" → "Central" "Hong Kong"; "Nice" → "Nice" "France"). */
export function gdeltQuery(tiers, i, english) {
  const t = tiers[i], phrase = (s) => `"${s.replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim()}"`;
  const parts = [phrase(t.name)];
  const parentKinds = t.kind === 'local' ? ['city', 'region', 'country'] : t.kind === 'region' || (t.kind === 'city' && t.name.length < 5) ? ['country'] : [];
  const parent = tiers.slice(i + 1).find((x) => parentKinds.includes(x.kind));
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
  const h = Math.floor(min / 60); if (h < 24) return `${h} h ago`;
  const dd = Math.floor(h / 24); return `${dd} day${dd === 1 ? '' : 's'} ago`;
}

/** GDELT answers JSON, or plain text for errors and rate limits; an empty search can be "{}" */
export function parseGdelt(text) {
  const t = String(text || '').trim();
  if (!t) return { articles: [] };
  if (t[0] !== '{') return /limit requests|too many/i.test(t) ? { rateLimited: true } : { error: t.slice(0, 160) };
  for (const s of [t, t.replace(/[\u0000-\u001f]+/g, ' ')]) { // its JSON occasionally carries raw control characters
    try { const j = JSON.parse(s); return { articles: Array.isArray(j.articles) ? j.articles : [] }; } catch (e) { /* next */ }
  }
  return { error: 'The news service sent an answer that could not be read.' };
}

const safeUrl = (u, httpsOnly) => {
  try { const x = new URL(String(u)); return x.protocol === 'https:' || (!httpsOnly && x.protocol === 'http:') ? x.href : ''; } catch (e) { return ''; }
};
const decode = (s) => new DOMParser().parseFromString(String(s || ''), 'text/html').documentElement.textContent || ''; // inert: nothing runs or loads
/** fetch that gives up after ms; a timeout rejects with name 'TimeoutError', the caller's abort with 'AbortError' */
export async function fetchWithTimeout(url, { signal, ms, headers } = {}) {
  const c = new AbortController(); let timedOut = false;
  const t = setTimeout(() => { timedOut = true; c.abort(); }, ms);
  const onAbort = () => c.abort();
  if (signal) { if (signal.aborted) c.abort(); else signal.addEventListener('abort', onAbort, { once: true }); }
  try { return await fetch(url, { signal: c.signal, headers }); }
  catch (e) { if (timedOut) { const err = new Error('timeout'); err.name = 'TimeoutError'; throw err; } throw e; }
  finally { clearTimeout(t); if (signal) signal.removeEventListener('abort', onAbort); }
}
const remember = (map, k, v, max = 100) => { map.delete(k); map.set(k, v); if (map.size > max) map.delete(map.keys().next().value); };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };

/** keep http(s) links with a title, newest first, and drop repeats (the same link, or the same headline
    syndicated elsewhere: the newest copy is the one kept). `seen` carries over between sections. */
export function cleanArticles(list, seen = new Set()) {
  const all = [];
  for (const a of list || []) {
    const url = safeUrl(a && a.url), title = decode(a && a.title).replace(/\s+/g, ' ').trim();
    if (url && title) all.push({ url, title, domain: String(a.domain || hostOf(url)), country: String(a.sourcecountry || ''), when: parseSeen(a.seendate), image: safeUrl(a.socialimage, true) });
  }
  all.sort((x, y) => (y.when ? y.when.getTime() : 0) - (x.when ? x.when.getTime() : 0));
  const out = [];
  for (const a of all) {
    const tk = norm(a.title); // empty for titles with no Latin letters: those are matched by link only
    if (seen.has(a.url) || (tk && seen.has('t:' + tk))) continue;
    seen.add(a.url); if (tk) seen.add('t:' + tk);
    out.push(a);
  }
  return out;
}

/* ---------------- the panel ---------------- */
export function createNews({ map, loc, store }) {
  const panel = $('#news'), btn = $('#btnNews'), list = $('#newsList'), statusEl = $('#newsStatus'), whereEl = $('#newsWhere');
  const chips = $('#newsTiers'), english = $('#newsEnglish'), privacy = $('#newsPrivacy');
  const gdelt = createLimiter(NEWS.gapMs);
  const placeCache = new Map(), storyCache = new Map();
  const N = { open: false, mode: null, ll: null, zoom: 0, tiers: [], pick: null, sections: [], seq: 0, ctrl: null, loadedAt: 0, waitingNear: false };
  english.checked = store.get().newsEnglish !== false;

  const pinEl = document.createElement('div');
  pinEl.className = 'news-pin'; pinEl.setAttribute('aria-hidden', 'true');
  pinEl.innerHTML = '<svg viewBox="0 0 28 36" width="28" height="36"><path d="M14 35s11-11.2 11-20A11 11 0 0 0 3 15c0 8.8 11 20 11 20z" fill="#FF9F0A" stroke="#fff" stroke-width="2"/><rect x="8.5" y="9" width="11" height="10" rx="1.5" fill="#fff"/><path d="M10.5 12h7M10.5 14.5h7M10.5 17h4.5" stroke="#FF9F0A" stroke-width="1.4" stroke-linecap="round"/></svg>';
  const pin = new maplibregl.Marker({ element: pinEl, anchor: 'bottom' });

  function status(text, kind) {
    statusEl.textContent = text || ''; statusEl.className = kind || '';
  }
  function retryButton() {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'linkbtn'; b.textContent = 'Try again';
    b.addEventListener('click', () => run({ fresh: true }));
    statusEl.append(' ', b);
  }

  function setOpen(open) {
    N.open = open; panel.hidden = !open; btn.setAttribute('aria-pressed', String(open));
    document.body.classList.toggle('news-open', open);
    if (open) return;
    N.seq++; if (N.ctrl) N.ctrl.abort(); // drop anything in flight
    N.mode = null; N.waitingNear = false; pin.remove();
  }

  /* ---- 1. name the place ---- */
  async function reverse(ll, mode, isStale, signal) {
    const dp = mode === 'near' ? NEWS.nearRoundDp : 3;
    const lat = +ll[1].toFixed(dp), lon = +ll[0].toFixed(dp), k = `${lat},${lon}`;
    if (placeCache.has(k)) return placeCache.get(k);
    const data = await nominatimLimiter.run(async () => {
      const res = await fetchWithTimeout(`${NEWS.reverse}?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1&accept-language=en`, { signal, ms: NEWS.timeoutMs, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`place lookup HTTP ${res.status}`);
      return res.json();
    }, isStale);
    const place = { tiers: data && !data.error ? placeTiers(data.address) : [] };
    remember(placeCache, k, place);
    return place;
  }

  /* ---- 3. ask GDELT (cached, rate-limited, one retry) ---- */
  async function stories(query, { fresh, isStale, signal }) {
    const hit = storyCache.get(query);
    if (hit && !fresh && Date.now() - hit.t < NEWS.cacheMs) return hit.articles;
    const url = `${NEWS.api}?query=${encodeURIComponent(query)}&mode=ArtList&format=json&sort=DateDesc&timespan=${NEWS.timespan}&maxrecords=${NEWS.maxRecords}`;
    let last = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (gdelt.wait() > 800) status(`Waiting for the news service (it takes one request every 5 seconds)…`);
      let r;
      try {
        r = await gdelt.run(async () => {
          const res = await fetchWithTimeout(url, { signal, ms: NEWS.timeoutMs, headers: { Accept: 'application/json' } });
          if (res.status === 429) return { rateLimited: true };
          const text = await res.text();
          return res.ok ? parseGdelt(text) : { error: `HTTP ${res.status}` };
        }, isStale);
      } catch (e) {
        if ((e && e.message === STALE) || (e && e.name === 'AbortError')) throw e;
        r = { busy: true }; // no answer, a timeout, or a rate-limit reply without CORS headers
      }
      if (r.articles) { remember(storyCache, query, { t: Date.now(), articles: r.articles }); return r.articles; }
      if (r.error) throw new Error(r.error);
      last = r;
    }
    throw new Error(last && last.rateLimited ? 'The news service is busy (it allows one request every 5 seconds).' : 'The news service did not answer in time. It may be busy or offline.');
  }

  /* ---- the whole lookup for the current point ---- */
  async function run({ fresh = false } = {}) {
    if (!N.open || !N.ll) return;
    const seq = ++N.seq; if (N.ctrl) N.ctrl.abort();
    const ctrl = N.ctrl = new AbortController(), isStale = () => seq !== N.seq;
    const near = N.mode === 'near';
    privacy.hidden = !near;
    whereEl.textContent = near ? 'Near you' : 'Here';
    status('Finding the place…'); if (!N.sections.length) list.textContent = '';
    try {
      const place = await reverse(N.ll, N.mode, isStale, ctrl.signal);
      if (isStale()) return;
      N.tiers = place.tiers;
      if (!N.tiers.length) {
        N.sections = []; renderChips(-1); list.textContent = '';
        whereEl.textContent = near ? 'Near you' : 'Here';
        status('There is no named place here (open sea?). Tap on land, or zoom in a little.', 'warn');
        return;
      }
      let i = N.pick != null && N.pick < N.tiers.length ? N.pick : startTier(N.tiers, N.zoom);
      whereEl.textContent = `${near ? 'Near you · ' : ''}${N.tiers.slice(i).map((t) => t.name).join(', ')}`;
      const seen = new Set(), sections = [];
      let total = 0;
      for (;;) {
        renderChips(i);
        status(`Loading news for ${N.tiers[i].name}…`);
        const query = gdeltQuery(N.tiers, i, english.checked);
        const raw = await stories(query, { fresh, isStale, signal: ctrl.signal });
        if (isStale()) return;
        const arts = cleanArticles(raw, seen);
        sections.push({ tier: N.tiers[i], articles: arts, query });
        total += arts.length;
        N.sections = sections; renderList();
        if (N.pick != null || total >= NEWS.minStories || i >= N.tiers.length - 1) break;
        i++; // too few for this place: add the wider area around it
      }
      N.loadedAt = Date.now();
      const t = new Date(N.loadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      status(total ? `${total} ${total === 1 ? 'story' : 'stories'} · newest first · last 7 days · checked ${t}` : `No stories in the last 7 days mention ${N.tiers[i].name}${english.checked ? ' in English' : ''}. Checked ${t}.`);
    } catch (e) {
      if (isStale() || (e && (e.message === STALE || e.name === 'AbortError'))) return;
      const msg = e && e.name === 'TimeoutError' ? 'The place lookup did not answer in time.' : e && e.message ? e.message : 'Something went wrong while loading news.';
      status(msg, 'err'); retryButton();
    }
  }

  function renderChips(active) {
    chips.textContent = '';
    N.tiers.forEach((t, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = t.name;
      const shown = N.sections.some((s) => s.tier === t) || i === active;
      b.setAttribute('aria-pressed', String(N.pick != null ? N.pick === i : shown));
      b.title = `News for ${t.name} only`;
      b.addEventListener('click', () => { N.pick = i; N.sections = []; run(); });
      chips.appendChild(b);
    });
  }

  function renderList() {
    list.textContent = '';
    const now = Date.now();
    for (const s of N.sections) {
      const h = document.createElement('h3'); h.textContent = s.tier.name;
      const n = document.createElement('small'); n.textContent = s.articles.length ? ` · ${s.articles.length}` : ' · no stories'; h.appendChild(n);
      list.appendChild(h);
      const ul = document.createElement('ul');
      for (const a of s.articles) {
        const li = document.createElement('li'), link = document.createElement('a');
        link.href = a.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        if (a.image) {
          const img = document.createElement('img'); img.src = a.image; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => img.remove());
          link.appendChild(img);
        }
        const tx = document.createElement('span'); tx.className = 'tx';
        const ti = document.createElement('span'); ti.className = 'ti'; ti.textContent = a.title;
        const me = document.createElement('span'); me.className = 'meta'; // source · its country · how long ago
        me.textContent = [a.domain, a.country].filter(Boolean).join(' · ');
        if (a.when) { const ag = document.createElement('time'); ag.dateTime = a.when.toISOString(); ag.textContent = ago(a.when, now); ag.title = a.when.toLocaleString(); me.append(' · ', ag); }
        tx.append(ti, me); link.appendChild(tx); li.appendChild(link); ul.appendChild(li);
      }
      list.appendChild(ul);
    }
  }

  /* ---- entry points ---- */
  function showAt(ll, mode, zoom) {
    if (!N.open) setOpen(true);
    Object.assign(N, { mode, ll, zoom, pick: null, sections: [] });
    if (mode === 'point') pin.setLngLat(ll).addTo(map); else pin.remove();
    run();
  }
  function nearMe() {
    if (!N.open) setOpen(true);
    const fix = loc.getFix();
    if (fix) { N.waitingNear = false; showAt(fix.ll, 'near', 14); return; }
    Object.assign(N, { mode: 'near', ll: null, tiers: [], sections: [], waitingNear: true });
    pin.remove(); chips.textContent = ''; list.textContent = ''; privacy.hidden = false;
    whereEl.textContent = 'Near you';
    status('Finding your location…');
    loc.ensureOn();
  }
  loc.onFix((fix) => {
    if (!N.open || N.mode !== 'near') return;
    if (N.waitingNear) { N.waitingNear = false; showAt(fix.ll, 'near', 14); return; }
    // moved a fair way: re-check, but not more often than every couple of minutes
    if (N.ll && distM(N.ll, fix.ll) > NEWS.nearMoveM && Date.now() - N.loadedAt > NEWS.nearEveryMs) { N.ll = fix.ll; N.pick = null; run(); }
  });

  /* tap the map: news there. Waits a moment so a double-click zoom is not also a news lookup; a tap that only
     closes the search suggestions, or lands on the sky or on space around the globe, does nothing. */
  let clickT = 0, dismissing = false;
  document.addEventListener('pointerdown', (e) => { dismissing = !$('#results').hidden && !e.target.closest('.search'); }, true);
  map.on('click', (e) => {
    if (dismissing) { dismissing = false; return; }
    const tr = map.transform;
    if (typeof tr.isPointOnMapSurface === 'function' && !tr.isPointOnMapSurface(e.point)) return;
    const ll = e.lngLat.wrap().toArray(), zoom = map.getZoom();
    clearTimeout(clickT);
    clickT = setTimeout(() => showAt(ll, 'point', zoom), NEWS.clickMs);
  });
  map.on('dblclick', () => clearTimeout(clickT));
  map.on('zoomstart', (e) => { if (e && e.originalEvent) clearTimeout(clickT); });

  btn.addEventListener('click', () => {
    if (N.open) return setOpen(false);
    if (loc.getFix()) return nearMe();
    setOpen(true);
    Object.assign(N, { mode: null, ll: null, tiers: [], sections: [] });
    chips.textContent = ''; list.textContent = ''; privacy.hidden = true; whereEl.textContent = '';
    status('Tap anywhere on the map for news from there, or use Near me.');
  });
  $('#newsClose').addEventListener('click', () => setOpen(false));
  $('#newsNear').addEventListener('click', nearMe);
  $('#newsRefresh').addEventListener('click', () => run({ fresh: true }));
  english.addEventListener('change', () => { store.set({ newsEnglish: english.checked }); N.sections = []; run(); });

  // live: re-check every 10 minutes while the panel is open and the page is visible; keep "x min ago" current
  function tick() {
    if (!N.open || document.visibilityState !== 'visible') return;
    if (N.loadedAt && Date.now() - N.loadedAt > NEWS.refreshMs) run({ fresh: true });
    else for (const t of list.querySelectorAll('time')) t.textContent = ago(new Date(t.dateTime));
  }
  setInterval(tick, 60e3);

  return { toggle: () => btn.click(), showAt, nearMe, close: () => setOpen(false), N, limiter: gdelt, run, tick };
}
