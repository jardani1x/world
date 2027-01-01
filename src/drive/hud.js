/* The driving screen: a steering pad and pedals for thumbs, keys and game controllers, the gauge, the small map and the buttons.
   It covers the map while you drive, so no touch reaches the map underneath. */
import { clamp, dialArc } from '../util.js';
import { VEHICLES } from './vehicles.js';

const svg = (d, more = '') =>
  `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}${more}</svg>`;
const ICON = {
  exit: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  cam: svg('<path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10H4z"/><circle cx="12" cy="13.2" r="3.2"/>'),
  auto: svg(
    '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.3"/><path d="M3.8 11h6M14.2 11h6M12 14.3v6"/>',
  ),
  lights: svg(
    '<path d="M10 6.5c5 0 7.5 2.4 7.5 5.5s-2.5 5.5-7.5 5.500c1.2-3.6 1.2-7.4 0-11z"/><path d="M7 8.500L3 7.300M6.8 12H2.600M7 15.500l-4 1.2"/>',
  ),
  sound: svg(
    '<path d="M4.5 9.500h3.500l4.5-4v13l-4.5-4H4.500z" fill="currentColor"/>',
    '<path class="w" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.500a7.8 7.8 0 0 1 0 11"/><path class="m" d="M16 9.500l5 5M21 9.500l-5 5"/>',
  ),
  me: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="3.6" fill="currentColor"/><circle cx="12" cy="12" r="7.6" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 1.600v2.800M12 19.600v2.800M1.600 12h2.800M19.600 12h2.800" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  reset: svg('<path d="M19 12a7 7 0 1 1-2.1-5M19 4.500v3.800h-3.8"/>'),
  horn: svg('<path d="M4 10.500v3h3l9 4.500V6l-9 4.500zM19 10v4"/>'),
  car: svg(
    '<path d="M4 16.500v-4l2-5.500h12l2 5.500v4zM4 12.500h16"/><circle cx="7.500" cy="16.800" r="1.700"/><circle cx="16.500" cy="16.800" r="1.700"/>',
  ),
  bus: svg(
    '<rect x="2.500" y="7" width="19" height="10" rx="1.800"/><path d="M2.500 12.500h19M7.300 7v5.500M12 7v5.500M16.700 7v5.500"/><circle cx="7" cy="17.300" r="1.700"/><circle cx="17" cy="17.300" r="1.700"/>',
  ),
  bus2: svg(
    '<rect x="2.500" y="3.500" width="19" height="14" rx="1.800"/><path d="M2.500 8h19M2.500 10.500h19M2.500 14h19"/><circle cx="7" cy="17.800" r="1.700"/><circle cx="17" cy="17.800" r="1.700"/>',
  ),
  hand: svg(
    '<circle cx="12" cy="12" r="6"/><path d="M12 9v3.300M12 14.800v.1M4.6 6.500a9.5 9.5 0 0 0 0 11M19.4 6.500a9.5 9.5 0 0 1 0 11"/>',
  ),
};
const A0 = 150,
  SWEEP = 240,
  R = 43;

/** a colour as the shader has it (linear) → as the page wants it */
const swatch = (c) => `rgb(${c.map((v) => Math.round(255 * Math.min(1, v * 1.3) ** (1 / 2.2))).join()})`;

