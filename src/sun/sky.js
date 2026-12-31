/* Where the sun and the moon stand, for any moment and place, and what light they give. Pure; tested in Node.
   Positions: Meeus, "Astronomical Algorithms" (sun to about 0.01°, moon to about 0.2°).
   Light: sunlight and one bounce in a clear atmosphere (Rayleigh and Mie scattering, ozone), scaled to the look the streets were tuned to. */
const R = Math.PI / 180,
  sin = (d) => Math.sin(d * R),
  cos = (d) => Math.cos(d * R),
  wrap = (d) => ((d % 360) + 360) % 360,
  mix = (a, b, t) => a + (b - a) * t,
  clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
  step = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
const centuries = (ms) => (ms / 86400000 + 2440587.5 + 69.2 / 86400 - 2451545) / 36525, // with the 69 s between clocks and orbits
  sidereal = (ms) => wrap(280.46061837 + 360.98564736629 * (ms / 86400000 + 2440587.5 - 2451545)),
  tilt = (T) => 23.4392911 - 0.0130042 * T;

/** ecliptic longitude and latitude → right ascension and declination */
function equatorial(l, b, e) {
  return {
    ra: wrap(Math.atan2(sin(l) * cos(e) - Math.tan(b * R) * sin(e), cos(l)) / R),
    dec: Math.asin(sin(b) * cos(e) + cos(b) * sin(e) * sin(l)) / R,
  };
}
function sunLong(T) {
  const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T,
    c = (1.914602 - 0.004817 * T) * sin(M) + (0.019993 - 0.000101 * T) * sin(2 * M) + 0.000289 * sin(3 * M),
    om = 125.04 - 1934.136 * T;
  return 280.46646 + 36000.76983 * T + 0.0003032 * T * T + c - 0.00569 - 0.00478 * sin(om);
}
export function sunRaDec(ms) {
  const T = centuries(ms);
  return equatorial(sunLong(T), 0, tilt(T) + 0.00256 * cos(125.04 - 1934.136 * T));
}
export function moonRaDec(ms) {
  const T = centuries(ms),
    L = 218.3164477 + 481267.88123421 * T,
    D = 297.8501921 + 445267.1114034 * T,
    M = 357.5291092 + 35999.0502909 * T,
    m = 134.9633964 + 477198.8675055 * T,
    F = 93.272095 + 483202.0175233 * T;
  const l =
      L +
      6.288774 * sin(m) +
      1.274027 * sin(2 * D - m) +
      0.658314 * sin(2 * D) +
      0.213618 * sin(2 * m) -
      0.185116 * sin(M) -
      0.114332 * sin(2 * F) +
      0.058793 * sin(2 * D - 2 * m) +
      0.057066 * sin(2 * D - M - m) +
      0.053322 * sin(2 * D + m) +
      0.045758 * sin(2 * D - M) -
      0.040923 * sin(M - m) -
      0.03472 * sin(D) -
      0.030383 * sin(M + m),
    b =
      5.128122 * sin(F) +
      0.280602 * sin(m + F) +
      0.277693 * sin(m - F) +
      0.173237 * sin(2 * D - F) +
      0.055413 * sin(2 * D - m + F) +
      0.046271 * sin(2 * D - m - F) +
      0.032573 * sin(2 * D + F),
    r = 385000.56 - 20905.355 * cos(m) - 3699.111 * cos(2 * D - m) - 2955.968 * cos(2 * D);
  const apart = Math.acos(clamp(cos(b) * cos(l - sunLong(T)), -1, 1)) / R,
    phase = (1 - Math.cos((apart + 0.1468 * sin(apart)) * R)) / 2; // the share of its disc that is lit
  return { ...equatorial(l, b, tilt(T)), km: r, lit: phase, waxing: wrap(l - sunLong(T)) < 180 };
}
/** height above the horizon and compass direction, in degrees; seen height includes the bending of light near the horizon */
function horizontal({ ra, dec, km }, ms, lon, lat) {
  const H = sidereal(ms) + lon - ra,
    up = Math.asin(clamp(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H), -1, 1)) / R,
    az = wrap(Math.atan2(sin(H), cos(H) * sin(lat) - Math.tan(dec * R) * cos(lat)) / R + 180),
    low = km ? (Math.asin(6378.14 / km) / R) * cos(up) : 0, // the moon is near enough to stand lower than for the Earth's middle
    a = up - low,
    bend = a > -1.5 ? 0.0167 / Math.tan((a + 7.31 / (a + 4.4)) * R) : 0;
  return { az, el: a + bend, true: a };
}
export const sunAt = (ms, lon, lat) => horizontal(sunRaDec(ms), ms, lon, lat);
export const moonAt = (ms, lon, lat) => {
  const m = moonRaDec(ms);
  return { ...horizontal(m, ms, lon, lat), lit: m.lit, waxing: m.waxing };
};
/** the point on Earth the sun is straight above, as a direction in the globe's frame: y north, longitude 0 at +z, 90° E at +x */
export function overhead(ms) {
  const { ra, dec } = sunRaDec(ms),
    lon = ra - sidereal(ms);
  return [cos(dec) * sin(lon), sin(dec), cos(dec) * cos(lon)];
}
/** sunrise and sunset (upper edge on the horizon) in the 24 hours from `from`; null when there is none */
export function sunTimes(from, lon, lat) {
  const h = (t) => sunAt(t, lon, lat).true + 0.833,
    out = { rise: null, set: null, up: h(from) > 0 };
  for (let k = 0, a = h(from); k < 144; k++) {
    let t0 = from + k * 6e5,
      t1 = t0 + 6e5;
    const b = h(t1);
    if (a > 0 !== b > 0) {
      const rising = b > 0;
      for (let i = 0; i < 14; i++) {
        const m = (t0 + t1) / 2;
        if (h(m) > 0 === rising) t1 = m;
        else t0 = m;
      }
      out[rising ? 'rise' : 'set'] ??= Math.round(t1);
    }
    a = b;
  }
  return out;
}
export const PHASES = [
  'new moon',
  'waxing crescent',
  'first quarter',
  'waxing gibbous',
  'full moon',
  'waning gibbous',
  'last quarter',
  'waning crescent',
];
export function phaseName({ lit, waxing }) {
  if (lit < 0.02) return PHASES[0];
  if (lit > 0.98) return PHASES[4];
  if (Math.abs(lit - 0.5) < 0.06) return PHASES[waxing ? 2 : 6];
  return PHASES[lit < 0.5 ? (waxing ? 1 : 7) : waxing ? 3 : 5];
}

