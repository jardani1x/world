/* Finding the way. Which streets to take comes from the road network (streets.js: one-way streets, speeds). How to drive the next
   stretch comes from Recast Navigation (https://github.com/recastnavigation/recastnavigation, through its WebAssembly build):
   a navigation mesh of the roads and open ground around the car, with buildings and water left out, built tile by tile as it moves.
   So the self-driver goes round corners of buildings, finds its way back from a car park, and never heads through a wall. */
import { VEHICLES } from './vehicles.js';
const TILE = 32,
  CS = 0.5,
  CH = 0.2,
  ROAD = 1,
  GROUND = 2;
export function createMesh(R, streets) {
  const Q = { tiles: new Map(), building: 0, ms: 0, failed: 0 },
    ctx = new R.RecastBuildContext(false);
  let mesh,
    query,
    filter,
    base = 0;
  function reset() {
    if (mesh) {
      query.destroy();
      mesh.destroy();
    }
    Q.tiles.clear();
    mesh = new R.NavMesh();
    base = -64 * TILE;
    const p = R.NavMeshParams.create({
      orig: { x: base, y: 0, z: base },
      tileWidth: TILE,
      tileHeight: TILE,
      maxTiles: 512,
      maxPolys: 1024,
    });
    mesh.initTiled(p);
    query = new R.NavMeshQuery(mesh);
    filter = new R.QueryFilter();
    filter.includeFlags = 1;
    filter.excludeFlags = 0;
    filter.setAreaCost(ROAD, 1);
    filter.setAreaCost(GROUND, 5);
  }
  function build(tx, ty) {
    const t0 = performance.now(),
      x0 = base + tx * TILE,
      z0 = base + ty * TILE,
      b = 6,
      pad = b * CS,
      X0 = x0 - pad,
      Z0 = z0 - pad,
      X1 = x0 + TILE + pad,
      Z1 = z0 + TILE + pad,
      v = [],
      tr = [],
      ar = [];
    const quad = (p, area) => {
      const o = v.length / 3;
      for (const [x, y, z] of p) v.push(x, y, z);
      tr.push(o, o + 2, o + 1, o, o + 3, o + 2);
      ar.push(area, area);
    };
    for (let z = Z0; z < Z1 - 0.01; z += 4) {
      let run = null;
      for (let x = X0; x < X1 + 3.9; x += 4) {
        const dry = x < X1 - 0.01 && !streets.wet(x + 2, z + 2);
        if (dry && run === null) run = x;
        if (!dry && run !== null) {
          quad(
            [
              [run, 0, z],
              [Math.min(X1, x), 0, z],
              [Math.min(X1, x), 0, Math.min(Z1, z + 4)],
              [run, 0, Math.min(Z1, z + 4)],
            ],
            GROUND,
          );
          run = null;
        }
      }
    }
    for (const p of streets.pieces(X0, Z0, X1, Z1)) {
      if (!p.cls) continue;
      const dx = p.x1 - p.x0,
        dz = p.z1 - p.z0,
        l = Math.hypot(dx, dz) || 1,
        hw = p.w / 2 + 0.6,
        ex = (dx / l) * hw * 0.8,
        ez = (dz / l) * hw * 0.8,
        nx = (-dz / l) * hw,
        nz = (dx / l) * hw,
        clip = (x, z) => [
          Math.max(X0 - 40, Math.min(X1 + 40, x)),
          0.2,
          Math.max(Z0 - 40, Math.min(Z1 + 40, z)),
        ];
      quad(
        [
          clip(p.x0 - ex + nx, p.z0 - ez + nz),
          clip(p.x0 - ex - nx, p.z0 - ez - nz),
          clip(p.x1 + ex - nx, p.z1 + ez - nz),
          clip(p.x1 + ex + nx, p.z1 + ez + nz),
        ],
        ROAD,
      );
    }
    for (const c of streets.cells(x0 + TILE / 2, z0 + TILE / 2, TILE / 2 + pad)) {
      const s = streets.solids(c);
      for (let i = 0; i < s.walls.length; i += 7) {
        const [a, d, e, f] = s.walls.slice(i, i + 4);
        if (Math.max(a, e) < X0 || Math.min(a, e) > X1 || Math.max(d, f) < Z0 || Math.min(d, f) > Z1)
          continue;
        quad(
          [
            [a, 0, d],
            [e, 0, f],
            [e, 3, f],
            [a, 3, d],
          ],
          0,
        );
      }
      for (let i = 0; i < s.trunks.length; i += 3) {
        const [x, z] = [s.trunks[i], s.trunks[i + 1]];
        quad(
          [
            [x - 0.3, 0, z],
            [x + 0.3, 0, z],
            [x + 0.3, 3, z],
            [x - 0.3, 3, z],
          ],
          0,
        );
      }
    }
    const bin = [],
      own = (o) => (bin.push(o), o),
      size = Math.round(TILE / CS) + b * 2,
      bmin = [X0, -1, Z0],
      bmax = [X1, 4, Z1];
    let data = null;
    try {
      const V = own(new R.VerticesArray()),
        I = own(new R.TrianglesArray()),
        A = own(new R.TriangleAreasArray());
      V.copy(v);
      I.copy(tr);
      A.copy(ar);
      const hf = R.allocHeightfield();
      R.createHeightfield(ctx, hf, size, size, bmin, bmax, CS, CH);
      R.rasterizeTriangles(ctx, V, v.length / 3, I, A, ar.length, hf, 2);
      R.filterWalkableLowHeightSpans(ctx, 8, hf);
      const chf = R.allocCompactHeightfield();
      R.buildCompactHeightfield(ctx, 8, 2, hf, chf);
      R.freeHeightfield(hf);
      // 1.5 m clear of every wall: room for the car and its mirrors
      R.erodeWalkableArea(ctx, 3, chf);
      R.buildDistanceField(ctx, chf);
      R.buildRegions(ctx, chf, b, 12, 60);
      const cs = R.allocContourSet();
      R.buildContours(ctx, chf, 1.1, 0, cs, R.Recast.RC_CONTOUR_TESS_WALL_EDGES);
      const pm = R.allocPolyMesh();
      R.buildPolyMesh(ctx, cs, 6, pm);
      R.freeCompactHeightfield(chf);
      R.freeContourSet(cs);
      if (pm.npolys() > 0) {
        for (let i = 0; i < pm.npolys(); i++) pm.setFlags(i, 1);
        const p = new R.NavMeshCreateParams();
        p.setPolyMeshCreateParams(pm);
        p.setWalkableHeight(8 * CH);
        p.setWalkableRadius(3 * CS);
        p.setWalkableClimb(2 * CH);
        p.setCellSize(CS);
        p.setCellHeight(CH);
        p.setBuildBvTree(true);
        p.setTileX(tx);
        p.setTileY(ty);
        const r = R.createNavMeshData(p);
        p.destroy();
        if (r.success) data = r.navMeshData;
      }
      R.freePolyMesh(pm);
    } finally {
      for (const o of bin) o.destroy();
    }
    let ref = 0;
    if (data) {
      const r = mesh.addTile(data, R.Detour.DT_TILE_FREE_DATA, 0);
      if (R.statusSucceed(r.status)) ref = r.tileRef;
      else {
        Q.failed++;
        data.destroy();
      }
    }
    Q.ms = Q.ms * 0.9 + (performance.now() - t0) * 0.1;
    return ref;
  }
  /** keep the mesh around the car: at most `most` new tiles per call */
  function around(x, z, r = 130, most = 1) {
    if (!mesh) reset();
    const cx = Math.floor((x - base) / TILE),
      cz = Math.floor((z - base) / TILE),
      k = Math.ceil(r / TILE),
      todo = [];
    for (let j = -k; j <= k; j++)
      for (let i = -k; i <= k; i++) {
        const d = Math.hypot(i, j);
        if (d * TILE > r || cx + i < 0 || cz + j < 0) continue;
        if (!Q.tiles.has(`${cx + i},${cz + j}`)) todo.push([d, cx + i, cz + j]);
      }
    todo.sort((a, b) => a[0] - b[0]);
    for (const [, a, b] of todo.slice(0, most)) Q.tiles.set(`${a},${b}`, build(a, b));
    Q.building = Math.max(0, todo.length - most);
    if (Q.tiles.size > 260)
      for (const [key, ref] of Q.tiles) {
        const [a, b] = key.split(',').map(Number);
        if (Math.hypot(a - cx, b - cz) * TILE > r * 1.7) {
          if (ref) mesh.removeTile(ref);
          Q.tiles.delete(key);
        }
      }
  }
  const near = { x: 4, y: 3, z: 4 };
  /** corners of the shortest drivable line between two places close together, or null while the mesh is not there yet */
  function path(ax, az, bx, bz) {
    if (!mesh || !Q.tiles.size) return null;
    const r = query.computePath(
      { x: ax, y: 0.2, z: az },
      { x: bx, y: 0.2, z: bz },
      { filter, halfExtents: near, maxPathPolys: 128, maxStraightPathPoints: 64 },
    );
    return r.success && r.path.length > 1 ? r.path.map((p) => ({ x: p.x, z: p.z })) : null;
  }
  /** the nearest place a car can stand */
  function stand(x, z, reach = 25) {
    if (!mesh) return null;
    const r = query.findClosestPoint({ x, y: 0.2, z }, { filter, halfExtents: { x: reach, y: 3, z: reach } });
    return r.success && r.polyRef ? { x: r.point.x, z: r.point.z } : null;
  }
  return {
    Q,
    reset,
    around,
    path,
    stand,
    destroy() {
      if (mesh) {
        query.destroy();
        mesh.destroy();
        mesh = null;
      }
      ctx.destroy();
    },
  };
}

