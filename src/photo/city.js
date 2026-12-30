/* Photoreal streets, anywhere on Earth: OpenStreetMap tiles become textured buildings, roads, water and trees,
   lit by one sun with real shadows. A MapLibre custom 3D layer drawn with three.js.
   Geometry comes from worker.js (citygen.js), looks from Blender (assets/photo/kit, made by tools/blender). */
import { loadThree, sharedRenderer, takeOver, eyeOf } from '../gl.js';
import { clamp, metresPerPx, smooth, reducedMotion } from '../util.js';
import { CIRC } from './citygen.js';
import * as G from './shaders.js';
import { PHOTO } from './photostyle.js';
import { reliefNoise } from './groundmap.js';

export const CITY_LAYER = 'photo-city';
const Z0 = 13.7; // streets begin here
const LOOK = {
  // sun: direction (compass azimuth, elevation), linear colour x strength; sky: light from above; haze: what distance fades to
  day: {
    az: 228,
    el: 41,
    sun: [5.1, 4.45, 3.55],
    sky: [0.6, 0.68, 0.8],
    env: 0.62,
    haze: [0.5, 0.6, 0.72],
    hazeK: 0.00015,
    night: 0,
    exposure: 0.78,
    amb: 0.47,
  },
  night: {
    az: 160,
    el: 38,
    sun: [0.13, 0.16, 0.24],
    sky: [0.055, 0.062, 0.085],
    env: 1.8,
    haze: [0.026, 0.028, 0.045],
    hazeK: 0.00015,
    night: 1,
    exposure: 1.12,
    amb: 0.62,
  },
};

