/* The aircraft we know about: turns the feed's snapshots, a few seconds apart, into smooth movement. Pure: no drawing, no DOM; tests run it in Node.
   Between two reports an aircraft is carried on along its last known course, speed, turn and climb. When the next report
   arrives, the small difference is eased away instead of jumping. Positions are never invented for longer than LOST. */
export const FT = 0.3048,
  KT = 0.514444,
  R = 6371008.8,
  LOST = 75,
  OLD = 40; // seconds without a report: gone; starting to fade
const RAD = Math.PI / 180,
  M = R * RAD; // metres per degree of latitude
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  turn = (d) => ((((d + 540) % 360) + 360) % 360) - 180,
  wrap = (l) => ((((l + 180) % 360) + 360) % 360) - 180;

/* ---------------- geometry on the sphere: points are [lon, lat] ---------------- */
const vec = ([o, a]) => [
    Math.cos(a * RAD) * Math.sin(o * RAD),
    Math.sin(a * RAD),
    Math.cos(a * RAD) * Math.cos(o * RAD),
  ],
  dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const distKm = (a, b) => {
  const p = vec(a),
    q = vec(b),
    c = Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]);
  return (Math.atan2(c, dot(p, q)) * R) / 1000;
};
export function bearing(a, b) {
  const d = (b[0] - a[0]) * RAD,
    p = a[1] * RAD,
    q = b[1] * RAD;
  return (
    (Math.atan2(
      Math.sin(d) * Math.cos(q),
      Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(d),
    ) /
      RAD +
      360) %
    360
  );
}
/** n + 1 points along the shortest way over the globe; with first (km) the steps start that small and grow, for dashes that stay neat close up */
export function greatCircle(a, b, n, first = 0) {
  const p = vec(a),
    q = vec(b),
    w = Math.acos(clamp(dot(p, q), -1, 1));
  if (w < 1e-6) return [a, b];
  const s = Math.sin(w),
    out = [],
    all = (w * R) / 1000;
  let g0 = 1;
  if (first && first * n < all) {
    let lo = 1,
      hi = 2;
    for (let i = 0; i < 40; i++) {
      g0 = (lo + hi) / 2;
      if ((first * (g0 ** n - 1)) / (g0 - 1) < all) lo = g0;
      else hi = g0;
    }
  }
  for (let i = 0; i <= n; i++) {
    const u = g0 > 1.0001 ? Math.min(1, (first * (g0 ** i - 1)) / (g0 - 1) / all) : i / n,
      f = Math.sin((1 - u) * w) / s,
      g = Math.sin(u * w) / s,
      v = [0, 1, 2].map((k) => p[k] * f + q[k] * g);
    out.push([Math.atan2(v[0], v[2]) / RAD, Math.asin(clamp(v[1], -1, 1)) / RAD]);
  }
  return out;
}
/** which leg of a scheduled route an aircraft is on, or null when it is clearly flying something else. airports: [{ ll }] */
export function legOf(airports, ll, track) {
  let best = null,
    score = Infinity;
  for (let i = 0; i + 1 < airports.length; i++) {
    const a = airports[i].ll,
      b = airports[i + 1].ll,
      L = distKm(a, b),
      done = distKm(a, ll),
      left = distKm(ll, b),
      off = done + left - L;
    if (off > Math.max(160, L * 0.22)) continue;
    const wrong = track === null || left < 60 || done < 60 ? 0 : Math.abs(turn(bearing(ll, b) - track)) / 180;
    const s = off / Math.max(200, L) + wrong * 1.4;
    if (wrong > 0.75 && done > 150 && left > 150) continue;
    if (s < score) {
      score = s;
      best = { from: airports[i], to: airports[i + 1], total: L, done, left };
    }
  }
  return best;
}

/** callsigns as the radio sends them: "@@@@@@@@" and "00000000" mean none, ".G-EJCH" is G-EJCH */
const tidy = (s) => {
  const t = String(s || '').replace(/^[^A-Z0-9]+|[^A-Z0-9-]+/gi, '');
  return /^0*$/.test(t) ? '' : t;
};

