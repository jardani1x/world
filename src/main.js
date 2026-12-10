/* World 3D — a 3D globe of OpenStreetMap with extruded buildings, dark and light mode, live
   location shown by the Starship pin from jardani1x/sembawang, and live news near you or wherever you tap.
   MapLibre GL JS 5 (globe projection) + OpenFreeMap vector tiles + three.js r160 for the pin.
   This module wires the parts together: map, style/theme, projection, view link, search, location. */
import { $, clamp, createStore, reducedMotion, validLngLat } from './util.js';
import { CFG, CRAFT, PLACES } from './config.js';
import { buildStyle, BUILDINGS_ID } from './mapstyle.js';
import { createTheme } from './theme.js';
import { createSearch } from './search.js';
import { createLocation } from './location.js';
import { createNews } from './news.js';
import { createSpeedo } from './speedo.js';

const store = createStore(CFG.store);
const saved = store.get();
function showStatus(msg) { const s = $('#status'); s.textContent = msg || ''; s.hidden = !msg; }

if (!window.maplibregl) {
  showStatus('The map library could not be loaded from cdn.jsdelivr.net. Check your connection and reload.');
  throw new Error('maplibre-gl missing');
}

/* ---------------- start view: #view link, else the last view, else the whole globe ---------------- */
/** zoom at which the globe fills ~80% of the shorter side of the map */
function fitZoom(lat = CFG.overview[1]) {
  const el = $('#map'), m = Math.max(200, Math.min(el.clientWidth || innerWidth, el.clientHeight || innerHeight));
  return clamp(Math.log2(0.8 * m * Math.PI * Math.cos(lat * Math.PI / 180) / 512), CFG.minZoom, 4);
}
/* #view=zoom/lat/lon/bearing/pitch in the address bar, so a link reopens the same view.
   Written by hand (not MapLibre's hash option) so it can pause while the map follows your location. */
function readHash() {
  const m = location.hash.match(/[#&]view=([^&]+)/); if (!m) return null;
  const [z, lat, lon, b, p] = m[1].split('/').map(Number);
  return Number.isFinite(z) && validLngLat([lon, lat]) ? { center: [lon, lat], zoom: clamp(z, CFG.minZoom, CFG.maxZoom), bearing: b || 0, pitch: clamp(p || 0, 0, CFG.maxPitch) } : null;
}
const savedView = saved.view && validLngLat(saved.view.center) && Number.isFinite(saved.view.zoom) ? saved.view : null;
const start = readHash() || savedView || { center: CFG.overview, zoom: fitZoom(), pitch: 0, bearing: 0 };
let projection = saved.projection === 'mercator' ? 'mercator' : 'globe';

/* ---------------- map ---------------- */
let map;
try {
  map = new maplibregl.Map({
    container: 'map', center: start.center, zoom: start.zoom, pitch: start.pitch, bearing: start.bearing,
    minZoom: CFG.minZoom, maxZoom: CFG.maxZoom, maxPitch: CFG.maxPitch,
    attributionControl: false, canvasContextAttributes: { antialias: true },
  });
} catch (e) {
  showStatus(`This browser could not start the 3D map (${e.message || e}). WebGL is required.`);
  throw e;
}
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: [CRAFT.credit] }), 'bottom-right');

const loc = createLocation({ map });

/* ---------------- style: OpenFreeMap light or dark, rebuilt by buildStyle() ---------------- */
let styleReady = false, styleUrl = null, tilesLoaded = 0, tileErrors = 0;
function loadStyle(theme) {
  styleReady = false; styleUrl = CFG.styles[theme]; tilesLoaded = 0; tileErrors = 0;
  map.setStyle(styleUrl, {
    diff: false, // a full swap, so 'style.load' always fires and the 3D pin is re-added
    transformStyle: (_prev, next) => buildStyle(next, { theme, projection, accuracyData: loc.accuracyData() }),
  });
}
map.on('style.load', () => {
  styleReady = true; showStatus('');
  loc.onStyleLoad();
  syncProjectionButton();
});
map.on('error', (e) => {
  const msg = (e && e.error && (e.error.message || e.error.status)) || 'unknown error';
  console.warn('[world] map error:', msg);
  if (!styleReady) showStatus(`Could not load the map style from OpenFreeMap (${msg}). Check your connection and reload.`);
  else if (e.sourceId && ++tileErrors >= 3 && !tilesLoaded) showStatus('Map tiles are not loading from OpenFreeMap right now. Check your connection, or try again later.');
});
map.on('sourcedata', (e) => { if (e.tile && e.sourceId === 'openmaptiles') { tilesLoaded++; if (tileErrors) { tileErrors = 0; showStatus(''); } } });

