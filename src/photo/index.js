/* Photo mode: the photoreal look of the map. Ties together the satellite style, the shaded globe, the 3D terrain and
   the textured streets, and hands over between them as you zoom. */
import { BUILDINGS_ID } from '../mapstyle.js';
import { reducedMotion } from '../util.js';
import { createGlobe } from './globe.js';
import { createCity } from './city.js';
import { createLife } from './life.js';
import { createFlights } from './flights.js';
import { createCinema } from './cinema.js';
import { tuneStyle } from './photostyle.js';
import { overhead } from '../sun/sky.js';
export { buildPhotoStyle } from './photostyle.js';

export function createPhoto({ map, onChange = () => {} }) {
  const phone = Math.min(screen.width, screen.height) < 820 && matchMedia('(pointer: coarse)').matches,
    P = { on: false, exaggeration: 1 };
  const globe = createGlobe({ map, phone, onState: onChange }),
    city = createCity({
      map,
      phone,
      onState: (c) => {
        if (c.state === 'failed' || c.state === 'ready') standIn();
        onChange();
      },
    });
  const life = createLife({ map, phone, city, onState: onChange }),
    flights = createFlights({ map, phone }),
    cinema = createCinema({ map, phone, city });
  P.life = P.sky = true;
  /** plain extruded buildings for as long as the textured ones cannot load */
  function standIn() {
    try {
      const want = city.C.state === 'failed' ? 'visible' : 'none';
      if (P.on && map.getLayer(BUILDINGS_ID) && map.getLayoutProperty(BUILDINGS_ID, 'visibility') !== want)
        map.setLayoutProperty(BUILDINGS_ID, 'visibility', want);
    } catch {
      /* style mid-swap */
    }
  }

  /* Mountains are drawn in 3D. Towns stand on level ground (OpenStreetMap buildings carry no ground height), so the
     terrain eases flat while the streets rise, and comes back when you leave. */
  let last = 0,
    turn = 0;
  map.on('render', () => {
    // every picture when it is missing (a new style, a graphics reset), now and then to keep it above layers added since
    if (P.on && city.C.view && (!cinema.attached() || !(turn++ % 15))) cinema.attach();
    const t = map.terrain;
    if (!P.on || !t) {
      last = 0;
      return;
    }
    const want = city.C.drive ? (city.C.hills ? 1 : 0) : city.C.growTo ? 0 : 1;
    if (P.exaggeration === want) {
      if (t.exaggeration !== want) t.exaggeration = want;
      last = 0;
      return;
    }
    const now = performance.now(),
      dt = last ? Math.min(0.1, (now - last) / 1000) : 0.016;
    last = now;
    const st = reducedMotion() ? 1 : dt / 0.9;
    P.exaggeration =
      want > P.exaggeration ? Math.min(1, P.exaggeration + st) : Math.max(0, P.exaggeration - st);
    t.exaggeration = P.exaggeration;
    map.triggerRepaint();
  });

  /* between orbit and street level the space above the horizon is sky, not stars (drawn in CSS behind the map) */
  const sky = document.createElement('div');
  sky.id = 'photoSky';
  map.getContainer().prepend(sky);
  const syncSky = () => {
    sky.style.opacity = P.on
      ? String(Math.round(Math.min(1, Math.max(0, (map.getZoom() - 4.6) / 2)) * 100) / 100)
      : '0';
  };
  map.on('zoom', syncSky);

  /* Each part is fetched when a view first needs it, so a look at the globe stays light: the streets on approach, and what moves
     only while that is switched on. A part that failed is asked for again (util.js, loadOnce, spaces the attempts out). */
  let skyWaits = false;
  function fetchParts(now = false) {
    if (!P.on) return;
    const z = map.getZoom(),
      missing = (part) => part.state === 'idle' || part.state === 'failed';
    if (missing(globe.E)) globe.load(now);
    if (z > 8 && missing(city.C)) city.load(now);
    if (!P.life) return;
    if (z > 8.5 && missing(life.L)) life.load(now);
    if (P.sky && z < 9.7 && missing(flights.Q) && !skyWaits) {
      skyWaits = true;
      globe
        .load()
        .then(() => flights.load(now))
        .then(() => (skyWaits = false));
    }
  }
  addEventListener('online', () => {
    fetchParts(true);
    city.retry();
  });
  setInterval(() => document.hidden || fetchParts(), 15e3);

  /** switch the moving things to match */
  function moving() {
    const v = P.on && P.life;
    if (life.L.on !== v) life.setOn(v);
    if (city.C.trains !== v) city.setTrains(v);
    if (flights.Q.on !== (v && P.sky)) flights.setOn(v && P.sky);
    life.L.sky = P.sky;
    fetchParts();
  }

  /** the real sun and moon over the middle of the map: { ms, sun, moon }, or null for light and dark mode's own light */
  let sky0 = null;
  function setSun(s) {
    sky0 = s;
    city.setSun(s);
    const dir = s && overhead(s.ms);
    globe.setSun(dir);
    flights.setSun(dir, city.C.light.night);
    tune();
  }
  const tune = () => {
    if (P.on) tuneStyle(map, sky0 && city.C.light, sky);
  };

  return {
    setSun,
    globe,
    city,
    life,
    flights,
    cinema,
    P,
    phone,
    setLook(theme) {
      const l = theme === 'dark' ? 'night' : 'day';
      globe.setLook(l);
      city.setLook(l);
      flights.setLook(l);
    },
    setOn(v) {
      P.on = v;
      P.exaggeration = 1;
      globe.setOn(v);
      city.setOn(v);
      syncSky();
      moving();
      if (!v) cinema.detach();
    },
    /** cars, people, animals, birds and planes: on or off */
    setLife(v) {
      P.life = v;
      moving();
    },
    /** the simulated airliners make room for the real ones while live flights are on */
    setSky(v) {
      P.sky = v;
      moving();
    },
    onStyleLoad() {
      if (!P.on) return;
      tune();
      globe.attach();
      city.attach();
      city.update();
      if (P.life) {
        if (P.sky) flights.attach();
        life.attach();
      }
      standIn();
    },
    onZoom: () => fetchParts(),
  };
}
