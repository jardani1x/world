/* The car's sound. The pieces are made in Python (tools/sound/make_sounds.py); this mixes them live with Web Audio:
   two engine loops at a time, the ones recorded nearest to the current revs, bent to pitch and blended by how hard the engine pulls. */
import { clamp, loadOnce, smooth } from '../util.js';

const V = new URL(import.meta.url).search; // the version this file was asked for with, for its sounds too
export function createSound(base = 'assets/drive/sound') {
  const S = { ctx: null, muted: false, ready: false, error: '', on: false, levels: {} };
  const buf = {}, // name → the recording
    loops = {}, // name → the ones that play all the time, silent or not
    lastShot = {};
  let info, master, comp;
  /** must first be called from a tap or key press: browsers do not let a page make sound before that */
  function wake() {
    try {
      S.ctx ||= new (self.AudioContext || self.webkitAudioContext)({ latencyHint: 'interactive' });
      if (S.ctx.state !== 'running') S.ctx.resume();
    } catch (e) {
      S.error = String(e);
    }
  }
  const load = loadOnce(
    async () => {
      const get = async (f) => {
        const r = await fetch(`${base}/${f}${V}`);
        if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
        return r;
      };
      info = await (await get('sounds.json')).json();
      if (!S.ctx) throw new Error('no Web Audio here');
      await Promise.all(
        Object.keys(info).map(async (k) => {
          const a = await (await get(`${k}.wav`)).arrayBuffer();
          buf[k] = await new Promise((ok, no) => S.ctx.decodeAudioData(a, ok, no));
        }),
      );
      const c = S.ctx;
      comp = c.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 4;
      master = c.createGain();
      master.gain.value = 0;
      const soft = c.createBiquadFilter(); // takes the hiss off the top
      soft.type = 'lowpass';
      soft.frequency.value = 16000;
      master.connect(soft).connect(comp).connect(c.destination);
      for (const k in info)
        if (info[k].loop) {
          const g = c.createGain();
          g.gain.value = 0;
          g.connect(master);
          loops[k] = { g, src: null, rpm: info[k].rpm, load: info[k].load };
        }
      S.ready = true;
      if (S.on) start();
    },
    (why) => {
      S.error = why;
      console.warn('[world] car sound unavailable:', why);
    },
  );
  function start() {
    S.on = true;
    if (!S.ready) return;
    for (const k in loops)
      if (!loops[k].src) {
        const s = S.ctx.createBufferSource();
        s.buffer = buf[k];
        s.loop = true;
        s.connect(loops[k].g);
        s.start(0, Math.random() * buf[k].duration);
        loops[k].src = s;
      }
    fade(S.muted ? 0 : 0.8, 0.25);
  }
  function stop() {
    S.on = false;
    if (!S.ready) return;
    fade(0, 0.15);
    setTimeout(() => {
      if (S.on) return;
      for (const k in loops)
        if (loops[k].src) {
          try {
            loops[k].src.stop();
          } catch {
            /* already stopped */
          }
          loops[k].src.disconnect();
          loops[k].src = null;
        }
      if (S.ctx) S.ctx.suspend();
    }, 400);
  }
  const fade = (v, t) => master && master.gain.setTargetAtTime(v, S.ctx.currentTime, t / 3),
    set = (k, v, rate) => {
      const l = loops[k];
      if (!l) return;
      S.levels[k] = v;
      l.g.gain.setTargetAtTime(v, S.ctx.currentTime, 0.035);
      if (l.src && rate) l.src.playbackRate.setTargetAtTime(clamp(rate, 0.3, 3), S.ctx.currentTime, 0.03);
    };
  /** which engine loops play at these revs, and how loud: pure, so it can be tested. rows: [{ k, rpm }] sorted by rpm */
  function blend(rows, rpm) {
    const out = {};
    if (rpm <= rows[0].rpm) {
      out[rows[0].k] = 1;
      return out;
    }
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i],
        b = rows[i + 1];
      if (rpm <= b.rpm) {
        const t = Math.log(rpm / a.rpm) / Math.log(b.rpm / a.rpm);
        out[a.k] = Math.cos((t * Math.PI) / 2);
        out[b.k] = Math.sin((t * Math.PI) / 2);
        return out;
      }
    }
    out[rows[rows.length - 1].k] = 1;
    return out;
  }
  /** once per frame. m: own (the vehicle's voice: rpm × so much, all of it played so much slower or faster), rpm, load 0…1, speed m/s, slip 0…1, surface shares (road, off), scrape 0…1, horn */
  function update(m) {
    if (!S.ready || !S.on) return;
    const { rpm: times = 1, rate = 1, horn = 1 } = m.own || {},
      rpm = m.rpm * times; // a diesel turns slowly, but its six cylinders fire as often as a car's four do at higher revs
    const rows = (l) =>
        Object.entries(loops)
          .filter(([, v]) => v.rpm && v.load === l)
          .map(([k, v]) => ({ k, rpm: v.rpm }))
          .sort((a, b) => a.rpm - b.rpm),
      hard = blend(rows(1), rpm),
      soft = blend(rows(0), rpm),
      w = smooth(0.02, 0.45, m.load),
      vol = 0.4 + 0.34 * clamp(rpm / 6500, 0, 1);
    for (const k in loops)
      if (loops[k].rpm) {
        const on = loops[k].load === 1;
        set(
          k,
          (on
            ? (hard[k] || 0) * Math.max(w, rpm < 1200 ? 0.6 : 0)
            : (soft[k] || 0) * (1 - w) * (rpm < 1200 ? 0.5 : 1)) * vol,
          (rpm / loops[k].rpm) * rate,
        );
      }
    const v = m.speed;
    set('road', smooth(1, 26, v) * 0.42 * (1 - m.off * 0.5), 0.75 + v / 55);
    set('gravel', smooth(0.6, 9, v) * 0.55 * m.off, 0.7 + v / 40);
    set('wind', smooth(14, 52, v) * 0.55, 0.8 + v / 90);
    set('skid', m.slip * 0.42, 0.85 + v / 90);
    set('scrape', m.scrape * 0.5, 0.8 + v / 40);
    set('horn', m.horn ? 0.5 : 0, horn);
  }
  function shot(k, v = 1, rate = 1, gap = 0.09) {
    if (!S.ready || !S.on || S.muted) return;
    const t = S.ctx.currentTime;
    if (t - (lastShot[k] || -9) < gap) return;
    lastShot[k] = t;
    const s = S.ctx.createBufferSource(),
      g = S.ctx.createGain();
    s.buffer = buf[k];
    s.playbackRate.value = rate;
    g.gain.value = v;
    s.connect(g).connect(master);
    s.start();
  }
  function mute(v) {
    S.muted = v;
    if (S.ready) fade(v ? 0 : 0.8, 0.1);
  }
  return { S, wake, load, start, stop, update, shot, mute, blend };
}
