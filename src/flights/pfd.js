/* The flight speedometer: a small primary flight display, laid out like the one in an airliner's cockpit. Speed tape on the
   left (knots, with km/h under it), horizon in the middle, height tape on the right (feet, with metres), heading along the bottom.
   What it shows is what the aircraft reports: speed is over the ground (GS), not through the air as pilots read it. Bank and
   pitch are not in the reports: they are worked out from its turn and climb, the same as the tilt of the 3D model.
   A value that is not reported gets an amber flag, as a failed instrument does. Only drawing here; index.js feeds it. */
const RAD = Math.PI / 180,
  FT = 0.3048,
  KT = 0.514444,
  clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  wrap = (d) => ((((d + 540) % 360) + 360) % 360) - 180,
  nf = (v) => Math.round(v).toLocaleString('en');
const INK = '#F4F6F8',
  CYAN = '#4FD8F0',
  GREEN = '#3DF07A',
  AMBER = '#FFB020',
  TAPE = 'rgba(84,92,106,.62)',
  FONT = '-apple-system,"SF Pro Display",system-ui,"Segoe UI",Roboto,sans-serif';

/** digits of a number wheel: [digit, next digit, how far it has rolled 0…1], from the left. step: what the last wheel counts in */
export function wheels(v, step = 1, n = 3) {
  const out = [];
  let x = Math.max(0, v) / step,
    turn = x - Math.floor(x);
  const per = Math.round((step < 10 ? 10 : 100) / step);
  /* positions on the last wheel */ let k = Math.floor(x);
  out.unshift([k % per, (k + 1) % per, turn]);
  turn = k % per === per - 1 ? turn : 0;
  k = Math.floor(k / per);
  for (let i = 1; i < n; i++) {
    out.unshift([k % 10, (k + 1) % 10, turn]);
    turn = k % 10 === 9 ? turn : 0;
    k = Math.floor(k / 10);
  }
  return out;
}

