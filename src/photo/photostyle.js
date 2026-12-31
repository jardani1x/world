/* The photoreal map style: worldwide satellite pictures and 3D terrain under the usual OpenStreetMap labels. Pure function. */
import { css } from '../sun/sky.js';
import { THEMES } from '../config.js';
import { ACC_SOURCE, buildingsLayer } from '../mapstyle.js';

export const PHOTO = {
  // Sentinel-2 cloudless by EOX: the whole planet at 10 m, free for non-commercial use with attribution (CC BY-NC-SA 4.0)
  satellite: {
    tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg'],
    maxzoom: 14,
    attribution:
      '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> by <a href="https://eox.at" target="_blank" rel="noopener">EOX</a> (Copernicus Sentinel data 2024)',
  },
  // NASA Blue Marble and Earth at Night: public domain
  marble: {
    tiles: [
      'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg',
    ],
    maxzoom: 8,
    attribution: 'NASA <a href="https://www.earthdata.nasa.gov/gibs" target="_blank" rel="noopener">GIBS</a>',
  },
  lights: {
    tiles: [
      'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg',
    ],
    maxzoom: 8,
  },
  // Mapzen/Tilezen elevation on AWS Open Data
  terrain: {
    tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
    maxzoom: 13,
    attribution:
      '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain: Tilezen</a>',
  },
};
const SKY = {
  light: {
    'sky-color': '#5E93CF',
    'horizon-color': '#C3D3E2',
    'fog-color': '#B7C6D4',
    'sky-horizon-blend': 0.75,
    'horizon-fog-blend': 0.55,
    'fog-ground-blend': 0.86,
    'atmosphere-blend': 0,
  },
  dark: {
    'sky-color': '#060A16',
    'horizon-color': '#2A2230',
    'fog-color': '#12131C',
    'sky-horizon-blend': 0.7,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.8,
    'atmosphere-blend': 0,
  },
};
export function buildPhotoStyle(next, { theme, projection, accuracyData, realSun = false }) {
  const night = theme === 'dark',
    T = THEMES[theme] || THEMES.light,
    zoom = ['zoom'];
  const src = (s) => ({
    type: 'raster',
    tileSize: 256,
    tiles: s.tiles,
    maxzoom: s.maxzoom,
    ...(s.attribution ? { attribution: s.attribution } : {}),
  });
  const labels = (Array.isArray(next.layers) ? next.layers : [])
    .filter((l) => l.type === 'symbol')
    .map((l) => {
      const p = { ...(l.paint || {}) };
      if ((l.layout || {})['text-field'] != null) {
        p['text-color'] = '#FFFFFF';
        p['text-halo-color'] = night ? 'rgba(0,0,0,.72)' : 'rgba(14,22,34,.66)';
        p['text-halo-width'] = 1.3;
        p['text-halo-blur'] = 0.6;
      }
      return { ...l, paint: p };
    });
  const sat = {
    'raster-fade-duration': 250,
    'raster-resampling': 'linear',
    ...(night
      ? { 'raster-brightness-max': 0.25, 'raster-saturation': -0.35, 'raster-contrast': 0.1 }
      : { 'raster-saturation': 0.06, 'raster-contrast': 0.06 }),
  };
  return {
    ...next,
    projection: { type: projection === 'mercator' ? 'mercator' : 'globe' },
    sky: { ...SKY[theme] },
    light: { ...T.light },
    terrain: { source: 'terrain', exaggeration: 1 },
    sources: {
      ...(next.sources || {}),
      marble: src(PHOTO.marble),
      satellite: src(PHOTO.satellite),
      ...(night || realSun ? { lights: src(PHOTO.lights) } : {}),
      terrain: { type: 'raster-dem', encoding: 'terrarium', tileSize: 256, ...PHOTO.terrain },
      [ACC_SOURCE]: { type: 'geojson', data: accuracyData },
    },
    layers: [
      { id: 'photo-space', type: 'background', paint: { 'background-color': night ? '#02040A' : '#0B1E33' } },
      { id: 'photo-marble', type: 'raster', source: 'marble', maxzoom: 9, paint: { ...sat } },
      {
        id: 'photo-satellite',
        type: 'raster',
        source: 'satellite',
        minzoom: 5,
        paint: { ...sat, 'raster-opacity': ['interpolate', ['linear'], zoom, 5, 0, 6.5, 1] },
      },
      ...(night || realSun
        ? [
            {
              id: 'photo-lights',
              type: 'raster',
              source: 'lights',
              maxzoom: 12,
              paint: {
                'raster-fade-duration': 250,
                'raster-opacity': ['interpolate', ['linear'], zoom, 7, 0.86, 11, 0],
              },
            },
          ]
        : []),
      {
        id: 'me-acc-fill',
        type: 'fill',
        source: ACC_SOURCE,
        paint: { 'fill-color': T.accuracy, 'fill-opacity': 0.16 },
      },
      {
        id: 'me-acc-line',
        type: 'line',
        source: ACC_SOURCE,
        paint: { 'line-color': T.accuracy, 'line-opacity': 0.75, 'line-width': 1.4 },
      },
      // stand-in for devices where the textured streets cannot load; hidden otherwise
      ...(next.sources && next.sources.openmaptiles
        ? [
            {
              ...buildingsLayer('openmaptiles', ['!', ['has', 'hide_3d']], T.buildings),
              layout: { visibility: 'none' },
            },
          ]
        : []),
      ...labels,
    ],
  };
}

/** satellite pictures, horizon and city lights under the real sun; light: city.js' C.light. Without it the style keeps its own colours */
export function tuneStyle(map, light, sky) {
  if (!light) {
    sky.style.background = '';
    return;
  }
  if (!map.style || !map.getLayer('photo-satellite')) return;
  const n = light.night,
    set = (id, k, v) => {
      const old = map.getPaintProperty(id, k);
      if (typeof old !== 'number' || Math.abs(old - v) > 0.012) map.setPaintProperty(id, k, v);
    };
  for (const id of ['photo-satellite', 'photo-marble']) {
    set(id, 'raster-brightness-max', Math.round(light.dim * 200) / 200);
    set(id, 'raster-saturation', 0.06 - 0.41 * n);
    set(id, 'raster-contrast', 0.06 + 0.04 * n);
  }
  if (map.getLayer('photo-lights')) {
    const seen = n > 0.05 ? 'visible' : 'none';
    if (map.getLayoutProperty('photo-lights', 'visibility') !== seen)
      map.setLayoutProperty('photo-lights', 'visibility', seen);
    if (n > 0.05)
      map.setPaintProperty('photo-lights', 'raster-opacity', [
        'interpolate',
        ['linear'],
        ['zoom'],
        7,
        0.86 * n,
        11,
        0,
      ]);
  }
  // the zenith and the rim of the computed sky, for the zooms where the streets do not draw their own
  const top = css(
      light.sky.map((v, k) => v * [0.22, 0.36, 0.62][k] * (1 - 0.55 * n)),
      light.exposure,
    ),
    rim = css(light.haze, light.exposure);
  map.setSky({
    'sky-color': top,
    'horizon-color': rim,
    'fog-color': rim,
    'sky-horizon-blend': 0.75,
    'horizon-fog-blend': 0.55,
    'fog-ground-blend': 0.86,
    'atmosphere-blend': 0,
  });
  sky.style.background = `linear-gradient(${top} 0, ${rim} 42%, ${rim})`;
}
