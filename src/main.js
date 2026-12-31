/* World 3D — a 3D globe of OpenStreetMap with extruded buildings, dark and light mode, live
   location shown by the Starship pin, and live news near you or wherever you tap.
   MapLibre GL JS 5 (globe projection) + OpenFreeMap vector tiles + three.js r160 for the pin and the photoreal look
   (src/photo: satellite ground, shaded globe, and streets textured with assets made in Blender).
   This module wires the parts together: map, style/theme, projection, view link, search, location. */
import { $, clamp, createStore, reducedMotion, validLngLat } from './util.js';
import { CFG, CRAFT, PLACES } from './config.js';
import { buildStyle, BUILDINGS_ID } from './mapstyle.js';
import { createTheme } from './theme.js';
import { createSearch } from './search.js';
import { createLocation } from './location.js';
import { createNews } from './news.js';
import { createSpeedo } from './speedo.js';
import { createPhoto, buildPhotoStyle } from './photo/index.js';
import { watchForUpdates } from './fresh.js';
import { createDrive } from './drive/index.js';
import { createFlights } from './flights/index.js';
import { createSun } from './sun/index.js';
import { createReal } from './real/index.js';

const store = createStore(CFG.store);
const saved = store.get();
function showStatus(msg) {
  const s = $('#status');
  s.textContent = msg || '';
  s.hidden = !msg;
}

if (!window.maplibregl) {
  showStatus('The map library could not be loaded from cdn.jsdelivr.net. Check your connection and reload.');
  throw new Error('maplibre-gl missing');
}

/* ---------------- start view: #view link, else the last view, else the whole globe ---------------- */
/** zoom at which the globe fills ~80% of the shorter side of the map */
function fitZoom(lat = CFG.overview[1]) {
  const el = $('#map'),
    m = Math.max(200, Math.min(el.clientWidth || innerWidth, el.clientHeight || innerHeight));
  return clamp(Math.log2((0.8 * m * Math.PI * Math.cos((lat * Math.PI) / 180)) / 512), CFG.minZoom, 4);
}
/* #view=zoom/lat/lon/bearing/pitch in the address bar, so a link reopens the same view.
   Written by hand (not MapLibre's hash option) so it can pause while the map follows your location. */