export function createTraffic() {
  const S = { all: new Map(), at: 0, heard: 0 };
  /** rows: the relay's lists (relay/flights.mjs, slim()); now: this device's clock when they arrived, ms */
  function take(rows, now) {
    S.at = now;
    let n = 0;
    for (const r of rows) {
      const [hex, lat, lon, ft, kt, track, fpm, call, reg, type, cat, squawk, age, flags] = r;
      if (
        typeof hex !== 'string' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        Math.abs(lat) > 90 ||
        (kt || 0) > 1400 ||
        (ft || 0) > 90000
      )
        continue;
      n++;
      const t = now - (age || 0) * 1000;
      let a = S.all.get(hex);
      const fix = {
        lat,
        lon,
        alt: ft === null || ft === undefined ? null : ft * FT,
        v: (kt || 0) * KT,
        track: Number.isFinite(track) ? track : null,
        up: ((fpm || 0) * FT) / 60,
        turn: 0,
        t,
        /* what was really reported; 1: worked out from two positions */ k: {
          v: Number.isFinite(kt) ? 2 : 0,
          track: Number.isFinite(track) ? 2 : 0,
          alt: Number.isFinite(ft) ? 2 : 0,
          up: Number.isFinite(fpm) ? 2 : 0,
        },
      };
      if (!a)
        S.all.set(
          hex,
          (a = {
            hex,
            fix: null,
            err: null,
            trail: [],
            born: now,
            seed: (parseInt(hex.replace(/\W/g, '').slice(-4), 16) % 997) / 997 || 0.3,
          }),
        );
      Object.assign(a, {
        call: tidy(call) || a.call || '',
        reg: reg || a.reg || '',
        type: type || a.type || '',
        cat: cat || a.cat || '',
        squawk: squawk || '',
        ground: !!(flags & 1),
        rough: !!(flags & 2),
        alarm: !!(flags & 4),
        veiled: !!(flags & 8),
      });
      if (a.veiled) a.call = a.reg = '';
      const old = a.fix;
      if (old && fix.t <= old.t + 400) continue; // the same report again
      if (old && !(flags & 1) && (!fix.k.v || !fix.k.track)) {
        const s = (fix.t - old.t) / 1000,
          d = distKm([old.lon, old.lat], [lon, lat]) * 1000;
        if (s >= 4 && s < 70 && d > 80 && d / s < 720) {
          if (!fix.k.v) {
            fix.v = d / s;
            fix.k.v = 1;
          }
          if (!fix.k.track) {
            fix.track = bearing([old.lon, old.lat], [lon, lat]);
            fix.k.track = 1;
          }
        }
      }
      if (old) {
        if (!fix.k.v) {
          fix.v = old.v;
          fix.k.v = old.k.v;
        }
        if (!fix.k.up) {
          fix.up = old.up * 0.5;
          fix.k.up = old.k.up;
        }
        if (!fix.k.alt) fix.k.alt = old.k.alt;
        if (!fix.k.track) fix.k.track = old.k.track;
      }
      if (fix.track === null) fix.track = old ? old.track : 0;
      if (fix.alt === null) fix.alt = old ? old.alt : 0;
      if (old) {
        const gap = (fix.t - old.t) / 1000;
        if (gap < 20 && fix.v > 30) fix.turn = clamp(turn(fix.track - old.track) / gap, -3.5, 3.5);
        if (Math.abs(fix.turn) < 0.12) fix.turn = 0;
        const was = where(a, now, {});
        a.fix = fix;
        a.err = null;
        const is = where(a, now, {}),
          dx = wrap(was.lon - is.lon),
          far = Math.hypot((was.lat - is.lat) * M, dx * M * Math.cos(lat * RAD));
        a.err =
          far > 6000
            ? null
            : {
                lat: was.lat - is.lat,
                lon: dx,
                alt: was.alt - is.alt,
                head: turn(was.head - is.head),
                t: now,
              };
        if (far > 60000) a.trail = [];
      } else a.fix = fix;
      const l = a.trail[a.trail.length - 1];
      if (!l || Math.hypot((lat - l.lat) * M, wrap(lon - l.lon) * M * Math.cos(lat * RAD)) > 120) {
        a.trail.push({ lat, lon, alt: fix.alt, t: fix.t });
        if (a.trail.length > 420)
          a.trail = a.trail.filter((_, i, l) => i % 2 || i > l.length / 2); /* keep the recent half in full */
      }
    }
    S.heard = n;
    for (const [k, a] of S.all) if ((now - a.fix.t) / 1000 > LOST) S.all.delete(k);
    return n;
  }
  /** where an aircraft is now: lat, lon, alt (m above sea level), head °, roll and pitch °, fade 0…1 */
  function where(a, now, o) {
    const f = a.fix,
      age = Math.max(0, (now - f.t) / 1000),
      dt = Math.min(age, LOST),
      bend = f.turn * Math.min(dt, 9),
      head = f.track + bend,
      mid = (f.track + bend / 2) * RAD,
      d = f.v < 1.5 ? 0 : f.v * dt;
    let lat = f.lat + (Math.cos(mid) * d) / M,
      lon = f.lon + (Math.sin(mid) * d) / M / Math.max(0.02, Math.cos(f.lat * RAD)),
      alt = f.alt + f.up * Math.min(dt, 25),
      h = head;
    if (a.err) {
      const k = Math.exp(-(now - a.err.t) / 900);
      if (k < 0.002) a.err = null;
      else {
        lat += a.err.lat * k;
        lon += a.err.lon * k;
        alt += a.err.alt * k;
        h += a.err.head * k;
      }
    }
    o.lat = clamp(lat, -89.9, 89.9);
    o.lon = wrap(lon);
    o.alt = Math.max(0, alt);
    o.head = ((h % 360) + 360) % 360;
    o.roll = a.ground
      ? 0
      : clamp(
          (Math.atan((f.turn * RAD * f.v) / 9.81) / RAD) * (dt < 9 ? 1 : Math.max(0, 1 - (dt - 9) / 4)),
          -38,
          38,
        );
    o.pitch = a.ground || f.v < 20 ? 0 : clamp(Math.atan2(f.up, f.v) / RAD + 1.5, -9, 14);
    o.fade = Math.min(1, Math.max(0, (now - a.born) / 500)) * clamp(1 - (age - OLD) / (LOST - OLD), 0, 1);
    return o;
  }
  return {
    S,
    take,
    where,
    clear() {
      S.all.clear();
      S.at = 0;
    },
  };
}

