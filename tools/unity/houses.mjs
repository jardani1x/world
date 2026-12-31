/* What the map leaves out about buildings. It knows every outline, but in most towns hardly any height: then its tiles say "5 m" for a
   garden shed and for a town hall alike. This gives such buildings a height and a roof that fit their outline, their row and how closely
   the quarter is built. It is a guess, not knowledge: the city file counts it, and the game says so.

   A house with an extension is one outline on the map. It becomes a main house with a pitched roof and a low part with a flat one.

   The answers go to src/photo/citygen.js as properties of the features, which no map has:
     _look    the same number = the same bricks and style: a whole row          _roof    flat · along (its long side) · across
     _rise    how high the roof is, in metres                                   _hip     sloping at the ends too
     _ends    are the gables [between corners 4 and 1, 2 and 3 · across:
              1 and 2, 3 and 4] against a neighbour?                         _plain   a shed: one wall with a door, the others blank
     _cover   what the roof is covered with (a layer's name)
     _whole   not cut at the tile's edge                                        _other   drawn by the next tile; here only a neighbour */

const UNKNOWN = 5, // metres: what the tiles say when the map has no height
  NEAR = 0.7, // metres: closer than this, two walls are one
  hash = (n) => {
    const s = Math.sin(n * 12.9898 + 4.1414) * 43758.5453;
    return s - Math.floor(s);
  };

const areaOf = (r) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
};
const inside = (r, x, z) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (
      r[i][1] > z !== r[j][1] > z &&
      x < ((r[j][0] - r[i][0]) * (z - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]
    )
      c = !c;
  return c;
};
/** the nearest point of the outline, if it is closer than `reach` */
function onto(r, p, reach) {
  let best = reach * reach,
    at = p;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, az] = r[j],
      dx = r[i][0] - ax,
      dz = r[i][1] - az,
      l = dx * dx + dz * dz || 1e-9,
      t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / l)),
      q = [ax + dx * t, az + dz * t],
      d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
    if (d < best) {
      best = d;
      at = q;
    }
  }
  return at;
}

/** an outline with right angles → its rectangles, the largest first: [{ ring: 4 corners, area }], or null when it has other angles */
export function rectangles(ring) {
  const n = ring.length,
    turn = Array(90).fill(0);
  if (n < 4) return null;
  const sides = ring.map((p, i) => {
    const q = ring[(i + 1) % n],
      l = Math.hypot(q[0] - p[0], q[1] - p[1]),
      a = ((((Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI) % 90) + 90) % 90;
    return { l, a };
  });
  for (const s of sides)
    for (let d = -6; d <= 6; d++) turn[(Math.round(s.a) + d + 90) % 90] += s.l * (7 - Math.abs(d));
  const main = turn.indexOf(Math.max(...turn));
  let x = 0,
    y = 0,
    odd = 0,
    all = 0;
  for (const s of sides) {
    const off = ((s.a - main + 135) % 90) - 45;
    all += s.l;
    if (Math.abs(off) > 12 && s.l > 0.8) odd += s.l;
    else {
      x += s.l * Math.cos((off * Math.PI) / 180);
      y += s.l * Math.sin((off * Math.PI) / 180);
    }
  }
  if (odd > all * 0.12) return null;
  const ang = (main * Math.PI) / 180 + Math.atan2(y, x),
    ca = Math.cos(ang),
    sa = Math.sin(ang),
    flat = ring.map(([px, pz]) => [px * ca + pz * sa, -px * sa + pz * ca]);
  const lines = (k) => {
    const v = flat.map((p) => p[k]).sort((a, b) => a - b),
      groups = [];
    for (const q of v) {
      const g = groups[groups.length - 1];
      if (g && q - g[0] < 0.6) g.push(q);
      else groups.push([q]);
    }
    return groups.map((g) => g.reduce((a, b) => a + b) / g.length);
  };
  const U = lines(0),
    V = lines(1),
    nu = U.length - 1,
    nv = V.length - 1;
  if (nu < 1 || nv < 1 || nu > 14 || nv > 14) return null;
  const free = Array.from({ length: nv }, (_, j) =>
    Array.from({ length: nu }, (_, i) => inside(flat, (U[i] + U[i + 1]) / 2, (V[j] + V[j + 1]) / 2)),
  );
  const corner = (i, j) => {
    // a corner of the map if there is one, else a point on its outline: so the walls of neighbours still meet
    let best = 0.7,
      at = null;
    flat.forEach((p, k) => {
      const d = Math.hypot(p[0] - U[i], p[1] - V[j]);
      if (d < best) {
        best = d;
        at = ring[k];
      }
    });
    return at || onto(ring, [U[i] * ca - V[j] * sa, U[i] * sa + V[j] * ca], 0.7);
  };
  const out = [];
  for (;;) {
    let best = null;
    for (let j0 = 0; j0 < nv; j0++)
      for (let i0 = 0; i0 < nu; i0++)
        for (let j1 = j0; j1 < nv; j1++)
          for (let i1 = i0; i1 < nu; i1++) {
            if (!free[j1][i1]) break;
            let ok = true;
            for (let j = j0; ok && j <= j1; j++) for (let i = i0; ok && i <= i1; i++) ok = free[j][i];
            if (!ok) break;
            const a = (U[i1 + 1] - U[i0]) * (V[j1 + 1] - V[j0]);
            if (!best || a > best.a) best = { a, i0, i1, j0, j1 };
          }
    if (!best) break;
    const { i0, i1, j0, j1 } = best;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) free[j][i] = false;
    const r = [corner(i0, j0), corner(i1 + 1, j0), corner(i1 + 1, j1 + 1), corner(i0, j1 + 1)],
      a = Math.abs(areaOf(r));
    if (Math.min(U[i1 + 1] - U[i0], V[j1 + 1] - V[j0]) > 0.7 && a > 1) out.push({ ring: r, area: a });
  }
  const sum = out.reduce((s, r) => s + r.area, 0),
    whole = Math.abs(areaOf(ring));
  return out.length && Math.abs(sum - whole) < whole * 0.12 ? out : null;
}