export function createCity({ map, phone, base = 'assets/photo', onState = () => {} }) {
  const C = {
    state: 'idle',
    look: 'day',
    tiles: new Map(),
    on: true,
    grow: 0,
    growTo: 0,
    buildings: 0,
    last: 0,
    frames: 0,
    error: '',
  };
  const maxTiles = phone ? 4 : 6 /* four meet at a tile corner */,
    workers = [];
  let T,
    scene,
    cam,
    sun,
    U,
    mats,
    origin = null,
    seq = 0,
    loading = null,
    wanted = [];
  const q = (C.pending = new Map()),
    failed = new Map();

  /* ---------------- assets ---------------- */
  async function image(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const b = await r.blob();
    return self.createImageBitmap
      ? createImageBitmap(b)
      : new Promise((ok, no) => {
          const i = new Image();
          i.onload = () => ok(i);
          i.onerror = no;
          i.src = URL.createObjectURL(b);
        });
  }
  async function layers(name, size, mean) {
    // one image per layer → one texture array, with mipmaps
    const n = 24,
      ims = await Promise.all(
        Array.from({ length: n }, (_, i) =>
          image(`${base}/kit/${phone ? 512 : 1024}/${name}_${String(i).padStart(2, '0')}.webp`),
        ),
      );
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const cx = cv.getContext('2d', { willReadFrequently: true }),
      data = new Uint8Array(size * size * 4 * n);
    ims.forEach((im, i) => {
      cx.drawImage(im, 0, 0, size, size);
      const d = cx.getImageData(0, 0, size, size).data;
      data.set(d, size * size * 4 * i);
      im.close && im.close();
      if (mean) {
        const s = [0, 0, 0];
        let k = 0;
        for (let o = 0; o < d.length; o += 4 * 7, k++) for (let c = 0; c < 3; c++) s[c] += d[o + c];
        mean[i].set(...s.map((v) => v / k / 255));
      }
    });
    const t = new T.DataArrayTexture(data, size, size, n);
    t.format = T.RGBAFormat;
    t.type = T.UnsignedByteType;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = phone ? 4 : 8;
    t.needsUpdate = true;
    return t;
  }
  async function picture(url) {
    const im = await image(url),
      t = new T.Texture(im);
    t.flipY = false;
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }

  function load() {
    if (loading) return loading;
    C.state = 'loading';
    onState(C);
    return (loading = (async () => {
      T = await loadThree();
      const { RGBELoader } = await import('three/addons/loaders/RGBELoader.js'),
        hdr = (n) => new RGBELoader().loadAsync(`${base}/sky/${n}.hdr`);
      const mean = Array.from({ length: 24 }, () => new T.Vector3(0.5, 0.5, 0.5)),
        [tA, tB, tTA, tTN, day, night] = await Promise.all([
          layers('a', phone ? 512 : 1024, mean),
          layers('b', phone ? 256 : 512),
          sprite('trees_a'),
          sprite('trees_n'),
          hdr('day'),
          hdr('night'),
        ]);
      scene = new T.Scene();
      cam = new T.Camera();
      cam.matrixAutoUpdate = false;
      cam.matrixWorldAutoUpdate = false;
      sun = new T.DirectionalLight(0xffffff, 1);
      sun.castShadow = true;
      const sz = phone ? 1024 : 2048;
      sun.shadow.mapSize.set(sz, sz);
      sun.shadow.autoUpdate = false;
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.9;
      scene.add(sun, sun.target);
      C.sky = { day, night };
      U = {
        tA: { value: tA },
        tB: { value: tB },
        tTA: { value: tTA },
        tTN: { value: tTN },
        tSky: { value: day },
        uGrow: { value: 0 },
        uNight: { value: 0 },
        uHaze: { value: new T.Color() },
        uHazeK: { value: 0 },
        uSun: { value: new T.Vector3() },
        uSunC: { value: new T.Vector3() },
        uSky: { value: new T.Vector3() },
        uEye: { value: new T.Vector3() },
        uFade: { value: 0 },
        uAmb: { value: 0.4 },
        uT: { value: 0 },
        uLod: { value: 0 },
        uMean: { value: mean },
        tNoise: { value: relief() },
        tHgt: { value: flatland() },
        uHgt: { value: new T.Vector4(0, 0, 1, 0) },
        uHgt0: { value: 0 },
        uClip: { value: new T.Vector2() },
        uHeadP: { value: new T.Vector4() },
        uHeadD: { value: new T.Vector3(0, 0, 1) },
      }; // hills and headlights: only while driving
      const lit = (s, o, more) =>
        new T.ShaderMaterial({
          vertexShader: s.vertex,
          fragmentShader: s.fragment,
          uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.lights), ...U, ...more },
          lights: true,
          depthTest: false,
          depthWrite: false,
          ...o,
        });
      const over = {
        blending: T.CustomBlending,
        blendSrc: T.SrcAlphaFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        blendSrcAlpha: T.ZeroFactor,
        blendDstAlpha: T.OneFactor,
      };
      mats = {
        wall: G.patchWalls(new T.MeshStandardMaterial({ side: T.DoubleSide, envMapIntensity: 1 }), U),
        wallDepth: new T.ShaderMaterial({
          vertexShader: G.wallDepth.vertex,
          fragmentShader: G.wallDepth.fragment,
          uniforms: { uGrow: U.uGrow, tHgt: U.tHgt, uHgt: U.uHgt, uHgt0: U.uHgt0 },
          side: T.DoubleSide,
        }),
        base: lit(
          G.base,
          {
            depthTest: true,
            depthWrite: true,
            depthFunc: T.AlwaysDepth,
            /* the map's terrain writes the ground about a metre too high; set it right for wheels, feet and shadows */ blending:
              T.CustomBlending,
            blendSrc: T.DstColorFactor,
            blendDst: T.SrcColorFactor,
            blendSrcAlpha: T.OneFactor,
            blendDstAlpha: T.ZeroFactor,
          },
          { uTile: { value: new T.Vector2() } },
        ),
        ground: lit(G.ground, { ...over, side: T.DoubleSide }),
        water: lit(G.water, { ...over, side: T.DoubleSide }),
        contact: new T.ShaderMaterial({
          vertexShader: G.contact.vertex,
          fragmentShader: G.contact.fragment,
          uniforms: { uFade: U.uFade, tHgt: U.tHgt, uHgt: U.uHgt, uHgt0: U.uHgt0 },
          depthTest: false,
          depthWrite: false,
          side: T.DoubleSide,
          ...over,
        }),
        tree: lit(G.tree, {
          depthTest: true,
          depthWrite: true,
          side: T.DoubleSide,
          alphaToCoverage: true,
          /* leave the page's own transparency alone, or its background shines through leaf edges as a pale outline */ blending:
            T.CustomBlending,
          blendSrc: T.OneFactor,
          blendDst: T.ZeroFactor,
          blendSrcAlpha: T.ZeroFactor,
          blendDstAlpha: T.OneFactor,
        }),
        treeDepth: new T.ShaderMaterial({
          vertexShader: G.treeDepth.vertex,
          fragmentShader: G.treeDepth.fragment,
          uniforms: { uGrow: U.uGrow, uSun: U.uSun, tTA: U.tTA, tHgt: U.tHgt, uHgt: U.uHgt, uHgt0: U.uHgt0 },
          side: T.DoubleSide,
        }),
      };
      // one ground material per tile, each with its own pictures; put back on the shelf when the tile goes
      C.shelf = [];
      C.landMat = () =>
        C.shelf.pop() ||
        lit(
          G.land,
          {
            defines: phone ? { LITE: 1 } : {},
            depthTest: true,
            depthWrite: true,
            depthFunc: T.AlwaysDepth,
            side: T.DoubleSide,
            ...over,
            blendSrcAlpha: T.OneFactor,
            blendDstAlpha:
              T.OneMinusSrcAlphaFactor /* ground is solid, even where the map underneath has drawn nothing */,
          },
          {
            tCol: { value: null },
            tKind: { value: null },
            tPal: { value: null },
            uTile: { value: new T.Vector2() },
            uTexel: { value: 1 / 256 },
          },
        );
      C.quad = new T.PlaneGeometry(1, 1);
      C.rings = rings();
      for (let i = 0; i < (phone ? 1 : 2); i++) {
        const u = new URL('./worker.js', import.meta.url);
        u.search = new URL(import.meta.url).search;
        const w = new Worker(u, { type: 'module' });
        /* same ?v= as this file */ w.onmessage = ({ data }) => got(data);
        w.onerror = (e) => {
          C.error = e.message || 'worker failed';
          console.warn('[world] photoreal streets worker:', C.error);
        };
        workers.push(w);
      }
      C.state = 'ready';
      setLook(C.look);
      attach();
      update();
      onState(C);
    })().catch((e) => {
      C.state = 'failed';
      C.error = String(e && (e.message || e));
      console.warn('[world] photoreal streets unavailable:', C.error);
      onState(C);
    }));
  }
  const relief = () => {
    const t = new T.DataTexture(reliefNoise(256), 256, 256);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  /* ---------------- hills, while driving ---------------- */
  const heightTex = (data, n) => {
      const t = new T.DataTexture(data, n, n, T.RedFormat, T.FloatType);
      t.internalFormat = 'R32F';
      t.minFilter = t.magFilter = T.NearestFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    },
    flatland = () => heightTex(new Float32Array(4), 2);
  /** Terrain3D's clipmap: a full square of 32 x 32 cells, then rings twice as coarse each time. Rings overlap by two cells, so no seams are needed: the ground's colour depends on the place, not on the mesh */
  function rings() {
    const p = [],
      idx = [],
      N = 16;
    for (let l = 0; l < 7; l++) {
      const c = 4 * 2 ** l,
        o = p.length / 3,
        W = 2 * N + 1;
      for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) p.push(i, c, j);
      for (let j = -N; j < N; j++)
        for (let i = -N; i < N; i++) {
          if (l && i >= -N / 2 + 1 && i < N / 2 - 1 && j >= -N / 2 + 1 && j < N / 2 - 1) continue;
          const a = o + (j + N) * W + i + N;
          idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
        }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(p), 3));
    g.setIndex(new T.BufferAttribute(new Uint16Array(idx), 1));
    g.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
    return g;
  }
  /** ground heights about 3 km around a point: { data, n, cm, mx0, my0 }, or null where there are none */
  C.heights = (mx, my) =>
    new Promise((ok) => {
      const n = ++seq;
      C.asked.set(n, ok);
      workers[workers.length - 1].postMessage({
        heights: { n, mx, my, url: PHOTO.terrain.tiles[0], zoom: PHOTO.terrain.maxzoom },
      });
    });
  C.asked = new Map();
  C.setHeights = (r, h0) => {
    const old = U.tHgt.value;
    C.hills = r ? { ...r, h0 } : null;
    U.tHgt.value = r ? heightTex(r.data, r.n) : flatland();
    U.uHgt0.value = r ? h0 : 0;
    old.dispose();
    C.hillsFor = null;
    dirtyShadow();
  };
  let hilly = null;
  function depthFor(on) {
    // on level streets the ground is painted in order; on hills the nearer slope must hide the farther one
    if (hilly === on) return;
    hilly = on;
    const f = on ? T.LessEqualDepth : T.AlwaysDepth;
    mats.base.depthFunc = f;
    for (const t of C.tiles.values()) if (t.land) t.land.depthFunc = f;
    for (const m of C.shelf) m.depthFunc = f;
    for (const k of ['ground', 'water', 'contact']) mats[k].depthTest = on;
    C.hillsFor = null;
  }
  const sprite = (n) => picture(`${base}/kit/${phone ? 512 : 1024}/${n}.webp`);

  function setLook(l) {
    C.look = l;
    if (!U) return;
    const k = LOOK[l],
      a = (k.az * Math.PI) / 180,
      e = (k.el * Math.PI) / 180;
    U.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    U.uSunC.value.fromArray(k.sun).multiplyScalar((1 / Math.PI) * 1.0);
    U.uSky.value.fromArray(k.sky).multiplyScalar(0.62);
    U.uHaze.value.setRGB(...k.haze);
    U.uHazeK.value = k.hazeK;
    U.uNight.value = k.night;
    U.uAmb.value = k.amb;
    sun.color.setRGB(...k.sun);
    sun.intensity = 1;
    C.sky[l].mapping = T.EquirectangularReflectionMapping;
    U.tSky.value = C.sky[l];
    mats.wall.envMapIntensity = k.env;
    C.envFor = null;
    dirtyShadow();
    map.triggerRepaint();
  }

  /* ---------------- which tiles, and building them ---------------- */
  const vsource = () => {
    try {
      const s = map.getSource('openmaptiles');
      return s && s.tiles && s.tiles[0] ? { url: s.tiles[0], max: Math.min(14, s.maxzoom || 14) } : null;
    } catch (e) {
      return null;
    }
  };
  const reach = () => {
    if (C.drive) return phone ? 1500 : 2300;
    const el = map.getContainer(),
      z = map.getZoom(),
      m = metresPerPx(map.getCenter().lat, z) * Math.max(el.clientWidth, el.clientHeight);
    return clamp(m * (0.75 + map.getPitch() / 60), 450, phone ? 1700 : 2600);
  };
  function update() {
    if (C.state !== 'ready' || !C.on) return;
    const z = map.getZoom(),
      src = vsource();
    if (!src || z < Z0 - 0.5) {
      wanted = [];
      C.growTo = 0;
      for (const k of q.keys()) cancel(k);
      if (z < 11) for (const k of [...C.tiles.keys()]) drop(k);
      return;
    }
    const c = map.getCenter(),
      n = 2 ** src.max,
      cx = (((((c.lng + 180) / 360) % 1) + 1) % 1) * n,
      s = Math.sin((clamp(c.lat, -85, 85) * Math.PI) / 180),
      cy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n,
      S = (CIRC * Math.cos((c.lat * Math.PI) / 180)) / n,
      b = (map.getBearing() * Math.PI) / 180,
      r = reach(),
      ahead = r * 0.35 * Math.min(1, map.getPitch() / 60),
      fx = cx + (Math.sin(b) * ahead) / S,
      fy = cy - (Math.cos(b) * ahead) / S,
      list = [];
    for (let y = Math.floor(fy - r / S); y <= fy + r / S; y++)
      for (let x = Math.floor(fx - r / S); x <= fx + r / S; x++) {
        if (y < 0 || y >= n) continue;
        const dx = Math.max(0, Math.abs(x + 0.5 - cx) - 0.5),
          dy = Math.max(0, Math.abs(y + 0.5 - cy) - 0.5),
          d = Math.hypot(dx, dy) * S;
        if (d < r)
          list.push({
            key: `${src.max}/${((x % n) + n) % n}/${y}`,
            id: { z: src.max, x: ((x % n) + n) % n, y },
            d: Math.hypot(x + 0.5 - fx, y + 0.5 - fy),
          });
      }
    list.sort((p, o) => p.d - o.d);
    wanted = list.slice(0, maxTiles).map((t) => t.key);
    for (const t of list.slice(0, maxTiles))
      if (!C.tiles.has(t.key) && !q.has(t.key) && !(failed.get(t.key) > performance.now())) {
        const w = workers[seq % workers.length],
          n = ++seq;
        q.set(t.key, { w, n });
        w.postMessage({
          key: t.key,
          n,
          id: t.id,
          url: src.url.replace('{z}', t.id.z).replace('{x}', t.id.x).replace('{y}', t.id.y),
          sat: PHOTO.satellite.tiles[0].replace('{z}', t.id.z).replace('{x}', t.id.x).replace('{y}', t.id.y),
          opt: { maxTrees: phone ? 2600 : 7500 },
        });
      }
    for (const k of [...q.keys()]) if (!wanted.includes(k)) cancel(k);
    const spare = [...C.tiles.keys()].filter((k) => !wanted.includes(k));
    while (C.tiles.size > maxTiles + 1 && spare.length) drop(spare.shift());
    grow();
    onState(C);
  }
  function cancel(k) {
    const j = q.get(k);
    if (j) j.w.postMessage({ cancel: j.n });
    q.delete(k);
  }
  /** the streets rise once the nearest tile is in; it needs a few buildings to be a town, otherwise the 3D terrain stays */
  function grow() {
    const near = wanted.map((k) => C.tiles.get(k)).filter(Boolean);
    C.buildings = near.reduce((a, t) => a + t.stats.buildings, 0);
    const want = map.getZoom() >= Z0 && near.length && (C.buildings >= 12 || C.drive) ? 1 : 0;
    if (want !== C.growTo) {
      C.growTo = want;
      map.triggerRepaint();
      onState(C);
    }
  }

  function got({ key, n: job, city, error, relief: high }) {
    if (high !== undefined) {
      const ok = C.asked.get(job);
      C.asked.delete(job);
      if (ok) ok(high);
      return;
    }
    if (!q.has(key) || q.get(key).n !== job) return; // cancelled, or asked for again since
    q.delete(key);
    if (error) {
      if (error !== 'cancelled') {
        C.error = error;
        failed.set(key, performance.now() + 20000); // leave a failing tile alone for a while
        console.warn(`[world] tile ${key}:`, error);
      }
      return;
    }
    const A = (a, n, norm) => new T.BufferAttribute(a, n, !!norm),
      S = city.size,
      g = new T.Group(),
      nC = Math.sqrt(city.chunks.length),
      own = [];
    const mk = (attrs, idx, sphere) => {
      const o = new T.BufferGeometry();
      for (const k in attrs) o.setAttribute(k, attrs[k]);
      if (idx) o.setIndex(new T.BufferAttribute(idx, 1));
      o.boundingSphere = sphere;
      own.push(o);
      return o;
    };
    const whole = () => new T.Sphere(new T.Vector3(0, 0, 0), S * 0.72),
      add = (geo, mat, order) => {
        const m = new T.Mesh(geo, mat);
        m.renderOrder = order;
        m.matrixAutoUpdate = false;
        m.receiveShadow = true;
        g.add(m);
        return m;
      };
    const h = S / 2,
      e = h + (city.gmap ? G.HEM : 0);
    add(
      mk(
        { position: A(new Float32Array([-e, 0, -e, e, 0, -e, e, 0, e, -e, 0, e]), 3) },
        new Uint16Array([0, 2, 1, 0, 3, 2]),
        whole(),
      ),
      city.gmap ? landFor(city, own) : mats.base,
      -20,
    );
    mats.base.side = T.DoubleSide;
    mats.base.uniforms.uTile.value.set(S, S);
    city.flat = g.children[0];
    city.clip = add(C.rings, city.flat.material, -20);
    city.clip.frustumCulled = false;
    city.clip.visible = false;
    if (city.land) city.land.depthFunc = hilly ? T.LessEqualDepth : T.AlwaysDepth;
    if (city.ground.i.length) {
      const at = { position: A(city.ground.p, 3), aM: A(city.ground.m, 4), aR: A(city.ground.r, 3) },
        sp = city.ground.split;
      if (sp) add(mk(at, city.ground.i.subarray(0, sp), whole()), mats.ground, -19);
      if (sp < city.ground.i.length) add(mk(at, city.ground.i.subarray(sp), whole()), mats.ground, -17);
    }
    if (city.water.i.length)
      add(mk({ position: A(city.water.p, 3) }, city.water.i, whole()), mats.water, -18);
    if (city.ao.i.length)
      add(
        mk({ position: A(city.ao.p, 3), aA: A(city.ao.a, 1, true) }, city.ao.i, whole()),
        mats.contact,
        -16,
      );
    city.chunks.forEach((c, i) => {
      const cx = (((i % nC) + 0.5) / nC) * S - h,
        cz = ((Math.floor(i / nC) + 0.5) / nC) * S - h,
        r = (S / nC) * 0.95;
      if (c.i.length) {
        const m = add(
          mk(
            {
              position: A(c.p, 3),
              normal: A(c.n, 4, true),
              aUv: A(c.u, 2),
              aM: A(c.m, 4),
              aT: A(c.t, 4, true),
              aAnchor: A(c.a, 2, true),
            },
            c.i,
            new T.Sphere(new T.Vector3(cx, c.top / 2, cz), Math.hypot(r, c.top / 2)),
          ),
          mats.wall,
          0,
        );
        m.castShadow = true;
        m.customDepthMaterial = mats.wallDepth;
        m.userData = { cx, cz, cy: c.top / 2, r: Math.hypot(r, c.top / 2) };
      }
      const t = city.trees[i];
      if (t.length) {
        const o = new T.InstancedBufferGeometry();
        o.index = C.quad.index;
        o.setAttribute('position', C.quad.attributes.position);
        o.setAttribute('aI', new T.InstancedBufferAttribute(t, 4));
        o.instanceCount = t.length / 4;
        o.boundingSphere = new T.Sphere(new T.Vector3(cx, 8, cz), r + 12);
        own.push(o);
        const m = add(o, mats.tree, 1);
        m.castShadow = true;
        m.customDepthMaterial = mats.treeDepth;
        m.frustumCulled = true;
        m.userData = { cx, cz, cy: 8, r: r + 12 };
      }
    });
    const n = 2 ** city.id.z;
    Object.assign(city, {
      group: g,
      mx: (city.id.x + 0.5) / n,
      my: (city.id.y + 0.5) / n,
      own,
      trunks: city.trees,
    });
    C.hillsFor = null;
    city.chunks = city.trees = city.ground = city.water = city.ao = city.gmap = null;
    scene.add(g);
    C.tiles.set(key, city);
    C.error = '';
    dirtyShadow();
    grow();
    map.triggerRepaint();
    onState(C);
  }
  /** the ground of one tile: the satellite picture sorted into kinds by groundmap.js */
  function landFor(city, own) {
    const { n, m, col, kind, pal } = city.gmap,
      mat = C.landMat(),
      tex = (t, mip) => {
        t.minFilter = mip ? T.LinearMipmapLinearFilter : T.LinearFilter;
        t.magFilter = T.LinearFilter;
        t.generateMipmaps = mip;
        t.needsUpdate = true;
        own.push(t);
        return t;
      },
      u = mat.uniforms;
    u.tCol.value = tex(new T.DataTexture(col, n, n), true);
    u.tKind.value = tex(new T.DataTexture(kind, n, n), true);
    u.tPal.value = tex(new T.DataArrayTexture(pal, m, m, 4), false);
    u.uTile.value.set(city.size, Math.max(1, Math.round(city.size / 252)) * 252);
    u.uTexel.value = 1 / n;
    city.land = mat;
    return mat;
  }
  function drop(k) {
    const t = C.tiles.get(k);
    if (!t) return;
    scene.remove(t.group);
    for (const o of t.own) if (o !== C.rings) o.dispose();
    if (t.land) C.shelf.push(t.land);
    C.tiles.delete(k);
    dirtyShadow();
  }

  /* ---------------- drawing ---------------- */
  let shadow = null;
  const dirtyShadow = () => {
    shadow = null;
  };
  function attach() {
    if (C.state !== 'ready' || !C.on) return;
    try {
      if (map.getLayer(CITY_LAYER)) return;
    } catch (e) {
      return;
    }
    try {
      const before = (map.getStyle().layers.find((l) => l.type === 'symbol') || {}).id;
      map.addLayer({ id: CITY_LAYER, type: 'custom', renderingMode: '3d', render }, before);
    } catch (e) {
      /* the style is still loading: attach() runs again on style.load */
    }
  }
  function render(gl, args) {
    const now = performance.now(),
      dt = C.last ? Math.min(0.1, (now - C.last) / 1000) : 0.016;
    C.last = now;
    if (C.grow !== C.growTo) {
      const st = reducedMotion() ? 1 : dt / 1.1;
      C.grow = C.growTo > C.grow ? Math.min(1, C.grow + st) : Math.max(0, C.grow - st * 1.6);
      dirtyShadow();
      map.triggerRepaint();
      onState(C);
    }
    const k = LOOK[C.look],
      c = map.getCenter();
    const mc = maplibregl.MercatorCoordinate.fromLngLat(c, 0);
    if (
      !origin ||
      Math.hypot(origin.x - mc.x, origin.y - mc.y) * CIRC * Math.cos((c.lat * Math.PI) / 180) > 2500
    ) {
      origin = { x: mc.x, y: mc.y };
      dirtyShadow();
    }
    const s = 1 / (CIRC * Math.cos((c.lat * Math.PI) / 180)); // mercator units per metre here
    const tr = map.transform,
      pd = args.defaultProjectionData,
      main = tr.isGlobeRendering && pd.fallbackMatrix ? pd.fallbackMatrix : pd.mainMatrix;
    const P = new T.Matrix4()
      .fromArray(main)
      .multiply(new T.Matrix4().makeTranslation(origin.x, origin.y, 0))
      .multiply(new T.Matrix4().set(s, 0, 0, 0, 0, 0, s, 0, 0, s, 0, 0, 0, 0, 0, 1));
    const D = C.drive && C.drive.cam;
    let eye;
    if (D) {
      // driving: a camera of its own, exact to the millimetre; the map's camera only follows it for the sky and the distance
      eye = [(D.mx - origin.x) / s, D.y, (D.my - origin.y) / s];
      const cv = map.getCanvas(),
        t = Math.tan(D.fov / 2),
        a = cv.width / cv.height,
        n = D.near,
        f = D.far,
        [X, Y, Zb] = D.axes;
      P.set(
        1 / (t * a),
        0,
        0,
        0,
        0,
        1 / t,
        0,
        0,
        0,
        0,
        -(f + n) / (f - n),
        (-2 * f * n) / (f - n),
        0,
        0,
        -1,
        0,
      )
        .multiply(new T.Matrix4().set(...X, 0, ...Y, 0, ...Zb, 0, 0, 0, 0, 1))
        .multiply(new T.Matrix4().makeTranslation(-eye[0], -eye[1], -eye[2]));
    } else eye = eyeOf(P.elements);
    cam.matrixWorld.makeTranslation(...eye);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.projectionMatrix.copy(P).multiply(cam.matrixWorld);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    U.uEye.value.fromArray(eye);
    U.uHazeK.value = Math.min(
      k.hazeK,
      0.22 / Math.max(1, Math.hypot(eye[0] - (mc.x - origin.x) / s, eye[1], eye[2] - (mc.y - origin.y) / s)),
    );
    /* at most 5 % at the middle of the view: the satellite picture has no haze of ours to match */ U.uT.value =
      (now / 1000) % 1000;
    if (D) U.uHazeK.value = k.hazeK * 1.25;
    {
      const h = C.hills,
        w = C.drive && h ? C.drive.relief : 0;
      U.uHgt.value.set(h ? (h.mx0 - origin.x) / s : 0, h ? (h.my0 - origin.y) / s : 0, h ? s / h.cm : 1, w);
      depthFor(w > 0);
      if (D) U.uClip.value.set((D.cx - origin.x) / s, (D.cy - origin.y) / s);
    }
    C.view = {
      origin,
      s,
      P,
      eye,
      cam,
      U,
      sun,
      cx: (mc.x - origin.x) / s,
      cz: (mc.y - origin.y) / s,
      exposure: k.exposure,
      night: k.night,
      streets: C.grow > 0 && C.tiles.size > 0,
    }; // life.js draws with the same camera, light and shadows
    if (!C.view.streets) return;
    const r = sharedRenderer(T, map, gl);
    if (C.envFor !== C.look) {
      const pm = new T.PMREMGenerator(r),
        old = scene.environment;
      r.resetState();
      scene.environment = pm.fromEquirectangular(C.sky[C.look]).texture;
      pm.dispose();
      if (old) old.dispose();
      C.envFor = C.look;
    }
    const e = C.grow;
    U.uGrow.value = 1 - (1 - e) ** 3;
    U.uFade.value = smooth(0, 0.5, e) * smooth(Z0 - 0.4, Z0 + 0.1, map.getZoom());
    for (const t of C.tiles.values()) {
      const x = ((t.mx - origin.x + 1.5) % 1) - 0.5;
      t.group.position.set(x / s, 0, (t.my - origin.y) / s);
      t.group.updateMatrixWorld(true);
    }
    if (C.hillsFor !== hilly + ':' + C.tiles.size) {
      C.hillsFor = hilly + ':' + C.tiles.size;
      for (const t of C.tiles.values()) {
        t.flat.visible = !hilly;
        t.clip.visible = hilly;
        for (const m of t.group.children) {
          const u = m.userData;
          if (u.r) {
            const y = hilly ? C.heightAt(t.group.position.x + u.cx, t.group.position.z + u.cz) : 0;
            m.geometry.boundingSphere.center.y = u.cy + y;
            m.geometry.boundingSphere.radius = u.r * (hilly ? 1.25 : 1);
          } else if (m !== t.clip) m.frustumCulled = !hilly;
        }
      }
    }
    // one shadow map around the view, moved in whole texels so edges do not crawl
    const R = D ? C.drive.shadow : clamp(reach() * 0.62, 160, phone ? 900 : 1300),
      px = (2 * R) / sun.shadow.mapSize.x,
      b = (map.getBearing() * Math.PI) / 180,
      ah = R * (D ? 0.55 : 0.45 * Math.min(1, map.getPitch() / 60)),
      tx = (mc.x - origin.x) / s + Math.sin(b) * ah,
      tz = (mc.y - origin.y) / s - Math.cos(b) * ah;
    if (
      !shadow ||
      Math.hypot(tx - shadow.x, tz - shadow.z) > R * (D ? 0.05 : 0.12) ||
      Math.abs(R / shadow.R - 1) > 0.18
    ) {
      const sc = sun.shadow.camera,
        X = Math.round(tx / px) * px,
        Z = Math.round(tz / px) * px;
      sun.target.position.set(X, hilly ? C.heightAt(X, Z) : 0, Z);
      sun.position.copy(U.uSun.value).multiplyScalar(2200).add(sun.target.position);
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      Object.assign(sc, { left: -R, right: R, top: R, bottom: -R, near: 400, far: 4200 });
      sc.updateProjectionMatrix();
      sun.shadow.normalBias = px * 1.1;
      sun.shadow.needsUpdate = true;
      shadow = { x: tx, z: tz, R };
    }
    r.shadowMap.enabled = true;
    r.shadowMap.type = T.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = true;
    takeOver(r, gl, { tone: T.ACESFilmicToneMapping, exposure: k.exposure });
    if (hilly) r.clearDepth();
    r.render(scene, cam);
    C.frames++;
    C.info = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    r.resetState();
  }

  /** ground height at a place in the scene, as drawn (0 on the level map) */
  C.heightAt = (x, z) => {
    const h = C.hills,
      u = U.uHgt.value;
    if (!h || !(u.w > 0)) return 0;
    const n = h.n,
      qx = clamp((x - u.x) * u.z, 0, n - 1.001),
      qz = clamp((z - u.y) * u.z, 0, n - 1.001),
      i = Math.floor(qx),
      j = Math.floor(qz),
      f = qx - i,
      g = qz - j,
      a = h.data,
      o = j * n + i;
    return (
      ((a[o] * (1 - f) + a[o + 1] * f) * (1 - g) + (a[o + n] * (1 - f) + a[o + n + 1] * f) * g - h.h0) * u.w
    );
  };
  let ut = 0;
  const soon = () => {
    if (!ut)
      ut = setTimeout(() => {
        ut = 0;
        update();
      }, 120);
  };
  map.on('move', soon);
  map.on('idle', update);
  map.on('sourcedata', (e) => {
    if (e.sourceId === 'openmaptiles' && e.sourceDataType === 'metadata') update();
  });
  return {
    load,
    attach,
    update,
    setLook,
    C,
    LOOK,
    U: () => U,
    env: () => scene && scene.environment,
    setOn(v) {
      C.on = v;
      if (!v) {
        C.growTo = C.grow = 0;
        try {
          if (map.getLayer(CITY_LAYER)) map.removeLayer(CITY_LAYER);
        } catch (e) {
          /* mid-swap */
        }
      } else if (C.state === 'ready') {
        attach();
        update();
      }
    },
    get busy() {
      return q.size > 0 || C.grow !== C.growTo;
    },
  };
}