function readHash() {
  const m = location.hash.match(/[#&]view=([^&]+)/);
  if (!m) return null;
  const [z, lat, lon, b, p] = m[1].split('/').map(Number);
  return Number.isFinite(z) && validLngLat([lon, lat])
    ? {
        center: [lon, lat],
        zoom: clamp(z, CFG.minZoom, CFG.maxZoom),
        bearing: b || 0,
        pitch: clamp(p || 0, 0, CFG.maxPitch),
      }
    : null;
}
const savedView =
  saved.view && validLngLat(saved.view.center) && Number.isFinite(saved.view.zoom) ? saved.view : null;
const start = readHash() || savedView || { center: CFG.overview, zoom: fitZoom(), pitch: 0, bearing: 0 };
let projection = saved.projection === 'mercator' ? 'mercator' : 'globe';

/* ---------------- map ---------------- */
let map;
try {
  map = new maplibregl.Map({
    container: 'map',
    center: start.center,
    zoom: start.zoom,
    pitch: start.pitch,
    bearing: start.bearing,
    minZoom: CFG.minZoom,
    maxZoom: CFG.maxZoom,
    maxPitch: CFG.maxPitch,
    attributionControl: false,
    canvasContextAttributes: { antialias: true },
  });
} catch (e) {
  showStatus(`This browser could not start the 3D map (${e.message || e}). WebGL is required.`);
  throw e;
}
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
const scaleBar = new maplibregl.ScaleControl({ unit: 'metric' });
map.addControl(scaleBar, 'bottom-left');
map.addControl(
  new maplibregl.AttributionControl({ compact: true, customAttribution: [CRAFT.credit] }),
  'bottom-right',
);

const loc = createLocation({ map });

/* ---------------- look: Photo (satellite, terrain, Blender-made streets) or Map (the drawn map) ---------------- */
const lookParam = (/[?&]look=(photo|map)\b/.exec(location.search) || [])[1];
const saver = !!(navigator.connection && navigator.connection.saveData); // "data saver" phones start on the light drawn map
let look = lookParam || saved.look || (saver ? 'map' : 'photo');
if (look !== 'map') look = 'photo';
let real = null; // Google's scans of real places, made below; nothing loads until it is opened
let ready = false; // set once the zoom hint below exists
let drive = null; // the driving simulator, made below; its parts load on the first drive
let sun = null; // the real sun and moon over the photo view, made below
let flights = null; // live flights, made below; nothing loads until they are switched on
const photo = createPhoto({
  map,
  onChange: () => {
    if (ready) updateHint();
  },
});

/* ---------------- style: OpenFreeMap light or dark, rebuilt by buildStyle() ---------------- */
let styleReady = false,
  styleUrl = null,
  tilesLoaded = 0,
  tileErrors = 0;
const pics = { ok: 0, bad: 0, told: false }; // satellite pictures: they fail on their own, and the drawn map still works
let styleBusy = false,
  styleNext = null; // one style change at a time; a tap during one is remembered and done next
function loadStyle(theme) {
  if (styleBusy) {
    styleNext = theme;
    styleReady = false;
    return;
  }
  styleBusy = true;
  // MapLibre 5.24 draws a frame between two styles, and with 3D terrain on that frame throws: take the terrain off first
  try {
    if (map.terrain) map.setTerrain(null);
  } catch {
    /* the old style never finished loading */
  }
  styleReady = false;
  styleUrl = CFG.styles[theme];
  tilesLoaded = 0;
  tileErrors = 0;
  map.setStyle(styleUrl, {
    diff: false, // a full swap, so 'style.load' always fires and the 3D pin is re-added
    transformStyle: (_prev, next) =>
      (look === 'photo' ? buildPhotoStyle : buildStyle)(next, {
        theme,
        projection,
        accuracyData: loc.accuracyData(),
        realSun: !!sun && sun.on,
      }),
  });
}
map.on('style.load', () => {
  styleBusy = false;
  if (styleNext) {
    const t = styleNext;
    styleNext = null;
    loadStyle(t);
    return;
  }
  styleReady = true;
  showStatus('');
  photo.onStyleLoad();
  loc.onStyleLoad();
  if (drive) drive.onStyleLoad();
  if (flights) flights.attach();
  syncProjectionButton();
});
map.on('error', (e) => {
  const msg = (e && e.error && (e.error.message || e.error.status)) || 'unknown error';
  console.warn('[world] map error:', msg);
  if (styleBusy && !e.sourceId) {
    styleBusy = false;
    if (styleNext) {
      const t = styleNext;
      styleNext = null;
      loadStyle(t);
      return;
    }
  }
  if (!styleReady)
    showStatus(`Could not load the map style from OpenFreeMap (${msg}). Check your connection and reload.`);
  else if (e.sourceId === 'satellite' || e.sourceId === 'marble' || e.sourceId === 'lights') {
    if (++pics.bad >= 6 && !pics.ok && !pics.told) {
      pics.told = true;
      showStatus('Satellite pictures are not loading right now. Tap Photo in the top bar for the drawn map.');
    }
  } else if (e.sourceId === 'terrain') {
    /* no elevation: the ground simply stays flat */
  } else if (e.sourceId && ++tileErrors >= 3 && !tilesLoaded)
    showStatus(
      'Map tiles are not loading from OpenFreeMap right now. Check your connection, or try again later.',
    );
});
map.on('sourcedata', (e) => {
  if (e.tile && e.tile.state === 'loaded' && (e.sourceId === 'satellite' || e.sourceId === 'marble')) {
    pics.ok++;
    if (pics.told) {
      pics.told = false;
      showStatus('');
    }
  }
});
map.on('sourcedata', (e) => {
  if (e.tile && e.sourceId === 'openmaptiles') {
    tilesLoaded++;
    if (tileErrors) {
      tileErrors = 0;
      showStatus('');
    }
  }
});

const theme = createTheme({
  store,
  control: $('#themeSwitch'),
  onChange: (t) => {
    loc.setTheme(t);
    photo.setLook(t);
    if (flights) flights.setTheme(t);
    if (real) real.setTheme(t);
    loadStyle(t);
  },
  // in the photo view Light and Dark ask for day and night, Auto for the light there is
  onPick: (p) => {
    if (sun && look === 'photo') sun.setOn(p === 'auto');
  },
});
loc.setTheme(theme.resolved);
photo.setLook(theme.resolved);
sun = createSun({
  map,
  photo,
  store,
  onSwitch: () => {
    if (ready && look === 'photo') loadStyle(theme.resolved);
  },
  onOpen: () => closeOthers('sun'),
});
/* moving things in the photo view: on unless you turned them off, or your device asks for less motion */
const lifeParam = (/[?&]life=(on|off)\b/.exec(location.search) || [])[1];
let life = lifeParam ? lifeParam === 'on' : typeof saved.life === 'boolean' ? saved.life : !reducedMotion();
photo.setLife(life);
document.body.classList.toggle('photo', look === 'photo');
photo.setOn(look === 'photo');
loadStyle(theme.resolved);

const btnLook = $('#btnLook');
function syncLookButton() {
  const on = look === 'photo';
  btnLook.setAttribute('aria-pressed', String(on));
  btnLook.title = on ? 'Photo view on (P): tap for the drawn map' : 'Drawn map (P): tap for the photo view';
}
function setLook(l) {
  if (l === look) return;
  look = l === 'map' ? 'map' : 'photo';
  store.set({ look });
  document.body.classList.toggle('photo', look === 'photo');
  photo.setOn(look === 'photo');
  showStatus('');
  pics.told = false;
  pics.bad = pics.ok = 0;
  syncLookButton();
  updateHint();
  loadStyle(theme.resolved);
}
btnLook.addEventListener('click', () => setLook(look === 'photo' ? 'map' : 'photo'));
syncLookButton();
map.on('zoom', photo.onZoom);

/* ---------------- street life on / off: a map button under ◎, photo view only ---------------- */
const btnLife = document.createElement('button');
btnLife.type = 'button';
btnLife.className = 'w-life';
btnLife.innerHTML =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="13.4" cy="4.4" r="2.1" fill="currentColor"/><path d="M12.6 8.2l-1.5 5.6 3 3.1.8 4.6M11.1 13.8l-1.4 3.9-3 3.4M12.4 8.4l-3.3 1.8-1 3.1M12.9 8.6l2.2 2.9 3 .8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
map.addControl(
  {
    onAdd() {
      const d = document.createElement('div');
      d.className = 'maplibregl-ctrl maplibregl-ctrl-group w-lifebox';
      d.appendChild(btnLife);
      return d;
    },
    onRemove() {},
  },
  'top-right',
);
function syncLife() {
  btnLife.setAttribute('aria-pressed', String(life));
  btnLife.title = life
    ? 'Traffic, people, animals and planes are moving (M): tap to clear them'
    : 'Tap for moving traffic, people, animals and planes (M)';
  btnLife.setAttribute('aria-label', btnLife.title);
}
function setLife(v) {
  life = !!v;
  store.set({ life });
  photo.setLife(life);
  syncLife();
}
btnLife.addEventListener('click', () => setLife(!life));
syncLife();

/* ---------------- the real sun: date and time, a map button, photo view only ---------------- */
map.addControl(
  {
    onAdd() {
      const d = document.createElement('div');
      d.className = 'maplibregl-ctrl maplibregl-ctrl-group w-lifebox';
      d.appendChild(sun.button);
      return d;
    },
    onRemove() {},
  },
  'top-right',
);

/* ---------------- driving: a map button, photo view only ---------------- */
const btnDrive = document.createElement('button');
btnDrive.type = 'button';
btnDrive.className = 'w-life w-drive';
btnDrive.title = 'Drive a car here (D)';
btnDrive.setAttribute('aria-label', btnDrive.title);
btnDrive.innerHTML =
  '<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 16.5v-3.3l2-.7 2-4.5a2 2 0 0 1 1.8-1.2h5.4a2 2 0 0 1 1.8 1.2l2 4.5 2 .7v3.3z"/><path d="M6 12.5h12"/><circle cx="7.5" cy="17" r="1.7" fill="currentColor"/><circle cx="16.5" cy="17" r="1.7" fill="currentColor"/></svg>';
map.addControl(
  {
    onAdd() {
      const d = document.createElement('div');
      d.className = 'maplibregl-ctrl maplibregl-ctrl-group w-lifebox';
      d.appendChild(btnDrive);
      return d;
    },
    onRemove() {},
  },
  'top-right',
);
let tellT = 0;
/** a short message for a moment; a lasting one that arrives meanwhile (no map tiles, for example) stays */
function tell(msg) {
  showStatus(msg);
  $('#status').classList.add('tip');
  clearTimeout(tellT);
  tellT = setTimeout(() => {
    $('#status').classList.remove('tip');
    if ($('#status').textContent === msg) showStatus('');
  }, 5200);
}
/** the scale bar reads the ground's depth back from the graphics chip on every move: far too slow for driving, or for following an aircraft */
function showScale(shown) {
  if (map.hasControl(scaleBar) === shown) return;
  if (shown) map.addControl(scaleBar, 'bottom-left');
  else map.removeControl(scaleBar);
}
/** Places, News and Live flights share the same room on a phone: one of them at a time */
function closeOthers(opened) {
  if (opened !== 'news' && news.N.open) news.close();
  if (opened !== 'flights') flights.close();
  if (opened !== 'places') search.setPlaces(false);
  if (opened !== 'sun') sun.close();
}
drive = createDrive({
  map,
  photo,
  store,
  gps: loc,
  tell,
  onChange: (d) => {
    showScale(d.state === 'off');
    if (d.state === 'loading') {
      loc.stopFollowing();
      flights.mode('');
      closeOthers('drive');
    }
    if (d.state === 'off' && ready) {
      writeHash();
      updateHint();
    }
  },
});
btnDrive.addEventListener('click', () => drive.toggle());

/* ---------------- live flights: a map button in both looks ---------------- */
flights = createFlights({
  map,
  photo,
  store,
  taken: () => loc.isFollowing(),
  flat: (v) => {
    if (styleReady && projection === 'globe') map.setProjection({ type: v ? 'mercator' : 'globe' });
  },
  onOpen: () => closeOthers('flights'),
  onMove: (m) => {
    const chase = m === 'follow' || m === 'ride';
    showScale(!chase);
    if (chase) loc.stopFollowing();
    else if (ready) writeHash();
    if (m === 'lost') tell('That aircraft is no longer being received here.');
  },
  onSwitch: () => {
    if (ready) updateHint();
  },
});
flights.setTheme(theme.resolved);

/* ---------------- real 3D: a map button in both looks; a view of its own ---------------- */
const btnReal = document.createElement('button');
btnReal.type = 'button';
btnReal.className = 'w-real';
btnReal.title = 'Real 3D: Google’s scans of real buildings, roads and trees (R)';
btnReal.setAttribute('aria-label', btnReal.title);
btnReal.textContent = '3D';
map.addControl(
  {
    onAdd() {
      const d = document.createElement('div');
      d.className = 'maplibregl-ctrl maplibregl-ctrl-group';
      d.appendChild(btnReal);
      return d;
    },
    onRemove() {},
  },
  'top-right',
);
real = createReal({
  map,
  store,
  theme: () => theme.resolved,
  before: () => {
    drive.stop();
    flights.mode('');
    loc.stopFollowing();
    closeOthers('real');
  },
  after: () => ready && writeHash(),
});
btnReal.addEventListener('click', () => real.toggle());

/* ---------------- globe / flat ---------------- */
const btnProj = $('#btnProj');
/* a toggle with a constant name ("Globe"): pressed = globe, not pressed = flat map */
function syncProjectionButton() {
  const globe = projection === 'globe';
  btnProj.setAttribute('aria-pressed', String(globe));
  btnProj.title = globe ? 'Globe view on (G): tap for the flat map' : 'Flat map (G): tap for the globe';
}
function setProjection(p) {
  projection = p === 'mercator' ? 'mercator' : 'globe';
  store.set({ projection });
  if (styleReady) map.setProjection({ type: projection });
  if (flights) flights.attach(); // a ride keeps the flat map until it ends
  syncProjectionButton();
}
btnProj.addEventListener('click', () => setProjection(projection === 'globe' ? 'mercator' : 'globe'));
syncProjectionButton();

/* ---------------- camera moves ---------------- */
function goTo(p) {
  loc.stopFollowing();
  flights.mode(''); // flying somewhere else ends "follow me" (tracking continues)
  const opts = { essential: true };
  if (reducedMotion()) opts.duration = 0;
  if (p.z === 'fit') {
    map.flyTo({ ...opts, center: p.ll, zoom: fitZoom(p.ll[1]), pitch: 0, bearing: 0 });
    return;
  }
  if (p.bbox) {
    // [s, n, w, e] from the geocoder: frame areas, fly close to points
    const [s, n, w, e] = p.bbox;
    if (n - s > 0.004 || e - w > 0.004) {
      const big = n - s > 1 || e - w > 1;
      const cam = map.cameraForBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: 60, maxZoom: 17.5 },
      );
      if (cam) {
        map.flyTo({
          ...opts,
          center: cam.center,
          zoom: cam.zoom,
          pitch: big ? 0 : 55,
          bearing: big ? 0 : map.getBearing(),
        });
        return;
      }
    }
  }
  map.flyTo({
    ...opts,
    center: p.ll,
    zoom: p.z || 17,
    pitch: p.pitch != null ? p.pitch : 60,
    bearing: map.getBearing(),
  });
}