/** tile: a decoded map tile, whose buildings are replaced · S: metres along its side · pitched: how many of a hundred houses here have a
    pitched roof, 0…1 · clay: how many of those are covered with red tiles where slate is usual → how many buildings there are and how many got their height here */
export function fillIn(tile, S, pitched, clay = 0) {
  const layer = tile.building;
  if (!layer) return { guessed: 0, buildings: 0 };
  const E = layer.extent || 4096,
    m = S / E,
    list = [],
    out = [];
  for (const f of layer.features) {
    if (f.type !== 3 || f.props.hide_3d) continue;
    const all = f.rings.flatMap((r) => Array.from(r)),
      lo = Math.min(...all),
      hi = Math.max(...all),
      cut = lo <= -78 * (E / 4096) || hi >= E + 78 * (E / 4096), // tiles reach 80 dots over their edge
      ring = [],
      r = f.rings[0];
    for (let i = 0; i < r.length; i += 2) {
      const p = [r[i] * m, r[i + 1] * m],
        q = ring[ring.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) ring.push(p);
    }
    if (
      ring.length > 1 &&
      Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 0.05
    )
      ring.pop();
    if (ring.length < 3) continue;
    const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length,
      cz = ring.reduce((a, p) => a + p[1], 0) / ring.length,
      props = { ...f.props };
    if (!cut) {
      props._whole = 1;
      if (cx < 0 || cz < 0 || cx >= S || cz >= S) props._other = 1;
    }
    list.push({
      f,
      ring,
      cx,
      cz,
      cut,
      props,
      area: Math.abs(areaOf(ring)),
      row: null,
      seed: (f.id || Math.round(cx * 97 + cz * 13)) % 1000003,
    });
  }

  /* who stands against whom */
  const bin = 24,
    side = Math.ceil(S / bin) + 6,
    bins = new Map();
  for (const b of list) {
    b.x0 = Math.min(...b.ring.map((p) => p[0]));
    b.x1 = Math.max(...b.ring.map((p) => p[0]));
    b.z0 = Math.min(...b.ring.map((p) => p[1]));
    b.z1 = Math.max(...b.ring.map((p) => p[1]));
    for (let j = Math.floor((b.z0 - 1) / bin); j <= Math.floor((b.z1 + 1) / bin); j++)
      for (let i = Math.floor((b.x0 - 1) / bin); i <= Math.floor((b.x1 + 1) / bin); i++) {
        const k = (j + 3) * side + i + 3;
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(b);
      }
  }
  const at = (x, z, not) => {
    for (const b of bins.get((Math.floor(z / bin) + 3) * side + Math.floor(x / bin) + 3) || [])
      if (b !== not && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && inside(b.ring, x, z)) return b;
    return null;
  };
  /** how much of the wall from p to q stands against other buildings, and which */
  const against = (b, p, q) => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1,
      nx = (q[1] - p[1]) / l,
      nz = (p[0] - q[0]) / l,
      n = Math.max(3, Math.round(l / 1.5)),
      who = new Map();
    let hit = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n,
        x = p[0] + (q[0] - p[0]) * t,
        z = p[1] + (q[1] - p[1]) * t,
        o = at(x + nx * NEAR, z + nz * NEAR, b) || at(x - nx * NEAR, z - nz * NEAR, b);
      if (!o) continue;
      hit++;
      who.set(o, (who.get(o) || 0) + l / n);
    }
    return { part: hit / n, who };
  };

  /* how closely the quarter is built: the share of the ground under roofs, 100 m around */
  const cell = 50,
    wide = Math.ceil(S / cell),
    under = new Float32Array(wide * wide);
  for (const b of list) {
    const i = Math.floor(b.cx / cell),
      j = Math.floor(b.cz / cell);
    if (i >= 0 && j >= 0 && i < wide && j < wide) under[j * wide + i] += b.area;
  }
  const close = (x, z) => {
    let a = 0,
      n = 0;
    const i0 = Math.min(wide - 1, Math.max(0, Math.floor(x / cell))),
      j0 = Math.min(wide - 1, Math.max(0, Math.floor(z / cell)));
    for (let j = Math.max(0, j0 - 1); j <= Math.min(wide - 1, j0 + 1); j++)
      for (let i = Math.max(0, i0 - 1); i <= Math.min(wide - 1, i0 + 1); i++) {
        a += under[j * wide + i];
        n++;
      }
    return a / (n * cell * cell);
  };
  const works = (tile.landuse ? tile.landuse.features : [])
      .filter((f) => f.type === 3 && ['industrial', 'railway'].includes(f.props.class))
      .map((f) =>
        Array.from({ length: f.rings[0].length / 2 }, (_, i) => [
          f.rings[0][2 * i] * m,
          f.rings[0][2 * i + 1] * m,
        ]),
      ),
    working = (x, z) => works.some((r) => inside(r, x, z));

  /* main house and extension; which way the ridge runs */
  for (const b of list) {
    b.unknown = +(b.f.props.render_height ?? UNKNOWN) === UNKNOWN && !+(b.f.props.render_min_height || 0);
    if (b.cut || b.f.rings.length > 1 || !b.unknown || b.area > 420) continue;
    const parts = rectangles(b.ring);
    if (!parts || parts[0].area < b.area * 0.55) continue;
    const q = parts[0].ring,
      long =
        Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) >= Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1])
          ? 0
          : 1;
    // corner 0 to 1 along the long side
    b.main = [0, 1, 2, 3].map((i) => q[(i + long) % 4]);
    b.rest = parts.slice(1);
    b.wall = [0, 1, 2, 3].map((i) => against(b, b.main[i], b.main[(i + 1) % 4]));
    b.long = Math.hypot(b.main[1][0] - b.main[0][0], b.main[1][1] - b.main[0][1]);
    b.short = Math.hypot(b.main[2][0] - b.main[1][0], b.main[2][1] - b.main[1][1]);
  }
  /* rows: houses that share a good piece of wall and are about the same size */
  const top = (b) => {
    while (b.row) b = b.row;
    return b;
  };
  for (const b of list) {
    if (!b.wall || b.area < 28) continue;
    for (const w of b.wall)
      for (const [o, l] of w.who) {
        if (!o.wall || o.area < 28 || l < 3) continue;
        const r = Math.min(b.long, o.long) / Math.max(b.long, o.long),
          s = Math.min(b.short, o.short) / Math.max(b.short, o.short),
          p = top(b),
          q = top(o);
        if (p !== q && r > 0.84 && s > 0.84) p.seed < q.seed ? (q.row = p) : (p.row = q);
      }
  }
  const rows = new Map();
  for (const b of list) {
    const t = top(b);
    if (!rows.has(t)) rows.set(t, []);
    rows.get(t).push(b);
  }

  let guessed = 0,
    buildings = 0;
  for (const [t, row] of rows) {
    const mid = (get) => row.map(get).sort((a, b) => a - b)[row.length >> 1],
      crowd = mid((b) => close(b.cx, b.cz)),
      dice = hash(t.seed),
      steep = hash(t.seed + 3) < pitched;
    // the storeys of houses: two in a suburb, three or four in an old centre
    const floors = crowd > 0.46 ? (dice < 0.55 ? 3 : 4) : crowd > 0.34 ? (dice < 0.6 ? 2 : 3) : 2;
    for (const b of row) {
      if (!b.props._other) buildings++;
      if (!b.unknown) {
        out.push({ ...b.f, props: b.props });
        continue;
      }
      if (!b.props._other) guessed++;
      const p = b.props,
        put = (ring, more) =>
          out.push({ ...b.f, rings: [ring.flatMap(([x, z]) => [x / m, z / m])], props: { ...p, ...more } }),
        box = b.main && b.rest.length === 0,
        tall = (h) => (p.render_height = Math.round(h * 100) / 100);
      p._look = t.seed;
      p._roof = 'flat';
      if (b.cut) {
        // both tiles draw their half and know nothing but its number
        tall([6.4, 9.4, 12.4][Math.floor(hash(b.seed) * 3)]);
        out.push({ ...b.f, props: p });
        continue;
      }
      if (b.area < 28) {
        tall(2.3 + 0.5 * hash(b.seed + 1));
        p._plain = 1;
        const alone = b.wall && b.wall.every((w) => w.part < 0.3);
        if (box && alone && b.short > 2 && hash(b.seed + 2) < 0.6 * pitched) {
          p._roof = 'along';
          p._rise = Math.min(1.2, b.short * 0.3);
          tall(p.render_height + p._rise * 0.8);
        }
        if (box) put(b.main);
        else out.push({ ...b.f, props: p });
        continue;
      }
      const joined = b.wall ? b.wall.map((w) => w.part > 0.55) : [],
        house = b.main && b.short > 3.4 && b.short < 13 && b.long < 26 && b.long / b.short < 3.2;
      if (house) {
        // the ridge runs from neighbour to neighbour; a house on its own has it along its long side
        const ends = +joined[1] + +joined[3], // the short sides
          flanks = +joined[0] + +joined[2],
          across = flanks > ends,
          span = across ? mid((q) => q.long || b.long) : mid((q) => q.short || b.short),
          alone = !ends && !flanks,
          up = alone && crowd < 0.2 && dice < 0.35 ? 1.35 : floors,
          eaves = up * 2.85 - (floors > 2 ? 0 : 0.2);
        const gable = steep && span < 15;
        if (gable) {
          p._roof = across ? 'across' : 'along';
          p._rise = Math.round(Math.min(span * 0.36, 4.6) * 100) / 100;
          p._ends = across ? [+joined[0], +joined[2]] : [+joined[3], +joined[1]];
          p._hip = alone && dice > 0.6 ? 1 : 0;
          if (hash(t.seed + 7) < clay) p._cover = 'roofClay';
        }
        tall(eaves + (gable ? p._rise : 0.3));
        put(b.main);
        // the extension: one storey, brick, flat
        for (const r of b.rest)
          put(r.ring, {
            render_height: 2.9 + 0.3 * dice,
            _roof: 'flat',
            _rise: 0,
            _ends: undefined,
            _hip: 0,
            _low: 1,
          });
        continue;
      }
      const thin = (b.area * 4) / (perimeter(b.ring) ** 2 / 4), // 1 = as compact as a square
        work = working(b.cx, b.cz);
      let h;
      if (b.area > 1500) h = work ? 8.5 : crowd > 0.4 ? 12.4 : 9.4;
      else if (work) h = 6.6;
      else if (b.area > 420)
        h = thin < 0.55 ? 12.4 : crowd > 0.4 ? 12.4 : 6.6; // a long block of flats, or a school
      else
        h =
          crowd > 0.46
            ? 9.4 + 3 * Math.floor(dice * 1.6)
            : crowd > 0.34
              ? 6.4 + 3 * Math.floor(dice * 1.7)
              : b.area < 60
                ? 3.1
                : 6.2;
      tall(h);
      out.push({ ...b.f, props: p });
    }
  }
  layer.features = out;
  return { guessed, buildings };
}
function perimeter(r) {
  let l = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    l += Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]);
  return l;
}
