/* Live flights: the button, the panel, choosing an aircraft, following it and riding along. The feed (feed.js) asks your relay,
   traffic.js turns the reports into movement and layer.js draws them. Nothing here is ever simulated: with no relay, or no
   answer from it, there are no aircraft and the panel says why. */
import { $, clamp, metresPerPx, reducedMotion, validLngLat } from '../util.js';
import { FLIGHTS } from '../config.js';
import { createTraffic, distKm, legOf, words } from './traffic.js';
import { createFeed, cleanAddress } from './feed.js';
import { createRoutes, airline, flightNo, shape, typeName } from './names.js';
import { createLayer, LIVE_LAYER } from './layer.js';
import { createPfd } from './pfd.js';
export { LIVE_LAYER };
const RAD = Math.PI / 180,
  REACH = 780,
  FROM = 4;
const PLANE =
  '<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path fill="currentColor" d="M12 2.2c.9 0 1.5 1.2 1.5 2.7v4.3l7.3 4.6v2l-7.3-2.3v4.6l2.1 1.6v1.6L12 20.3l-3.6 1v-1.6l2.1-1.6v-4.6L3.2 15.8v-2l7.3-4.6V4.9c0-1.5.6-2.7 1.5-2.7z"/></svg>';
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const put = (n, t) => {
    if (n.textContent !== t) n.textContent = t;
  },
  show = (n, v) => {
    if (n.hidden === v) n.hidden = !v;
  };
export const label = (a) =>
  a.veiled ? 'Private flight' : a.call || a.reg || `Aircraft ${a.hex.toUpperCase()}`;

