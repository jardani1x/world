/* The real sun and moon over the photo view: a clock that runs, or a date and time you pick, at the place on the map. */
import { hm, moment, offsetName, compass, wall, zoneAt } from './clock.js';
import { moonAt, phaseName, sunAt, sunTimes } from './sky.js';

const param = (n) => (new RegExp(`[?&]${n}=([^&#]*)`).exec(location.search) || [])[1];

export function createSun({ map, photo, store, onSwitch = () => {}, onOpen = () => {} }) {
  const saved = store.get(),
    asked = param('time') && Date.parse(decodeURIComponent(param('time'))),
    S = {
      on: param('sun') ? param('sun') !== 'off' : saved.sun !== false,
      rays: param('rays') ? param('rays') !== 'off' : saved.rays !== false,
      fixed: Number.isFinite(asked) ? asked : null, // null: now
      playing: false,
      open: false,
      sun: null,
      moon: null,
      zone: '',
    };
  const el = document.createElement('section');
  el.id = 'sunPanel';
  el.hidden = true;
  el.setAttribute('aria-label', 'Sun, date and time');
  el.innerHTML = `
    <div class="su-row"><span class="su-time"></span><span class="su-day"><b></b><span></span></span>
      <button class="su-btn su-now" type="button">Now</button>
      <button class="x su-x" type="button" aria-label="Close">×</button></div>
    <input type="range" min="0" max="1439" step="1" aria-label="Time of day at this place">
    <div class="su-row"><button class="su-btn su-play" type="button" aria-pressed="false">▶ Play the day</button>
      <input type="date" min="1950-01-01" max="2100-12-31" aria-label="Date at this place"></div>
    <p class="su-info"></p>
    <div class="su-foot"><label><input type="checkbox" class="su-on"> Real sun</label>
      <label><input type="checkbox" class="su-rays"> Ray tracing</label></div>
    <p class="su-note"></p>`;
  document.body.appendChild(el);
  const $ = (q) => el.querySelector(q),
    slider = $('input[type=range]'),
    date = $('input[type=date]'),
    now = () => S.fixed ?? Date.now();

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'w-life w-sun';
  button.innerHTML =
    '<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.1" fill="currentColor" stroke="none"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7"/></svg>';
  button.title = 'Sun, date and time (T)';
  button.setAttribute('aria-label', button.title);

  let lit = { az: 1e3, el: 1e3, m: 1e3 },
    zoneFor = null,
    timesFor = '';
  /** put the sun where it belongs; small changes wait, because a new sky takes a moment to compute */
  function shine(force) {
    if (!S.on) return;
    const c = map.getCenter(),
      ms = now();
    S.sun = sunAt(ms, c.lng, c.lat);
    S.moon = moonAt(ms, c.lng, c.lat);
    const far = Math.abs(((S.sun.az - lit.az + 540) % 360) - 180) * Math.cos((S.sun.el * Math.PI) / 180);
    if (!force && far < 0.3 && Math.abs(S.sun.el - lit.el) < 0.2 && Math.abs(S.moon.el - lit.m) < 1.5) return;
    lit = { az: S.sun.az, el: S.sun.el, m: S.moon.el };
    photo.setSun({ ms, sun: S.sun, moon: S.moon });
  }
  function write() {
    button.setAttribute('aria-pressed', String(S.on));
    if (!S.open) return;
    const c = map.getCenter(),
      ms = now(),
      at = `${c.lng.toFixed(1)}/${c.lat.toFixed(1)}`;
    if (zoneFor !== at) {
      zoneFor = at;
      S.zone = zoneAt(c.lng, c.lat);
    }
    const w = wall(ms, S.zone);
    $('.su-time').textContent = hm(ms, S.zone);
    $('.su-day b').textContent = new Intl.DateTimeFormat('en-GB', {
      timeZone: S.zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(ms);
    $('.su-day span').textContent = /^Etc\//.test(S.zone)
      ? `${offsetName(w.offset)}, at sea`
      : `${S.zone.split('/').pop().replace(/_/g, ' ')} time, ${offsetName(w.offset)}`;
    if (document.activeElement !== slider || S.playing) slider.value = w.min;
    slider.setAttribute('aria-valuetext', hm(ms, S.zone));
    if (document.activeElement !== date) date.value = w.date;
    const midnight = moment(w.date, 0, S.zone),
      day = `${at}/${midnight}`;
    if (timesFor !== day) {
      timesFor = day;
      S.times = sunTimes(midnight, c.lng, c.lat);
      // the slider's track: night, dawn, day, dusk of this very date
      const stops = [];
      for (let k = 0; k <= 24; k++) {
        const e = sunAt(midnight + k * 36e5, c.lng, c.lat).el;
        stops.push(
          e > 12 ? '#8ec5f4' : e > 1 ? '#f3c98b' : e > -5 ? '#b0708a' : e > -12 ? '#40466f' : '#1b2140',
        );
      }
      slider.style.setProperty('--day', `linear-gradient(90deg, ${stops.join(',')})`);
    }
    const sun = S.sun || sunAt(ms, c.lng, c.lat),
      moon = S.moon || moonAt(ms, c.lng, c.lat),
      { rise, set, up } = S.times;
    const high = (b) => `${Math.round(b.el)}° up in the ${compass(b.az)}`;
    $('.su-info').textContent =
      `Sun ${sun.el > -0.3 ? high(sun) : 'below the horizon'}. ` +
      (rise || set
        ? [rise && `Sunrise ${hm(rise, S.zone)}`, set && `sunset ${hm(set, S.zone)}`]
            .filter(Boolean)
            .join(', ') + '. '
        : up
          ? 'It does not set today. '
          : 'It does not rise today. ') +
      `${phaseName(moon)[0].toUpperCase() + phaseName(moon).slice(1)}, ${moon.el > 0 ? high(moon) : 'below the horizon'}.`;
    $('.su-now').disabled = S.fixed === null;
    $('.su-play').textContent = S.playing ? '❚❚ Pause' : '▶ Play the day';
    $('.su-play').setAttribute('aria-pressed', String(S.playing));
    $('.su-on').checked = S.on;
    $('.su-rays').checked = S.rays;
    $('.su-rays').disabled = !S.on;
    const rt = photo.city.C.rt;
    $('.su-note').textContent = !S.on
      ? 'Light and dark mode decide between day and night.'
      : rt && !rt.ok
        ? 'This device cannot trace rays; it shows ordinary shadows. The clouds are computed, not the weather.'
        : rt && rt.slow
          ? 'Rays were too slow on this device, so it shows ordinary shadows. Tick the box again to retry.'
          : 'The clouds are computed: no real weather. Rays are traced in the streets, from close up.';
  }
  const both = (force) => {
    shine(force);
    write();
  };

  function setOn(v) {
    v = !!v;
    if (v === S.on) return write();
    S.on = v;
    store.set({ sun: v });
    if (v) both(true);
    else {
      play(false);
      photo.setSun(null);
      write();
    }
    onSwitch(v);
  }
  function setRays(v) {
    S.rays = !!v;
    store.set({ rays: S.rays });
    photo.city.setRays(S.rays);
    write();
  }
  function setTime(ms) {
    S.fixed = ms;
    if (!S.on) setOn(true);
    both();
  }
  /* a day in 48 seconds */
  let raf = 0,
    last = 0;
  function play(v) {
    if (v === S.playing) return;
    S.playing = v;
    cancelAnimationFrame(raf);
    if (v) {
      S.fixed = now();
      if (!S.on) setOn(true);
      last = performance.now();
      const go = (t) => {
        if (!S.playing) return;
        raf = requestAnimationFrame(go);
        if (t - last < 110) return;
        S.fixed += Math.min(400, t - last) * 1800;
        last = t;
        both();
      };
      raf = requestAnimationFrame(go);
    }
    write();
  }
  function show(v) {
    S.open = v;
    el.hidden = !v;
    document.body.classList.toggle('sun-open', v);
    button.setAttribute('aria-expanded', String(v));
    if (v) {
      onOpen();
      write();
    } else play(false);
  }

  button.addEventListener('click', () => show(!S.open));
  $('.su-x').addEventListener('click', () => {
    show(false);
    button.focus();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return; // the page's own keys leave input fields alone, and this panel is full of them
    e.stopPropagation();
    show(false);
    button.focus();
  });
  $('.su-now').addEventListener('click', () => {
    play(false);
    setTime(null);
  });
  $('.su-play').addEventListener('click', () => play(!S.playing));
  $('.su-on').addEventListener('change', (e) => setOn(e.target.checked));
  $('.su-rays').addEventListener('change', (e) => setRays(e.target.checked));
  slider.addEventListener('input', () => {
    const v = +slider.value;
    play(false);
    setTime(moment(wall(now(), S.zone).date, v, S.zone));
  });
  date.addEventListener('change', () => {
    if (!date.value) return;
    play(false);
    setTime(moment(date.value, wall(now(), S.zone).min, S.zone));
  });
  let wait = 0;
  map.on('move', () => {
    if (!wait)
      wait = setTimeout(() => {
        wait = 0;
        both();
      }, 250);
  });
  setInterval(() => {
    if (S.fixed === null && !document.hidden) both();
  }, 20e3);
  document.addEventListener('visibilitychange', () => document.hidden || both());

  photo.city.setRays(S.rays);
  both(true);
  return {
    S,
    button,
    setOn,
    setRays,
    setTime,
    play,
    toggle: () => show(!S.open),
    close: () => S.open && show(false),
    get on() {
      return S.on;
    },
    get open() {
      return S.open;
    },
  };
}
