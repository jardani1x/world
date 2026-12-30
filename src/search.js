/* Places panel and search box. Typing filters the built-in places at once; "Search OpenStreetMap"
   then asks Nominatim, only when you ask, at most once a second, with answers cached — as the
   Nominatim usage policy requires. Picking a result calls goTo(place). */
import { $, fetchWithTimeout, norm, nominatimLimiter, remember, STALE } from './util.js';
import { CFG, PLACES } from './config.js';

export function matchPlaces(q, places = PLACES) {
  const n = norm(q);
  if (!n) return [];
  return places
    .map((p) => {
      const name = norm(p.name),
        hay = `${name} ${norm(p.sub)} ${p.alias || ''}`;
      const score = name.startsWith(n)
        ? 3
        : name.split(' ').some((w) => w.startsWith(n))
          ? 2
          : hay.includes(n)
            ? 1
            : 0;
      return { p, score };
    })
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((r) => r.p);
}

/** Nominatim result → place. bbox is [south, north, west, east]. */
export function fromNominatim(d, i) {
  const parts = String(d.display_name || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    id: `osm-${i}`,
    name: d.name || parts[0] || 'Result',
    sub: parts.slice(1, 4).join(', '), // display_name starts with the name itself
    ll: [+d.lon, +d.lat],
    z: 17,
    bbox: Array.isArray(d.boundingbox) ? d.boundingbox.map(Number) : null,
  };
}

export function createSearch({ goTo, isNarrow, onOpen = () => {} }) {
  const placesEl = $('#places'),
    btnPlaces = $('#btnPlaces'),
    input = $('#search'),
    results = $('#results');

  /* ---- places panel ---- */
  function setPlaces(open) {
    if (open && placesEl.hidden) onOpen();
    placesEl.hidden = !open;
    btnPlaces.setAttribute('aria-pressed', String(open));
  }
  function placeButton(p, onPick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = p.id || '';
    b.textContent = p.name;
    const s = document.createElement('small');
    s.textContent = p.sub || '';
    b.appendChild(s);
    b.addEventListener('click', () => onPick(p));
    return b;
  }
  for (const p of PLACES) {
    const li = document.createElement('li');
    li.appendChild(
      placeButton(p, (q) => {
        goTo(q);
        if (isNarrow()) setPlaces(false);
      }),
    );
    $('#placeList').appendChild(li);
  }
  btnPlaces.addEventListener('click', () => setPlaces(placesEl.hidden));
  $('#placesClose').addEventListener('click', () => setPlaces(false));

  /* ---- search ---- */
  let sel = -1,
    items = [],
    geoSeq = 0;
  const geoCache = new Map();
  function renderResults(list, extra) {
    results.textContent = '';
    items = [];
    list.forEach((p, i) => {
      const b = placeButton(p, pick);
      b.id = `res-${i}`;
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', 'false');
      results.appendChild(b);
      items.push(b);
    });
    if (extra) {
      results.appendChild(extra);
      if (extra.getAttribute('role') === 'option') items.push(extra);
    }
    sel = -1;
    results.hidden = !results.children.length;
    input.setAttribute('aria-expanded', String(!results.hidden));
    input.removeAttribute('aria-activedescendant');
  }
  function note(text) {
    const d = document.createElement('div');
    d.className = 'note';
    d.textContent = text;
    return d;
  }
  function osmRow(q) {
    const b = placeButton(
      {
        id: 'osm',
        name: `Search OpenStreetMap for “${q}”`,
        sub: 'Anywhere in the world: addresses, streets, buildings (Nominatim)',
      },
      () => geocode(q),
    );
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', 'false');
    b.id = 'res-osm';
    return b;
  }
  function onInput() {
    geoSeq++; // an answer still on its way belongs to what was typed before
    const q = input.value.trim();
    if (!q) {
      renderResults([]);
      return;
    }
    const local = matchPlaces(q);
    renderResults(
      local,
      q.length >= 3
        ? osmRow(q)
        : local.length
          ? null
          : note('Type at least 3 letters to search OpenStreetMap'),
    );
  }
  async function geocode(q) {
    const key = norm(q),
      seq = ++geoSeq;
    renderResults([], note('Searching OpenStreetMap…'));
    try {
      let list = geoCache.get(key);
      if (!list) {
        const url = `${CFG.geocoder}?format=jsonv2&limit=8&accept-language=en&q=${encodeURIComponent(q)}`;
        // shared with the news panel's place lookups: at most one Nominatim request a second
        const data = await nominatimLimiter.run(
          () =>
            fetchWithTimeout(url, { ms: 15000, headers: { Accept: 'application/json' } }, (res) => {
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              return res.json();
            }),
          () => seq !== geoSeq, // you typed on, or picked something, while it waited its turn
        );
        list = (Array.isArray(data) ? data : [])
          .map(fromNominatim)
          .filter((p) => Number.isFinite(p.ll[0]) && Number.isFinite(p.ll[1]));
        remember(geoCache, key, list);
      }
      if (seq !== geoSeq) return;
      renderResults(
        list,
        note(
          list.length
            ? 'Search © OpenStreetMap contributors (Nominatim)'
            : `No OpenStreetMap results for “${q}”`,
        ),
      );
      if (items[0]) setSel(0);
    } catch (e) {
      if (seq !== geoSeq || (e && e.message === STALE)) return;
      renderResults(
        [],
        note(`OpenStreetMap search is unavailable (${e.message || e}). The built-in places still work.`),
      );
    }
  }
  /** close the list, and do not let a late answer open it again */
  function dismiss() {
    geoSeq++;
    renderResults([]);
  }
  function pick(p) {
    dismiss();
    input.blur();
    goTo(p);
  }
  function setSel(i) {
    items.forEach((b, j) => b.setAttribute('aria-selected', String(i === j)));
    sel = i;
    if (items[i]) {
      items[i].scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', items[i].id);
    }
  }
  input.addEventListener('input', onInput);
  input.addEventListener('focus', () => {
    if (input.value.trim()) onInput();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      setSel((sel + 1) % items.length);
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      setSel((sel - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const b = items[sel >= 0 ? sel : 0];
      if (b) b.click();
      else if (input.value.trim().length >= 3) geocode(input.value.trim());
    } else if (e.key === 'Escape') {
      dismiss();
      input.blur();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.search') && !results.hidden) dismiss();
  });

  return { geocode, setPlaces, focus: () => input.focus() };
}
