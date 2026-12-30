/* Mini speedometer: a small dial with your current speed in km/h, shown while live location is on.

   Speed source, best first:
   1. the device's own speed (Geolocation coords.speed, from the GPS Doppler shift): accurate, needs no history;
   2. otherwise distance over time across the last ~8 s of fixes. Movement smaller than the fixes' own
      accuracy counts as standing still, so GPS jitter does not read as walking pace.
   The needle eases toward the reading (time-based, ~1 s), the scale picks the smallest of 20/60/120/200/400/
   1000 km/h that fits the last minute's peak, and with no fix for 8 s the reading falls to 0 and dims. */
import { $, distM } from './util.js';

export const SPEEDO = {
  windowMs: 8000,
  staleMs: 8000,
  tauS: 1.0,
  peakMs: 60000,
  ranges: [20, 60, 120, 200, 400, 1000],
};
const KMH = 3.6;

/** m/s over a window of fixes [{ll, acc, t}], oldest first; null when there is too little to tell */
export function windowSpeed(fixes) {
  if (!fixes || fixes.length < 2) return null;
  const a = fixes[0],
    b = fixes[fixes.length - 1],
    dt = (b.t - a.t) / 1000;
  if (!(dt >= 0.8)) return null;
  const d = distM(a.ll, b.ll);
  if (d < 0.5 * (a.acc + b.acc)) return 0; // within the GPS noise: standing still
  return d / dt;
}
/** the smallest dial range (km/h) that holds this peak with a little headroom */
export function rangeFor(peakKmh) {
  return SPEEDO.ranges.find((r) => peakKmh * 1.05 <= r) || SPEEDO.ranges[SPEEDO.ranges.length - 1];
}

/* dial geometry: a 270° arc from bottom-left, over the top, to bottom-right (SVG angles, clockwise from +x) */
const C = 50,
  R = 40,
  A0 = 135,
  SWEEP = 270;
const pt = (deg, r = R) => {
  const t = (deg * Math.PI) / 180;
  return [C + r * Math.cos(t), C + r * Math.sin(t)];
};
const arc = (from, to) => {
  const [x0, y0] = pt(from),
    [x1, y1] = pt(to);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

export function createSpeedo({ loc }) {
  const el = $('#speedo');
  el.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">
      <path class="track" d="${arc(A0, A0 + SWEEP)}"/><path class="val" d=""/><g class="ticks"></g>
      <line class="needle" x1="${C}" y1="${C}" x2="${C + R - 9}" y2="${C}"/><circle class="hub" cx="${C}" cy="${C}" r="3.6"/>
    </svg><div class="read"><b>–</b><span>km/h</span></div>`;
  const valArc = el.querySelector('.val'),
    needle = el.querySelector('.needle'),
    num = el.querySelector('b'),
    ticks = el.querySelector('.ticks');
  needle.style.transformOrigin = `${C}px ${C}px`;
  needle.style.transformBox = 'view-box';

  const S = {
    fixes: [],
    kmh: 0,
    target: null,
    range: 0,
    peaks: [],
    lastT: 0,
    lastFixAt: 0,
    source: '',
    stale: true,
  };

  function setRange(r) {
    if (r === S.range) return;
    S.range = r;
    el.dataset.range = String(r); // the full-scale speed, in km/h (ticks at quarters)
    ticks.innerHTML = [0, 0.25, 0.5, 0.75, 1]
      .map((f) => {
        const [x0, y0] = pt(A0 + SWEEP * f, R - 4.5),
          [x1, y1] = pt(A0 + SWEEP * f, R + 0.5);
        return `<line x1="${x0.toFixed(2)}" y1="${y0.toFixed(2)}" x2="${x1.toFixed(2)}" y2="${y1.toFixed(2)}"/>`;
      })
      .join('');
  }
  setRange(SPEEDO.ranges[0]);

  function render() {
    const v = Math.max(0, S.kmh),
      f = Math.min(1, v / S.range),
      deg = A0 + SWEEP * f;
    needle.style.transform = `rotate(${deg}deg)`;
    valArc.setAttribute('d', f > 0.002 ? arc(A0, deg) : '');
    const shown = S.target == null ? '–' : String(Math.round(v));
    if (num.textContent !== shown) num.textContent = shown;
    el.classList.toggle('stale', S.stale);
    el.setAttribute(
      'aria-label',
      S.target == null
        ? 'Speed: waiting for a GPS fix'
        : `Speed ${shown} km/h${S.stale ? ' (no recent GPS fix)' : ''}`,
    );
    el.title =
      S.target == null
        ? 'Speed: waiting for a GPS fix'
        : `${shown} km/h (dial 0–${S.range}) · ${S.source === 'device' ? 'GPS speed' : 'from your recent positions'}${S.stale ? ' · no recent fix' : ''}`;
  }

  /* ease toward the target in real time; also handles going stale */
  let raf = 0,
    lastFrame = 0;
  function animate(now) {
    raf = 0;
    const dt = lastFrame ? Math.min(0.5, (now - lastFrame) / 1000) : 0;
    lastFrame = now;
    if (S.target != null && Date.now() - S.lastFixAt > SPEEDO.staleMs) {
      S.target = 0;
      S.stale = true;
    }
    if (S.target != null) {
      const k = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - Math.exp(-dt / SPEEDO.tauS);
      S.kmh += (S.target - S.kmh) * k;
      if (Math.abs(S.target - S.kmh) < 0.5) S.kmh = S.target; // close enough: show the true reading and stop animating
    }
    render();
    if (!el.hidden && S.target != null && S.kmh !== S.target)
      raf = requestAnimationFrame(animate); // settled: stop (the 1 s check restarts it when a fix goes stale)
    else lastFrame = 0;
  }
  const kick = () => {
    if (!raf) raf = requestAnimationFrame(animate);
  };

  function feed(fix) {
    if (!fix) {
      // location switched off
      el.hidden = true;
      Object.assign(S, { fixes: [], kmh: 0, target: null, peaks: [], stale: true });
      setRange(SPEEDO.ranges[0]);
      render();
      return;
    }
    el.hidden = false;
    S.fixes.push(fix);
    while (S.fixes.length > 2 && fix.t - S.fixes[0].t > SPEEDO.windowMs) S.fixes.shift();
    let ms = null;
    if (fix.speed != null) {
      ms = fix.speed;
      S.source = 'device';
    } else {
      ms = windowSpeed(S.fixes);
      if (ms != null) S.source = 'positions';
    }
    S.lastFixAt = Date.now();
    if (ms == null) {
      if (S.target == null) render();
      kick();
      return;
    } // first fix: nothing to measure yet
    const kmh = ms * KMH;
    S.target = kmh;
    S.stale = false;
    const now = Date.now();
    S.peaks = S.peaks.filter((p) => now - p.t < SPEEDO.peakMs);
    S.peaks.push({ t: now, v: kmh });
    setRange(rangeFor(Math.max(...S.peaks.map((p) => p.v))));
    kick();
  }
  loc.onFix(feed);
  setInterval(() => {
    if (!el.hidden && S.target != null && !S.stale && Date.now() - S.lastFixAt > SPEEDO.staleMs) kick();
  }, 1000);
  render();

  return { feed, S };
}
