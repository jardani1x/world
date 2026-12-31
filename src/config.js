/* Static configuration: data sources, places, per-theme look, the Starship pin. No behaviour here. */

export const CFG = {
  // OpenFreeMap: free OpenStreetMap vector tiles in the OpenMapTiles schema, no API key
  styles: {
    light: 'https://tiles.openfreemap.org/styles/liberty',
    dark: 'https://tiles.openfreemap.org/styles/dark',
  },
  geocoder: 'https://nominatim.openstreetmap.org/search',
  store: 'world-3d',
  buildingsFrom: 13, // OpenMapTiles carries buildings from z13
  minZoom: 0,
  maxZoom: 20.5,
  maxPitch: 85,
  overview: [103.8, 12], // first visit: the globe, centred near Singapore
};

/* Live news. The place is named with OpenStreetMap Nominatim's reverse geocoder. Headlines come from
   news/<cc>.json on this site (Google News, refreshed hourly by a GitHub Action), with a live local search
   from the GDELT Project's DOC 2.0 API on top when it answers (one request every 5 s per network). */
export const NEWS = {
  api: 'https://api.gdeltproject.org/api/v2/doc/doc',
  reverse: 'https://nominatim.openstreetmap.org/reverse',
  timespan: '7d', // newest first within the last 7 days
  maxRecords: 40,
  minStories: 5, // fewer than this for a place: widen to the area around it
  gapMs: 5500, // GDELT asks for at most one request every 5 s
  cacheMs: 5 * 60e3,
  refreshMs: 10 * 60e3, // "live": re-check while the panel is open (GDELT updates every 15 min)
  nearMoveM: 1000,
  nearEveryMs: 2 * 60e3, // near you: re-check after you move 1 km, at most every 2 min
  nearRoundDp: 2, // your position goes to the geocoder rounded to 2 decimals (~1 km)
  clickMs: 280, // wait this long after a click, so a double-click zoom does not also fetch news
  timeoutMs: 25000, // GDELT answers have been reported taking 20+ s at busy times
  snapshots: 'news', // news/<cc>.json, published hourly with the site by .github/workflows/pages.yml
  snapshotCacheMs: 5 * 60e3,
  gdeltPauseMs: 10 * 60e3, // after GDELT fails, leave it alone this long (the headlines still show)
};

/* Live flights. The free feeds of aircraft positions do not answer web pages, so a small relay passes them on:
   relay/flights.mjs (relay/README.md). This is the site's own, a Supabase function; it serves every visitor who taps the
   plane button. Someone with a relay of their own can put its address in the panel, and it is then used in that browser.
   Left empty, the panel asks for one. */
export const FLIGHTS = { relay: 'https://whbuaotkmppyealztkhn.supabase.co/functions/v1/flights' };

/* Real 3D: Google's Photorealistic 3D Tiles. A key here is used by every visitor, is visible to everyone, and its use is billed to
   whoever owns it: restrict it to this website and to the Map Tiles API, and lower its daily quota. Left empty, the panel asks each
   visitor for a key of their own. */
export const REAL = { key: '' };

/* Places to fly to. ll = [lon, lat]. Coordinates are camera targets, accurate to roughly 100 m.
   z: 'fit' sizes the globe to the screen. */