const theme = createTheme({
  store, control: $('#themeSwitch'),
  onChange: (t) => { loc.setTheme(t); loadStyle(t); },
});
loc.setTheme(theme.resolved);
loadStyle(theme.resolved);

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
  syncProjectionButton();
}
btnProj.addEventListener('click', () => setProjection(projection === 'globe' ? 'mercator' : 'globe'));
syncProjectionButton();

/* ---------------- camera moves ---------------- */
function goTo(p) {
  loc.stopFollowing(); // flying somewhere else ends "follow me" (tracking continues)
  const opts = { essential: true };
  if (reducedMotion()) opts.duration = 0;
  if (p.z === 'fit') { map.flyTo({ ...opts, center: p.ll, zoom: fitZoom(p.ll[1]), pitch: 0, bearing: 0 }); return; }
  if (p.bbox) { // [s, n, w, e] from the geocoder: frame areas, fly close to points
    const [s, n, w, e] = p.bbox;
    if (n - s > 0.004 || e - w > 0.004) {
      const big = n - s > 1 || e - w > 1;
      const cam = map.cameraForBounds([[w, s], [e, n]], { padding: 60, maxZoom: 17.5 });
      if (cam) { map.flyTo({ ...opts, center: cam.center, zoom: cam.zoom, pitch: big ? 0 : 55, bearing: big ? 0 : map.getBearing() }); return; }
    }
  }
  map.flyTo({ ...opts, center: p.ll, zoom: p.z || 17, pitch: p.pitch != null ? p.pitch : 60, bearing: map.getBearing() });
}

const search = createSearch({ goTo, isNarrow: () => innerWidth <= 760 });
const news = createNews({ map, loc, store }); // live news near you, or wherever you tap
const speedo = createSpeedo({ loc }); // mini speedometer while location is on

/* ---------------- zoom hint, view link and remembered view ---------------- */
const hint = $('#zoomHint');
const updateHint = () => { const z = map.getZoom(); hint.classList.toggle('off', z < 9 || z >= CFG.buildingsFrom); };
map.on('zoom', updateHint); updateHint();
function writeHash() {
  if (loc.isFollowing()) return; // the view centre is your position: keep it out of the link
  const c = map.getCenter(), h = `#view=${map.getZoom().toFixed(2)}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}/${map.getBearing().toFixed(1)}/${map.getPitch().toFixed(0)}`;
  if (location.hash !== h) history.replaceState(history.state, '', h);
}
let saveT = 0;
map.on('load', writeHash);
map.on('moveend', () => {
  writeHash();
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    if (loc.isFollowing()) return; // ...and out of storage
    const c = map.getCenter();
    store.set({ view: { center: [+c.lng.toFixed(6), +c.lat.toFixed(6)], zoom: +map.getZoom().toFixed(2), pitch: +map.getPitch().toFixed(1), bearing: +map.getBearing().toFixed(1) } });
  }, 400);
});
addEventListener('hashchange', () => { const v = readHash(); if (v) { loc.stopFollowing(); map.jumpTo(v); } });

/* ---------------- keyboard ---------------- */
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return; // never while typing
  if (e.key === '/') { e.preventDefault(); search.focus(); }
  else if (e.key === 'l' || e.key === 'L') loc.toggle();
  else if (e.key === 'g' || e.key === 'G') btnProj.click();
  else if (e.key === 'n' || e.key === 'N') news.toggle();
  else if (e.key === 'Escape' && news.N.open) news.close();
});

/* the search placeholder, shortened where the top bar is tight */
{
  const narrow = matchMedia('(max-width: 760px)'), input = $('#search');
  const fit = () => { input.placeholder = narrow.matches ? 'Search' : 'Search the world…'; };
  fit(); if (narrow.addEventListener) narrow.addEventListener('change', fit);
}

document.body.classList.add('ready');

/* debug / test hooks (?debug) */
if (/[?&]debug\b/.test(location.search)) {
  window.__w = { map, PLACES, CFG, goTo, theme, loc, setProjection, fitZoom, styleReady: () => styleReady, styleUrl: () => styleUrl, BUILDINGS_ID, search, news, speedo };
}