export function createFlights({
  map,
  photo,
  store,
  onOpen = () => {},
  onMove = () => {},
  onSwitch = () => {},
  flat = () => {},
  taken = () => false,
}) {
  const phone = photo.phone,
    saved = store.get(),
    traffic = createTraffic(),
    routes = createRoutes(),
    panel = $('#flights'),
    narrow = () => innerWidth <= 760;
  const X = {
    on: false,
    open: false,
    relay: cleanAddress(saved.flightsRelay || '') || cleanAddress(FLIGHTS.relay),
    sel: null,
    route: undefined,
    mode: '',
    setup: false,
    find: '',
  };
  const layer = createLayer({ map, phone, photo, traffic, onFrame });

  /* ---------------- what to ask for: the area in view ---------------- */
  function view() {
    const C = photo.city.C,
      D = C.drive && C.drive.cam ? C.drive : null;
    if (D) return { lon: D.cx * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * D.cy))) / RAD, r: 60 };
    const a = X.mode && chosen();
    if (a) {
      const p = traffic.where(a, Date.now(), {});
      return { lat: p.lat, lon: p.lon, r: X.mode === 'ride' ? 180 : Math.max(120, reach(p.lat)) };
    }
    if (map.getZoom() < FROM) return null;
    const c = map.getCenter().wrap();
    return { lat: c.lat, lon: c.lng, r: reach(c.lat) };
  }
  /** km from the middle of the screen to its edge, more when you look towards the horizon */
  function reach(lat) {
    const e = map.getContainer(),
      px = Math.hypot(e.clientWidth, e.clientHeight) / 2;
    return clamp(((px * metresPerPx(lat, map.getZoom())) / 1000) * (1 + map.getPitch() / 38), 70, REACH);
  }
  const feed = createFeed({
    view,
    onState: () => {
      credit();
      if (X.open) paint();
    },
    onRows: (rows, now) => {
      traffic.take(rows, now);
      if (X.sel && !traffic.S.all.has(X.sel)) lost();
      map.triggerRepaint();
      if (X.open) paint();
    },
  });
  map.on('moveend', feed.moved);
  document.addEventListener('visibilitychange', feed.wake);
  addEventListener('online', feed.wake);
  const chosen = () => (X.sel ? traffic.S.all.get(X.sel) || null : null);

  /** the feeds ask for a credit where their aircraft are shown: in the corner of the map too, not only in the panel */
  const CREDIT = 'live-flights-credit';
  let credited = '';
  function credit() {
    const t =
      X.on && feed.Q.src.length
        ? `Aircraft: ${feed.Q.src.map((s) => `<a href="${encodeURI(s.url)}" target="_blank" rel="noopener">${s.name.replace(/[^\w. -]/g, '')}</a>`).join(', ')}`
        : '';
    try {
      if (t === credited && (!t || map.getSource(CREDIT))) return;
      if (map.getLayer(CREDIT)) map.removeLayer(CREDIT);
      if (map.getSource(CREDIT)) map.removeSource(CREDIT);
      credited = '';
      if (!t) return;
      map.addSource(CREDIT, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        attribution: t,
      });
      map.addLayer(
        { id: CREDIT, type: 'circle', source: CREDIT },
        layer.L.state === 'ready' && map.getLayer(LIVE_LAYER) ? LIVE_LAYER : undefined,
      );
      credited = t;
    } catch (e) {
      /* the style is changing: attach() comes back here */
    }
  }

  /* ---------------- on and off ---------------- */
  function setOn(v) {
    v = !!v && !!X.relay;
    if (v === X.on) return;
    X.on = v;
    store.set({ flights: v });
    btn.setAttribute('aria-pressed', String(v));
    layer.setOn(v);
    photo.setSky(!v);
    $('#flightTags').hidden = !v;
    if (v) {
      layer.load().catch(() => paint());
      feed.start(X.relay);
    } else {
      select(null);
      feed.stop();
      traffic.clear();
    }
    onSwitch(v);
    paint();
  }
  function setRelay(address) {
    const on = X.on;
    if (on) setOn(false);
    X.relay = address || cleanAddress(FLIGHTS.relay);
    store.set({ flightsRelay: address === cleanAddress(FLIGHTS.relay) ? '' : address });
  }

  /* ---------------- choosing an aircraft, following it, riding along ---------------- */
  function select(hex, { look = false } = {}) {
    if (hex !== X.sel || !hex) {
      mode('');
      X.sel = hex || null;
      X.route = undefined;
      layer.L.sel = X.sel;
      layer.L.line = null;
      const a = chosen();
      if (a && !a.veiled && a.call) {
        const id = a.hex;
        routes(a.call).then(
          (r) => {
            if (X.sel === id) {
              X.route = r;
              line();
              paint();
            }
          },
          () => {
            if (X.sel === id) {
              X.route = 'failed';
              paint();
            }
          },
        );
      } else X.route = null;
    }
    const a = chosen();
    if (a && look) {
      const p = traffic.where(a, Date.now(), {}),
        z = map.getZoom();
      map.easeTo({
        center: [p.lon, p.lat],
        zoom: clamp(z, 6.5, 13),
        offset: sheet(),
        duration: reducedMotion() ? 0 : 900,
        essential: true,
      });
    }
    paint();
    map.triggerRepaint();
  }
  /** the middle of the part of the map that the panel leaves free, from the middle of the map: above the sheet on phones, else left of the panel */
  const sheet = () =>
    !X.open || X.mode === 'ride'
      ? [0, 0]
      : narrow()
        ? [0, -panel.offsetHeight / 2]
        : [-(panel.offsetWidth + 20) / 2, 0];
  function lost() {
    const was = X.mode;
    select(null);
    if (was) onMove('lost');
  } // out of the receivers' reach, or landed
  /** the route to draw: only when the aircraft really is on it */
  function line() {
    const a = chosen(),
      r = X.route;
    if (!a || !r || !r.airports) {
      layer.L.line = null;
      return null;
    }
    const p = traffic.where(a, Date.now(), {});
    return (layer.L.line = legOf(r.airports, [p.lon, p.lat], a.ground || !a.fix.k.track ? null : p.head));
  }

  let raf = 0,
    gesture = false;
  const held = new Set(); // fingers on the map: moving the camera under one would turn a drag into a tap
  const ride = { yaw: 0, tilt: 15, back: 5.5 },
    parts = [
      'dragPan',
      'dragRotate',
      'touchZoomRotate',
      'touchPitch',
      'scrollZoom',
      'doubleClickZoom',
      'boxZoom',
      'keyboard',
    ];
  map.on('movestart', (e) => {
    if (e.originalEvent) gesture = true;
  });
  map.on('moveend', () => {
    gesture = false;
  });
  map.on('dragstart', (e) => {
    if (e.originalEvent && X.mode === 'follow') mode('');
  });
  let before = null;
  function mode(m) {
    if (m === X.mode) return;
    if (m && !chosen()) return;
    const was = X.mode;
    X.mode = m;
    cancelAnimationFrame(raf);
    raf = 0;
    layer.L.ride = layer.L.true3d = m === 'ride';
    document.body.classList.toggle('riding', m === 'ride');
    if (m === 'ride') {
      before = { zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      Object.assign(ride, { yaw: 0, tilt: 15, back: 5.5 });
      parts.forEach((p) => map[p] && map[p].disable());
      map.stop();
      flat(true);
      const at = map.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show');
      if (at && (narrow() || innerHeight < 460)) {
        at.classList.remove('maplibregl-compact-show');
        at.removeAttribute('open');
      }
    }
    if (was === 'ride') {
      flat(false);
      parts.forEach((p) => map[p] && map[p].enable());
      const a = chosen(),
        p = a && traffic.where(a, Date.now(), {}),
        c = p ? [p.lon, p.lat] : map.getCenter();
      map.easeTo({
        center: c,
        zoom: clamp(before.zoom, 6.5, 13),
        pitch: Math.min(before.pitch, 60),
        bearing: before.bearing,
        offset: sheet(),
        duration: reducedMotion() ? 0 : 900,
        essential: true,
      });
    }
    onMove(m || 'free');
    if (m) step();
    paint();
    cockpit();
  }
  /** move the camera with the aircraft */
  function step() {
    raf = 0;
    const a = chosen();
    if (!X.mode || !a) return;
    if (taken()) {
      mode('');
      return;
    }
    const now = Date.now(),
      p = traffic.where(a, now, {});
    if (document.hidden) {
      setTimeout(() => {
        if (!raf) raf = requestAnimationFrame(step);
      }, 500);
      return;
    }
    if (X.mode === 'ride') {
      layer.L.at = now;
      /* the picture is drawn a moment later: for the same instant */ map.jumpTo(chase(a, p));
      raf = requestAnimationFrame(step);
      return;
    }
    if (!gesture && !held.size && !map.isEasing()) {
      const s = layer.L.shown.find((q) => q.a === a),
        e = map.getContainer(),
        W = e.clientWidth / 2,
        H = e.clientHeight / 2,
        o = sheet(),
        dx = s ? s.x - W - o[0] : 0,
        dy = s ? s.y - H - o[1] : 0;
      if (!s || Math.hypot(dx, dy) > 0.45) {
        let c = s
          ? map.transform.screenPointToLocation(
              new maplibregl.Point(W + dx, H + dy),
            ) /* not unproject(): over terrain that reads the picture back, every time */
          : { lng: p.lon, lat: p.lat };
        if (s && distKm([c.lng, c.lat], [p.lon, p.lat]) > REACH) c = { lng: p.lon, lat: p.lat };
        if (validLngLat([c.lng, c.lat])) map.jumpTo({ center: c });
      }
    }
    setTimeout(
      () => {
        if (X.mode === 'follow' && !raf) raf = requestAnimationFrame(step);
      },
      Math.min(400, layer.L.gap * 0.8),
    );
  }
  /** a camera behind and a little above the aircraft, as MapLibre wants it: the ground point it looks at, and how far that is.
      Worked out on the flat map, in map units (the world is 1 wide), which is exact: the ride switches the globe off (flat()) */
  function chase(a, p) {
    const h = layer.height(a, p.lon, p.lat, p.alt),
      B = Math.max(28, shape(a).L * ride.back),
      t = ride.tilt * RAD,
      b = (p.head + ride.yaw + 360) % 360,
      br = b * RAD,
      ctc = map.getContainer().clientHeight / 2 / Math.tan(((map.transform.fov || 36.87) * RAD) / 2),
      s = 1 / (2 * Math.PI * 6371008.8 * Math.cos(p.lat * RAD));
    const up = Math.max(12, h + B * Math.sin(t) - (map.getCenterElevation() || 0)) * s,
      ahead = up / Math.tan(t) - B * Math.cos(t) * s,
      x = (p.lon + 180) / 360 + Math.sin(br) * ahead,
      y = clamp(
        0.5 - Math.log(Math.tan(Math.PI / 4 + (p.lat * RAD) / 2)) / (2 * Math.PI) - Math.cos(br) * ahead,
        0.001,
        0.999,
      );
    return {
      center: [((((x * 360) % 360) + 360) % 360) - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD],
      bearing: b,
      pitch: 90 - ride.tilt,
      zoom: clamp(Math.log2((ctc * Math.sin(t)) / up / 512), 1, map.getMaxZoom()),
    };
  }
  /* ---------------- the flight speedometer: a cockpit display while you follow or ride along ---------------- */
  const pfd = createPfd(),
    stand = el('div');
  stand.id = 'pfd';
  stand.hidden = true;
  document.body.append(stand);
  let dial = 0;
  /** what the instruments read: only what the aircraft reports; null where it reports nothing */
  function readings(a, now) {
    const p = traffic.where(a, now, {}),
      k = a.fix.k;
    return {
      name: label(a),
      v: a.ground || k.v ? a.fix.v : null,
      about: k.v === 1,
      alt: a.ground ? 0 : k.alt ? p.alt : null,
      head: k.track ? p.head : null,
      roll: p.roll,
      pitch: p.pitch,
      up: a.fix.up,
      climb: !!k.up,
      ground: a.ground,
      old: (now - a.fix.t) / 1000,
    };
  }
  function cockpit() {
    const a = chosen(),
      on = !!X.mode && !!a;
    document.body.classList.toggle('chasing', on);
    if (!on) {
      cancelAnimationFrame(dial);
      dial = 0;
      stand.hidden = true;
      panel.classList.remove('cockpit');
      return;
    }
    const seat = () => {
      const home = X.mode === 'ride' || narrow() ? C.pfd : stand;
      stand.hidden = home !== stand;
      panel.classList.toggle('cockpit', home !== stand);
      if (pfd.el.parentNode !== home) {
        home.append(pfd.el);
        return true;
      }
      return false;
    }; // also when the phone is turned
    seat();
    pfd.S.at = 0;
    pfd.update(readings(a, Date.now()), performance.now(), true);
    if (!dial) {
      const turn = (t) => {
        const b = X.mode && chosen();
        dial = b ? requestAnimationFrame(turn) : 0;
        if (b && !document.hidden) {
          const moved = seat();
          pfd.update(readings(b, Date.now()), t, moved);
        }
      };
      dial = requestAnimationFrame(turn);
    }
  }

  /* while riding, drag looks around and a pinch or the wheel moves closer or further */
  {
    const box = map.getCanvasContainer(),
      P = new Map();
    let gap = 0;
    const zoom = (f) => {
      ride.back = clamp(ride.back * f, 2.2, 40);
    };
    box.addEventListener('pointerdown', (e) => {
      held.add(e.pointerId);
      if (X.mode !== 'ride') return;
      P.set(e.pointerId, [e.clientX, e.clientY]);
      gap = 0;
    });
    addEventListener('pointermove', (e) => {
      const q = P.get(e.pointerId);
      if (!q || X.mode !== 'ride') return;
      const dx = e.clientX - q[0],
        dy = e.clientY - q[1];
      q[0] = e.clientX;
      q[1] = e.clientY;
      if (P.size === 1) {
        ride.yaw = (ride.yaw + dx * 0.35) % 360;
        ride.tilt = clamp(ride.tilt + dy * 0.18, 7, 62);
      } else {
        const [a, b] = [...P.values()],
          g = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (gap) zoom(gap / Math.max(g, 1));
        gap = g;
      }
    });
    for (const n of ['pointerup', 'pointercancel'])
      addEventListener(n, (e) => {
        held.delete(e.pointerId);
        P.delete(e.pointerId);
        gap = 0;
      });
    box.addEventListener(
      'wheel',
      (e) => {
        if (X.mode === 'ride') {
          e.preventDefault();
          zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0022));
        }
      },
      { passive: false },
    );
  }

  /* tapping an aircraft chooses it; with this panel open, tapping the map lets go of it. Only otherwise is a tap about news */
  map.on('click', (e) => {
    if (!X.on || X.mode === 'ride') {
      if (X.mode === 'ride') e.preventDefault();
      return;
    }
    const a = layer.pick(e.point.x, e.point.y);
    if (a) {
      e.preventDefault();
      setOpen(true);
      select(a.hex);
    } else if (X.open) {
      e.preventDefault();
      if (X.sel) select(null);
    }
  });
  let hover = null;
  if (matchMedia('(hover: hover)').matches)
    map.on('mousemove', (e) => {
      const a = X.on && !gesture ? layer.pick(e.point.x, e.point.y) : null;
      if ((a && a.hex) === (hover && hover.hex)) return;
      hover = a;
      map.getCanvas().style.cursor = a ? 'pointer' : '';
      map.triggerRepaint();
    });

  /* ---------------- names beside the aircraft ---------------- */
  const tagBox = el('div');
  tagBox.id = 'flightTags';
  tagBox.hidden = true;
  tagBox.setAttribute('aria-hidden', 'true');
  map.getContainer().append(tagBox);
  const tags = Array.from({ length: phone ? 16 : 34 }, () => {
    const t = el('span');
    t.hidden = true;
    tagBox.append(t);
    return t;
  });
  function onFrame(V) {
    let n = 0;
    const used = [];
    const some = V.z > 5.6 || layer.L.shown.length < 40,
      order =
        X.mode === 'ride'
          ? []
          : layer.L.shown
              .filter(
                (s) =>
                  s.a.hex === X.sel || (hover && s.a.hex === hover.hex) || (some && !V.drive && !s.a.ground),
              )
              .sort(
                (p, q) =>
                  (q.a.hex === X.sel) - (p.a.hex === X.sel) ||
                  (hover ? (q.a === hover) - (p.a === hover) : 0) ||
                  p.a.seed - q.a.seed,
              );
    for (const s of order) {
      if (n >= tags.length) break;
      if (s.x < 8 || s.y < 8 || s.x > V.w - 8 || s.y > V.h - 8) continue;
      const w = label(s.a).length * 7 + 12,
        x = s.x - w / 2,
        y = s.y + Math.min(60, s.px * 0.5) + 3;
      if (s.a.hex !== X.sel && used.some((u) => x < u[2] && x + w > u[0] && y < u[3] && y + 17 > u[1]))
        continue;
      used.push([x, y, x + w, y + 17]);
      const t = tags[n++];
      put(t, label(s.a));
      t.className = s.a.hex === X.sel ? 'on' : s.a.alarm ? 'alarm' : '';
      t.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      t.style.width = `${w}px`;
      t.hidden = false;
    }
    for (; n < tags.length; n++) if (!tags[n].hidden) tags[n].hidden = true;
  }

  /* ---------------- the button and the panel ---------------- */
  const btn = el('button', 'w-life w-fly');
  btn.type = 'button';
  btn.innerHTML = PLANE;
  btn.title = 'Live flights (F)';
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', 'false');
  btn.setAttribute('aria-controls', 'flights');
  map.addControl(
    {
      onAdd() {
        const d = el('div', 'maplibregl-ctrl maplibregl-ctrl-group');
        d.append(btn);
        return d;
      },
      onRemove() {},
    },
    'top-right',
  );
  const q = (s) => panel.querySelector(s),
    ui = Object.fromEntries(
      [
        'state',
        'src',
        'setup',
        'form',
        'addr',
        'said',
        'go',
        'main',
        'find',
        'list',
        'card',
        'none',
        'foot',
      ].map((k) => [k, q(`.fl-${k}`)]),
    );
  btn.addEventListener('click', () => {
    if (X.open) return setOpen(false);
    setOpen(true);
    if (X.relay && !X.on) setOn(true);
  });
  q('.fl-x').addEventListener('click', () => (X.mode === 'ride' ? mode('') : setOpen(false)));
  q('.fl-off').addEventListener('click', () => {
    setOn(false);
    setOpen(false);
  });
  q('.fl-gear').addEventListener('click', () => {
    X.setup = !X.setup;
    ui.addr.value = X.relay;
    put(ui.said, '');
    paint();
  });
  function setOpen(v) {
    if (v === X.open) return;
    X.open = v;
    panel.hidden = !v;
    document.body.classList.toggle('flights-open', v);
    if (v) {
      onOpen();
      X.setup = !X.relay;
      ui.addr.value = X.relay;
      paint();
    } else {
      if (X.mode === 'ride') mode('');
    }
  }
  ui.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = cleanAddress(ui.addr.value);
    ui.said.className = 'fl-said';
    if (!ui.addr.value.trim() && X.relay) {
      const on = X.on;
      setRelay('');
      put(ui.said, X.relay ? 'Back to this site’s own relay.' : 'Removed. Live flights are off.');
      if (X.relay) {
        ui.addr.value = X.relay;
        if (on) setOn(true);
      }
      paint();
      return;
    }
    if (!a) {
      ui.said.className = 'fl-said bad';
      put(
        ui.said,
        'That does not look like an address this page can use. It has to start with https:// (or be on this same device: http://localhost:8788).',
      );
      return;
    }
    ui.go.disabled = true;
    put(ui.said, 'Asking it…');
    const r = await feed.probe(a);
    ui.go.disabled = false;
    if (!r.ok) {
      ui.said.className = 'fl-said bad';
      put(ui.said, r.why);
      return;
    }
    put(ui.said, '');
    setRelay(a);
    X.setup = false;
    setOn(true);
    paint();
  });
  ui.find.addEventListener('input', () => {
    X.find = ui.find.value.trim().toUpperCase();
    paint();
  });

  /* the chosen aircraft */
  const C = {};
  {
    const c = ui.card,
      add = (k, n) => {
        C[k] = n;
        return n;
      };
    const back = add('back', el('button', 'linkbtn', '‹ All flights'));
    back.type = 'button';
    back.addEventListener('click', () => select(null));
    const h = el('div', 'fl-h');
    h.append(add('name', el('b')), add('kind', el('span')));
    const way = add('way', el('div', 'fl-way')),
      ends = el('div', 'fl-ends'),
      bar = el('div', 'fl-bar');
    ends.append(add('a', el('b')), bar, add('b', el('b')));
    bar.append(add('fill', el('i')));
    add('plane', bar.appendChild(el('u'))).innerHTML = PLANE;
    way.append(ends, add('cities', el('p')), add('left', el('p')));
    const g = el('dl', 'fl-grid');
    for (const [k, t] of [
      ['alt', 'Height'],
      ['spd', 'Speed'],
      ['hdg', 'Heading'],
      ['vs', 'Climb'],
      ['reg', 'Registration'],
      ['type', 'Aircraft'],
    ]) {
      const d = el('div', `f-${k}`);
      d.append(el('dt', '', t), add(k, el('dd')), add(`${k}2`, el('small')));
      g.append(d);
    }
    const dash = add('pfd', el('div', 'fl-pfd'));
    const acts = el('div', 'fl-acts');
    for (const [k, t] of [
      ['follow', 'Follow'],
      ['ride', 'Ride along'],
    ]) {
      const b = add(k, el('button', 'chip', t));
      b.type = 'button';
      b.dataset.k = k;
      b.addEventListener('click', () => mode(X.mode === k ? '' : k));
      acts.append(b);
    }
    c.append(back, h, add('warn', el('p', 'fl-warn')), way, g, dash, acts, add('age', el('p', 'fl-age')));
  }
  function card(a) {
    const now = Date.now(),
      p = traffic.where(a, now, {}),
      s = Math.round((now - a.fix.t) / 1000),
      leg = line(),
      r = X.route;
    put(C.name, label(a));
    put(
      C.kind,
      a.veiled
        ? 'The owner asked not to be identified'
        : [flightNo(a), airline(a) || (r && r.airline)].filter(Boolean).join(' · '),
    );
    show(C.kind, !!C.kind.textContent);
    const w = [
      a.alarm ? words.alarm(a.squawk) : '',
      a.rough ? 'Position estimated from several receivers: less exact' : '',
    ]
      .filter(Boolean)
      .join('. ');
    put(C.warn, w);
    show(C.warn, !!w);
    C.warn.classList.toggle('bad', a.alarm);
    show(C.way, !a.veiled && r !== null);
    if (r === undefined) {
      put(C.a, '');
      put(C.b, '');
      put(C.cities, 'Looking up the route…');
      put(C.left, '');
      C.way.classList.add('dim');
    } else if (r === 'failed') {
      put(C.cities, 'The route lookup did not answer.');
      put(C.left, '');
      C.way.classList.add('dim');
    } else if (r) {
      C.way.classList.toggle('dim', !leg);
      if (leg) {
        const u = clamp(leg.done / Math.max(1, leg.done + leg.left), 0.02, 0.98);
        put(C.a, leg.from.code);
        put(C.b, leg.to.code);
        C.fill.style.width = C.plane.style.left = `${(u * 100).toFixed(1)}%`;
        put(C.cities, `${leg.from.city} to ${leg.to.city}`);
        put(
          C.left,
          a.ground
            ? ''
            : `${words.km(leg.left)} to go${a.fix.v > 60 ? `, about ${words.time((leg.left * 1000) / a.fix.v)} at this speed` : ''}`,
        );
      } else {
        put(C.cities, 'Not on the route listed for this flight number.');
        put(C.left, '');
      }
    }
    put(C.alt, words.alt(a));
    put(C.alt2, words.altFt(a));
    put(C.spd, words.speed(a));
    put(C.spd2, words.speedKt(a));
    const hd = a.fix.k.track;
    put(C.hdg, hd ? words.head(p.head).replace(/ \(.*/, '') : '–');
    put(C.hdg2, hd ? `${Math.round(p.head) % 360}°` : 'not reported');
    put(C.vs, words.climb(a).replace(/ \d.*/, ''));
    put(C.vs2, (/\d.*/.exec(words.climb(a)) || [''])[0]);
    put(C.reg, a.reg || '–');
    put(C.reg2, a.veiled ? '' : a.hex.replace('~', '').toUpperCase());
    put(C.type, typeName(a).replace(/-/g, '\u2011'));
    put(C.type2, a.type);
    for (const k of ['follow', 'ride']) C[k].setAttribute('aria-pressed', String(X.mode === k));
    put(C.ride, X.mode === 'ride' ? 'Leave' : 'Ride along');
    put(
      C.age,
      `Last report ${s < 1 ? 'just now' : `${s} s ago`}${s > 12 ? ': carried on from there by its speed and course' : ''}`,
    );
  }

  /* the list: the nearest to the middle of the map first */
  const rows = new Map();
  function list() {
    const c = map.getCenter().toArray(),
      all = [...traffic.S.all.values()],
      hit = (a) =>
        !X.find ||
        [a.call, flightNo(a), a.reg, a.type, typeName(a), airline(a)].some(
          (s) => s && s.toUpperCase().includes(X.find),
        ),
      L = all
        .filter(hit)
        .map((a) => {
          const p = traffic.where(a, Date.now(), {});
          return { a, d: distKm(c, [p.lon, p.lat]) };
        })
        .sort((p, r) => p.d - r.d)
        .slice(0, 60),
      keep = new Set(L.map((r) => r.a.hex));
    for (const [k, r] of rows)
      if (!keep.has(k)) {
        r.b.remove();
        rows.delete(k);
      }
    L.forEach(({ a, d }, i) => {
      let r = rows.get(a.hex);
      if (!r) {
        const b = el('button', 'fl-row');
        b.type = 'button';
        r = { b, n: el('b'), s: el('span'), v: el('span', 'v'), w: el('span', 'v') };
        const l = el('span', 'l'),
          z = el('span', 'r');
        l.append(r.n, r.s);
        z.append(r.v, r.w);
        b.append(l, z);
        b.addEventListener('click', () => select(a.hex, { look: true }));
        rows.set(a.hex, r);
      }
      put(r.n, label(a));
      put(r.s, [airline(a), typeName(a)].filter(Boolean).join(' · '));
      put(r.v, `${words.alt(a)} ${words.arrow(a)}`.trim());
      put(r.w, `${words.km(d)} away`);
      r.b.classList.toggle('alarm', a.alarm);
      if (ui.list.children[i] !== r.b && !busy) ui.list.insertBefore(r.b, ui.list.children[i] || null);
    });
    const none = !L.length;
    show(ui.none, none && feed.Q.state === 'live');
    put(
      ui.none,
      X.find && all.length
        ? `Nothing here matches “${ui.find.value.trim()}”. The search covers the aircraft around the middle of the map.`
        : 'No aircraft are reported here right now. Volunteers run the receivers, so oceans and some countries have gaps.',
    );
  }
  let busy = false;
  ui.list.addEventListener('pointerdown', () => {
    busy = true;
  });
  for (const n of ['pointerup', 'pointercancel'])
    addEventListener(n, () => {
      busy = false;
    }); // never swap rows under a finger

  function said() {
    const Q = feed.Q,
      n = traffic.S.all.size,
      wait = Math.max(1, Math.round((Q.wait - Date.now()) / 1000));
    if (!X.relay) return ['Off: needs a relay', ''];
    if (!X.on) return ['Off', ''];
    if (layer.L.state === 'failed')
      return ['The aircraft models could not be loaded. Check your connection.', 'bad'];
    if (Q.state === 'far') return ['Zoom in to a region to see its aircraft', ''];
    if (Q.state === 'trouble')
      return [
        {
          offline: `The relay is not answering. Trying again in ${wait} s`,
          refused: 'The relay refuses this site: add it to its ORIGINS',
          feeds: `The flight feeds are not answering the relay. Trying again in ${wait} s`,
          relay: 'That address no longer answers like the flights relay',
        }[Q.error] || 'Something went wrong. Trying again',
        'bad',
      ];
    if (Q.state === 'asking' && !n) return ['Looking for aircraft…', ''];
    const age = Math.round((Date.now() - Q.at) / 1000) + Q.old,
      v = view();
    return [
      `${n.toLocaleString('en')} aircraft${v && v.r >= REACH - 1 ? ` within ${REACH} km` : ''}${age > 25 ? ` · from ${age} s ago` : ' · live'}`,
      age > 25 ? 'warn' : 'live',
    ];
  }
  function paint() {
    if (!X.open) return;
    const a = chosen(),
      [t, k] = said(),
      setup = X.setup || !X.relay;
    put(ui.state, t);
    ui.state.className = `fl-state ${k}`;
    show(ui.setup, setup);
    show(ui.main, !setup);
    show(ui.card, !setup && !!a);
    show(ui.list, !a);
    show(ui.find, !a);
    if (a) show(ui.none, false);
    show(q('.fl-gear'), !!X.relay);
    show(q('.fl-off'), X.on);
    panel.classList.toggle('one', !!a && !setup);
    panel.classList.toggle('ride', X.mode === 'ride');
    const src = feed.Q.src,
      key = src.map((s) => s.name).join();
    if (ui.src.dataset.k !== key) {
      ui.src.dataset.k = key;
      ui.src.textContent = '';
      src.forEach((s, i) => {
        const l = el('a', '', s.name);
        l.href = s.url;
        l.target = '_blank';
        l.rel = 'noopener';
        ui.src.append(i ? ', ' : '', l);
      });
      if (!src.length) ui.src.textContent = 'adsb.fi, adsb.lol or FlyItalyADSB';
    }
    if (setup) return;
    if (a) card(a);
    else list();
  }
  setInterval(() => {
    if (X.open && !document.hidden) paint();
  }, 1000);

  /* on again if it was on last time */
  if (X.relay && saved.flights) setTimeout(() => setOn(true), 0);
  return {
    X,
    feed,
    traffic,
    layer,
    pfd,
    view,
    setOn,
    setOpen,
    select,
    mode,
    setRelay,
    paint,
    toggle: () => btn.click(),
    close: () => setOpen(false),
    moving: () => !!X.mode,
    attach() {
      layer.attach();
      credit();
      if (X.mode === 'ride') flat(true);
    },
    setTheme: (t) => {
      layer.L.theme = t;
      map.triggerRepaint();
    },
    get far() {
      return X.on && map.getZoom() < FROM;
    },
    /** Escape: leave the ride, then the aircraft, then the panel */
    back() {
      if (X.mode) mode('');
      else if (X.open && X.sel) select(null);
      else if (X.open) setOpen(false);
      else return false;
      return true;
    },
  };
}