export const PLACES = [
  {
    id: 'world',
    name: 'Whole world',
    sub: 'Globe overview',
    ll: CFG.overview,
    z: 'fit',
    pitch: 0,
    alias: 'globe earth overview zoom out planet',
  },
  {
    id: 'marina-bay',
    name: 'Marina Bay Sands',
    sub: 'Singapore',
    ll: [103.8607, 1.2834],
    z: 16,
    pitch: 62,
    alias: 'mbs singapore cbd raffles',
  },
  {
    id: 'starbase',
    name: 'Starbase',
    sub: 'SpaceX Starship launch site · Texas',
    ll: [-97.1567, 25.997],
    z: 15.6,
    alias: 'spacex boca chica starship launch pad olm mechazilla',
  },
  {
    id: 'lc39a',
    name: 'Launch Complex 39A',
    sub: 'Kennedy Space Center · Florida',
    ll: [-80.6044, 28.6084],
    z: 15.6,
    alias: 'spacex nasa kennedy cape canaveral falcon apollo',
  },
  {
    id: 'manhattan',
    name: 'Midtown Manhattan',
    sub: 'New York · Empire State Building',
    ll: [-73.9857, 40.7484],
    z: 15.8,
    pitch: 62,
    alias: 'new york nyc usa empire state',
  },
  {
    id: 'chicago',
    name: 'The Loop',
    sub: 'Chicago · Willis Tower',
    ll: [-87.633, 41.8805],
    z: 15.6,
    pitch: 62,
    alias: 'usa willis sears',
  },
  {
    id: 'sf',
    name: 'Financial District',
    sub: 'San Francisco · Salesforce Tower',
    ll: [-122.3985, 37.7915],
    z: 15.8,
    alias: 'usa california bay area',
  },
  {
    id: 'london',
    name: 'The Shard',
    sub: 'London',
    ll: [-0.0865, 51.5045],
    z: 15.8,
    alias: 'uk england city of london',
  },
  {
    id: 'paris',
    name: 'Eiffel Tower',
    sub: 'Paris',
    ll: [2.2945, 48.8584],
    z: 16,
    alias: 'france tour eiffel',
  },
  {
    id: 'dubai',
    name: 'Burj Khalifa',
    sub: 'Dubai',
    ll: [55.2744, 25.1972],
    z: 15.6,
    pitch: 65,
    alias: 'uae downtown',
  },
  {
    id: 'kl',
    name: 'Petronas Towers',
    sub: 'Kuala Lumpur',
    ll: [101.7117, 3.1579],
    z: 16,
    pitch: 62,
    alias: 'malaysia klcc',
  },
  {
    id: 'hongkong',
    name: 'Central',
    sub: 'Hong Kong · Victoria Harbour',
    ll: [114.1588, 22.284],
    z: 15.8,
    pitch: 62,
    alias: 'hk ifc',
  },
  {
    id: 'shanghai',
    name: 'Lujiazui',
    sub: 'Shanghai · Pudong',
    ll: [121.503, 31.236],
    z: 15.6,
    pitch: 62,
    alias: 'china shanghai tower pearl',
  },
  {
    id: 'tokyo',
    name: 'Nishi-Shinjuku',
    sub: 'Tokyo',
    ll: [139.693, 35.6905],
    z: 15.8,
    alias: 'japan shinjuku',
  },
  {
    id: 'sydney',
    name: 'Sydney Opera House',
    sub: 'Sydney',
    ll: [151.2153, -33.8568],
    z: 15.8,
    alias: 'australia harbour bridge',
  },
];

/* Per-theme look. Building colour deepens with height; the light keeps shaded walls readable. */
const zoomFade = ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0]; // atmosphere halo on the globe, gone when close in
export const THEMES = {
  light: {
    buildings: ['#EEEBE6', 12, '#E6E2DC', 40, '#DAD6D0', 90, '#C9CED6', 180, '#B7C0CC'],
    light: { anchor: 'viewport', position: [1.15, 210, 30], color: '#FFFFFF', intensity: 0.32 },
    sky: {
      'sky-color': '#7FB2E8',
      'horizon-color': '#E4EEF7',
      'fog-color': '#EEF2F6',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.6,
      'atmosphere-blend': zoomFade,
    },
    accuracy: '#0A84FF',
    craft: { sun: 2.4, hemi: 0.7, env: 1.0, sky: 0xdfe9f3, ground: 0x8a8a80 },
    themeColor: '#F5F5F7',
  },
  dark: {
    buildings: ['#2A2E35', 12, '#2F343C', 40, '#363D48', 90, '#404A58', 180, '#4E5A6C'],
    light: { anchor: 'viewport', position: [1.15, 210, 30], color: '#C9D4FF', intensity: 0.38 },
    sky: {
      'sky-color': '#0A1630',
      'horizon-color': '#1B3460',
      'fog-color': '#0D1118',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.6,
      'atmosphere-blend': zoomFade,
    },
    accuracy: '#0A84FF',
    craft: { sun: 1.9, hemi: 0.45, env: 0.75, sky: 0x8aa0c8, ground: 0x202020 },
    themeColor: '#0B0D12',
  },
};

/* The location pin: the Starship + Super Heavy stack.
   "SpaceX Starship Block 3" by Clarence365, CC BY 4.0, simplified (see the README's credits). */
export const CRAFT = {
  label: 'Starship',
  url: 'assets/starship-far.glb', // enough while it is small on the screen
  near: { url: 'assets/starship.glb', px: 300 }, // fetched when it is first drawn longer than this
  lengthM: 124, // V3 stack
  minPx: 100, // never drawn shorter than this on screen
  altM: 120, // flies this high above you (clear of most buildings), or half its drawn length if that is more
  credit:
    'Starship: <a href="https://sketchfab.com/3d-models/spacex-starship-block-3-6f6c6f88a3eb4b4d822fdca66733fbb2" target="_blank" rel="noopener">“SpaceX Starship Block 3”</a> by <a href="https://sketchfab.com/clarence365" target="_blank" rel="noopener">Clarence365</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, simplified',
};
