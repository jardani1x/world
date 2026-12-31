/* A stand-in for the phone's GPS, and someone to carry it: tests/run.py loads this into the page before the site.
   __push(lon, lat, { acc, speed, heading, t })  one position to everybody who listens
   __trip.go(x0, z0, x1, z1)                     from the drive's metres, set off along the streets between two places
   __trip.speed, __trip.mute                     how fast you go (m/s); no more positions, as in a tunnel */
(() => {
  const L = new Map();
  let id = 0,
    last = null;
  const g = {
    watchPosition(ok, no) {
      L.set(++id, ok);
      setTimeout(() => {
        if (window.__deny) no({ code: 1, message: 'denied' });
        else if (last) ok(last);
      }, 40);
      return id;
    },
    clearWatch(i) {
      L.delete(i);
    },
    getCurrentPosition(ok) {
      if (last) ok(last);
    },
  };
  Object.defineProperty(navigator, 'geolocation', { value: g, configurable: true });
  window.__push = (longitude, latitude, o = {}) => {
    last = {
      coords: {
        longitude,
        latitude,
        accuracy: o.acc ?? 6,
        speed: o.speed ?? null,
        heading: o.heading ?? null,
      },
      timestamp: o.t ?? Date.now(),
    };
    for (const ok of [...L.values()]) ok(last);
    return L.size;
  };
  window.__listeners = () => L.size;

  // time runs with the frames that are driven, so a slow machine drives the same trip
  const T = (window.__trip = { speed: 9, mute: false, v: 0, s: 0, line: null, at: null });
  let d = null,
    due = 0,
    seen = 0,
    f0 = 0,
    t0 = 0,
    seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const lonLat = (mx, my) => [mx * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI];
  T.go = (x0, z0, x1, z1) => {
    d = window.__w.drive;
    const st = d.D.streets,
      F = d.frame,
      a = st.road(x0, z0, 400, (k) => k >= 2),
      b = st.road(x1, z1, 400, (k) => k >= 2),
      w = st.way(a, 0, b);
    T.line = st
      .lineOf(w.edges, a, w.whole ? b : null)
      .map((q) => ({ s: q.s, mx: F.ax + q.x * F.s, my: F.ay + q.z * F.s }));
    T.s = T.v = 0;
    if (!f0) {
      f0 = seen = d.D.frames;
      t0 = Date.now() / 1000;
      d.D.clock = () => t0 + (d.D.frames - f0) / 30;
      requestAnimationFrame(loop);
    }
    due = 0;
    step();
    return T.line[T.line.length - 1].s;
  };
  function step() {
    let i = 0;
    while (i < T.line.length - 2 && T.line[i + 1].s < T.s) i++;
    const a = T.line[i],
      b = T.line[i + 1],
      k = Math.min(1, (T.s - a.s) / (b.s - a.s || 1)),
      l = Math.hypot(b.mx - a.mx, b.my - a.my) || 1;
    T.at = [a.mx + (b.mx - a.mx) * k, a.my + (b.my - a.my) * k];
    const t = d.D.clock();
    if (t < due || T.mute) return;
    due = t + 1;
    const [lon, lat] = lonLat(...T.at),
      j = 4 / 111195;
    window.__push(lon + rnd() * j, lat + rnd() * j, {
      acc: 6,
      speed: T.v,
      heading:
        T.v > 0.7 ? ((Math.atan2((b.mx - a.mx) / l, -(b.my - a.my) / l) * 180) / Math.PI + 360) % 360 : null,
      t: t * 1000,
    });
  }
  function loop() {
    requestAnimationFrame(loop);
    const n = d.D.frames - seen;
    if (n <= 0) {
      if (n < 0) seen = d.D.frames;
      return;
    }
    seen = d.D.frames;
    for (let i = 0; i < Math.min(n, 60); i++) {
      T.v += Math.max(-0.1, Math.min(0.06, T.speed - T.v));
      T.s = Math.min(T.line[T.line.length - 1].s, T.s + T.v / 30);
    }
    if (d.D.state === 'on') step();
  }
  /** where the car is, compared with you */
  T.look = () => {
    const F = d.frame,
      c = d.car,
      g = d.D.guide,
      x = (T.at[0] - F.ax) / F.s,
      z = (T.at[1] - F.ay) / F.s,
      r = d.D.streets.road(c.now.x, c.now.z, 60);
    return {
      apart: +Math.hypot(x - c.now.x, z - c.now.z).toFixed(1),
      kmh: +(c.fwd * 3.6).toFixed(1),
      you: +(T.v * 3.6).toFixed(1),
      road: r ? +r.dist.toFixed(1) : null,
      state: g && g.F.state,
      hops: g && g.F.hops,
      chip: document.querySelector('.dv-me').textContent,
      on: d.D.me.on,
      err: d.D.error,
    };
  };
})();
