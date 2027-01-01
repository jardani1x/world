/* Driving: a car or a bus on the real streets of the map. This module runs the show; the parts are
     vehicles.js what there is to drive: sizes, weight, engine, tyres, where the driver sits
     physics.js  Jolt Physics: suspension, engine, gears, tyres, crashes
     nav.js      Recast Navigation: the self-driver, routes and the way back to the road
     followme.js the car goes where you go: your GPS, matched to the streets, tells the self-driver where to be
     relief.js   Terrain3D's method, rebuilt for the web: height maps, a clipmap of rings, collision made around the car
     others.js   the other traffic, as the car meets it · chase.js  the camera
     streets.js  what lies under and around the car · carview.js  the car · fx.js  sparks, glass, smoke (Effekseer) · hud.js  the driving screen · sound.js  its sounds
   Nothing here is fetched until the first drive. Positions: "drive metres" from an anchor near the car, x east, z south, y up from
   the height you started at. */
import { clamp, latOf, lonOf, mercX, mercY, RAD, reducedMotion, smooth, wrap180 } from '../util.js';
import { createPhysics, loadJolt } from './physics.js';
import { createRough } from './rough.js';
import { createStreets, frameAt } from './streets.js';
import { createMesh, createPilot } from './nav.js';
import { createFollower } from './followme.js';
import { createCarView, PAINTS } from './carview.js';
import { createFx } from './fx.js';
import { onContextLost } from '../gl.js';
import { createHud } from './hud.js';
import { createSound } from './sound.js';
import { createChase, SEAT } from './chase.js';
import { VEHICLES } from './vehicles.js';
import { createOthers } from './others.js';
import { rot, unit } from './vec.js';
import { PHOTO } from '../photo/photostyle.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** gps: live location (location.js), for Follow me */
export function createDrive({ map, photo, store, gps = null, onChange = () => {}, tell = () => {} }) {
  const { city, life, phone } = photo,
    touch = matchMedia('(pointer: coarse)').matches,
    cfg = { cam: 0, sound: true, paint: 'red', vehicle: 'car', ...(store.get().drive || {}) },
    keep = () =>
      store.set({ drive: { cam: cfg.cam, sound: cfg.sound, paint: cfg.paint, vehicle: cfg.vehicle } });
  if (!Object.hasOwn(VEHICLES, cfg.vehicle)) cfg.vehicle = 'car';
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
  let K = VEHICLES[cfg.vehicle], // what you drive
    changing = false,
    absent = '', // the vehicle you chose last time did not come
    libs = null,
    ph,
    mesh,
    pilot,
    sound,
    raf = 0,
    last = 0,
    saved = null,
    token = 0,
    F = null,
    relief = 0,
    hver = 0,
    scrape = 0,
    tour = false,
    badge = 0,
    guide = null,
    unhear = null,
    wayAt = 0;
  const cells = new Set(); // the walls and trunks that the physics knows about
  const me = (D.me = { on: false, ll: null, acc: 0, gone: 0, moving: false, warned: false });
  const streets = createStreets(),
    hud = createHud({ touch, act, paints: PAINTS }),
    fx = (D.fx = createFx({ phone })),
    view = createCarView({ map, city, phone, fx });
  onContextLost(map, fx.lost);
  view.D.paint = cfg.paint;
  view.D.vehicle = cfg.vehicle;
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
        throw new Error('the car physics could not be fetched. Check the connection and try again');
      })
      .then((m) => {
        step();
        return loadJolt(m.default, {
          locateFile: (f) =>
            import.meta.resolve
              ? import.meta.resolve('jolt-physics/' + f)
              : 'https://cdn.jsdelivr.net/npm/jolt-physics@1.1.2/dist/' + f,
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
    const noise = import('fastnoise-lite').catch((e) => {
      console.warn('[world] uneven ground unavailable:', String(e && (e.message || e)));
      return {};
    }); // without it the grass is as flat as the road
    const [J, R, { default: Noise }] = await Promise.all([jolt, nav, noise]);
    return (libs = { J, R, Noise });
  }

  /* ---------------- ground height, in drive metres ---------------- */
  /** as it is drawn: the hills rise out of level ground when a drive begins */
  const heightAt = (x, z) => (relief ? levelAt(x, z) * relief : 0);
  /** as it will be once they have risen: what the physics builds on, walls and all */
  function levelAt(x, z) {
    const h = city.C.hills;
    if (!h) return 0;
    const n = h.n,
      qx = clamp((F.ax + x * F.s - h.mx0) / h.cm, 0, n - 1.001),
      qz = clamp((F.ay + z * F.s - h.my0) / h.cm, 0, n - 1.001),
      i = Math.floor(qx),
      j = Math.floor(qz),
      f = qx - i,
      g = qz - j,
      a = h.data,
      o = j * n + i;
    return (a[o] * (1 - f) + a[o + 1] * f) * (1 - g) + (a[o + n] * (1 - f) + a[o + n + 1] * f) * g - h.h0;
  }
  const rawAt = (h, mx, my) => {
    const i = clamp(Math.round((mx - h.mx0) / h.cm), 0, h.n - 1),
      j = clamp(Math.round((my - h.my0) / h.cm), 0, h.n - 1);
    return h.data[j * h.n + i];
  };
  const merc = (lon, lat) => [mercX(wrap180(lon)), mercY(lat)],
    lngLat = (mx, my) => new maplibregl.LngLat(lonOf(mx), latOf(my));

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
      terrain: null,
    };
    try {
      map.stop();
      const c = map.getCenter(),
        [mx, mz] = merc(c.lng, c.lat);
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
            return view.load(true);
          })
          .then(() => step()),
        sound.load(true).then(() => step()),
        life.load(true).then(() => step()),
      ];
      fx.load(); // sparks and smoke may come later: nobody waits for them
      await Promise.all(parts);
      if (!alive()) return false;
      if (view.D.state !== 'ready') throw new Error('the car could not be loaded');
      absent = (await view.choose(cfg.vehicle)) ? '' : missing(cfg.vehicle, 'car');
      K = VEHICLES[view.D.vehicle];
      hud.vehicle(view.D.vehicle, K);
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
      physics();
      if (libs.R) mesh = D.mesh = createMesh(libs.R, streets);
      if (mesh) mesh.reset();
      pilot = D.pilot = createPilot({ mesh, vehicle: K });
      relief = 1;
      hver++;
      cells.clear();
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
    await city.load(true);
    if (city.C.state !== 'ready')
      throw new Error('the 3D streets could not be fetched. Check the connection and try again');
  };
  /** a world for this vehicle: another one needs another */
  function physics() {
    if (ph) ph.destroy();
    cells.clear();
    ph = D.ph = createPhysics(libs.J, {
      surfaceAt: (x, z) => streets.surface(x, z),
      heightAt: levelAt,
      onHit: hit,
      rough: libs.Noise && createRough(libs.Noise),
      vehicle: K,
    });
  }
  /** what to say when a vehicle's file does not come */
  const missing = (k, still) =>
    `The ${VEHICLES[k].name.toLowerCase()} could not be fetched. You keep the ${VEHICLES[still].name.toLowerCase()}`;
  /** the car or one of the buses: it takes over where the other one stands */
  async function setVehicle(k) {
    if (changing || D.state !== 'on' || k === view.D.vehicle || !Object.hasOwn(VEHICLES, k)) return false;
    changing = true;
    hud.say(`Fetching the ${VEHICLES[k].name.toLowerCase()}…`, 0);
    const t = token,
      was = view.D.vehicle,
      ok = await view.choose(k);
    if (t !== token || D.state !== 'on') {
      // you stopped driving meanwhile: it is the one to begin with next time, unless that time has come already
      if (ok) cfg.vehicle = k;
      return false;
    }
    changing = false;
    if (!ok) {
      hud.say(missing(k, was), 5000);
      return false;
    }
    const c = ph.P.car,
      n = c.now,
      f = c.f || [0, 0, 1],
      goal = D.goal,
      auto = D.auto,
      on = tour;
    cfg.vehicle = k;
    keep();
    K = VEHICLES[k];
    hud.vehicle(k, K);
    physics();
    life.sim.S.wrecks = [];
    pilot = D.pilot = createPilot({ mesh, vehicle: K });
    const r =
      streets.spot(n.x, n.z, 90) || streets.road(n.x, n.z, 250, (c) => c >= 2) || streets.road(n.x, n.z, 600);
    hud.blink();
    if (r) setDown(r, f[0], f[2]);
    else {
      ph.ground(n.x, n.z, hver);
      ph.spawn(n.x, n.z, f[0], f[2]);
      chase.reset();
    }
    cellAt = wetT = 0;
    Object.assign(pedal, { t: 0, b: 0 });
    fx.clear();
    if (me.on) {
      guide = D.guide = createFollower({ streets, pilot, mesh, vehicle: K });
      const q = gps.getFix();
      if (q) heard(q);
    } else if (goal) {
      D.goal = goal;
      tour = on;
      D.auto = auto;
      if (!route()) {
        endRoute();
        D.auto = tour = false;
        hud.press('auto', false);
      }
    }
    hud.say(K.name, 1800);
    return true;
  }
  /** put the car on a road, on the proper side, facing the way that is closest to (hx, hz) */
  function setDown(r, hx, hz) {
    const one = r.flags & 1,
      along = r.hx * hx + r.hz * hz,
      d = one || along >= 0 ? 1 : -1,
      { x, z, hx: fx, hz: fz } = streets.berth(r, r.d, d, K);
    ph.ground(x, z, hver);
    const o = scene(x, z);
    if (o) life.sim.clearAround(o[0], o[1], 14 + K.L / 2);
    if (ph.P.car) ph.place(x, z, fx, fz);
    else ph.spawn(x, z, fx, fz);
    for (let i = 0; i < 40; i++) {
      ph.P.car.input.brake = 0;
      ph.P.car.input.throttle = 0;
      ph.step(ph.STEP + 1e-9);
    }
    ph.P.acc = 0;
    chase.reset();
  }
  function begin() {
    D.state = 'on';
    awake(true);
    hud.progress(1, '');
    hud.el.classList.remove('wait');
    D.odo = 0;
    chase.shake = 0;
    D.goal = null;
    D.auto = false;
    tour = false;
    hud.press('auto', false);
    hud.next(null);
    setLights(null);
    view.clear();
    fx.clear();
    view.setOn(true);
    D.t0 = performance.now();
    D.eye0 = null;
    const v = city.C.view;
    if (v) {
      const o = off();
      D.eye0 = [v.eye[0] - o[0], v.eye[1], v.eye[2] - o[1]];
    }
    if (gps && gps.isOn() && !me.moving)
      setTimeout(() => {
        if (D.state === 'on' && !me.on) hud.say(`Tap “Follow me” and the ${K.noun} goes where you go`, 4500);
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
    hud.say(
      absent || (touch ? 'Left thumb steers, right thumb drives' : 'Drive with W A S D or the arrow keys'),
      5200,
    );
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
    map.getCanvas().blur();
    onChange(D);
  }
  function stop() {
    if (D.state === 'off') return;
    const mine = me.on;
    // the map goes on following you, which also keeps your place out of the link
    if (mine) {
      setMe(false);
      gps.resume();
    }
    token++;
    changing = false;
    awake(false);
    const was = D.state,
      car = ph && ph.P.car;
    D.state = 'off';
    cancelAnimationFrame(raf);
    hud.close();
    document.body.classList.remove('driving');
    if (sound) sound.stop();
    view.setOn(false);
    fx.clear();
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
    } catch {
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
        if (saved.terrain && !map.terrain && map.getSource(saved.terrain.source))
          map.setTerrain(saved.terrain);
      } catch (e) {
        console.warn('[world] driving: could not restore the view:', e);
      }
      photo.setLife(saved.life);
    }
    saved = null;
    map.triggerRepaint();
    onChange(D);
  }
  /** being driven needs no touch, so keep the screen on */
  let lock = null;
  async function awake(v) {
    try {
      if (v && !lock && navigator.wakeLock) {
        const l = (lock = await navigator.wakeLock.request('screen'));
        l.addEventListener('release', () => {
          if (lock === l) lock = null;
        });
        if (D.state !== 'on') l.release(); // you got out while the browser was thinking about it
      } else if (!v && lock) lock.release();
    } catch {
      /* the screen may dim: no harm */
    }
  }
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
    } catch {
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
      cfg.cam = (cfg.cam + 1) % 4;
      chase.cut();
      keep();
      hud.say(
        [
          `Behind the ${K.noun}`,
          'High and wide',
          K.noun === 'bus' ? 'In front of the windscreen' : 'On the bonnet',
          'Driver’s seat',
        ][cfg.cam],
        1500,
      );
    } else if (k === 'sound') {
      cfg.sound = !cfg.sound;
      sound.mute(!cfg.sound);
      hud.press('sound', cfg.sound);
      keep();
    } else if (k === 'lights') setLights(!lightsOn());
    else if (k === 'paint') {
      const n = Object.keys(PAINTS);
      if (K.noun !== 'car') {
        hud.say('Only the car changes its colour');
        return;
      }
      cfg.paint = PAINTS[v] ? v : n[(n.indexOf(cfg.paint) + 1) % n.length];
      view.setPaint(cfg.paint);
      keep();
    } else if (k === 'vehicle') {
      const n = Object.keys(VEHICLES);
      setVehicle(v || n[(n.indexOf(view.D.vehicle) + 1) % n.length]);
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
    wetT = 0;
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
      hud.say(`No way there by ${K.noun}`);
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
    const line = streets.lineOf(w.edges, a, w.whole ? b : null, 0, K.bend[0]);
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
      const [mx, my] = merc(...ll),
        d = mx - F.ax;
      return [(d - Math.round(d)) / F.s, (my - F.ay) / F.s];
    };
  function setMe(v, why) {
    if (v === me.on || !gps || (v && D.state !== 'on')) return;
    me.on = v;
    hud.setMe(v);
    Object.assign(me, { ll: null, acc: 0, gone: 0, moving: false });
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
    guide = D.guide = createFollower({ streets, pilot, mesh, vehicle: K });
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
    ph.ground(h.x, h.z, hver);
    const o = scene(h.x, h.z);
    if (o) life.sim.clearAround(o[0], o[1], 14 + K.L / 2);
    ph.place(h.x, h.z, h.hx, h.hz, h.v);
    if (!h.v)
      for (let i = 0; i < 40; i++) {
        Object.assign(c.input, { throttle: 0, brake: 0, steer: 0, hand: 0 });
        ph.step(ph.STEP + 1e-9);
      }
    ph.P.acc = 0;
    chase.reset();
    pedal.t = h.v ? 0.2 : 0;
    pedal.b = 0;
    wetT = 0;
    guide.landed(mine(), clock());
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
      t = `No road where you are. The ${K.noun} waits at the nearest one`;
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
  const chase = createChase({ map, heightAt, clear: (...a) => ph.clear(...a), vehicle: () => K }),
    others = createOthers({ life, off, shot: (...a) => sound.shot(...a), vehicle: () => K });
  /** Sparks, glass and dust where something was hit. One blow comes as several touches: a place that has just burst does not burst
      again, but the other corner, which lands a moment later and already slowed down, does. */
  let blows = [];
  function fly(a, v) {
    const now = ph.P.t,
      yaw = Math.atan2(a.nx, a.nz),
      wide = Math.hypot(a.wx, a.wz) > 0.35; // square on, both corners break
    blows = blows.filter((b) => now >= b.t && now - b.t < 0.4);
    for (const b of blows) if (now - b.t < 0.15) v = Math.max(v, b.v * 0.6);
    for (const e of wide ? [1, -1] : [0]) {
      const x = a.x + a.wx * e,
        z = a.z + a.wz * e;
      if (blows.some((b) => Math.hypot(b.x - x, b.z - z) < 0.8 && v < b.v * 1.5)) continue;
      blows.push({ x, z, v, t: now });
      for (const n of v > 6 ? ['crash', 'wreck'] : ['tap', 'breath'])
        fx.play(n, x, heightAt(x, z), z, yaw, clamp(v / 12, 0.45, 1));
    }
  }
  function hit(h) {
    const v = h.speed;
    if (v < 0.8) return;
    if (h.kind !== 'ground') D.hits++;
    if (h.kind === 'ground') {
      sound.shot('bump', clamp(v / 9, 0.1, 0.7), 1, 0.2);
      chase.shake = Math.max(chase.shake, v * 0.02);
      return;
    }
    if (v > 2.2) {
      sound.shot('crash', clamp(v / 13, 0.12, 1), 0.9 + Math.random() * 0.25, 0.12);
      chase.shake = Math.max(chase.shake, clamp(v * 0.035, 0, 0.6));
    } else sound.shot('bump', 0.25, 1.2, 0.15);
    scrape = 0.3;
    if (fx.ready()) {
      if (v > 2.2 && h.at) fly(h.at, v);
      return;
    }
    if (v > 6 && ph.P.car) {
      const c = ph.P.car.now,
        f = ph.P.car.f;
      for (let i = 0; i < 4; i++)
        view.puff(
          'dust',
          c.x + f[0] * K.nose * 0.9 + (Math.random() - 0.5),
          c.y,
          c.z + f[2] * K.nose * 0.9 + (Math.random() - 0.5),
          (Math.random() - 0.5) * 2,
          (Math.random() - 0.5) * 2,
          0.7,
        );
    }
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
  /* ---------------- the camera ---------------- */
  /** hand the camera to the 3D streets, and let the map's own camera follow */
  function show(cam, p) {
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
    wetT = 0,
    broken = 0, // frames in a row that ended in an error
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
    if (!D.manualDt && phone && now - last < 11.5) return; // 60 a second is enough, also on 120 Hz screens
    last = now;
    try {
      frame(now, dt);
      broken = 0;
    } catch (e) {
      if (!broken++) console.error('[world] driving:', e);
      D.error = String((e && e.message) || e);
      if (broken < 45) return; // one bad frame is not worth a word; a second of them is a frozen screen
      stop();
      tell(`Driving stopped because of an error: ${D.error}`);
    }
  }
  /** Where the heights did not come, the streets are level, and the map's own ground would lie across the horizon as a pale
      strip: take it off while driving. A change between light and dark brings it back, so this looks every frame. */
  function bare() {
    if (D.hills || !saved || !map.terrain) return;
    try {
      const was = map.getTerrain();
      map.setTerrain(null);
      saved.terrain = was;
    } catch {
      /* the style is changing: the next frame tries again */
    }
  }
  function frame(now, dt) {
    bare();
    const t0 = performance.now(),
      c = ph.P.car;
    let p0 = c.now;
    if (streets.sync(city.C.tiles) && mesh && mesh.Q.tiles.size) mesh.reset(); // new streets: map the way through them again
    if (Math.hypot(p0.x, p0.z) > D.far) {
      rebase();
      p0 = c.now;
    }
    if (D.hills && relief < 1) {
      relief = Math.min(1, relief + dt / 1.2);
    }
    const intro = now - D.t0 < 900 && !D.manualDt;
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
      if (now - wayAt > 220 && city.C.view) {
        wayAt = now;
        others.makeWay(pilot.P, c.speed);
      }
    } else if (pilot.P.line) {
      let gap = 1e3,
        gv = 0;
      if (D.auto) {
        [gap, gv] = others.ahead(p0, f);
        const r = others.redLight(pilot.P);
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
    ph.ground(p0.x, p0.z, hver);
    streamCells(p0.x, p0.z, now);
    if (mesh && (D.auto || D.goal || me.on)) mesh.around(p0.x, p0.z, 100, 1);
    if (city.C.view) others.sync(ph, p0.x, p0.z, dt);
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
    const cam = chase.place(p, c, { mode: cfg.cam, from: D.eye0, t0: D.t0 }, dt, now);
    if (now - D.t0 > 1700) D.eye0 = null;
    show(cam, p);
    const g = heightAt(p.x, p.z),
      night = city.C.look === 'night',
      on = lightsOn(),
      drv = city.C.drive;
    drv.player = { mx: drv.cx, my: drv.cy, hx: f[0], hz: f[2], v: c.fwd, L: K.L, W: K.W };
    {
      const U = city.U(),
        h = rot(p.q, 0, K.lights[0] - K.rest, K.lights[1]),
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
      lampK,
      lampAt: [p.x - f[0] * ph8 + f[2] * 4.2 * sg, g + 6.5, p.z - f[2] * ph8 - f[0] * 4.2 * sg],
      seat: cfg.cam === SEAT && now - D.t0 > 1500,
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
      rz = -f[0], // to the left; either side will do for a mark's width
      back = c.speed > 1 ? Math.atan2(-c.v[0], -c.v[2]) : Math.atan2(-f[0], -f[2]);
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
      const off = c.touch[i] && c.surf[i] === 'off',
        wet = c.touch[i] && c.surf[i] === 'wet';
      if (fx.ready()) {
        if (phone && i < 2) continue; // the back wheels are enough there
        fx.run(i, 'smoke', s > 0.3 && hard ? 0.3 + 0.7 * s : 0, x, y, z, back);
        fx.run(i, 'dust', off && c.speed > 4 ? clamp(c.speed / 18, 0.3, 1) : 0, x, y, z, back);
        fx.run(i, 'splash', wet && c.speed > 2 ? clamp(c.speed / 8, 0.4, 1) : 0, x, y, z, back);
        continue;
      }
      if (s > 0.35 && hard && Math.random() < dt * 26 * s)
        view.puff('smoke', x, y + 0.1, z, c.v[0] * 0.25, c.v[2] * 0.25, s);
      if (off && c.speed > 4 && Math.random() < dt * Math.min(16, c.speed))
        view.puff('dust', x, y + 0.05, z, c.v[0] * 0.3, c.v[2] * 0.3, clamp(c.speed / 18, 0.3, 1));
      if (wet && c.speed > 2 && Math.random() < dt * 20)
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
    {
      // along a wall a car touches again and again: sparks for as long as that scrapes, not where it only bumps into it
      const r = ph.P.rub,
        along = r ? Math.abs(c.v[0] * r.nz - c.v[2] * r.nx) : 0,
        rubs = r && ph.P.t - r.t < 0.3 && along > 3;
      if (rubs) {
        const x = c.now.x + r.ox,
          z = c.now.z + r.oz;
        scrape = Math.max(scrape, 0.1);
        fx.run(
          'car',
          'scrape',
          1,
          x,
          heightAt(x, z),
          z,
          Math.atan2(r.nx * 0.3 - c.v[0] / c.speed, r.nz * 0.3 - c.v[2] / c.speed),
        );
      } else fx.run('car', 'scrape', 0);
      fx.tick(dt);
    }
    if (c.shifted && c.gear > 1) {
      sound.shot('shift', 0.22, 1, 0.3);
      c.shifted = false;
    }
    scrape = Math.max(0, scrape - dt);
    if (on > 1 && D.wasAir > 0.25) {
      sound.shot('bump', clamp(D.wasAir, 0.2, 0.9));
      chase.shake = Math.max(chase.shake, 0.12);
    }
    D.wasAir = on ? 0 : c.air;
    D.skid = slipT;
    sound.update({
      rpm: c.rpm,
      own: K.sound,
      load: c.load,
      speed: c.speed,
      slip: slipT,
      off: offT,
      scrape: scrape > 0 ? clamp(c.speed / 10, 0, 1) : 0,
      horn: hud.input().horn,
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
    fx.shift(dx, dz);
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
    hver++;
    piecesAt = null;
    ph.ground(ph.P.car.now.x, ph.P.car.now.z, hver);
    cellAt = 0;
    life.sim.S.wrecks = [];
    if (D.eye0) D.eye0 = null;
  }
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
    setVehicle,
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
  };
}
