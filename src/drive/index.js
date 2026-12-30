/* Driving: a car on the real streets of the map. This module runs the show; the parts are
     physics.js  Jolt Physics: suspension, engine, gears, tyres, crashes
     nav.js      Recast Navigation: the self-driver, routes and the way back to the road
     followme.js the car goes where you go: your GPS, matched to the streets, tells the self-driver where to be
     relief.js   Terrain3D's method, rebuilt for the web: height maps, a clipmap of rings, collision made around the car
     streets.js  what lies under and around the car · carview.js  the car · hud.js  the driving screen · sound.js  its sounds
   Nothing here is fetched until the first drive. Positions: "drive metres" from an anchor near the car, x east, z south, y up from
   the height you started at. */
import { clamp, smooth, reducedMotion } from '../util.js';
import { createPhysics, loadJolt, CAR } from './physics.js';
import { createStreets, frameAt, EARTH, mercLat } from './streets.js';
import { createMesh, createPilot } from './nav.js';
import { createFollower } from './followme.js';
import { createCarView, PAINTS, REST } from './carview.js';
import { createHud } from './hud.js';
import { createSound } from './sound.js';
import { PHOTO } from '../photo/photostyle.js';

const TALL = { sedan: 1.45, hatch: 1.5, suv: 1.75, van: 2.0, truck: 3.0, bus: 3.1, bus2: 4.2 },
  WIDE = { sedan: 1.8, hatch: 1.75, suv: 1.9, van: 1.95, truck: 2.3, bus: 2.5, bus2: 2.5 };
const RAD = Math.PI / 180,
  ALT = (s) => {
    const u = new URL(s, import.meta.url);
    return u.href;
  };
