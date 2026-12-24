/* Photo mode: the photoreal look of the map. Ties together the satellite style, the shaded globe, the 3D terrain and
   the textured streets, and hands over between them as you zoom. */
import { BUILDINGS_ID } from '../mapstyle.js';
import { reducedMotion } from '../util.js';
import { createGlobe } from './globe.js';
import { createCity } from './city.js';
export { buildPhotoStyle } from './photostyle.js';

export function createPhoto({ map, onChange = () => {} }) {
  const phone = Math.min(screen.width, screen.height) < 820 && matchMedia('(pointer: coarse)').matches, P = { on: false, exaggeration: 1 };
  const globe = createGlobe({ map, phone, onState: onChange }), city = createCity({ map, phone, onState: (c) => { if (c.state === 'failed') standIn(); onChange(); } });
  /** plain extruded buildings when the textured ones cannot load */
  function standIn() { try { if (P.on && city.C.state === 'failed' && map.getLayer(BUILDINGS_ID)) map.setLayoutProperty(BUILDINGS_ID, 'visibility', 'visible'); } catch (e) { /* style mid-swap */ } }

  /* Mountains are drawn in 3D. Towns stand on level ground (OpenStreetMap buildings carry no ground height), so the
     terrain eases flat while the streets rise, and comes back when you leave. */
  let last = 0;
  map.on('render', () => {
    const t = map.terrain; if (!P.on || !t) { last = 0; return; } const want = city.C.growTo ? 0 : 1; if (P.exaggeration === want) { if (t.exaggeration !== want) t.exaggeration = want; last = 0; return; }
    const now = performance.now(), dt = last ? Math.min(0.1, (now - last) / 1000) : 0.016; last = now; const st = reducedMotion() ? 1 : dt / 0.9; P.exaggeration = want > P.exaggeration ? Math.min(1, P.exaggeration + st) : Math.max(0, P.exaggeration - st); t.exaggeration = P.exaggeration; map.triggerRepaint();
  });

  /* between orbit and street level the space above the horizon is sky, not stars (drawn in CSS behind the map) */
  const sky = document.createElement('div'); sky.id = 'photoSky'; map.getContainer().prepend(sky);
  const syncSky = () => { sky.style.opacity = P.on ? String(Math.round(Math.min(1, Math.max(0, (map.getZoom() - 4.6) / 2)) * 100) / 100) : '0'; }; map.on('zoom', syncSky);

  return {
    globe, city, P, phone,
    setLook(theme) { const l = theme === 'dark' ? 'night' : 'day'; globe.setLook(l); city.setLook(l); },
    setOn(v) { P.on = v; P.exaggeration = 1; globe.setOn(v); city.setOn(v); syncSky(); if (v) { globe.load(); if (map.getZoom() > 8) city.load(); } },
    onStyleLoad() { if (!P.on) return; globe.attach(); city.attach(); city.update(); standIn(); },
    /** streets load on approach, so a look at the globe stays light */
    onZoom() { if (P.on && city.C.state === 'idle' && map.getZoom() > 8) city.load(); },
  };
}