const narrow = () => innerWidth <= 760; // as in style.css: the panels become sheets
const search = createSearch({ goTo, isNarrow: narrow, onOpen: () => narrow() && closeOthers('places') });
const news = createNews({
  map,
  loc,
  store,
  onOpen: () => (narrow() ? closeOthers('news') : flights.close()),
}); // live news near you, or wherever you tap
const speedo = createSpeedo({ loc }); // mini speedometer while location is on
const fresh = watchForUpdates(); // "New version ready" when the site has been updated since this page loaded

/* ---------------- zoom hint, view link and remembered view ---------------- */
const hint = $('#zoomHint');
function updateHint() {
  const z = map.getZoom(),
    c = photo.city.C,
    from = CFG.buildingsFrom + (look === 'photo' ? 0.7 : 0);
  // in the photo view the first visit to a city has textures to fetch: say so instead of showing a bare photo
  const building =
    look === 'photo' &&
    z >= from &&
    (c.state === 'loading' || (c.state === 'ready' && !c.growTo && photo.city.busy));
  const far = !!flights && flights.far;
  hint.textContent = building
    ? 'Building the streets…'
    : far
      ? 'Zoom in to a region for live flights'
      : 'Zoom in to see the 3D buildings';
  hint.classList.toggle('off', !building && !far && (z < 9 || z >= from));
}
ready = true;
map.on('zoom', updateHint);
map.on('idle', updateHint);
updateHint();
function writeHash() {
  if (drive && drive.D.state !== 'off') return; // sixty times a second is more than a browser allows
  if (flights.moving()) return; // the camera is chasing an aircraft
  if (loc.isFollowing()) return; // the view centre is your position: keep it out of the link
  const c = map.getCenter(),
    h = `#view=${map.getZoom().toFixed(2)}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}/${map.getBearing().toFixed(1)}/${map.getPitch().toFixed(0)}`;
  if (location.hash !== h) history.replaceState(history.state, '', h);
}
let saveT = 0;
map.on('load', writeHash);
map.on('moveend', () => {
  if ((drive && drive.D.state !== 'off') || flights.moving()) return;
  writeHash();
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    if (loc.isFollowing()) return; // ...and out of storage
    const c = map.getCenter();
    store.set({
      view: {
        center: [+c.lng.toFixed(6), +c.lat.toFixed(6)],
        zoom: +map.getZoom().toFixed(2),
        pitch: +map.getPitch().toFixed(1),
        bearing: +map.getBearing().toFixed(1),
      },
    });
  }, 400);
});
addEventListener('hashchange', () => {
  const v = readHash();
  if (v) {
    if (drive) drive.stop();
    flights.mode('');
    loc.stopFollowing();
    map.jumpTo(v);
  }
});