/** follows a line (from streets.lineOf) with the mesh's help. car: { x, z, hx, hz, v }; stops: how far to something in the way */
export function createPilot({ mesh = null, vehicle = VEHICLES.car } = {}) {
  const K = vehicle,
    BASE = K.front + K.rear; // from axle to axle
  const P = { line: null, i: 0, left: 0, off: 0, target: null, local: null, stuck: 0, tries: 0, state: '' };
  let due = 0,
    best = 0,
    still = 0,
    back = 0,
    backSteer = 0,
    held = 0,
    mode = 1,
    modeT = 9,
    jam = 0,
    lost = 0,
    jams = 0;
  function follow(line) {
    P.line = line;
    P.i = 0;
    P.local = null;
    P.stuck = P.tries = 0;
    due = best = still = back = held = jam = lost = jams = 0;
    mode = 1;
    modeT = 9;
  }
  /** the same drive on a line that was drawn anew: what it is in the middle of goes on */
  function swap(line) {
    if (!P.line) {
      follow(line);
      return;
    }
    P.line = line;
    P.i = 0;
    best = 0;
  }
  function steer(car, dt, gap = 1e3, gapV = 0, red = false, top = Infinity) {
    // top: go no faster than this
    const l = P.line,
      out = { throttle: 0, brake: 1, steer: 0, hand: 0 };
    if (!l || !l.length) return out;
    let bi = P.i,
      bd = Infinity;
    for (let i = P.i; i < Math.min(l.length, P.i + 60); i++) {
      const d = Math.hypot(l[i].x - car.x, l[i].z - car.z);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    P.i = bi;
    P.off = bd;
    P.left = l[l.length - 1].s - l[bi].s;
    const look = Math.max(K.look[0], K.look[1] + car.v * K.look[2]),
      far = Math.max(18, 10 + car.v * 1.6);
    let t = bi;
    while (t < l.length - 1 && l[t].s - l[bi].s < look) t++;
    let e = bi;
    while (e < l.length - 1 && l[e].s - l[bi].s < far) e++;
    let aim = l[t];
    if ((due -= dt) <= 0) {
      due = bd > K.astray ? 0.25 : 0.6;
      P.local = mesh ? mesh.path(car.x, car.z, l[e].x, l[e].z) : null;
      const q = P.local && P.local[P.local.length - 1];
      P.shut =
        !!q &&
        bd > K.astray &&
        Math.hypot(q.x - l[e].x, q.z - l[e].z) > 6; /* walled in: the mesh has no way out */
    }
    if (bd > K.astray && P.local && P.local.length > 1) {
      let rest = Math.min(look, 4.5),
        q = P.local[0];
      for (const p of P.local.slice(1)) {
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (d >= rest) {
          aim = { x: q.x + ((p.x - q.x) * rest) / d, z: q.z + ((p.z - q.z) * rest) / d };
          break;
        }
        rest -= d;
        q = aim = p;
      }
    }
    P.target = aim;
    const dx = aim.x - car.x,
      dz = aim.z - car.z,
      d = Math.hypot(dx, dz) || 1,
      f = (dx * car.hx + dz * car.hz) / d,
      side = (dx * -car.hz + dz * car.hx) / d; // side > 0: the aim is to the right
    const ang = Math.atan2(side, f),
      want = Math.atan((2 * BASE * Math.sin(ang)) / Math.max(d, 3));
    out.steer = Math.max(-1, Math.min(1, (want / K.lock) * (1 + (car.v / K.calm) ** 1.7)));
    if (f < -0.2) out.steer = side >= 0 ? 1 : -1;
    let v = Math.min(l[bi].v, l[Math.min(l.length - 1, bi + 2)].v);
    if (bd > K.astray) v = Math.min(v, Math.abs(ang) > 0.5 ? 2.8 : 4.5);
    if (f < 0.6) v = Math.min(v, 3.5);
    v = Math.min(v, top);
    if (gap < 60) v = Math.min(v, Math.max(0, gapV + (gap - 5 - gapV * 1.1) * 0.55));
    held = v < 0.4 && car.v < 0.4 && gap < 8 && !red ? held + dt : v > 2 ? 0 : held;
    if (held > 5 && gap > 0.9) v = 1.8; // someone has to go first: creep, others give way
    const err = v - car.v;
    if (v < 0.4 && car.v < 1.2) {
      out.brake = 0;
      out.hand = 1; /* held still: the brake pedal would select reverse */
    } else if (err > 0) {
      out.brake = 0;
      out.throttle = Math.min(
        0.85,
        0.34 + car.v * 0.05,
        0.12 + err * 0.22,
      ); /* a gentle foot when pulling away */
    } else {
      out.throttle = 0;
      out.brake = err < -0.8 ? Math.min(1, -err * 0.16) : 0;
    }
    // off the road, often between walls: shunt backwards and forwards until the nose points along the path
    if (bd > K.astray) {
      const u = car.u === undefined ? car.v : car.u;
      modeT += dt;
      lost += dt;
      jam = Math.abs(u) < 0.35 && modeT > 0.7 ? jam + dt : 0;
      if (
        mode > 0
          ? jam > 0.6 || (Math.abs(ang) > 1.3 && modeT > 1.6)
          : jam > 0.6 || (Math.abs(ang) < 0.5 && modeT > 1.4) || modeT > 2.6
      ) {
        if (jam > 0.6 && ++jams > 5) {
          jams = 0;
          P.stuck = 1;
        }
        mode = -mode;
        modeT = jam = 0;
      }
      if (mode < 0) {
        out.throttle = out.hand = 0;
        out.brake = u < -2.2 ? 0 : 0.6;
        out.steer = ang > 0 ? -1 : 1;
      }
      if (lost > (P.shut ? 4 : 25)) {
        lost = 0;
        P.stuck = 1;
      }
      still = back = 0;
    } else {
      lost = jams = 0;
      mode = 1;
      modeT = 9;
    }
    // no headway although the way is free: back out with the wheels turned the other way, then try again
    if (l[bi].s > best + 1.5) {
      best = l[bi].s;
      still = P.stuck = 0;
      P.tries = 0;
    } else if (v > 1) still += dt;
    else still = Math.max(0, still - dt);
    if (back > 0) {
      back -= dt;
      out.throttle = 0;
      out.hand = 0;
      out.brake = 0.75;
      out.steer = backSteer;
    } else if (still > 3.2) {
      still = 0;
      if (++P.tries > 2) P.stuck = 1;
      else {
        back = 1.7;
        backSteer = out.steer > 0 ? -0.9 : 0.9;
      }
    }
    P.state = P.left < 4 && car.v < 1 ? 'there' : bd > K.astray ? 'rejoining' : 'on the way';
    return out;
  }
  /** the next real turn on the line: { dir: left, right, back, on or end, m: metres } */
  function turn() {
    const l = P.line;
    if (!l || !l.length) return null;
    const s0 = l[P.i].s,
      dirAt = (i) => {
        const a = l[Math.max(0, i - 2)],
          b = l[Math.min(l.length - 1, i + 2)];
        return Math.atan2(b.z - a.z, b.x - a.x);
      },
      wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    for (let i = P.i + 1; i < l.length && l[i].s - s0 < 900; i++) {
      let j = i;
      while (j < l.length - 1 && l[j].s - l[i].s < 22) j++;
      const t = wrap(dirAt(j) - dirAt(i));
      if (Math.abs(t) > 0.7) {
        let k = i;
        while (k < j && Math.abs(wrap(dirAt(k) - dirAt(i))) < Math.abs(t) / 2) k++;
        return { dir: Math.abs(t) > 2.6 ? 'back' : t > 0 ? 'right' : 'left', m: l[k].s - s0 };
      }
    }
    const left = l[l.length - 1].s - s0;
    return left < 900 ? { dir: 'end', m: left } : { dir: 'on', m: 900 };
  }
  return { P, follow, swap, steer, turn };
}