export function createPfd() {
  const el = document.createElement('div');
  el.className = 'pfd';
  el.setAttribute('role', 'img');
  const cv = document.createElement('canvas');
  el.append(cv);
  const c = cv.getContext('2d');
  const S = { v: null, alt: null, head: null, roll: 0, pitch: 0, up: 0, at: 0, drawn: 0, said: 0, name: '' };
  let W = 0,
    H = 0;
  const text = (s, x, y, px, col, al = 'center', w = 600) => {
    c.font = `${w} ${px}px ${FONT}`;
    c.textAlign = al;
    c.textBaseline = 'middle';
    c.fillStyle = col;
    c.fillText(s, x, y);
  };
  const box = (x, y, w, h, f) => {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    f();
    c.restore();
  };
  /** a moving scale: `gap` px per unit, a tick every `step`, a number every `num`; side: the edge that touches the horizon */
  function tape(x, y, w, h, v, gap, step, num, side, say) {
    c.fillStyle = TAPE;
    c.fillRect(x, y, w, h);
    box(x, y, w, h, () => {
      const m = y + h / 2,
        a = Math.ceil((v - h / 2 / gap) / step) * step;
      c.strokeStyle = INK;
      c.lineWidth = 1.2;
      for (let t = a; t <= v + h / 2 / gap; t += step) {
        if (t < 0) continue;
        const q = m + (v - t) * gap,
          big = Math.abs(t / num - Math.round(t / num)) < 1e-6,
          e = side > 0 ? x + w : x;
        c.beginPath();
        c.moveTo(e, q);
        c.lineTo(e - side * (big ? 7 : 4.5), q);
        c.stroke();
        if (big)
          text(
            say(t),
            side > 0 ? x + w - 10 : x + 10,
            q,
            H < 125 ? 9.5 : 11,
            INK,
            side > 0 ? 'right' : 'left',
            500,
          );
      }
    });
  }
  /** the black window with number wheels over a tape */
  function drum(x, y, w, h, list, px, last, side) {
    c.fillStyle = '#000';
    c.strokeStyle = INK;
    c.lineWidth = 1.3;
    c.beginPath();
    const e = side > 0 ? x + w : x,
      m = y + h / 2;
    c.moveTo(e, y);
    c.lineTo(e, m - 5);
    c.lineTo(e + side * 5, m);
    c.lineTo(e, m + 5);
    c.lineTo(e, y + h);
    c.lineTo(side > 0 ? x : x + w, y + h);
    c.lineTo(side > 0 ? x : x + w, y);
    c.closePath();
    c.fill();
    c.stroke();
    px = Math.min(
      px,
      (w - 5) /
        0.6 /
        (list.length + (last.length > 1 ? 1 : 0) - (last.length > 1 && !list[0][0] && !list[0][2] ? 1 : 0)),
    );
    const cw = px * 0.6,
      wide = list.length * cw + (last.length > 1 ? cw : 0);
    let q = x + w / 2 - wide / 2;
    box(x + 1, y + 1, w - 2, h - 2, () => {
      let lead = true;
      list.forEach(([a, b, t], i) => {
        const end = i === list.length - 1,
          k = end && last.length > 1 ? 2 : 1,
          s = (d) => (end ? (last.length > 1 ? String(d * 20).padStart(2, '0') : String(d)) : String(d));
        if (a || end || (t && b)) {
          if (a) lead = false;
          const blank = lead && !a && !end;
          if (!blank) text(s(a), q + (cw * k) / 2, m + t * px * 1.05, px, INK, 'center', 700);
          if (t) text(s(b), q + (cw * k) / 2, m - (1 - t) * px * 1.05, px, INK, 'center', 700);
        } else if (!lead) text('0', q + cw / 2, m, px, INK, 'center', 700);
        q += cw * k;
      });
    });
  }
  const flag = (s, x, y, px) => {
    text(s, x, y, px, AMBER, 'center', 800);
  };

  function draw(r) {
    const d = Math.min(3, devicePixelRatio || 1);
    W = el.clientWidth;
    H = el.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) {
      cv.width = Math.round(W * d);
      cv.height = Math.round(H * d);
    }
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, W, H);
    const foot = 17,
      top = 15,
      tw = clamp(W * 0.2, 41, 62),
      aw = clamp(W * 0.225, 47, 70),
      y0 = top,
      h = H - top - foot,
      hx = tw + 5,
      hw = W - tw - aw - 10,
      cx = hx + hw / 2,
      cy = y0 + h / 2,
      px = clamp(H * 0.13, 14, 19);
    // horizon
    c.save();
    c.beginPath();
    c.roundRect ? c.roundRect(hx, y0, hw, h, 7) : c.rect(hx, y0, hw, h);
    c.clip();
    c.translate(cx, cy);
    c.rotate(-S.roll * RAD);
    const pp = h / 46,
      off = S.pitch * pp,
      g = c.createLinearGradient(0, off - h, 0, off);
    g.addColorStop(0, '#0D5FC2');
    g.addColorStop(1, '#3FA3F2');
    c.fillStyle = g;
    c.fillRect(-W, off - H * 2, W * 2, H * 2);
    const g2 = c.createLinearGradient(0, off, 0, off + h);
    g2.addColorStop(0, '#A56A33');
    g2.addColorStop(1, '#5E3A1A');
    c.fillStyle = g2;
    c.fillRect(-W, off, W * 2, H * 2);
    c.strokeStyle = '#fff';
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(-W, off);
    c.lineTo(W, off);
    c.stroke();
    c.lineWidth = 1;
    for (let p = -30; p <= 30; p += 5) {
      if (!p) continue;
      const q = off - p * pp,
        l = p % 10 ? hw * 0.07 : hw * 0.14;
      if (Math.abs(q) > h * 0.36) continue;
      c.beginPath();
      c.moveTo(-l, q);
      c.lineTo(l, q);
      c.stroke();
      if (!(p % 10) && Math.abs(q) < h * 0.27) {
        text(String(Math.abs(p)), -l - 8, q, 8, '#fff', 'center', 500);
        text(String(Math.abs(p)), l + 8, q, 8, '#fff', 'center', 500);
      }
    }
    c.restore();
    {
      const R = h * 0.43;
      c.save();
      c.beginPath();
      c.rect(hx, y0, hw, h);
      c.clip();
      c.translate(cx, cy + 1);
      c.strokeStyle = '#fff';
      c.lineWidth = 1.2;
      for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
        const s = Math.sin(a * RAD),
          k = Math.cos(a * RAD),
          l = a % 30 ? 3.5 : 6;
        c.beginPath();
        c.moveTo(s * R, -k * R);
        c.lineTo(s * (R + l), -k * (R + l));
        c.stroke();
      }
      c.fillStyle = '#fff';
      c.beginPath();
      c.moveTo(0, -R);
      c.lineTo(-4, -R - 6);
      c.lineTo(4, -R - 6);
      c.fill();
      c.rotate(-S.roll * RAD);
      c.beginPath();
      c.moveTo(0, -R + 1);
      c.lineTo(-4, -R + 7);
      c.lineTo(4, -R + 7);
      c.closePath();
      c.fillStyle = '#FFD60A';
      c.fill();
      c.restore();
    }
    c.lineWidth = 4.6;
    c.strokeStyle = '#000';
    const wing = () => {
      const a = hw * 0.34,
        b = hw * 0.15;
      c.beginPath();
      c.moveTo(cx - a, cy);
      c.lineTo(cx - b, cy);
      c.lineTo(cx - b, cy + 5);
      c.moveTo(cx + a, cy);
      c.lineTo(cx + b, cy);
      c.lineTo(cx + b, cy + 5);
      c.stroke();
    };
    wing();
    c.lineWidth = 2.4;
    c.strokeStyle = '#FFD60A';
    wing();
    c.fillStyle = '#000';
    c.fillRect(cx - 3, cy - 3, 6, 6);
    c.fillStyle = '#FFD60A';
    c.fillRect(cx - 1.8, cy - 1.8, 3.6, 3.6);
    // speed
    text('GS', 4, 8, 9.5, GREEN, 'left', 700);
    text('KT', tw - 1, 8, 9.5, INK, 'right', 600);
    if (S.v === null) {
      c.fillStyle = TAPE;
      c.fillRect(0, y0, tw, h);
      flag('SPD', tw / 2, cy, px);
      text('– km/h', tw / 2, H - foot / 2, 10.5, CYAN, 'center', 700);
    } else {
      const k = S.v / KT;
      tape(0, y0, tw, h, k, h / 84, 10, 20, 1, (t) => String(Math.round(t)));
      drum(1, cy - px * 0.82, tw - 8, px * 1.64, wheels(k, 1, 3), px, '0', 1);
      text(
        `${r.about ? '~' : ''}${Math.round(S.v * 3.6)} km/h`,
        1,
        H - foot / 2,
        W < 200 ? 9.5 : 11.5,
        r.about ? AMBER : CYAN,
        'left',
        700,
      );
    }
    // height
    const ax = W - aw;
    text('ALT', ax + 1, 8, 9.5, GREEN, 'left', 700);
    text('FT', W - 4, 8, 9.5, INK, 'right', 600);
    if (S.alt === null) {
      c.fillStyle = TAPE;
      c.fillRect(ax, y0, aw, h);
      flag('ALT', ax + aw / 2, cy, px);
    } else {
      const a = S.alt / FT;
      tape(ax, y0, aw, h, a, h / 720, 100, 200, -1, (t) => String(Math.round(t)));
      drum(ax + 7, cy - px * 0.82, aw - 8, px * 1.64, wheels(a, 20, 4), px * 0.86, '00', -1);
      text(
        `${nf(Math.round(S.alt / 10) * 10)} m`,
        W - 1,
        H - foot / 2,
        W < 200 ? 9.5 : 11.5,
        CYAN,
        'right',
        700,
      );
      const f = (S.up * 60) / FT;
      if (r.climb && Math.abs(f) > 90 && !r.ground) {
        const n = `${f > 0 ? '▲' : '▼'}${nf(Math.round(Math.abs(f) / 50) * 50)}`,
          y = f > 0 ? y0 + 8 : y0 + h - 8;
        c.fillStyle = '#0A0D13';
        c.fillRect(ax, y - 8, aw, 16);
        text(n, W - 3.5, y, 9.5, GREEN, 'right', 700);
      }
    }
    // heading
    if (S.head === null) flag('HDG', cx, H - foot / 2, 10.5);
    else {
      const hy = H - foot + 2,
        k = hw / 60;
      box(hx, hy, hw, foot - 2, () => {
        c.fillStyle = TAPE;
        c.fillRect(hx, hy, hw, foot - 2);
        c.strokeStyle = INK;
        c.lineWidth = 1;
        for (let t = Math.ceil((S.head - 32) / 5) * 5; t <= S.head + 32; t += 5) {
          const q = cx + (t - S.head) * k,
            n = ((t % 360) + 360) % 360;
          c.beginPath();
          c.moveTo(q, hy);
          c.lineTo(q, hy + (n % 10 ? 2.5 : 4));
          c.stroke();
          if (!(n % 30) || (!(n % 10) && hw > 150))
            text(
              { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n] || String(n / 10),
              q,
              hy + 9.5,
              8.5,
              INK,
              'center',
              500,
            );
        }
      });
      c.fillStyle = '#000';
      c.strokeStyle = INK;
      c.lineWidth = 1;
      c.beginPath();
      c.rect(cx - 14, hy + 0.5, 28, foot - 3);
      c.fill();
      c.stroke();
      text(`${String(Math.round(S.head) % 360).padStart(3, '0')}°`, cx + 1, hy + 7.7, 10, INK, 'center', 700);
    }
    if (r.old > 40) {
      c.fillStyle = 'rgba(0,0,0,.45)';
      c.fillRect(hx, cy + h * 0.2, hw, 16);
      flag('NO SIGNAL', cx, cy + h * 0.2 + 8.5, 10);
    }
  }
  /** r: { name, v (m/s or null), about, alt (m or null), head (° or null), roll, pitch, up (m/s), climb (reported?), ground, old (s) } */
  function update(r, now = performance.now(), force = false) {
    const dt = S.at ? Math.min(0.5, (now - S.at) / 1000) : 0;
    S.at = now;
    if (r.name !== S.name) {
      Object.assign(S, { v: null, alt: null, head: null, name: r.name, said: 0 });
      force = true;
    }
    const go = (k, to, tau) => {
      if (to === null) {
        S[k] = null;
        return;
      }
      if (S[k] === null || force) S[k] = to;
      else S[k] += (to - S[k]) * (1 - Math.exp(-dt / tau));
    };
    go('v', r.v, 0.9);
    go('alt', r.alt, 0.25);
    go('roll', r.roll || 0, 0.4);
    go('pitch', r.pitch || 0, 0.6);
    go('up', r.up || 0, 1);
    if (r.head === null || S.head === null || force) S.head = r.head;
    else S.head = (S.head + wrap(r.head - S.head) * (1 - Math.exp(-dt / 0.3)) + 360) % 360;
    if (!force && now - S.drawn < 45) return;
    S.drawn = now;
    draw(r);
    if (now - S.said > 4000 || !S.said) {
      S.said = now;
      const v =
        r.v === null
          ? 'speed not reported'
          : `ground speed ${r.about ? 'about ' : ''}${Math.round(r.v / KT)} knots, ${Math.round(r.v * 3.6)} km/h`;
      el.setAttribute(
        'aria-label',
        `${r.name}: ${v}${r.alt === null ? '' : `, height ${nf(r.alt / FT)} feet, ${nf(r.alt)} metres`}${r.head === null ? '' : `, heading ${Math.round(r.head) % 360} degrees`}`,
      );
      el.title =
        'Speed over the ground, height and heading as reported. Bank and pitch are worked out from its turn and climb.';
    }
  }
  return { el, S, update };
}