/** paints: the car's colours, name → [r, g, b] */
export function createHud({ touch, act = () => {}, paints = {} }) {
  const H = {
      open: false,
      keys: new Set(),
      steer: 0,
      gas: 0,
      brake: 0,
      hand: 0,
      horn: 0,
      pad: '',
      big: false,
      used: 0,
      view: null,
      pick: false,
      revs: VEHICLES.car.revs,
    },
    el = document.createElement('section');
  el.id = 'drive';
  el.hidden = true;
  el.setAttribute('aria-label', 'Driving');
  el.classList.toggle('touch', touch);
  const btn = (k, label) =>
    `<button type="button" data-act="${k}" class="dv-b" aria-label="${label}" title="${label}">${ICON[k]}</button>`;
  el.innerHTML = `<div class="dv-left">${btn('exit', 'Stop driving (Esc)')}<button type="button" class="dv-map" data-act="map" aria-label="Map: tap to choose where to go"><canvas></canvas></button><button type="button" class="dv-f" data-act="me" aria-pressed="false" title="The car goes where you go (F)">${ICON.me}<span>Follow me</span></button></div>
    <div class="dv-right">${btn('auto', 'Self-driving on or off (T)')}${btn('cam', 'Change the view (C)')}${btn('lights', 'Headlights (L)')}${btn('sound', 'Sound (M)')}<button type="button" data-act="pick" class="dv-b" aria-label="Car or bus (B)" title="Car or bus (B)" aria-expanded="false">${ICON.car}</button>${btn('reset', 'Back onto the road (R)')}</div>
    <div class="dv-top"><div class="dv-turn" hidden><i></i><span></span></div><div class="dv-note" role="status" hidden></div></div>
    <div class="dv-pick" role="group" aria-label="What you drive" hidden>${Object.entries(VEHICLES)
      .map(
        ([k, v]) =>
          `<button type="button" data-vehicle="${k}" aria-pressed="false">${ICON[k]}<span>${v.name}</span></button>`,
      )
      .join('')}<div>${Object.entries(paints)
      .map(
        ([k, c]) =>
          `<button type="button" data-paint="${k}" aria-label="Paint: ${k}" title="${k}" style="--c:${swatch(c)}"></button>`,
      )
      .join('')}</div></div>
    <div class="dv-me" hidden></div><div class="dv-blink" aria-hidden="true"></div><div class="dv-load" hidden><b>Getting the car ready</b><div><i></i></div><span></span></div>
    <div class="dv-gauge" role="img" aria-label="Speed"><svg viewBox="0 0 100 100" aria-hidden="true"><path class="tr" d="${dialArc(A0, A0 + SWEEP, R)}"/><path class="red" d="${dialArc(A0 + SWEEP * 0.86, A0 + SWEEP, R)}"/><path class="rv" pathLength="100" stroke-dasharray="0 200" d="${dialArc(A0, A0 + SWEEP, R)}"/></svg><b>0</b><span>km/h</span><em>N</em></div>
    <div class="dv-pad" aria-hidden="true"><i></i><u></u><s></s></div>
    <div class="dv-pedals"><button type="button" data-hold="horn" class="dv-s" aria-label="Horn (H)">${ICON.horn}</button><button type="button" data-hold="hand" class="dv-s" aria-label="Handbrake (Space)">${ICON.hand}</button><button type="button" data-hold="brake" class="dv-p brake" aria-label="Brake and reverse (S)"><i></i><i></i><i></i></button><button type="button" data-hold="gas" class="dv-p gas" aria-label="Accelerate (W)"><i></i><i></i><i></i><i></i></button></div>
    <div class="dv-keys" aria-hidden="true"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows · <kbd>Space</kbd> handbrake · <kbd>H</kbd> horn · <kbd>C</kbd> view · <kbd>B</kbd> car or bus · <kbd>T</kbd> self-driving · <kbd>F</kbd> follow me · <kbd>R</kbd> back to the road · <kbd>Esc</kbd> stop</div>`;
  document.body.appendChild(el);
  const $ = (s) => el.querySelector(s),
    note = $('.dv-note'),
    turn = $('.dv-turn'),
    num = $('.dv-gauge b'),
    gear = $('.dv-gauge em'),
    rev = $('.rv'),
    pad = $('.dv-pad'),
    knob = pad.querySelector('i'),
    loadBox = $('.dv-load'),
    mapBtn = $('.dv-map'),
    cv = mapBtn.querySelector('canvas'),
    cx = cv.getContext('2d');
  let noteT = 0,
    shown = {};

  /* ---------------- thumbs ---------------- */
  let padId = null,
    padX = 0;
  const reach = () => Math.min(74, pad.clientWidth * 0.36);
  function steerTo(e) {
    const r = reach(),
      dx = clamp(e.clientX - padX, -r, r),
      k = dx / r;
    H.steer = Math.sign(k) * Math.abs(k) ** 1.35;
    knob.style.transform = `translateX(${dx}px)`;
  }
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    padId = e.pointerId;
    const b = pad.getBoundingClientRect(),
      mid = b.left + b.width / 2;
    padX = clamp(e.clientX, mid - 26, mid + 26);
    try {
      pad.setPointerCapture(padId);
    } catch {
      /* a made-up pointer in tests */
    }
    pad.classList.add('on');
    steerTo(e);
    used();
    act('wake');
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId === padId) steerTo(e);
  });
  const padUp = (e) => {
    if (e.pointerId !== padId) return;
    padId = null;
    H.steer = 0;
    knob.style.transform = '';
    pad.classList.remove('on');
  };
  pad.addEventListener('pointerup', padUp);
  pad.addEventListener('pointercancel', padUp);
  for (const b of el.querySelectorAll('[data-hold]')) {
    const k = b.dataset.hold,
      down = new Set(),
      set = (v) => {
        H[k] = v;
        b.classList.toggle('on', !!v);
      };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      down.add(e.pointerId);
      try {
        b.setPointerCapture(e.pointerId);
      } catch {
        /* as above */
      }
      set(1);
      if (k !== 'horn') used();
      act('wake');
    });
    const up = (e) => {
      down.delete(e.pointerId);
      if (!down.size) set(0);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  el.addEventListener('click', (e) => {
    const c = e.target.closest('[data-vehicle], [data-paint]');
    if (c) {
      if (c.dataset.vehicle) {
        pick(false);
        act('vehicle', c.dataset.vehicle);
      } else act('paint', c.dataset.paint);
      c.blur();
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'pick') {
      pick(!H.pick);
      b.blur();
      return;
    }
    if (b === mapBtn) {
      mapTap(e);
      return;
    }
    act(b.dataset.act);
    b.blur();
  });
  for (const n of [pad, $('.dv-pedals')])
    n.addEventListener(
      'touchstart',
      (e) => {
        if (e.cancelable) e.preventDefault();
      },
      { passive: false },
    ); // no going back a page when a thumb slides in from the edge
  for (const t of ['touchmove', 'gesturestart'])
    el.addEventListener(t, (e) => e.preventDefault(), { passive: false });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  const used = () => {
    H.used = performance.now();
    if (H.pad !== 'touch') {
      H.pad = 'touch';
    }
  };

  /* ---------------- keys: taken only while driving, before the map's own shortcuts see them ---------------- */
  const KEY = {
      arrowup: 'gas',
      w: 'gas',
      arrowdown: 'brake',
      s: 'brake',
      arrowleft: 'left',
      a: 'left',
      arrowright: 'right',
      d: 'right',
      ' ': 'hand',
      h: 'horn',
    },
    TAP = {
      c: 'cam',
      l: 'lights',
      m: 'sound',
      t: 'auto',
      f: 'me',
      r: 'reset',
      v: 'paint',
      b: 'vehicle',
      escape: 'exit',
    };
  function key(e) {
    if (!H.open || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase(),
      hold = KEY[k],
      tap = TAP[k];
    if (!hold && !tap) {
      if (/^[a-z/]$/.test(k)) e.stopPropagation();
      return;
    }
    if (e.type === 'keydown' && document.activeElement && el.contains(document.activeElement) && k === ' ')
      document.activeElement.blur();
    e.preventDefault();
    e.stopPropagation();
    if (hold) {
      if (e.type === 'keydown') {
        if (!H.keys.has(hold)) act('wake');
        H.keys.add(hold);
        if (hold !== 'horn') H.used = performance.now();
      } else H.keys.delete(hold);
    } else if (e.type === 'keydown' && !e.repeat) {
      act('wake');
      if (k === 'escape' && H.pick) pick(false);
      else act(k === 'escape' && H.big ? 'small' : tap);
    }
  }
  addEventListener('keydown', key, true);
  addEventListener('keyup', key, true);
  addEventListener('blur', () => H.keys.clear());

  /** what the driver wants right now, from whichever control is in use: steer −1 (left) … 1, the rest 0 … 1 */
  const was = {};
  function input() {
    const k = H.keys,
      o = {
        steer: H.steer || (k.has('right') ? 1 : 0) - (k.has('left') ? 1 : 0),
        throttle: H.gas || (k.has('gas') ? 1 : 0),
        brake: H.brake || (k.has('brake') ? 1 : 0),
        hand: H.hand || (k.has('hand') ? 1 : 0),
        horn: !!(H.horn || k.has('horn')),
      };
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const g of pads) {
      if (!g || !g.connected || g.mapping !== 'standard') continue;
      const b = (i) => (g.buttons[i] ? g.buttons[i].value : 0),
        x = g.axes[0] || 0,
        dz = Math.abs(x) < 0.1 ? 0 : (x - Math.sign(x) * 0.1) / 0.9;
      if (dz) o.steer = Math.sign(dz) * Math.abs(dz) ** 1.5;
      o.throttle = Math.max(o.throttle, b(7));
      o.brake = Math.max(o.brake, b(6));
      o.hand = Math.max(o.hand, b(0));
      if (b(2) > 0.5) o.horn = true;
      for (const [i, a] of [
        [3, 'cam'],
        [1, 'reset'],
        [4, 'lights'],
        [8, 'auto'],
        [9, 'exit'],
      ]) {
        const on = b(i) > 0.5;
        if (on && !was[i]) act(a);
        was[i] = on;
      }
      if (dz || b(7) > 0.05 || b(6) > 0.05) H.used = performance.now();
      break;
    }
    o.busy = Math.abs(o.steer) > 0.08 || o.throttle > 0.05 || o.brake > 0.05 || o.hand > 0.05;
    return o;
  }

  /* ---------------- gauge and messages ---------------- */
  const put = (k, v, f) => {
    if (shown[k] !== v) {
      shown[k] = v;
      f(v);
    }
  };
  function gauge(c) {
    put('v', Math.round(Math.abs(c.fwd) * 3.6), (v) => {
      num.textContent = v;
    });
    put('g', c.gear < 0 ? 'R' : c.gear === 0 ? 'D' : String(c.gear), (v) => {
      gear.textContent = v;
    });
    put('r', Math.round(clamp(c.rpm / H.revs, 0, 1) * 100), (v) => {
      rev.setAttribute('stroke-dasharray', `${v} 200`);
      rev.classList.toggle('hot', v > 85);
    });
  }
  /** the choice between the car and the buses: open or shut */
  const pickBox = $('.dv-pick'),
    pickBtn = $('[data-act="pick"]');
  function pick(v) {
    H.pick = v;
    pickBox.hidden = !v;
    pickBtn.setAttribute('aria-expanded', String(v));
  }
  /** k, K: what you drive now */
  function vehicle(k, K) {
    H.revs = K.revs;
    pickBtn.innerHTML = ICON[k];
    for (const b of pickBox.querySelectorAll('[data-vehicle]'))
      b.setAttribute('aria-pressed', String(b.dataset.vehicle === k));
    pickBox.querySelector('div').hidden = k !== 'car'; // a bus keeps its livery
    $('.dv-f').title = `The ${K.noun} goes where you go (F)`;
  }
  function say(t, ms = 3200) {
    clearTimeout(noteT);
    note.textContent = t || '';
    note.hidden = !t;
    if (t && ms)
      noteT = setTimeout(() => {
        note.hidden = true;
      }, ms);
  }
  function next(t) {
    put('t', t ? `${t.dir}|${t.m}` : '', (v) => {
      turn.hidden = !v;
      if (!v) return;
      const [d, m] = v.split('|');
      turn.querySelector('i').innerHTML = svg(
        d === 'end'
          ? '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.2"/>'
          : d === 'on'
            ? '<path d="M12 20V5M6.5 10.500L12 5l5.5 5.5"/>'
            : d === 'back'
              ? '<path d="M8 20V9.500a4 4 0 0 1 8 0V17M12.5 13.800L16 17.300l3.5-3.5"/>'
              : `<g${d === 'left' ? ' transform="matrix(-1 0 0 1 24 0)"' : ''}><path d="M7 20v-7a4 4 0 0 1 4-4h7M13.5 4.500L18 9l-4.5 4.5"/></g>`,
      );
      turn.querySelector('span').textContent =
        +m < 10 ? (d === 'end' ? 'Here' : 'Now') : +m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
    });
  }
  /** Follow me: on or off, and what it is doing */
  const meBox = $('.dv-me'),
    blinkBox = $('.dv-blink');
  function setMe(v) {
    el.classList.toggle('follows', v);
    press('me', v);
    $('.dv-f span').textContent = v ? 'Following' : 'Follow me';
    meBox.hidden = !v;
    if (v) {
      H.steer = H.gas = H.brake = H.hand = 0;
      padId = null;
    }
  }
  const me = (t, warn) => {
    put('m', t, (v) => {
      meBox.textContent = v;
    });
    meBox.classList.toggle('warn', !!warn);
  };
  /** a short dip to black hides the car being put down somewhere else */
  const blink = () => {
    blinkBox.classList.remove('on');
    void blinkBox.offsetWidth;
    blinkBox.classList.add('on');
  };
  const progress = (p, t) => {
    loadBox.hidden = p === null;
    if (p !== null) {
      loadBox.querySelector('i').style.width = `${Math.round(p * 100)}%`;
      loadBox.querySelector('span').textContent = t || '';
    }
  };
  const press = (k, v) => {
    const b = el.querySelector(`[data-act="${k}"]`);
    if (b) b.setAttribute('aria-pressed', String(!!v));
  };

  /* ---------------- the small map ---------------- */
  /** m: { x, z, hx, hz, pieces, line, i, goal }, metres, x east, z south. Small: turns with the car; large: north at the top */
  function draw(m) {
    const w = cv.clientWidth,
      h = cv.clientHeight,
      d = Math.min(2, devicePixelRatio || 1);
    if (!w) return;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) {
      cv.width = Math.round(w * d);
      cv.height = Math.round(h * d);
    }
    const k = H.big ? Math.min(w, h) / 1250 : Math.min(w, h) / 330,
      a = H.big ? 0 : Math.atan2(m.hx, -m.hz),
      c = Math.cos(a),
      s = Math.sin(a),
      mx = w / 2,
      my = h * (H.big ? 0.5 : 0.62),
      dark = document.documentElement.dataset.theme === 'dark';
    H.view = { k, c, s, mx, my, x: m.x, z: m.z };
    cx.setTransform(d, 0, 0, d, 0, 0);
    cx.fillStyle = dark ? '#1b1f27' : '#eceef1';
    cx.fillRect(0, 0, w, h);
    const X = (x, z) => mx + ((x - m.x) * c + (z - m.z) * s) * k,
      Y = (x, z) => my + (-(x - m.x) * s + (z - m.z) * c) * k;
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    for (const pass of [0, 1])
      for (const p of m.pieces) {
        if (!p.cls) continue;
        const lw = Math.max(H.big ? 1 : 1.6, p.w * k * 1.15);
        cx.beginPath();
        cx.moveTo(X(p.x0, p.z0), Y(p.x0, p.z0));
        cx.lineTo(X(p.x1, p.z1), Y(p.x1, p.z1));
        cx.lineWidth = lw + (pass ? 0 : 1.4);
        cx.strokeStyle = pass
          ? dark
            ? p.cls > 3
              ? '#8792a4'
              : '#5d6675'
            : p.cls > 4
              ? '#ffd98a'
              : '#ffffff'
          : dark
            ? '#12151b'
            : '#c9ced6';
        cx.stroke();
      }
    if (m.line) {
      cx.beginPath();
      for (let i = Math.max(0, m.i); i < m.line.length; i++) {
        const q = m.line[i];
        if (i === m.i) cx.moveTo(X(q.x, q.z), Y(q.x, q.z));
        else cx.lineTo(X(q.x, q.z), Y(q.x, q.z));
      }
      cx.lineWidth = H.big ? 4 : 5;
      cx.strokeStyle = '#0A84FF';
      cx.stroke();
    }
    if (m.me) {
      const x = X(m.me.x, m.me.z),
        y = Y(m.me.x, m.me.z),
        r = Math.min(m.me.acc * k, 60);
      if (r > 8) {
        cx.beginPath();
        cx.arc(x, y, r, 0, 7);
        cx.fillStyle = 'rgba(48,176,80,.16)';
        cx.fill();
      }
      cx.beginPath();
      cx.arc(x, y, 5.5, 0, 7);
      cx.fillStyle = '#30B350';
      cx.fill();
      cx.lineWidth = 2;
      cx.strokeStyle = '#fff';
      cx.stroke();
    } // where you really are
    if (m.goal) {
      let gx = X(m.goal.x, m.goal.z),
        gy = Y(m.goal.x, m.goal.z);
      const r = Math.min(w, h) / 2 - 9;
      if (!H.big) {
        const q = Math.hypot(gx - w / 2, gy - h / 2);
        if (q > r) {
          gx = w / 2 + ((gx - w / 2) / q) * r;
          gy = h / 2 + ((gy - h / 2) / q) * r;
        }
      }
      cx.beginPath();
      cx.arc(gx, gy, 6, 0, 7);
      cx.fillStyle = '#FF453A';
      cx.fill();
      cx.lineWidth = 2;
      cx.strokeStyle = '#fff';
      cx.stroke();
    }
    cx.save();
    cx.translate(mx, my);
    cx.rotate(H.big ? Math.atan2(m.hx, -m.hz) : 0);
    cx.beginPath();
    cx.moveTo(0, -9);
    cx.lineTo(6.5, 7.5);
    cx.lineTo(0, 4);
    cx.lineTo(-6.5, 7.5);
    cx.closePath();
    cx.fillStyle = '#0A84FF';
    cx.strokeStyle = '#fff';
    cx.lineWidth = 2;
    cx.stroke();
    cx.fill();
    cx.restore();
    if (!H.big) {
      cx.save();
      const nx = w / 2 - Math.sin(a) * (w / 2 - 10),
        ny = h / 2 - Math.cos(a) * (h / 2 - 10);
      cx.font = '700 11px -apple-system,system-ui,sans-serif';
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      cx.fillStyle = dark ? '#cfd6e2' : '#4a4f57';
      cx.fillText('N', nx, ny);
      cx.restore();
    }
  }
  function setBig(v) {
    H.big = v;
    el.classList.toggle('big', v);
    mapBtn.setAttribute('aria-label', v ? 'Tap a street to go there' : 'Map: tap to choose where to go');
    act('mapsize');
  }
  function mapTap(e) {
    if (!H.big) {
      setBig(true);
      say('Tap a street to go there', 0);
      return;
    }
    const b = cv.getBoundingClientRect(),
      v = H.view;
    if (!v || !e.detail) {
      setBig(false);
      say('');
      return;
    }
    const px = (e.clientX - b.left - v.mx) / v.k,
      py = (e.clientY - b.top - v.my) / v.k;
    setBig(false);
    say('');
    act('goto', { x: v.x + px * v.c - py * v.s, z: v.z + px * v.s + py * v.c });
  }
  el.addEventListener('pointerdown', (e) => {
    if (H.pick && !e.target.closest('.dv-pick, [data-act="pick"]')) pick(false);
    if (H.big && !e.target.closest('.dv-map')) {
      setBig(false);
      say('');
    }
  });

  return {
    el,
    H,
    input,
    gauge,
    say,
    next,
    progress,
    press,
    vehicle,
    pick,
    setMe,
    me,
    blink,
    draw,
    setBig,
    open() {
      H.open = true;
      el.hidden = false;
      H.keys.clear();
      H.steer = H.gas = H.brake = H.hand = H.horn = 0;
      el.classList.remove('seen');
      setTimeout(() => el.classList.add('seen'), 9000);
      shown = {};
    },
    close() {
      H.open = false;
      el.hidden = true;
      H.keys.clear();
      setBigQuiet();
      pick(false);
      say('');
      next(null);
      progress(null);
    },
  };
  function setBigQuiet() {
    H.big = false;
    el.classList.remove('big');
  }
}