/* ---------------- the clear sky ---------------- */
const RE = 6360e3,
  RA = 6420e3,
  BR = [5.802e-6, 13.558e-6, 33.1e-6],
  BM = 6.0e-6,
  BMX = 6.7e-6,
  BO = [0.65e-6, 1.881e-6, 0.085e-6],
  G = 0.78,
  air = (h) => [Math.exp(-h / 8000), Math.exp(-h / 1200), Math.max(0, 1 - Math.abs(h - 25000) / 15000)];
/** the way out of the atmosphere from height h, in a direction whose upward part is mu */
const wayOut = (r, mu) => -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RA * RA));
function through(h, mu) {
  const r = RE + h;
  if (mu < 0 && r * r * (1 - mu * mu) < RE * RE) return [0, 0, 0]; // the Earth is in the way
  const L = wayOut(r, mu),
    n = 24,
    t = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) ** 2 * L,
      w = (((i + 1) / n) ** 2 - (i / n) ** 2) * L,
      d = air(Math.sqrt(r * r + a * a + 2 * r * mu * a) - RE);
    for (let k = 0; k < 3; k++) t[k] += (BR[k] * d[0] + BMX * d[1] + BO[k] * d[2]) * w;
  }
  return t.map((v) => Math.exp(-v));
}
/* light that reaches each height, for each height of the sun: a table, so that a whole sky takes milliseconds */
const NH = 24,
  NM = 96;
let table = null;
const muOf = (j) => {
  const u = (j / (NM - 1)) * 2 - 1;
  return Math.sign(u) * u * u;
};
function lit(h, mu) {
  if (!table) {
    table = new Float32Array(NH * NM * 3);
    for (let i = 0; i < NH; i++)
      for (let j = 0; j < NM; j++) table.set(through((i / (NH - 1)) ** 2 * 60e3, muOf(j)), (i * NM + j) * 3);
  }
  const y = Math.sqrt(clamp(h / 60e3, 0, 1)) * (NH - 1),
    x = ((Math.sign(mu) * Math.sqrt(Math.abs(mu)) + 1) / 2) * (NM - 1),
    i = Math.min(NH - 2, Math.floor(y)),
    j = clamp(Math.floor(x), 0, NM - 2),
    v = y - i,
    u = x - j,
    at = (a, b, k) => table[(a * NM + b) * 3 + k];
  return [0, 1, 2].map((k) =>
    mix(mix(at(i, j, k), at(i, j + 1, k), u), mix(at(i + 1, j, k), at(i + 1, j + 1, k), u), v),
  );
}
/** colour of the clear sky: up = upward part of the direction, side = cosine of the angle to the sun, sunUp = upward part of the sun */
function glow(up, side, sunUp) {
  const r0 = RE + 60,
    L = wayOut(r0, Math.max(up, 0.0005)),
    n = 18,
    c = [0, 0, 0],
    od = [0, 0, 0],
    pr = (3 / (16 * Math.PI)) * (1 + side * side),
    pm =
      ((3 / (8 * Math.PI)) * (1 - G * G) * (1 + side * side)) /
      ((2 + G * G) * Math.pow(1 + G * G - 2 * G * side, 1.5));
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) ** 2 * L,
      w = (((i + 1) / n) ** 2 - (i / n) ** 2) * L,
      r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * up * t),
      h = r - RE,
      d = air(h),
      // the sun's height as seen from there: far along the ray the ground has curved away
      ms = clamp((r0 * sunUp + t * side) / r, -1, 1),
      s = lit(h, ms),
      more = lit(h, Math.max(ms, 0.12)); // light scattered more than once, roughly
    for (let k = 0; k < 3; k++) {
      const e = (BR[k] * d[0] + BMX * d[1] + BO[k] * d[2]) * w,
        T = Math.exp(-(od[k] + e / 2)),
        m = 0.055 * step(-0.16, 0.12, ms) * more[k];
      c[k] += T * w * (BR[k] * d[0] * (s[k] * pr + m) + BM * d[1] * (s[k] * pm + m));
      od[k] += e;
    }
  }
  return c;
}
export const SKY_W = 128,
  SKY_H = 96;
