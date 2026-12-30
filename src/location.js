/* Live location: the browser's Geolocation API (watchPosition), a blue dot with a GPS-accuracy
   circle, follow mode, and the Starship pin (craft.js) flying above you.
   This module never sends your position anywhere, and while the map follows you it is kept out of the
   #view link and the saved view (main.js asks isFollowing()). Two features outside it can: "News near
   you" (news.js) sends a position rounded to about 1 km to the reverse geocoder, and live flights (flights/feed.js) send
   the middle of the map, rounded the same way, to their relay. Both panels say so. */
import { $, compass, circle, distM, bearingDeg, reducedMotion, EMPTY_FC } from './util.js';
import { ACC_SOURCE } from './mapstyle.js';
import { createCraft } from './craft.js';

const LABEL = {
  off: 'Show my location (L)',
  wait: 'Finding your location… (tap to cancel)',
  follow: 'Following your location (tap to stop)',
  free: 'Centre on my location',
  error: 'Location unavailable (tap to try again)',
};
const STILL_MS = 20000; // no movement for this long: back to "parked"

export function createLocation({ map }) {
  const LOC = {
    watch: null,
    on: false,
    follow: false,
    fix: null,
    prev: null,
    heading: null,
    lastHeading: null,
    movedAt: 0,
    first: false,
    shown: false,
  };
  const listeners = new Set(); // other modules (news near you, the speedometer) hear about each fix, and null when it stops

  /* ---- the DOM pin: a flat cartoon rocket over the dot. It stands in until the 3D Starship is ready
     (or if the model cannot load); the dot itself always stays. Markers hide on the far side of the globe. */
  const meEl = document.createElement('div');
  meEl.className = 'me';
  meEl.setAttribute('aria-hidden', 'true');
  meEl.innerHTML = `<div class="me-rocket"><svg viewBox="0 0 40 66" width="36" height="59">
    <path class="me-flame" d="M14 50 Q20 70 26 50 Z" fill="#FF9F0A"/><path class="me-flame" d="M17 50 Q20 62 23 50 Z" fill="#FFE27A"/>
    <path d="M11 33 L3 48 Q3 50 5 50 L11 47 Z M29 33 L37 48 Q37 50 35 50 L29 47 Z" fill="#E5484D" stroke="#1D1D1F" stroke-width="1.2" stroke-linejoin="round"/>
    <rect x="15" y="46" width="10" height="5" rx="1.5" fill="#8E8E93" stroke="#1D1D1F" stroke-width="1.2"/>
    <path d="M20 2 C30 12 31 28 29 47 L11 47 C9 28 10 12 20 2 Z" fill="#F5F5F7" stroke="#1D1D1F" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M20 2 C25.4 7.4 28.3 13 29.5 18 L10.5 18 C11.7 13 14.6 7.4 20 2 Z" fill="#E5484D" stroke="#1D1D1F" stroke-width="1.4" stroke-linejoin="round"/>
    <circle cx="20" cy="29" r="5" fill="#0A84FF" stroke="#1D1D1F" stroke-width="1.4"/><circle cx="18.4" cy="27.4" r="1.5" fill="#fff" opacity=".85"/>
    <rect x="18.6" y="38" width="2.8" height="11" rx="1.4" fill="#E5484D" stroke="#1D1D1F" stroke-width="1"/></svg></div><div class="me-dot"></div>`;
  const meMarker = new maplibregl.Marker({ element: meEl, anchor: 'center' });

  const craft = createCraft({
    map,
    getFix: () => LOC.fix,
    getHeading: () => (LOC.heading != null ? LOC.heading : LOC.lastHeading != null ? LOC.lastHeading : 0),
    isMoving: () => LOC.heading != null,
    onChange: showCraft,
  });

  /* ---- the ◎ button, as a map control under the zoom buttons ---- */
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'w-locate';
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="2"/><circle class="fill" cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  map.addControl(
    {
      onAdd() {
        const d = document.createElement('div');
        d.className = 'maplibregl-ctrl maplibregl-ctrl-group';
        d.appendChild(btn);
        return d;
      },
      onRemove() {},
    },
    'top-right',
  );
  function setState(s) {
    btn.dataset.state = s;
    btn.title = LABEL[s];
    btn.setAttribute('aria-label', LABEL[s]);
    btn.setAttribute('aria-pressed', String(s === 'follow' || s === 'free' || s === 'wait'));
  }
  setState('off');

  const chipEl = $('#locChip');
  function chip(text, kind) {
    chipEl.textContent = text || '';
    chipEl.hidden = !text;
    chipEl.className = kind || '';
  }
  const chipText = () =>
    `You are here · ±${Math.round(LOC.fix.acc)} m${LOC.heading != null ? ` · heading ${compass(LOC.heading)}` : ''}${craft.note()}`;

  /** accuracy circle data, also read by the style builder so it survives theme switches */
  const accuracyData = () => (LOC.fix ? circle(LOC.fix.ll, LOC.fix.acc) : EMPTY_FC);
  function pushAccuracy() {
    const src = map.getSource(ACC_SOURCE);
    if (src) src.setData(accuracyData());
  }

  function centreOnMe(first) {
    if (!LOC.fix) return;
    const o = { center: LOC.fix.ll, essential: true };
    if (reducedMotion()) o.duration = 0;
    if (first) map.flyTo({ ...o, zoom: Math.max(map.getZoom(), 16.5), pitch: Math.max(map.getPitch(), 45) });
    else map.easeTo({ ...o, duration: o.duration === 0 ? 0 : 600 });
  }

  function onFix(pos) {
    if (!LOC.on) return;
    const c = pos.coords,
      now = Date.now();
    // speed: the device's own (Doppler) speed in m/s when it reports one, else null; t: when the fix was taken
    const fix = {
      ll: [c.longitude, c.latitude],
      acc: Math.max(1, c.accuracy || 0),
      speed: Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null,
      course: Number.isFinite(c.heading) && c.heading >= 0 ? c.heading : null,
      t: Number.isFinite(pos.timestamp) ? pos.timestamp : now,
    };
    // direction of travel: the device's own course while it is moving, else the bearing since the last clearly separate fix
    if (Number.isFinite(c.heading) && (c.speed == null || c.speed > 0.7)) {
      LOC.heading = LOC.lastHeading = c.heading;
      LOC.movedAt = now;
      LOC.prev = fix;
    } else if (!LOC.prev) LOC.prev = fix;
    else if (distM(LOC.prev.ll, fix.ll) > Math.max(8, 0.5 * (fix.acc + LOC.prev.acc))) {
      LOC.heading = LOC.lastHeading = bearingDeg(LOC.prev.ll, fix.ll);
      LOC.movedAt = now;
      LOC.prev = fix;
    }
    if (LOC.heading != null && now - LOC.movedAt > STILL_MS) LOC.heading = null; // parked: engines off, keeps its last direction
    LOC.fix = fix;
    meMarker.setLngLat(fix.ll);
    if (!LOC.shown) {
      meMarker.addTo(map);
      LOC.shown = true;
    }
    const moving = LOC.heading != null;
    meEl.classList.toggle('moving', moving);
    if (moving) {
      meMarker.setRotationAlignment('map');
      meMarker.setPitchAlignment('map');
      meMarker.setRotation(LOC.heading);
    } else {
      meMarker.setRotationAlignment('viewport');
      meMarker.setPitchAlignment('viewport');
      meMarker.setRotation(0);
    }
    pushAccuracy();
    chip(chipText());
    if (LOC.follow && (LOC.first || !map.isMoving())) centreOnMe(LOC.first);
    LOC.first = false;
    setState(LOC.follow ? 'follow' : 'free');
    if (!document.body.classList.contains('driving')) craft.load(); // if it is not here yet: after a drive, or a lost connection
    map.triggerRepaint();
    for (const fn of listeners) {
      try {
        fn(fix);
      } catch (e) {
        console.warn('[world] location listener:', e);
      }
    }
  }
  function onErr(err) {
    if (!LOC.on) return;
    if (err.code === 1) {
      stop();
      setState('error');
      chip(
        'Location is blocked for this page. Allow location for this site in your browser settings, then tap ◎ again.',
        'err',
      );
      return;
    }
    if (!LOC.fix) setState('wait');
    chip(
      err.code === 3
        ? 'Still looking for your position…'
        : 'Your position is unavailable right now (no GPS or network fix). Still trying…',
      'warn',
    );
  }
  /** quiet: only listen; the map does not move to you (the car does: drive/followme.js) */
  function start(quiet = false) {
    if (!('geolocation' in navigator)) {
      setState('error');
      chip('This browser has no location service.', 'err');
      return;
    }
    if (!window.isSecureContext) {
      setState('error');
      chip('Location needs a secure (https) page.', 'err');
      return;
    }
    // until you move: side-on, nose to the right of the screen
    Object.assign(LOC, {
      on: true,
      follow: !quiet,
      first: !quiet,
      fix: null,
      prev: null,
      heading: null,
      lastHeading: (map.getBearing() + 450) % 360,
    });
    craft.resetYaw();
    setState('wait');
    chip('Finding your location…');
    if (!quiet) craft.load(true); // fetch three.js + the Starship while the GPS warms up
    LOC.watch = navigator.geolocation.watchPosition(onFix, onErr, {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 20000,
    });
  }
  function stop() {
    for (const fn of listeners) {
      try {
        fn(null);
      } catch (e) {
        console.warn('[world] location listener:', e);
      }
    }
    if (LOC.watch != null) navigator.geolocation.clearWatch(LOC.watch);
    Object.assign(LOC, { watch: null, on: false, follow: false, fix: null, prev: null, heading: null });
    if (LOC.shown) {
      meMarker.remove();
      LOC.shown = false;
    }
    pushAccuracy();
    setState('off');
    chip('');
    map.triggerRepaint(); // clears the 3D craft
  }
  function stopFollowing() {
    if (LOC.on && LOC.follow) {
      LOC.follow = false;
      setState(LOC.fix ? 'free' : 'wait');
    }
  }

  btn.addEventListener('click', () => {
    if (!LOC.on) return start(false);
    if (LOC.fix && !LOC.follow) {
      LOC.follow = true;
      LOC.first = false;
      centreOnMe(true);
      setState('follow');
      return;
    }
    stop();
  });
  map.on('dragstart', stopFollowing); // you took the map: the dot keeps moving, the view stays yours
  map.on('zoomend', () => {
    if (LOC.fix && craft.ready()) chip(chipText());
  });

  function showCraft() {
    meEl.classList.toggle('has3d', craft.ready()); // the flat rocket stands in while loading or if the model fails
    if (LOC.fix) chip(chipText());
    map.triggerRepaint();
  }

  return {
    toggle: () => btn.click(),
    /** turn location on if it is off (never off); the caller hears the fix through onFix */
    ensureOn({ quiet = false } = {}) {
      if (!LOC.on) start(quiet);
      return LOC.on;
    },
    /** the map follows you again, from where it is */
    resume() {
      if (!LOC.on) return;
      LOC.follow = true;
      LOC.first = false;
      setState(LOC.fix ? 'follow' : 'wait');
      craft.load();
    },
    onFix(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getFix: () => LOC.fix,
    isOn: () => LOC.on,
    stopFollowing,
    isFollowing: () => LOC.on && LOC.follow,
    accuracyData,
    onStyleLoad() {
      craft.attach();
    },
    setTheme: (t) => craft.setTheme(t),
    craft,
    LOC,
    meMarker,
    button: btn,
  };
}
