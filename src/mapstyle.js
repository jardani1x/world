/* Turns an OpenFreeMap style into this app's style, before MapLibre draws a frame of it:
   - the style's own 3D buildings (if any) are replaced by one height-shaded layer that starts at z13
   - projection (globe or flat), sky/atmosphere and light for the current theme
   - the location accuracy circle, so it survives theme switches with its current data
   Pure function of its inputs: used for the first load and for every theme switch. */
import { CFG, THEMES } from './config.js';

export const BUILDINGS_ID = 'w-3d';
export const ACC_SOURCE = 'me-acc';

/** plain height-shaded OpenStreetMap buildings, growing out of the ground between z13 and z14 */
export function buildingsLayer(source, filter, colors) {
  const h = ['coalesce', ['get', 'render_height'], 6],
    z0 = CFG.buildingsFrom;
  return {
    id: BUILDINGS_ID,
    type: 'fill-extrusion',
    source,
    'source-layer': 'building',
    minzoom: z0,
    filter,
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], h, 0, ...colors],
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], z0, 0, z0 + 1, h],
      'fill-extrusion-base': [
        'interpolate',
        ['linear'],
        ['zoom'],
        z0,
        0,
        z0 + 1,
        ['coalesce', ['get', 'render_min_height'], 0],
      ],
      'fill-extrusion-opacity': 0.95,
      'fill-extrusion-vertical-gradient': true,
    },
  };
}

export function buildStyle(next, { theme, projection, accuracyData }) {
  const T = THEMES[theme] || THEMES.light;
  const layers = Array.isArray(next.layers) ? next.layers.slice() : [];
  const sources = { ...(next.sources || {}) };

  // the vector source that carries OSM buildings (OpenMapTiles: source-layer "building")
  const bLayers = layers.filter((l) => l['source-layer'] === 'building');
  const sourceId =
    (bLayers[0] && bLayers[0].source) ||
    Object.keys(sources).find((k) => sources[k] && sources[k].type === 'vector') ||
    null;

  const old = layers.filter((l) => l.type === 'fill-extrusion' && l['source-layer'] === 'building');
  const filter = (old[0] && old[0].filter) || ['!', ['has', 'hide_3d']]; // hide_3d: parts drawn by a parent outline
  const kept = layers.filter((l) => !old.includes(l));
  // keep the style's stacking: where its own 3D layer was, else under the first label layer, else on top
  let before;
  if (old.length) before = layers.slice(0, layers.indexOf(old[0])).filter((l) => !old.includes(l)).length;
  else {
    before = kept.findIndex((l) => l.type === 'symbol');
    if (before < 0) before = kept.length;
  }

  const add = [];
  sources[ACC_SOURCE] = { type: 'geojson', data: accuracyData };
  add.push(
    {
      id: 'me-acc-fill',
      type: 'fill',
      source: ACC_SOURCE,
      paint: { 'fill-color': T.accuracy, 'fill-opacity': 0.14 },
    },
    {
      id: 'me-acc-line',
      type: 'line',
      source: ACC_SOURCE,
      paint: { 'line-color': T.accuracy, 'line-opacity': 0.6, 'line-width': 1.2 },
    },
  );
  if (sourceId) {
    add.push(buildingsLayer(sourceId, filter, T.buildings));
  }
  kept.splice(before, 0, ...add);

  return {
    ...next,
    sources,
    layers: kept,
    projection: { type: projection === 'mercator' ? 'mercator' : 'globe' },
    sky: { ...T.sky },
    light: { ...T.light },
  };
}