const rot = (q, x, y, z) => {
  const tx = 2 * (q[1] * z - q[2] * y),
    ty = 2 * (q[2] * x - q[0] * z),
    tz = 2 * (q[0] * y - q[1] * x);
  return [
    x + q[3] * tx + q[1] * tz - q[2] * ty,
    y + q[3] * ty + q[2] * tx - q[0] * tz,
    z + q[3] * tz + q[0] * ty - q[1] * tx,
  ];
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  unit = (v) => {
    const l = Math.hypot(...v) || 1;
    return v.map((x) => x / l);
  },
  cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  mix3 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** gps: live location (location.js), for Follow me */
export function createDrive({ map, photo, store, gps = null, onChange = () => {}, tell = () => {} }) {
  const { city, life, phone } = photo,
    touch = matchMedia('(pointer: coarse)').matches,
    cfg = { cam: 0, sound: true, paint: 'red', ...(store.get().drive || {}) },
    keep = () => store.set({ drive: { cam: cfg.cam, sound: cfg.sound, paint: cfg.paint } });
  const D = {
    state: 'off',
    error: '',
    auto: false,
    lights: null,
    frames: 0,
    fps: 0,
    ms: 0,
    goal: null,
    hills: false,
    odo: 0,
    manualDt: 0,
    far: 1400,
    hits: 0,
    resets: 0,
  };
  let libs = null,
    ph,
    mesh,
    pilot,
    view,
    sound,
    raf = 0,
    last = 0,
    saved = null,
    token = 0,
    F = null,
    relief = 0,
    hver = 0,
    cells = new Set(),
    gone = [],
    shake = 0,
    scrape = 0,
    C = null,
    tour = false,
    badge = 0,
    guide = null,
    unhear = null,
    wayAt = 0;
  const me = (D.me = { on: false, ll: null, acc: 0, gone: 0, moving: false, text: '', warned: false });
  const streets = createStreets(),
    hud = createHud({ touch, act });
  view = createCarView({ map, city, phone });
  view.D.paint = cfg.paint;
  D.view = view;
  D.hud = hud;
  D.streets = streets;
  const credit = document.createElement('p');
  credit.className = 'dv-credit';
  credit.innerHTML = `© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · OpenFreeMap · ${PHOTO.satellite.attribution.replace(/ \(.*/, '')} · ${PHOTO.terrain.attribution}`;
  hud.el.appendChild(credit);

  /* ---------------- libraries: fetched once, on the first drive ---------------- */
  async function library(step) {
    if (libs) return libs;
    const jolt = import('jolt-physics')
      .catch(() => {
        throw new Error('the car physics could not be fetched. Check the connection, then reload the page');
      })
      .then((m) => {
        step();
        return loadJolt(m.default, {
          locateFile: (f) =>
            ALT(
              import.meta.resolve
                ? import.meta.resolve('jolt-physics/' + f)
                : 'https://cdn.jsdelivr.net/npm/jolt-physics@1.1.2/dist/' + f,
            ),
        });
      })
      .then((J) => {
        step();
        return J;
      });
    const nav = import('@recast-navigation/core')
      .then(async (R) => {
        await R.init();
        step();
        return R;
      })
      .catch((e) => {
        console.warn('[world] self-driving unavailable:', String(e && (e.message || e)));
        step();
        return null;
      }); // the car still drives without it
    const [J, R] = await Promise.all([jolt, nav]);
    return (libs = { J, R });
  }

  /* ---------------- ground height, in drive metres ---------------- */
  function heightAt(x, z) {
    const h = city.C.hills;
    if (!h || !relief) return 0;
    const n = h.n,
      qx = clamp((F.ax + x * F.s - h.mx0) / h.cm, 0, n - 1.001),
      qz = clamp((F.ay + z * F.s - h.my0) / h.cm, 0, n - 1.001),
      i = Math.floor(qx),
      j = Math.floor(qz),
      f = qx - i,
      g = qz - j,
      a = h.data,
      o = j * n + i;
    return (
      ((a[o] * (1 - f) + a[o + 1] * f) * (1 - g) + (a[o + n] * (1 - f) + a[o + n + 1] * f) * g - h.h0) *
      relief
    );
  }
  const rawAt = (h, mx, my) => {
    const i = clamp(Math.round((mx - h.mx0) / h.cm), 0, h.n - 1),
      j = clamp(Math.round((my - h.my0) / h.cm), 0, h.n - 1);
    return h.data[j * h.n + i];
  };
  const merc = (ll) => {
      const s = Math.sin(clamp(ll.lat, -85, 85) * RAD);
      return [((((ll.lng + 180) / 360) % 1) + 1) % 1, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
    },
    lngLat = (mx, my) => new maplibregl.LngLat(mx * 360 - 180, mercLat(my) / RAD);

  /* ---------------- start and stop ---------------- */
  /** withMe: begin in Follow me */
  async function start(withMe = false) {
    if (D.state !== 'off') return false;
    if (!photo.P.on) {
      tell('Driving needs the Photo view');
      return false;
    }
    if (map.getZoom() < 10.5) {
      tell('Zoom in to a town, or search for a place, then tap the car');
      return false;
    }
    const my = ++token,
      alive = () => token === my && D.state !== 'off';
    D.state = 'loading';
    D.error = '';
    document.body.classList.add('driving');
    hud.open();
    hud.el.classList.add('wait');
    hud.press('sound', cfg.sound);
    let done = 0;
    const step = (t) => {
      if (alive()) hud.progress(Math.min(0.97, ++done / 11), t || '');
    };
    hud.progress(0.03, libs ? '' : 'The first time fetches about 2.5 MB');
    onChange(D);
    sound ||= D.sound = createSound();
    sound.wake();
    sound.mute(!cfg.sound);
    saved = {
      maxZoom: map.getMaxZoom(),
      maxPitch: map.getMaxPitch(),
      fov: map.getVerticalFieldOfView(),
      clamped: map.getCenterClampedToGround ? map.getCenterClampedToGround() : true,
      ratio: map.getPixelRatio(),
      life: photo.P.life,
    };
    try {
      map.stop();
      const c = map.getCenter(),
        [mx, mz] = merc(c);
      F = frameAt(mx, mz);
      relief = 0;
      city.C.drive = { cx: mx, cy: mz, relief: 0, shadow: phone ? 120 : 190, cam: null, y: 0 };
      map.resize();
      if (map.getZoom() < 16) map.easeTo({ zoom: 16.2, pitch: 62, duration: reducedMotion() ? 0 : 1200 });
      const heights = Promise.race([
        city.C.heights ? cityReady().then(() => city.C.heights(mx, mz)) : null,
        wait(14000).then(() => null),
      ])
        .catch(() => null)
        .then((h) => {
          step();
          return h;
        });
      photo.setLife(true);
      const parts = [
        library(step),
        cityReady()
          .then(() => {
            step('Building the streets');
            return view.load();
          })
          .then(() => step()),
        sound.load().then(() => step()),
        Promise.resolve(life.load()).then(() => step()),
      ];
      await Promise.all(parts);
      if (!alive()) return false;
      if (view.D.state !== 'ready') throw new Error('the car could not be loaded');
      const t0 = performance.now();
      while (alive()) {
        city.update();
        streets.sync(city.C.tiles);
        if (streets.S.tiles.size && city.C.growTo) {
          streets.setFrame(F);
          if (streets.road(0, 0, 60)) break;
          if (!city.C.pending.size) break;
        }
        if (performance.now() - t0 > 45000)
          throw new Error('the streets here did not load. Check the connection and try again');
        await wait(120);
      }
      if (!alive()) return false;
      step('Finding a road');
      streets.setFrame(F);
      const at = streets.spot(0, 0, 260) || streets.road(0, 0, 500, (k) => k >= 2) || streets.road(0, 0, 700);
      if (!at) throw new Error('there is no road here. Move the map to a street and try again');
      const h = await heights;
      if (!alive()) return false;
      if (h) {
        city.C.setHeights(h, rawAt(h, F.ax + at.x * F.s, F.ay + at.z * F.s));
        D.hills = true;
      } else {
        city.C.setHeights(null, 0);
        D.hills = false;
      }
      step();
      ph = D.ph = createPhysics(libs.J, { surfaceAt: streets.surface, heightAt, onHit: hit });
      if (libs.R) mesh = D.mesh = createMesh(libs.R, streets);
      if (mesh) mesh.reset();
      pilot = D.pilot = createPilot({ streets, mesh });
      relief = 1;
      hver++;
      cells.clear();
      gone = [];
      const b = map.getBearing() * RAD;
      setDown(at, Math.sin(b), -Math.cos(b));
      relief = D.hills ? 0.0001 : 0;
      begin();
      if (withMe === true) setMe(true);
      return true;
    } catch (e) {
      if (token !== my) return false;
      D.error = String(e && (e.message || e));
      console.warn('[world] driving:', D.error);
      const msg = D.error;
      stop();
      D.error = msg;
      tell(`Driving could not start: ${msg}`);
      return false;
    }
  }
  const cityReady = async () => {
    await city.load();
    if (city.C.state !== 'ready') throw new Error('the 3D streets are not available on this device');
  };
  /** put the car on a road, on the proper side, facing the way that is closest to (hx, hz) */
  function setDown(r, hx, hz) {
    const one = r.flags & 1,
      along = r.hx * hx + r.hz * hz,
      d = one || along >= 0 ? 1 : -1,
      fx = r.hx * d,
      fz = r.hz * d,
      side = one ? 0 : (r.w / 4) * (r.T.net.left ? 1 : -1),
      x = r.x + fz * side,
      z = r.z - fx * side; // left of travel is (fz, −fx)
    streamGround(x, z);
    const o = scene(x, z);
    if (o) life.sim.clearAround(o[0], o[1], 16);
    if (ph.P.car) ph.place(x, z, fx, fz);
    else ph.spawn(x, z, fx, fz);
    D.dirn = d > 0 ? 0 : 1;
    for (let i = 0; i < 40; i++) {
      ph.P.car.input.brake = 0;
      ph.P.car.input.throttle = 0;
      ph.step(ph.STEP + 1e-9);
    }
    ph.P.acc = 0;
    C = null;
  }
  function begin() {
    D.state = 'on';
    awake(true);
    hud.progress(1, '');
    hud.el.classList.remove('wait');
    D.odo = 0;
    shake = 0;
    D.goal = null;
    D.auto = false;
    tour = false;
    hud.press('auto', false);
    hud.next(null);
    setLights(null);
    view.clear();
    view.setOn(true);
    city.C.driveIntro = 0;
    D.t0 = performance.now();
    D.eye0 = null;
    const v = city.C.view;
    if (v) {
      const o = off();
      D.eye0 = [v.eye[0] - o[0], v.eye[1], v.eye[2] - o[1]];
    }
    if (gps && gps.isOn() && !me.moving)
      setTimeout(() => {
        if (D.state === 'on' && !me.on) hud.say('Tap “Follow me” and the car goes where you go', 4500);
      }, 5600);
    map.setMaxPitch(85);
    map.setMaxZoom(24);
    if (map.setCenterClampedToGround) map.setCenterClampedToGround(false);
    hideLabels(true);
    ratio(phone ? Math.min(2, saved.ratio) : saved.ratio);
    slow = 0;
    avg = 0;
    sound.start();
    sound.shot('start', 0.55);
    setTimeout(() => hud.progress(null), 350);
    hud.say(touch ? 'Left thumb steers, right thumb drives' : 'Drive with W A S D or the arrow keys', 5200);
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
    map.getCanvas().blur();
    onChange(D);
  }
  function stop() {
    if (D.state === 'off') return;
    const mine = me.on;
    if (mine) {
      setMe(false);
      gps.resume();
    }
    /* the map goes on following you, which also keeps your place out of the link */ token++;
    awake(false);
    const was = D.state,
      car = ph && ph.P.car;
    D.state = 'off';
    cancelAnimationFrame(raf);
    hud.close();
    document.body.classList.remove('driving');
    if (sound) sound.stop();
    view.setOn(false);
    const end = car
      ? {
          mx: F.ax + car.now.x * F.s,
          my: F.ay + car.now.z * F.s,
          b: Math.atan2(car.f ? car.f[0] : 0, car.f ? -car.f[2] : 1) / RAD,
        }
      : null;
    city.C.drive = null;
    try {
      city.C.setHeights(null, 0);
    } catch (e) {
      /* the streets never loaded */
    }
    life.sim.S.player = null;
    life.sim.S.wrecks = [];
    life.sim.S.honks = [];
    if (ph) {
      ph.destroy();
      ph = D.ph = null;
    }
    if (mesh) {
      mesh.destroy();
      mesh = D.mesh = null;
    }
    cells.clear();
    D.goal = null;
    D.auto = false;
    relief = 0;
    if (saved) {
      hideLabels(false);
      try {
        if (map.setCenterClampedToGround) map.setCenterClampedToGround(saved.clamped);
        map.setVerticalFieldOfView(saved.fov);
        ratio(saved.ratio);
        map.resize();
        if (end && was === 'on')
          map.jumpTo({ center: lngLat(end.mx, end.my), zoom: 17.2, pitch: 60, bearing: end.b });
        map.setMaxZoom(saved.maxZoom);
        map.setMaxPitch(saved.maxPitch);
      } catch (e) {
        console.warn('[world] driving: could not restore the view:', e);
      }
      photo.setLife(saved.life);
    }
    saved = null;
    map.triggerRepaint();
    onChange(D);
  }
  let lock = null;
  async function awake(v) {
    try {
      if (v && !lock && navigator.wakeLock) {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => {
          lock = null;
        });
      } else if (!v && lock) lock.release();
    } catch (e) {
      /* the screen may dim: no harm */
    }
  } // being driven needs no touch, so keep the screen on
  const ratio = (r) => {
    if (Math.abs(map.getPixelRatio() - r) > 0.01) map.setPixelRatio(r);
  };
  let hidden = [];
  function hideLabels(v) {
    try {
      if (v) {
        hidden = map
          .getStyle()
          .layers.filter(
            (l) => (l.type === 'symbol' || /^me-acc/.test(l.id)) && (l.layout || {}).visibility !== 'none',
          )
          .map((l) => l.id);
        for (const id of hidden) map.setLayoutProperty(id, 'visibility', 'none');
      } else {
        for (const id of hidden) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
        hidden = [];
      }
    } catch (e) {
      /* style mid-swap */
    }
  }

  /* ---------------- buttons ---------------- */
  function act(k, v) {
    if (k === 'wake') {
      if (sound) sound.wake();
      return;
    }
    if (k === 'exit') {
      stop();
      return;
    }
    if (D.state !== 'on') return;
    if (k === 'cam') {
      cfg.cam = (cfg.cam + 1) % 3;
      C && (C.cut = true);
      keep();
      hud.say(['Behind the car', 'High and wide', 'On the bonnet'][cfg.cam], 1500);
    } else if (k === 'sound') {
      cfg.sound = !cfg.sound;
      sound.mute(!cfg.sound);
      hud.press('sound', cfg.sound);
      keep();
    } else if (k === 'lights') setLights(!lightsOn());
    else if (k === 'paint') {
      const n = Object.keys(PAINTS);
      cfg.paint = n[(n.indexOf(cfg.paint) + 1) % n.length];
      view.setPaint(cfg.paint);
      keep();
    } else if (k === 'reset') reset();
    else if (k === 'me') setMe(!me.on);
    else if (k === 'auto') {
      setMe(false);
      setAuto(!D.auto);
    } else if (k === 'goto') {
      setMe(false);
      goTo(v.x, v.z);
    } else if (k === 'small') {
      hud.setBig(false);
      hud.say('');
    } else if (k === 'mapsize') mapAt = 0;
  }
  const lightsOn = () => (D.lights === null ? city.C.look === 'night' : D.lights);
  function setLights(v) {
    D.lights = v;
    hud.press('lights', lightsOn());
  }
  function reset(why) {
    D.resets++;
    const c = ph.P.car,
      r =
        streets.spot(c.now.x, c.now.z, 90) ||
        streets.road(c.now.x, c.now.z, 250, (k) => k >= 2) ||
        streets.road(c.now.x, c.now.z, 600);
    if (!r) {
      hud.say('No road close by');
      return;
    }
    setDown(r, c.f ? c.f[0] : 0, c.f ? c.f[2] : 1);
    hud.say(why || 'Back on the road', 1800);
    if (D.goal) route();
    if (me.on) guide.landed(mine(), clock());
    stuckT = wetT = 0;
  }

  /* ---------------- where to ---------------- */
  function goTo(x, z, quiet) {
    const r = streets.road(x, z, 90, (k) => k >= 1);
    if (!r) {
      hud.say('No street there on the loaded map. Pick a nearer one');
      return false;
    }
    D.goal = { x: r.x, z: r.z };
    if (!route()) {
      D.goal = null;
      hud.say('No way there by car');
      return false;
    }
    if (!quiet) {
      tour = false;
      hud.say(D.auto ? 'On the way' : 'Follow the blue line, or tap the wheel to be driven', 3600);
    }
    return true;
  }
  function route() {
    const c = ph.P.car.now,
      f = ph.P.car.f || [0, 0, 1],
      a = streets.road(c.x, c.z, 60, (k) => k >= 1),
      b = D.goal && streets.road(D.goal.x, D.goal.z, 60);
    if (!a || !b) return false;
    const dir = a.flags & 1 ? 0 : a.hx * f[0] + a.hz * f[2] >= 0 ? 0 : 1,
      w = streets.way(a, dir, b, Math.max(0, ph.P.car.fwd));
    if (!w) return false;
    const line = streets.lineOf(w.edges, a, w.whole ? b : null);
    if (line.length < 2) return false;
    if (!w.whole) {
      const e = line[line.length - 1];
      D.goal = { x: e.x, z: e.z };
    }
    pilot.follow(line);
    D.lostT = 0;
    return true;
  }
  function endRoute() {
    D.goal = null;
    pilot.follow(null);
    view.follow(null, 0, heightAt);
    hud.next(null);
  }
  function setAuto(v) {
    D.auto = v;
    hud.press('auto', v);
    if (!v) {
      if (tour) {
        tour = false;
        endRoute();
      }
      hud.say('You have the wheel', 1600);
      return;
    }
    if (!D.goal) {
      tour = true;
      if (!wander()) {
        D.auto = tour = false;
        hud.press('auto', false);
        hud.say('No street to drive to from here');
        return;
      }
    }
    hud.say('Self-driving. Steer or brake to take over', 3000);
  }
  /** a drive with no destination: somewhere a few streets away, then somewhere else */
  function wander() {
    const c = ph.P.car.now,
      f = ph.P.car.f || [0, 0, 1];
    for (let i = 0; i < 24; i++) {
      const a = (Math.random() - 0.5) * (i < 14 ? 2.6 : 6.28),
        d = 350 + Math.random() * 700,
        x = c.x + (f[0] * Math.cos(a) - f[2] * Math.sin(a)) * d,
        z = c.z + (f[2] * Math.cos(a) + f[0] * Math.sin(a)) * d,
        r = streets.road(x, z, 90, (k) => k >= (i < 12 ? 3 : 2));
      if (r && goTo(r.x, r.z, true) && pilot.P.line[pilot.P.line.length - 1].s > 150) return true;
    }
    endRoute();
    return false;
  }

  /* ---------------- follow me: the car goes where you go ---------------- */
  const clock = () => (D.clock ? D.clock() : Date.now() / 1000),
    mine = () => {
      const c = ph.P.car,
        f = c.f || [0, 0, 1],
        l = Math.hypot(f[0], f[2]) || 1;
      return { x: c.now.x, z: c.now.z, hx: f[0] / l, hz: f[2] / l, v: c.fwd };
    },
    localOf = (ll) => {
      const [mx, my] = merc({ lng: ll[0], lat: ll[1] }),
        d = mx - F.ax;
      return [(d - Math.round(d)) / F.s, (my - F.ay) / F.s];
    };
  function setMe(v, why) {
    if (v === me.on || !gps || (v && D.state !== 'on')) return;
    me.on = v;
    hud.setMe(v);
    Object.assign(me, { ll: null, acc: 0, gone: 0, moving: false, text: '' });
    if (!v) {
      if (unhear) unhear();
      unhear = null;
      guide = D.guide = null;
      pilot.follow(null);
      view.follow(null, 0, heightAt);
      if (why) hud.say(why, 2600);
      return;
    }
    if (D.auto) {
      D.auto = false;
      hud.press('auto', false);
    }
    tour = false;
    endRoute();
    guide = D.guide = createFollower({ streets, pilot, mesh });
    meText();
    if (!gps.ensureOn({ quiet: true })) {
      setMe(false, 'This browser gives no location here');
      return;
    }
    unhear = gps.onFix(heard);
    hud.say('For walkers and passengers. Never use this while you are driving', me.warned ? 3200 : 7000);
    me.warned = true;
    const f = gps.getFix();
    if (f) heard(f);
  }
  /** a position from the device; null when location was switched off or refused */
  function heard(f) {
    if (!me.on || D.state !== 'on') return;
    if (!f) {
      setMe(false, 'Location is off or blocked. Allow it for this site, then tap Follow me again');
      return;
    }
    me.ll = f.ll;
    me.acc = f.acc;
    const [x, z] = localOf(f.ll),
      now = clock(),
      t = Math.abs(f.t / 1000 - now) < 10 ? Math.min(now, f.t / 1000) : now,
      c = ph.P.car.now,
      away = Math.hypot(x - c.x, z - c.z);
    if (!onMap(x, z)) {
      if (f.acc > 2000) return;
      me.gone ||= now;
      if (away > 2600 || now - me.gone > 5) moveTo(f.ll);
      return;
    }
    me.gone = 0;
    guide.fix({ x, z, acc: f.acc, speed: f.speed, course: f.course, t }, mine(), now);
  }
  /** you are somewhere else than the streets that are loaded: start again there */
  function moveTo(ll) {
    if (me.moving || clock() - (me.last || -99) < 15) return;
    me.last = clock();
    me.moving = true;
    tell('Going to where you are');
    stop();
    map.jumpTo({ center: ll, zoom: 16.4, pitch: 62 });
    me.moving = true;
    start(true).finally(() => {
      me.moving = false;
    });
  }
  function hop(h) {
    const c = ph.P.car;
    if (Math.hypot(h.x - c.now.x, h.z - c.now.z) > 14) hud.blink();
    if (Math.hypot(h.x - c.now.x, h.z - c.now.z) > 90) {
      for (const k of cells) ph.dropCell(k);
      cells.clear();
      cellAt = 0;
    }
    streamGround(h.x, h.z);
    const o = scene(h.x, h.z);
    if (o) life.sim.clearAround(o[0], o[1], 16);
    ph.place(h.x, h.z, h.hx, h.hz, h.v);
    if (!h.v)
      for (let i = 0; i < 40; i++) {
        Object.assign(c.input, { throttle: 0, brake: 0, steer: 0, hand: 0 });
        ph.step(ph.STEP + 1e-9);
      }
    ph.P.acc = 0;
    C = null;
    pedal.t = h.v ? 0.2 : 0;
    pedal.b = 0;
    stuckT = wetT = 0;
    guide.landed(mine(), clock());
  }
  /** the traffic is made up and you are not: it makes way on the stretch you have already passed */
  function clearWay(now, c) {
    if (now - wayAt < 220 || !city.C.view) return;
    wayAt = now;
    const l = pilot.P.line,
      o = off();
    if (!l) return;
    const a = l[pilot.P.i].s,
      far = a + 24 + c.speed * 3.4,
      pts = [];
    for (let i = pilot.P.i, s = -1e9; i < l.length && l[i].s < far; i++)
      if (l[i].s - s > 3) {
        s = l[i].s;
        pts.push(l[i]);
      }
    for (const q of life.sim.S.cars) {
      if (q.off_ || q.x === undefined) continue;
      const x = q.x - o[0],
        z = q.z - o[1];
      if (
        pts.some(
          (p) =>
            Math.abs(p.x - x) < 4.2 &&
            Math.abs(p.z - z) < 4.2 &&
            Math.hypot(p.x - x, p.z - z) < 1.6 + q.L / 2,
        )
      )
        q.off_ = true;
    }
  }
  function meText() {
    const M = guide.M,
      k = guide.F.state,
      kmh = Math.round(M.v * 3.6),
      quiet = Math.round(clock() - (M.t || clock()));
    let t,
      warn = false;
    if (!me.ll) t = 'Looking for your position…';
    else if (!M.at) {
      t = `Your position is only good to ±${Math.round(me.acc)}\u00a0m. It gets better outdoors`;
      warn = true;
    } else if (k === 'silent') {
      t = `No GPS for ${quiet}\u00a0s`;
      warn = true;
    } else if (k === 'rail' || (k === 'open' && guide.F.far)) {
      t = 'No road where you are. The car waits at the nearest one';
      warn = true;
    } else
      t = `You: ${k === 'still' ? 'standing still' : k === 'open' ? 'off the road' : `${M.foot ? 'walking ' : ''}${kmh}\u00a0km/h`} · ±${Math.round(me.acc)}\u00a0m`;
    hud.me(t, warn);
  }

  /* ---------------- things around the car ---------------- */
  const off = () => {
      const v = city.C.view;
      return [(F.ax - v.origin.x) / v.s, (F.ay - v.origin.y) / v.s];
    },
    scene = (x, z) => {
      if (!city.C.view) return null;
      const o = off();
      return [x + o[0], z + o[1]];
    };
  function hit(h) {
    const v = h.speed;
    if (v < 0.8) return;
    if (h.kind !== 'ground') D.hits++;
    if (h.kind === 'ground') {
      sound.shot('bump', clamp(v / 9, 0.1, 0.7), 1, 0.2);
      shake = Math.max(shake, v * 0.02);
      return;
    }
    if (v > 2.2) {
      sound.shot('crash', clamp(v / 13, 0.12, 1), 0.9 + Math.random() * 0.25, 0.12);
      shake = Math.max(shake, clamp(v * 0.035, 0, 0.6));
    } else sound.shot('bump', 0.25, 1.2, 0.15);
    scrape = 0.3;
    if (v > 6 && ph.P.car) {
      const c = ph.P.car.now,
        f = ph.P.car.f;
      for (let i = 0; i < 4; i++)
        view.puff(
          'dust',
          c.x + f[0] * 1.9 + (Math.random() - 0.5),
          c.y,
          c.z + f[2] * 1.9 + (Math.random() - 0.5),
          (Math.random() - 0.5) * 2,
          (Math.random() - 0.5) * 2,
          0.7,
        );
    }
  }
  function streamGround(x, z) {
    ph.ground(x, z, hver);
  }
  let cellAt = 0;
  function streamCells(x, z, now) {
    if (now - cellAt < 160 && cells.size) return;
    cellAt = now;
    const near = streets.cells(x, z, 75),
      want = new Set(near.map((c) => c.key));
    let n = 0;
    for (const c of near.sort((a, b) => cellD(a, x, z) - cellD(b, x, z)))
      if (!cells.has(c.key)) {
        const s = streets.solids(c);
        ph.addCell(c.key, s.walls, s.trunks);
        cells.add(c.key);
        if (++n >= (cells.size < 8 ? 40 : 4)) break;
      }
    if (cells.size > near.length + 14)
      for (const k of [...cells])
        if (!want.has(k)) {
          ph.dropCell(k);
          cells.delete(k);
        }
  }
  const cellD = (c, x, z) => {
    const i = c.k % c.T.W,
      j = Math.floor(c.k / c.T.W);
    return Math.hypot((i + 0.5) * 40 - c.T.H + c.T.gx - x, (j + 0.5) * 40 - c.T.H + c.T.gz - z);
  };
  function syncTraffic(x, z, dt) {
    const S = life.sim.S,
      o = off(),
      list = [];
    for (const c of S.cars) {
      if (c.x === undefined || c.fade < 0.5 || c.type === 'motorbike') continue;
      const px = c.x - o[0],
        pz = c.z - o[1];
      if (
        Math.abs(px - x) < 48 &&
        Math.abs(pz - z) < 48 &&
        Math.hypot(px - x, pz - z) > (ph.P.others.has(c.id) ? 0 : 5.5)
      )
        list.push({
          id: c.id,
          x: px,
          z: pz,
          hx: c.hx,
          hz: c.hz,
          v: c.v,
          L: c.L,
          W: WIDE[c.type] || 1.8,
          H: TALL[c.type] || 1.5,
        });
    }
    ph.traffic(list);
    for (const q of ph.looseCars()) {
      let w = S.wrecks.find((c) => c.id === q.id) || life.sim.wreck(q.id);
      if (!w) {
        ph.dropLoose(q.id);
        continue;
      }
      const f = rot(q.q, 0, 0, 1),
        u = rot(q.q, 0, 1, 0),
        h = Math.atan2(f[2], f[0]),
        p = Math.asin(clamp(f[1], -1, 1)),
        O = ph.P.others.get(q.id).body,
        cg = O.GetPosition(),
        dn = TALL[w.type] / 2;
      w.x = cg.GetX() + o[0] - u[0] * dn;
      w.y = cg.GetY() - u[1] * dn || 0.01;
      w.z = cg.GetZ() + o[1] - u[2] * dn;
      w.h = h;
      w.pitch = p;
      w.roll = Math.atan2(
        u[2] * Math.cos(h) - u[0] * Math.sin(h),
        u[1] * Math.cos(p) - (u[0] * Math.cos(h) + u[2] * Math.sin(h)) * Math.sin(p),
      );
      const far = Math.hypot(cg.GetX() - x, cg.GetZ() - z);
      if ((q.t > 14 && far > 25) || far > 110) {
        w.fade -= dt;
        if (w.fade <= 0) {
          ph.dropLoose(q.id);
          S.wrecks = S.wrecks.filter((c) => c !== w);
        }
      }
    }
    for (const q of S.honks.splice(0)) {
      const d = Math.hypot(q.x - o[0] - x, q.z - o[1] - z);
      if (d < 40)
        sound.shot(
          'horn',
          0.34 * (1 - d / 50),
          q.L > 6 ? 0.72 : 0.9 + ((((q.x * 7.3) % 1) + 1) % 1) * 0.3,
          0.8,
        );
    }
  }
  /** how far the road ahead is free, for the self-driver */
  function ahead(c, f) {
    const S = life.sim.S,
      o = off();
    let gap = 1e3,
      v = 0;
    const look = (px, pz, hx, hz, L, W, cv) => {
      const dx = px - c.x,
        dz = pz - c.z,
        d = dx * f[0] + dz * f[2],
        w = Math.abs(dx * f[2] - dz * f[0]);
      if (d < 0 || d > 60) return;
      const same = Math.abs(hx * f[0] + hz * f[2]),
        across = Math.sqrt(Math.max(0, 1 - same * same));
      if (w > 1.2 + (same * W + across * L) / 2) return;
      const g = d - 2.15 - (same * L + across * W) / 2;
      if (g < gap) {
        gap = g;
        v = Math.max(0, cv * (hx * f[0] + hz * f[2]));
      }
    };
    for (const q of S.cars) if (q.x !== undefined) look(q.x - o[0], q.z - o[1], q.hx, q.hz, q.L, 1.8, q.v);
    for (const q of S.wrecks) look(q.x - o[0], q.z - o[1], Math.cos(q.h), Math.sin(q.h), q.L, 1.8, 0);
    return [gap, v];
  }
  function redLight() {
    const P = pilot.P;
    if (!P.line || !P.line.stops) return 1e3;
    const s = P.line[P.i].s;
    for (const q of P.line.stops) {
      const d = q.s - s - 9;
      if (d < -3) continue;
      if (d > 60) break;
      const T = life.sim.S.tiles.get(q.key);
      if (T && life.sim.red({ T, e: q.e, dir: q.dir })) return Math.max(0, d);
      return 1e3;
    }
    return 1e3;
  }

  /* ---------------- the camera ---------------- */
  function camera(p, c, dt, now) {
    const el = map.getContainer(),
      W = el.clientWidth || 1,
      H = el.clientHeight || 1,
      tall = H > W,
      mode = cfg.cam,
      f = rot(p.q, 0, 0, 1),
      sp = c.speed,
      fov0 = tall ? 64 : 50;
    let eye, look;
    C ||= { yaw: Math.atan2(f[0], f[2]), y: p.y, fov: fov0, arm: 1, cut: true, lean: 0 };
    if (Math.hypot(f[0], f[2]) > 0.3) {
      const slip = sp > 4 && c.fwd > 0 ? Math.atan2(c.v[0], c.v[2]) : Math.atan2(f[0], f[2]),
        body = Math.atan2(f[0], f[2]);
      let want = body + clamp(Math.atan2(Math.sin(slip - body), Math.cos(slip - body)), -0.7, 0.7) * 0.55;
      let d = want - C.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      C.yaw += d * (C.cut ? 1 : 1 - Math.exp(-dt * (2.6 + sp * 0.13)));
    }
    C.y += (p.y - C.y) * (C.cut ? 1 : 1 - Math.exp(-dt * 9));
    const sx = Math.sin(C.yaw),
      cz = Math.cos(C.yaw);
    if (mode === 2) {
      const e = rot(p.q, 0, (tall ? 1.2 : 1.12) - REST, tall ? 0.95 : 0.62),
        t = rot(p.q, 0, (tall ? 0.35 : 0.75) - REST, 12);
      eye = [p.x + e[0], p.y + e[1], p.z + e[2]];
      look = [p.x + t[0], p.y + t[1], p.z + t[2]];
    } else {
      const back = mode ? (tall ? 15 : 12) : (tall ? 7.7 : 5.9) + sp * 0.022,
        up = mode ? 6.2 : tall ? 2.55 : 2.0,
        top = [p.x, C.y + 0.75, p.z],
        want = [p.x - sx * back, C.y - REST + up, p.z - cz * back],
        g = heightAt(want[0], want[2]) + 0.6;
      want[1] = Math.max(want[1], g); // a wall behind: try a higher seat first, and in any case stop in front of the wall
      let pick = null;
      for (const lift of [0, 2.2, 5]) {
        const w = [want[0], want[1] + lift, want[2]],
          d = sub(w, top),
          l = Math.hypot(...d),
          k = ph.clear(...top, ...d),
          free = k < 1 ? Math.max(k * l * 0.6, k * l - 0.45) : l;
        if (!pick || free > pick.free + 0.6) pick = { lift, free, l };
        if (free > 4) break;
      }
      C.lift = (C.lift || 0) + (pick.lift - (C.lift || 0)) * (C.cut ? 1 : 1 - Math.exp(-dt * 4));
      want[1] += C.lift;
      const d = sub(want, top),
        l = Math.hypot(...d),
        k = ph.clear(...top, ...d),
        arm = k < 1 ? Math.max(k * 0.6, k - 0.45 / l) : 1;
      C.arm = arm < C.arm ? arm : C.arm + (arm - C.arm) * (1 - Math.exp(-dt * 2.5));
      eye = mix3(top, want, C.arm);
      eye[1] += (1 - C.arm) * 0.5;
      const a = 5 + sp * 0.12;
      look = [
        p.x + sx * a,
        C.y -
          REST +
          (mode ? 0.4 : tall ? 1.45 : 1.1) +
          (heightAt(p.x + sx * a, p.z + cz * a) - heightAt(p.x, p.z)) * 0.8,
        p.z + cz * a,
      ];
    }
    if (shake > 0.002 && !reducedMotion()) {
      const q = now / 1000;
      eye = [
        eye[0] + Math.sin(q * 61) * shake * 0.25,
        eye[1] + Math.sin(q * 73 + 1) * shake * 0.3,
        eye[2] + Math.sin(q * 67 + 2) * shake * 0.25,
      ];
    }
    shake *= Math.exp(-dt * 6);
    const fov = fov0 + (mode === 2 ? 4 : 0) + smooth(12, 50, sp) * (reducedMotion() ? 0 : 9);
    C.fov += (fov - C.fov) * (C.cut ? 1 : 1 - Math.exp(-dt * 3));
    const intro = D.eye0 ? clamp((now - D.t0) / (reducedMotion() ? 1 : 1700), 0, 1) : 1;
    if (intro < 1) {
      const k = intro * intro * (3 - 2 * intro);
      eye = mix3(D.eye0, eye, k);
      look = mix3([p.x, p.y, p.z], look, k);
      C.fov = 37 + (fov0 - 37) * k;
    } else D.eye0 = null;
    C.cut = false;
    const z = unit(sub(look, eye)),
      x = unit(cross(z, [0, 1, 0])),
      y = cross(x, z);
    return { eye, z, axes: [x, y, z.map((v) => -v)], fov: C.fov * RAD };
  }
  function show(cam, p, dt) {
    const d = city.C.drive,
      e = cam.eye;
    d.cx = F.ax + p.x * F.s;
    d.cy = F.ay + p.z * F.s;
    d.y = heightAt(p.x, p.z) || 0;
    d.relief = relief;
    d.cam = {
      mx: F.ax + e[0] * F.s,
      my: F.ay + e[2] * F.s,
      y: e[1],
      fov: cam.fov,
      near: 0.12,
      far: 9000,
      axes: cam.axes,
    };
    // the map's own camera follows, for the sky and what lies beyond the streets
    const h0 = city.C.hills && relief ? city.C.hills.h0 : 0,
      far = 60,
      t = [e[0] + cam.z[0] * far, e[1] + cam.z[1] * far, e[2] + cam.z[2] * far],
      from = lngLat(d.cam.mx, d.cam.my),
      to = lngLat(F.ax + t[0] * F.s, F.ay + t[2] * F.s),
      fv = cam.fov / RAD;
    if (Math.abs(map.getVerticalFieldOfView() - fv) > 0.05) map.setVerticalFieldOfView(fv);
    let up = 0;
    if (h0 || (D.hills && relief)) {
      const q = map.queryTerrainElevation(from);
      if (Number.isFinite(q)) up = Math.max(0, q + 7 - h0 - e[1]);
    } /* its ground is rougher than ours: keep its camera out of it */
    const o = map.calculateCameraOptionsFromTo(from, h0 + e[1] + up, to, h0 + t[1] + up);
    o.pitch = Math.min(84.9, o.pitch);
    map.jumpTo(o);
  }

  /* ---------------- one frame ---------------- */
  let slow = 0,
    avg = 0,
    stuckT = 0,
    wetT = 0,
    hudAt = 0,
    mapAt = 0,
    lineAt = 0,
    askAt = 0,
    asking = false,
    pieces = [],
    piecesAt = null;
  const pedal = { t: 0, b: 0 };
  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (document.hidden || D.frames >= D.until /* tests: exactly so many frames */) {
      last = now;
      return;
    }
    const dt = D.manualDt || Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    if (!D.manualDt && phone && now - last < 11.5) return;
    /* 60 a second is enough, also on 120 Hz screens */ last = now;
    try {
      frame(now, dt);
    } catch (e) {
      if (!D.error) console.error('[world] driving:', e);
      D.error = String(e && (e.message || e));
    }
  }
  function frame(now, dt) {
    const t0 = performance.now(),
      c = ph.P.car;
    let p0 = c.now;
    if (streets.sync(city.C.tiles)) mesh && mesh.Q.tiles.size && remesh();
    if (Math.hypot(p0.x, p0.z) > D.far) {
      rebase();
      p0 = c.now;
    }
    if (D.hills && relief < 1) {
      relief = Math.min(1, relief + dt / 1.2);
    }
    const intro = now - D.t0 < 900 && !D.manualDt;
    if (relief >= 1 && city.C.hills && hver && D.hv !== hver) {
      D.hv = hver;
    }
    // who drives
    const u = hud.input(),
      f = c.f || [0, 0, 1];
    if (D.auto && u.busy) {
      setAuto(false);
    }
    let inp = { throttle: u.throttle, brake: u.brake, steer: u.steer, hand: u.hand };
    if (me.on && u.busy) setMe(false, 'You have the wheel');
    if (me.on) {
      const o = guide.tick(mine(), dt, clock());
      inp = o.inp;
      if (o.hop) {
        hop(o.hop);
        p0 = c.now;
      }
      clearWay(now, c);
    } else if (pilot.P.line) {
      let gap = 1e3,
        gv = 0;
      if (D.auto) {
        [gap, gv] = ahead(p0, f);
        const r = redLight();
        D.atRed = r < 12;
        if (r < gap) {
          gap = r + 5;
          gv = 0;
        }
      }
      const o = pilot.steer(
        { x: p0.x, z: p0.z, hx: f[0], hz: f[2], v: Math.max(0, c.fwd), u: c.fwd },
        dt,
        gap,
        gv,
        D.atRed,
      );
      if (D.auto) inp = o;
      if (pilot.P.left < 9 && (D.auto ? c.speed < 1.2 : c.speed < 12)) {
        if (tour) wander();
        else {
          endRoute();
          hud.say('You have arrived');
          sound.shot('tick', 0.6);
          if (D.auto) {
            D.auto = false;
            hud.press('auto', false);
          }
        }
      } else if (pilot.P.off > 22) {
        if ((D.lostT = (D.lostT || 0) + dt) > 1.6) route();
      } else D.lostT = 0;
    }
    if (D.auto && pilot.P.stuck) {
      pilot.P.stuck = 0;
      reset('Stuck, so back onto the road');
    }
    const ahead1 = [p0.x + f[0] * 90, p0.z + f[2] * 90];
    D.waiting = c.speed > 6 && !onMap(...ahead1) && city.C.pending.size > 0;
    if (D.waiting) {
      inp.throttle = 0;
      inp.brake = Math.max(inp.brake, 0.5);
      if (c.speed > 7) hud.say('Loading the streets ahead', 900);
    }
    pedal.t += clamp(inp.throttle - pedal.t, -dt * 8, dt * 4.5);
    pedal.b += clamp(inp.brake - pedal.b, -dt * 10, dt * 6);
    if (intro) pedal.t = 0;
    Object.assign(c.input, { throttle: pedal.t, brake: pedal.b, steer: inp.steer, hand: inp.hand });
    // the world around it
    streamGround(p0.x, p0.z);
    streamCells(p0.x, p0.z, now);
    if (mesh && (D.auto || D.goal || me.on)) mesh.around(p0.x, p0.z, 100, 1);
    if (city.C.view) syncTraffic(p0.x, p0.z, dt);
    moreHeights(now);
    if (relief >= 1 || !D.hills) ph.step(dt);
    const p = ph.pose();
    D.odo += Math.max(0, c.fwd) * dt;
    D.ms = D.ms * 0.95 + (performance.now() - t0) * 0.05;
    effects(c, p, dt);
    if (c.flipped > 1.6) reset('Back on its wheels');
    wetT = c.touch.every((q, i) => !q || c.surf[i] === 'wet') && c.surf.includes('wet') ? wetT + dt : 0;
    if (wetT > 2.2) reset('Out of the water');
    if (c.now.y < heightAt(c.now.x, c.now.z) - 6) reset();
    // the picture
    const cam = camera(p, c, dt, now);
    show(cam, p, dt);
    const g = heightAt(p.x, p.z),
      night = city.C.look === 'night',
      on = lightsOn(),
      drv = city.C.drive;
    drv.player = { mx: drv.cx, my: drv.cy, hx: f[0], hz: f[2], v: c.fwd, L: 4.3, W: 1.85 };
    {
      const U = city.U(),
        h = rot(p.q, 0, 0.66 - REST, 2.2),
        d = rot(p.q, 0, -0.1, 1),
        o = off();
      U.uHeadP.value.set(p.x + h[0] + o[0], p.y + h[1], p.z + h[2] + o[1], on ? (night ? 3.4 : 0.25) : 0);
      U.uHeadD.value.set(...unit(d));
    }
    const ph8 = ((D.odo + 9) % 34) - 17,
      lampK = night && c.surf[0] !== 'off' ? 1 : 0,
      sg = Math.floor((D.odo + 9) / 34) % 2 ? 1 : -1;
    view.set({
      pose: p,
      car: c,
      mx: F.ax,
      my: F.ay,
      ground: g,
      lights: on,
      brake: c.braking && (pedal.b > 0.05 || inp.hand > 0),
      dt,
      hide: false,
      lampK,
      lampAt: [p.x - f[0] * ph8 + f[2] * 4.2 * sg, g + 6.5, p.z - f[2] * ph8 - f[0] * 4.2 * sg],
      turn: D.auto && D.nextTurn && D.nextTurn.m < 45 && /left|right/.test(D.nextTurn.dir),
    });
    if (now - lineAt > 120) {
      lineAt = now;
      const l = pilot.P.line,
        tr = me.on ? guide.trail() : null;
      if (me.on) {
        view.follow(tr, 0, heightAt);
        if (now - badge > 500) {
          badge = now;
          meText();
        }
      } else view.follow(l && D.goal ? l : null, l ? pilot.P.i : 0, heightAt);
      D.nextTurn = l && D.goal ? pilot.turn() : null;
      const t = D.nextTurn;
      hud.next(
        t ? { dir: t.dir, m: t.m > 300 ? Math.round(t.m / 50) * 50 : Math.round(t.m / 10) * 10 } : null,
      );
    }
    map.redraw();
    D.frames++;
    hud.gauge(c);
    if (now - mapAt > (hud.H.big ? 250 : 130)) {
      mapAt = now;
      const R = hud.H.big ? 900 : 230;
      if (
        !piecesAt ||
        piecesAt.v !== streets.S.version ||
        piecesAt.R !== R ||
        Math.hypot(p.x - piecesAt.x, p.z - piecesAt.z) > 45 ||
        piecesAt.f !== F
      ) {
        pieces = streets.pieces(p.x - R - 45, p.z - R - 45, p.x + R + 45, p.z + R + 45);
        piecesAt = { x: p.x, z: p.z, v: streets.S.version, R, f: F };
      }
      hud.draw({
        x: p.x,
        z: p.z,
        hx: f[0],
        hz: f[2],
        pieces,
        line: me.on ? guide.trail() : D.goal ? pilot.P.line : null,
        i: me.on ? 0 : pilot.P.i,
        goal: D.goal,
        me: me.on && me.ll ? (([x, z]) => ({ x, z, acc: me.acc }))(localOf(me.ll)) : null,
      });
    }
    pace(now, dt);
  }
  const onMap = (x, z) => {
    for (const T of streets.S.tiles.values())
      if (Math.abs(x - T.gx) <= T.H && Math.abs(z - T.gz) <= T.H) return true;
    return false;
  };
  /** a phone that cannot keep up draws fewer pixels: it is the first thing to give, and the least seen at speed */
  function pace(now, dt) {
    if (D.manualDt || now - D.t0 < 5000 || dt > 0.09) return;
    avg = avg ? avg * 0.96 + dt * 0.04 : dt;
    D.fps = 1 / avg;
    slow = avg > 0.034 ? slow + dt : Math.max(0, slow - dt);
    if (slow > 2.5) {
      slow = 0;
      avg = 0;
      const r = map.getPixelRatio();
      if (r > 1.01) ratio(Math.max(1, r * 0.8));
    }
  }
  function effects(c, p, dt) {
    let slipT = 0,
      offT = 0,
      on = 0;
    const f = c.f || [0, 0, 1],
      rx = f[2],
      rz = -f[0]; // to the left; either side will do for a mark's width
    for (let i = 0; i < 4; i++) {
      const w = p.w[i].p,
        q = rot(p.q, w[0], w[1], w[2]),
        x = p.x + q[0],
        z = p.z + q[2],
        y = heightAt(x, z),
        hard = c.surf[i] === 'road' || c.surf[i] === 'pave',
        s = c.touch[i]
          ? Math.max(
              clamp((c.slip[i] - 1.2) / 4, 0, 1),
              clamp((c.side[i] - 0.13) / 0.3, 0, 1) * smooth(2.5, 7, c.speed),
            )
          : 0;
      view.mark(
        i,
        x,
        y,
        z,
        rx,
        rz,
        hard ? s * 0.62 : c.touch[i] && c.surf[i] === 'off' && c.speed > 0.5 ? 0.3 : 0,
      );
      if (hard) slipT = Math.max(slipT, s);
      else if (c.surf[i] === 'off') offT += 0.25;
      on += c.touch[i];
      if (s > 0.35 && hard && Math.random() < dt * 26 * s)
        view.puff('smoke', x, y + 0.1, z, c.v[0] * 0.25, c.v[2] * 0.25, s);
      if (c.touch[i] && c.surf[i] === 'off' && c.speed > 4 && Math.random() < dt * Math.min(16, c.speed))
        view.puff('dust', x, y + 0.05, z, c.v[0] * 0.3, c.v[2] * 0.3, clamp(c.speed / 18, 0.3, 1));
      if (c.touch[i] && c.surf[i] === 'wet' && c.speed > 2 && Math.random() < dt * 20)
        view.puff(
          'spray',
          x,
          y,
          z,
          c.v[0] * 0.5 + (Math.random() - 0.5) * 3,
          c.v[2] * 0.5 + (Math.random() - 0.5) * 3,
          1,
        );
    }
    if (c.shifted && c.gear > 1) {
      sound.shot('shift', 0.22, 1, 0.3);
      c.shifted = false;
    }
    scrape = Math.max(0, scrape - dt);
    if (on > 1 && D.wasAir > 0.25) {
      sound.shot('bump', clamp(D.wasAir, 0.2, 0.9));
      shake = Math.max(shake, 0.12);
    }
    D.wasAir = on ? 0 : c.air;
    D.skid = slipT;
    sound.update({
      rpm: c.rpm,
      load: c.load,
      speed: c.speed,
      slip: slipT,
      off: offT,
      scrape: scrape > 0 ? clamp(c.speed / 10, 0, 1) : 0,
      horn: hud.input().horn,
      inside: false,
    });
  }
  /** the anchor follows the car, so that numbers stay small and exact */
  function rebase() {
    const c = ph.P.car.now,
      dx = -c.x,
      dz = -c.z,
      n = frameAt(F.ax + c.x * F.s, F.ay + c.z * F.s);
    ph.shift(dx, dz);
    cells.clear();
    F = n;
    streets.setFrame(F);
    view.shift(dx, dz);
    if (D.goal) {
      D.goal.x += dx;
      D.goal.z += dz;
    }
    if (pilot.P.line)
      for (const q of pilot.P.line) {
        q.x += dx;
        q.z += dz;
      }
    if (me.on) guide.shift(dx, dz);
    if (mesh) mesh.reset();
    C && 0;
    hver++;
    piecesAt = null;
    streamGround(ph.P.car.now.x, ph.P.car.now.z);
    cellAt = 0;
    life.sim.S.wrecks = [];
    if (D.eye0) D.eye0 = null;
    D.rebased = (D.rebased || 0) + 1;
  }
  function remesh() {
    mesh.reset();
  } // new streets have arrived: the navigation mesh near them is made again
  /** hills reach about 3 km; fetch the next square before you get to the edge */
  function moreHeights(now) {
    const h = city.C.hills;
    if (!D.hills || !h || asking || now - askAt < 4000) return;
    const c = ph.P.car.now,
      mx = F.ax + c.x * F.s,
      my = F.ay + c.z * F.s;
    if ((Math.hypot(mx - h.mx0 - (h.n * h.cm) / 2, my - h.my0 - (h.n * h.cm) / 2) / h.cm) * 8 < 1250) return;
    asking = true;
    askAt = now;
    const t = token;
    city.C.heights(mx, my)
      .then((r) => {
        asking = false;
        if (!r || t !== token || D.state !== 'on') return;
        city.C.setHeights(r, h.h0);
        hver++;
      })
      .catch(() => {
        asking = false;
      });
  }

  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    if (D.state !== 'on' || !sound || !sound.S.ctx) return;
    if (document.hidden) sound.S.ctx.suspend();
    else {
      sound.S.ctx.resume();
      awake(true);
    }
  });
  return {
    D,
    start,
    stop,
    act,
    goTo,
    setMe,
    toggle: () => (D.state === 'off' ? start() : stop()),
    onStyleLoad() {
      if (D.state === 'on') {
        view.attach();
        hideLabels(true);
        hud.press('lights', lightsOn());
      }
    },
    get car() {
      return ph && ph.P.car;
    },
    get frame() {
      return F;
    },
    heightAt,
    EARTH,
    CAR,
  };
}