/* ---------------- words ---------------- */
const nf = (v) => Math.round(v).toLocaleString('en');
export const words = {
  alt: (a) => (a.ground ? 'On the ground' : !a.fix.k.alt ? '–' : `${nf(Math.round(a.fix.alt / 10) * 10)} m`),
  altFt: (a) => (a.ground || !a.fix.k.alt ? '' : `${nf(Math.round(a.fix.alt / FT / 25) * 25)} ft`),
  speed: (a) => (a.fix.k.v ? `${a.fix.k.v < 2 ? 'About ' : ''}${nf(a.fix.v * 3.6)} km/h` : '–'),
  speedKt: (a) => (a.fix.k.v ? `${nf(a.fix.v / KT)} kt` : 'not reported'),
  climb: (a) =>
    !a.ground && !a.fix.k.up
      ? '–'
      : a.ground || Math.abs(a.fix.up) < 1.3
        ? 'Level'
        : `${a.fix.up > 0 ? 'Climbing' : 'Descending'} ${Math.abs(a.fix.up).toFixed(0)} m/s`,
  arrow: (a) => (a.ground ? '' : a.fix.up > 1.3 ? '↑' : a.fix.up < -1.3 ? '↓' : ''),
  head: (d) =>
    `${['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(d / 45) % 8]} (${Math.round(d) % 360}°)`,
  km: (k) => (k < 10 ? `${k.toFixed(1)} km` : `${nf(k)} km`),
  time: (s) => {
    const m = Math.round(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
  },
  alarm: (s) =>
    ({
      7500: 'Squawking 7500 (unlawful interference)',
      7600: 'Squawking 7600 (radio failure)',
      7700: 'Squawking 7700 (emergency)',
    })[s] || '',
};