/** half a turn of sky around the sun's direction: [row from the horizon up][column from the sun to opposite], and its averages */
function dome(el) {
  const rows = SKY_H / 2,
    cols = SKY_W / 2 + 1,
    px = new Float32Array(rows * cols * 3),
    su = sin(el),
    sc = cos(el),
    mean = [0, 0, 0],
    rim = [0, 0, 0];
  let all = 0;
  for (let y = 0; y < rows; y++) {
    const e = ((y + 0.5) / rows) * 90,
      up = sin(e),
      c = cos(e);
    for (let x = 0; x < cols; x++) {
      const g = glow(up, clamp(up * su + c * sc * cos((x / (cols - 1)) * 180), -1, 1), su),
        w = c * up * (x && x < cols - 1 ? 1 : 0.5);
      px.set(g, (y * cols + x) * 3);
      all += w;
      for (let k = 0; k < 3; k++) {
        mean[k] += g[k] * w;
        if (y < 3) rim[k] += (g[k] * (x && x < cols - 1 ? 1 : 0.5)) / (3 * (cols - 1));
      }
    }
  }
  return { px, cols, rows, mean: mean.map((v) => v / all), rim };
}

/* The streets were tuned to one afternoon and one night (LOOK in photo/city.js). Everything here is measured against that afternoon,
   so at 41° the computed light equals it. */
const TUNED = 41,
  lum = (c) => 0.27 * c[0] + 0.67 * c[1] + 0.06 * c[2];