/* ---------------- keyboard ---------------- */
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return; // never while typing
  if (real.open) {
    if (e.key === 'Escape' || e.key === 'r' || e.key === 'R') real.close();
    return;
  }
  if (e.key === '/') {
    e.preventDefault();
    search.focus();
  } else if (e.key === 'l' || e.key === 'L') loc.toggle();
  else if (e.key === 'g' || e.key === 'G') btnProj.click();
  else if (e.key === 'n' || e.key === 'N') news.toggle();
  else if (e.key === 'p' || e.key === 'P') btnLook.click();
  else if ((e.key === 'm' || e.key === 'M') && look === 'photo') btnLife.click();
  else if ((e.key === 't' || e.key === 'T') && look === 'photo') sun.toggle();
  else if ((e.key === 'd' || e.key === 'D') && look === 'photo' && !flights.moving()) btnDrive.click();
  else if (e.key === 'f' || e.key === 'F') flights.toggle();
  else if (e.key === 'r' || e.key === 'R') real.show();
  else if (e.key === 'Escape' && sun.open) sun.close();
  else if (e.key === 'Escape' && !flights.back() && news.N.open) news.close();
});

/* the search placeholder, shortened where the top bar is tight */
{
  const narrow = matchMedia('(max-width: 760px)'),
    input = $('#search');
  const fit = () => {
    input.placeholder = narrow.matches ? 'Search' : 'Search the world…';
  };
  fit();
  if (narrow.addEventListener) narrow.addEventListener('change', fit);
}

document.body.classList.add('ready');

/* debug / test hooks (?debug) */
if (/[?&]debug\b/.test(location.search)) {
  window.__w = {
    map,
    PLACES,
    CFG,
    goTo,
    theme,
    loc,
    sun,
    setProjection,
    fitZoom,
    styleReady: () => styleReady,
    styleUrl: () => styleUrl,
    BUILDINGS_ID,
    search,
    news,
    speedo,
    photo,
    drive,
    flights,
    fresh,
    real,
    setLook,
    setLife,
    look: () => look,
  };
}
