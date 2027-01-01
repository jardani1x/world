/* Street life for the photo view: draws what lifesim.js moves. A MapLibre custom 3D layer that shares the streets' camera,
   sunlight and shadow map. Everything here is simulated: it is not live traffic, real people or real flights. */
import { addLayer3d, focalPx, loadThree, removeLayer, sharedRenderer, takeOver } from '../gl.js';
import { clamp, loadOnce, metresPerPx } from '../util.js';
import { createSim } from './lifesim.js';
import { loadModels, loadMoves, lodFor } from './models.js';
import * as G from './lifeshaders.js';

export const LIFE_LAYER = 'photo-life';
const STRIDE = 18,
  VEHICLES = ['sedan', 'hatch', 'suv', 'van', 'truck', 'bus', 'bus2', 'motorbike'],
  PEOPLE = ['man', 'woman', 'lady', 'student', 'runner'];
const Z = { cars: 14.6, people: 15.8, birds: 14.4, planes: 9.6 };
const TALL = {
  man: 1.75,
  woman: 1.75,
  student: 1.75,
  dog: 0.7,
  cat: 0.42,
  cow: 1.5,
  sheep: 0.85,
  deer: 1.35,
  fowl: 0.45,
};

export function createLife({ map, phone, base = 'assets/photo', city, onState = () => {} }) {
  const full = phone
    ? { cars: 110, people: 110, animals: 16, flocks: 3, planes: 3 }
    : { cars: 280, people: 300, animals: 36, flocks: 5, planes: 5 };
  const L = {
      state: 'idle',
      on: true,
      sky: true,
      frames: 0,
      q: 1,
      drawn: {},
      error: '',
      fixed: false,
      gap: 0,
      minMs: phone ? 33 : 16,
    },
    sim = createSim(),
    sets = {}; // model name → its instances, for each of the model's levels of detail
  let T,
    scene,
    models,
    U,
    last = 0,
    slow = 0,
    timer = 0,
    org = null,
    checked = 0;

  const load = loadOnce(
    async () => {
      L.state = 'loading';
      T = await loadThree();
      await city.load();
      if (city.C.state !== 'ready') throw new Error('the streets are not available');
      const [m, moves] = await Promise.all([loadModels(T, base), loadMoves(T, base)]);
      models = m;
      scene = new T.Scene();
      const cu = city.U();
      U = {
        uSun: cu.uSun,
        uSunC: cu.uSunC,
        uSky: cu.uSky,
        uEye: cu.uEye,
        uHaze: cu.uHaze,
        uHazeK: cu.uHazeK,
        uNight: cu.uNight,
        uT: cu.uT,
        tSky: cu.tSky,
        tHgt: cu.tHgt,
        uHgt: cu.uHgt,
        uHgt0: cu.uHgt0,
        uHeadP: cu.uHeadP,
        uHeadD: cu.uHeadD,
        tSpot: cu.tSpot,
        uSpot: cu.uSpot,
        tSh: { value: null },
        uShM: { value: new T.Matrix4() },
        uShK: { value: new T.Vector2(0, 0) },
        tMoves: moves.tMoves,
        uMoves: moves.uMoves,
        uIdle: moves.uIdle,
      };
      const mk = (s, o) =>
          new T.ShaderMaterial({
            vertexShader: s.vertex,
            fragmentShader: s.fragment,
            uniforms: U,
            side: T.DoubleSide,
            ...o,
          }),
        keep = { blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor };
      const mBody = mk(G.body, {}),
        mCast = mk(G.cast, {
          transparent: true,
          blending: T.CustomBlending,
          blendSrc: T.SrcAlphaFactor,
          blendDst: T.OneMinusSrcAlphaFactor,
          ...keep,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -2,
          stencilWrite: true,
          stencilRef: 1,
          stencilFunc: T.NotEqualStencilFunc,
          stencilZPass: T.ReplaceStencilOp /* one coat of shadow, however many parts overlap */,
        }),
        mBeam = mk(G.beam, {
          transparent: true,
          blending: T.CustomBlending,
          blendSrc: T.OneFactor,
          blendDst: T.OneFactor,
          ...keep,
          depthWrite: false,
        });
      for (const [name, m] of Object.entries(models)) {
        const cap = VEHICLES.includes(name)
          ? full.cars
          : PEOPLE.includes(name)
            ? full.people * 2
            : name === 'bird'
              ? 90
              : name === 'airliner'
                ? 8
                : 80;
        sets[name] = m.index.map((index, lod) => level(name, m, cap, index, m.index[lod + 1] || index));
        sets[name].fine = m.lods[0].tris > 1500;
      }
      function level(name, m, cap, index, rougher) {
        const data = new Float32Array(cap * STRIDE),
          ib = new T.InstancedInterleavedBuffer(data, STRIDE);
        ib.setUsage(T.DynamicDrawUsage);
        const g = new T.InstancedBufferGeometry();
        g.index = index;
        for (const k in m.attributes) g.setAttribute(k, m.attributes[k]);
        [
          ['iP', 4, 0],
          ['iQ', 4, 4],
          ['iR', 4, 8],
          ['iA', 3, 12],
          ['iB', 3, 15],
        ].forEach(([k, n, o]) => g.setAttribute(k, new T.InterleavedBufferAttribute(ib, n, o)));
        const dark = new T.InstancedBufferGeometry(); // the shadow gets by with fewer triangles
        dark.index = rougher;
        for (const k in g.attributes) dark.setAttribute(k, g.attributes[k]);
        const set = { cap, data, ib, geos: [g, dark], n: 0, scale: m.scale, meshes: [] },
          add = (geo, mat, order) => {
            const o = new T.Mesh(geo, mat);
            o.frustumCulled = false;
            o.renderOrder = order;
            scene.add(o);
            set.meshes.push(o);
            return o;
          };
        add(g, mBody, 2);
        if (name !== 'bird') add(dark, mCast, 0);
        if (VEHICLES.includes(name)) {
          const q = new T.InstancedBufferGeometry();
          q.index = new T.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1);
          q.setAttribute(
            'position',
            new T.BufferAttribute(
              new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]),
              3,
            ),
          );
          q.setAttribute('iP', g.attributes.iP);
          q.setAttribute('iR', g.attributes.iR);
          q.setAttribute(
            'iD',
            new T.InstancedBufferAttribute(new Float32Array(cap * 4).fill(m.max[0] - m.min[0]), 4),
          );
          q.instanceCount = 0;
          const o = new T.Mesh(q, mBeam);
          o.frustumCulled = false;
          o.renderOrder = 1;
          scene.add(o);
          set.beam = o;
        }
        return set;
      }
      L.state = 'ready';
      L.scene = scene;
      attach();
      map.triggerRepaint();
      onState(L);
    },
    (why) => {
      L.state = 'failed';
      L.error = why;
      console.warn('[world] street life unavailable:', why);
      onState(L);
    },
  );
  function attach() {
    // drawn over the streets, so not before they are there
    if (L.state === 'ready' && L.on && map.style && map.getLayer('photo-city'))
      addLayer3d(map, { id: LIFE_LAYER, render });
  }

  /* ---------------- one frame ---------------- */
  let V, M, fpx, W2, dots;
  const o1 = {},
    o2 = {};
  /** clip test with a margin, and the size of a metre there in screen pixels (0 = not on screen) */
  function seen(x, y, z, pad) {
    const w = M[3] * x + M[7] * y + M[11] * z + M[15];
    if (w <= 0) return 0;
    const cx = (M[0] * x + M[4] * y + M[8] * z + M[12]) / w,
      cy = (M[1] * x + M[5] * y + M[9] * z + M[13]) / w,
      d = Math.hypot(x - V.eye[0], y - V.eye[1], z - V.eye[2]),
      px = fpx / Math.max(d, 1),
      m = 1 + (pad * px) / W2;
    return Math.abs(cx) < m && Math.abs(cy) < m ? px : 0;
  }
  function put(name, x, y, z, h, size, phase, amp, seed, roll, pitch, fade, gloss, a, b) {
    if (!sets[name] || fade < 0.12) return;
    const all = sets[name],
      far = Math.hypot(x - V.eye[0], y - V.eye[1], z - V.eye[2]),
      s = all[lodFor((2 * Math.abs(size) * all[0].scale * fpx * dots) / Math.max(far, 1), all.fine)];
    if (s.n >= s.cap) return;
    const d = s.data,
      i = s.n++ * STRIDE;
    d[i] = x;
    d[i + 1] = y;
    d[i + 2] = z;
    d[i + 3] = h;
    d[i + 4] = size * s.scale;
    d[i + 5] = phase;
    d[i + 6] = amp;
    d[i + 7] = seed;
    d[i + 8] = roll;
    d[i + 9] = pitch;
    d[i + 10] = fade;
    d[i + 11] = gloss;
    d[i + 12] = a[0];
    d[i + 13] = a[1];
    d[i + 14] = a[2];
    d[i + 15] = b[0];
    d[i + 16] = b[1];
    d[i + 17] = b[2];
  }
  /** the doors of a bus are on the side of the pavement: where traffic keeps to the right it is drawn mirrored */
  const kerb = (c) => (/^bus/.test(c.type) && c.T && !c.T.net.left ? -1 : 1);
  /** while driving: a vehicle between the camera and your car is left out, so it never hides the road */
  function veil(x, z, L) {
    const y = sim.S.player;
    if (!y) return 1;
    const ex = V.eye[0],
      ez = V.eye[2],
      dx = y.x - ex,
      dz = y.z - ez,
      q = dx * dx + dz * dz,
      back = Math.sqrt(q);
    if (q < 4) return 1;
    const t = clamp(((x - ex) * dx + (z - ez) * dz) / q, -0.2, Math.max(0, 1 - 3.2 / back)),
      d = Math.hypot(x - ex - dx * t, z - ez - dz * t) - L * 0.38;
    return clamp((d - 0.7) / 0.7, 0, 1);
  }
  function fill(ground) {
    for (const k in sets) for (const s of sets[k]) s.n = 0;
    const S = sim.S;
    for (const c of S.cars) {
      const w = c.L * 0.31;
      sim.pose(c, c.d + w, o1);
      sim.pose(c, c.d - w, o2);
      const x = (o1.x + o2.x) / 2,
        z = (o1.z + o2.z) / 2;
      if (seen(x, 0, z, 12) * c.L < 2.2) continue;
      put(
        c.type,
        x,
        0,
        z,
        Math.atan2(o1.z - o2.z, o1.x - o2.x),
        kerb(c),
        0,
        c.brake ? 1 : 0,
        0,
        0,
        0,
        Math.min(c.fade, veil(x, z, c.L)),
        1,
        c.t1,
        c.t2,
      );
    }
    for (const c of S.wrecks)
      put(
        c.type,
        c.x,
        c.y || 0.01,
        c.z,
        c.h,
        kerb(c),
        0,
        0,
        0,
        c.roll,
        c.pitch,
        Math.min(c.fade, veil(c.x, c.z, c.L)),
        1,
        c.t1,
        c.t2,
      );
    for (const a of S.people) {
      sim.pose(a, a.d + 0.25, o1);
      sim.pose(a, a.d - 0.25, o2);
      const x = (o1.x + o2.x) / 2 + (a.ox || 0),
        z = (o1.z + o2.z) / 2 + (a.oz || 0);
      if (seen(x, 1, z, 3) * 1.7 < 2) continue;
      let hx = o1.x - o2.x,
        hz = o1.z - o2.z;
      const l = Math.hypot(hx, hz) || 1;
      hx /= l;
      hz /= l;
      const h = Math.atan2(hz, hx) + (a.veer || 0),
        to = a.chat * 1.15; // the other one walks on the left
      put(a.type, x, 0, z, h - to, a.scale, a.phase, a.amp, a.seed, 0, 0, a.fade, 0, a.t1, a.t2);
      const m = a.mate;
      if (m)
        put(
          m.type,
          x + hx * m.dx + hz * m.dl,
          0,
          z + hz * m.dx - hx * m.dl,
          h + to,
          m.scale,
          m.phase,
          m.amp,
          m.seed,
          0,
          0,
          a.fade,
          0,
          m.t1,
          m.t2,
        );
    }
    for (const a of S.animals) {
      const x = a.x + a.T.gx + (a.ox || 0),
        z = a.z + a.T.gz + (a.oz || 0);
      if (seen(x, 0.5, z, 3) * TALL[a.type] < 1.6) continue;
      put(a.type, x, 0, z, a.h, a.scale, a.phase, a.amp, a.seed, 0, 0, a.fade, 0, a.t1, a.t2);
    }
    for (const f of S.flocks)
      for (const b of f.birds) {
        // drawn no smaller than a few pixels, so a flock still reads from high up
        const a = f.a + b.lag * f.turn,
          ca = Math.cos(a),
          sa = Math.sin(a),
          R = f.R + b.side,
          x = f.x + ca * R,
          z = f.z + sa * R,
          y = ground + f.alt + b.up + Math.sin(S.t * b.w + b.ph) * 1.6,
          px = seen(x, y, z, 6);
        if (!px) continue;
        const size = f.span * clamp(6.5 / (px * f.span), 1, 7),
          glide = f.soar
            ? Math.max(0, Math.sin(S.t * 0.23 + b.ph) - 0.75) * 3
            : clamp(Math.sin(S.t * 0.5 * b.w + b.ph) * 2 + 1.2, 0.05, 1);
        put(
          'bird',
          x,
          y,
          z,
          Math.atan2(ca * f.turn, -sa * f.turn),
          size,
          S.t * f.beat + b.ph,
          glide,
          b.w,
          f.turn * 0.34,
          0.03,
          f.fade,
          0,
          f.t1,
          f.t2,
        );
      }
    for (const p of S.planes) {
      const y = ground + p.alt,
        px = seen(p.x, y, p.z, 30);
      if (!px) continue;
      put(
        'airliner',
        p.x,
        y,
        p.z,
        Math.atan2(p.hz, p.hx),
        clamp(30 / (px * 37), 1, 400),
        0,
        0,
        p.seed,
        p.roll,
        0.02,
        p.fade,
        0.6,
        p.t1,
        p.t2,
      );
    }
    let any = 0;
    for (const k in sets) L.drawn[k] = 0;
    for (const k in sets)
      for (const s of sets[k]) {
        for (const g of s.geos) g.instanceCount = s.n;
        for (const m of s.meshes) m.visible = s.n > 0;
        if (s.beam) {
          s.beam.geometry.instanceCount = s.n;
          s.beam.visible = s.n > 0 && V.night > 0;
        }
        if (s.n) {
          s.ib.clearUpdateRanges
            ? (s.ib.clearUpdateRanges(), s.ib.addUpdateRange(0, s.n * STRIDE))
            : (s.ib.updateRange = { offset: 0, count: s.n * STRIDE });
          s.ib.needsUpdate = true;
        }
        L.drawn[k] += s.n;
        any += s.n;
      }
    return any;
  }
  function render(gl) {
    const now = performance.now();
    V = city.C.view;
    if (!L.on || !V || document.hidden) return;
    const z = map.getZoom();
    if (z < Z.planes) {
      last = 0;
      return;
    }
    const gap = last ? now - last : 33,
      dt = Math.min(0.1, gap / 1000);
    last = now;
    adapt(gap);
    const D = city.C.drive && city.C.drive.cam ? city.C.drive : null,
      el = map.getContainer(),
      w = el.clientWidth,
      h = el.clientHeight,
      lat = map.getCenter().lat,
      mpp = metresPerPx(lat, z),
      pitch = map.getPitch(),
      b = (map.getBearing() * Math.PI) / 180,
      span = mpp * Math.max(w, h);
    fpx = D ? h / 2 / Math.tan(D.cam.fov / 2) : focalPx(map);
    W2 = Math.min(w, h) / 2;
    M = V.P.elements;
    dots = map.getPixelRatio();
    if (!org) org = { ...V.origin };
    else if (org.x !== V.origin.x || org.y !== V.origin.y) {
      sim.shift((org.x - V.origin.x) / V.s, (org.y - V.origin.y) / V.s);
      org = { ...V.origin };
    }
    // the simulation holds exactly the tiles the streets hold
    const flat = V.streets && city.C.grow >= 1;
    for (const [k, t] of city.C.tiles) {
      let s = sim.S.tiles.get(k);
      if (!s && t.net) s = sim.addTile(k, t.net, 0, 0, t.region);
      if (s) {
        s.gx = t.group.position.x;
        s.gz = t.group.position.z;
      }
    }
    for (const k of sim.S.tiles.keys()) if (!city.C.tiles.has(k)) sim.dropTile(k);
    const r = clamp(span * 0.62 * (1 + pitch / 90), 130, phone ? 700 : 1100),
      ahead = r * 0.42 * Math.min(1, pitch / 60),
      cx = V.cx + Math.sin(b) * ahead,
      cz = V.cz - Math.cos(b) * ahead,
      up = Math.max(30, V.eye[1]),
      q = L.q,
      n = (k, on) => (on ? Math.round(full[k] * q) : 0);
    const you = D && D.player;
    sim.S.player = you ? { ...you, x: (you.mx - V.origin.x) / V.s, z: (you.my - V.origin.y) / V.s } : null; // the car you drive: others keep their distance, people step aside
    if (D) {
      const R = phone ? 230 : 330,
        p = sim.S.player || { x: V.cx, z: V.cz, hx: Math.sin(b), hz: -Math.cos(b) };
      sim.look({
        cx: p.x + p.hx * R * 0.4,
        cz: p.z + p.hz * R * 0.4,
        r: R,
        rp: phone ? 130 : 190,
        night: V.night,
        caps: {
          cars: (n('cars', flat) * 0.7) | 0,
          people: (n('people', flat) * 0.8) | 0,
          animals: n('animals', flat) >> 1,
          flocks: 2,
          planes: L.sky ? 1 : 0,
        },
        air: { r: 2600, alt: 650, bird: 26, rush: 1 },
      });
    } else
      sim.look({
        cx,
        cz,
        r,
        rp: Math.min(r, phone ? 420 : 620),
        night: V.night,
        caps: {
          cars: n('cars', flat && z >= Z.cars),
          people: n('people', flat && z >= Z.people),
          animals: n('animals', flat && z >= Z.people),
          flocks: z >= Z.birds ? Math.max(1, n('flocks', true)) : 0,
          planes: L.sky ? Math.max(1, n('planes', true)) : 0,
        },
        air: {
          r: clamp(span * 0.8 * (1 + pitch / 70), 900, 9e4),
          alt: clamp(up * 0.4, 160, 9000),
          bird: clamp(up * 0.2, 14, 130),
          rush: Math.max(1, (mpp * 14) / 90),
        },
      });
    sim.step(dt);
    if (now - checked > 4000) {
      checked = now;
      city.update();
    } // the map never falls idle while things move
    let ground = 0;
    if (D) ground = D.y || 0;
    else
      try {
        if (map.terrain && map.terrain.exaggeration > 0)
          ground = map.queryTerrainElevation(map.getCenter()) || 0;
      } catch {
        /* no elevation yet */
      }
    if (fill(ground)) {
      const sh = V.sun.shadow;
      U.uShK.value.set(V.streets && sh.map ? 1 : 0, 1.2 / sh.mapSize.x);
      if (sh.map) {
        U.tSh.value = sh.map.texture;
        U.uShM.value.copy(sh.matrix);
      }
      const rd = sharedRenderer(T, map, gl);
      rd.shadowMap.enabled = false;
      takeOver(rd, gl, { tone: T.ACESFilmicToneMapping, exposure: V.exposure });
      rd.clearStencil();
      rd.render(scene, V.cam);
      L.info = { calls: rd.info.render.calls, triangles: rd.info.render.triangles };
      rd.resetState();
    }
    L.frames++;
    again(now);
  }
  /** ask for the next frame: about 30 a second on phones to spare the battery, up to 60 elsewhere */
  function again(t0) {
    // while driving, the car sets the pace
    if (timer || city.C.drive) return;
    const wait = L.minMs - (performance.now() - t0) - 4;
    if (wait <= 0) map.triggerRepaint();
    else
      timer = setTimeout(() => {
        timer = 0;
        map.triggerRepaint();
      }, wait);
  }
  /** a device that cannot keep up gets fewer things to draw */
  function adapt(gap) {
    if (gap > 1000) return;
    L.gap = L.gap ? L.gap * 0.95 + gap * 0.05 : gap;
    if (L.fixed) return;
    slow = L.gap > 58 ? slow + gap : 0;
    if (slow > 2500 && L.q > 0.3) {
      L.q = Math.max(0.3, L.q * 0.7);
      slow = 0;
      L.gap = 0;
    }
  }

  document.addEventListener('visibilitychange', () => {
    last = 0;
    if (!document.hidden) map.triggerRepaint();
  });
  return {
    load,
    attach,
    L,
    sim,
    setOn(v) {
      L.on = v;
      last = 0;
      if (!v) {
        sim.clear();
        L.drawn = {};
        removeLayer(map, LIFE_LAYER);
      } else if (L.state === 'ready') attach();
      map.triggerRepaint();
    },
  };
}