let ref = null;
/** what the sun (and at night the moon) make of a place. day, night: the two tuned looks */
export function lightFor(sun, moon, day, night) {
  ref ||= { beam: lit(60, sin(TUNED)), sky: dome(TUNED) };
  const el = sun.el,
    d = dome(clamp(el, -18, 90)),
    up = step(-0.9, 0.6, el), // the disc itself, crossing the horizon
    // the simple sum in glow() gives a low sun too bright a sky; measured skies leave clear shadows until the sun is almost down
    clearer = mix(1, 0.52, step(41, 16, el) * step(-1.5, 5, el)),
    beam = lit(60, sin(Math.max(el, 0.2))).map((v, k) => (day.sun[k] * v * up * (2 - clearer)) / ref.beam[k]),
    sky = d.mean.map((v, k) => (day.sky[k] * v * clearer) / ref.sky.mean[k]),
    rim = d.rim.map((v, k) => (day.haze[k] * v) / ref.sky.rim[k]);
  // eyes and cameras open up as the light fades: a hundredth of the light looks about a tenth as bright
  const level = (b, s) => lum(b) * Math.max(0, sin(el)) + lum(s) * 1.9,
    full = lum(day.sun) * sin(TUNED) + lum(day.sky) * 1.9,
    now = level(beam, sky) / full,
    open = Math.min(14, Math.pow(Math.max(now, 1e-5), -0.62)),
    n = step(1.5, -8.5, el),
    shine = moon ? step(0, 8, moon.el) * Math.pow(moon.lit, 1.5) : 0,
    byMoon = el < -5 && shine > 0;
  const total = clamp(now * open, 0, 1.1);
  const main = byMoon ? night.sun.map((v) => v * 1.5 * shine * step(-5, -9, el)) : beam.map((v) => v * open);
  const S = sky.map((v, k) => v * open * (1 - n * 0.4) + night.sky[k] * n * (0.8 + 0.35 * shine)),
    H = rim.map((v, k) => v * open * (1 - n * 0.4) * 0.92 + night.haze[k] * n),
    flat = lum(main) * Math.max(0.02, sin(byMoon ? moon.el : el)),
    part = (lum(S) * 1.9) / (lum(S) * 1.9 + flat), // of the light on open ground, how much comes from the sky
    part0 = (lum(day.sky) * 1.9) / full,
    amb = part < part0 ? (day.amb * part) / part0 : mix(day.amb, 1, (part - part0) / (1 - part0));
  const even = (c, of) => {
    const q = c.map((v, k) => v / of[k]),
      l = Math.max(1e-4, lum(q));
    return q.map((v) => clamp(mix(1, v / l, 0.6), 0.55, 1.6));
  };
  return {
    az: byMoon ? moon.az : sun.az,
    el: Math.max(byMoon ? moon.el : el, 2.2), // shadows longer than 26 times the height would leave the map
    byMoon,
    sun: main,
    sky: S,
    haze: H,
    hazeK: day.hazeK,
    // the picture of the sky is kept darker than its light at dusk (skyPicture): what it lights makes up for that
    env: mix(day.env * (open > 1 ? Math.pow(open, 0.45) : 1), night.env * 0.75, n),
    true: el,
    night: n,
    exposure: mix(day.exposure, night.exposure, n),
    amb: clamp(amb, 0.2, 1),
    dim: clamp(mix(Math.pow(total, 0.6), 0.25, n), 0.25, 1),
    warm: byMoon
      ? [1, 1, 1]
      : even(
          main.map((v) => v + 1e-4),
          day.sun,
        ),
    cool: even(S, day.sky),
    dome: d,
    open: open * (1 - n * 0.4),
    shine,
  };
}
/** the whole sky as a picture (RGBA floats, bottom row first), as the reflections and the background want it */
export function skyPicture(L, az) {
  const { px, cols, rows } = L.dome,
    out = new Float32Array(SKY_W * SKY_H * 4),
    // the brightness of the Blender sky it replaces; at dusk a camera set for the street would burn the sky out, so it opens less for it
    k3 = [0, 1, 2].map(
      (k) => (0.34 * [1, 1.5, 2.3][k] * Math.pow(L.open, L.open > 1 ? 0.42 : 1)) / ref.sky.mean[k],
    ),
    rich = (c) => {
      const l = lum(c);
      return c.map((v) => Math.max(0, l + (v - l) * mix(1.12, 1.45, step(2, 30, L.true))));
    };
  for (let y = 0; y < SKY_H; y++) {
    const row = y - rows,
      e = (Math.abs(row + 0.5) / rows) * 90;
    for (let x = 0; x < SKY_W; x++) {
      const a = Math.abs(((((((x + 0.5) / SKY_W) * 360 - 180 - az) % 360) + 540) % 360) - 180),
        o = (y * SKY_W + x) * 4;
      if (row >= 0) {
        const f = (a / 180) * (cols - 1),
          i = Math.min(cols - 2, Math.floor(f)),
          p = (row * cols + i) * 3;
        const c = rich([0, 1, 2].map((k) => mix(px[p + k], px[p + 3 + k], f - i) * k3[k]));
        for (let k = 0; k < 3; k++)
          out[o + k] =
            c[k] + L.night * mix([0.0105, 0.012, 0.0205][k], [0.036, 0.034, 0.047][k], Math.exp(-e / 9));
      } else {
        // the ground below, as light thrown back up
        for (let k = 0; k < 3; k++)
          out[o + k] =
            [0.126, 0.131, 0.12][k] * clamp(L.dim * 1.05, 0, 1) * (1 - L.night) +
            L.night * [0.031, 0.023, 0.0156][k];
      }
      out[o + 3] = 1;
    }
  }
  return out;
}
/** linear light → a CSS colour, as the streets' camera would show it (three.js' ACES curve) */
export function css(c, exposure) {
  const x = c.map((v) => (v * exposure) / 0.6),
    a = [
      0.59719 * x[0] + 0.35458 * x[1] + 0.04823 * x[2],
      0.076 * x[0] + 0.90834 * x[1] + 0.01566 * x[2],
      0.0284 * x[0] + 0.13383 * x[1] + 0.83777 * x[2],
    ].map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081)),
    o = [
      1.60475 * a[0] - 0.53108 * a[1] - 0.07367 * a[2],
      -0.10208 * a[0] + 1.10813 * a[1] - 0.00605 * a[2],
      -0.00327 * a[0] - 0.07276 * a[1] + 1.07602 * a[2],
    ].map((v) => {
      const q = clamp(v, 0, 1);
      return Math.round(255 * (q <= 0.0031308 ? q * 12.92 : 1.055 * q ** (1 / 2.4) - 0.055));
    });
  return `rgb(${o.join(',')})`;
}
