/* Photoreal streets, anywhere on Earth: OpenStreetMap tiles become textured buildings, roads, water and trees,
   lit by one sun with real shadows. A MapLibre custom 3D layer drawn with three.js.
   Geometry comes from worker.js (citygen.js), looks from Blender (assets/photo/kit, made by tools/blender). */
import {
  addLayer3d,
  eyeOf,
  flatMatrix,
  loadThree,
  onContextLost,
  removeLayer,
  sharedRenderer,
  takeOver,
} from '../gl.js';
import {
  clamp,
  loadOnce,
  mercPerM,
  mercX,
  mercY,
  metresPerPx,
  RAD,
  reducedMotion,
  smooth,
  wrap180,
} from '../util.js';
import { createMotes } from './motes.js';
import { radiusFor, soften } from './softshadow.js';
import { LAYERS, tileSize } from './citygen.js';
import * as G from './shaders.js';
import { createMonuments } from './monuments.js';
import { createFacades } from './facades.js';
import { createRail } from './rail.js';
import { cloudLight, loadClouds, overcast } from './clouds.js';
import { PHOTO } from './photostyle.js';
import { reliefNoise } from './groundmap.js';
import { css, lightFor, SKY_H, SKY_W, skyPicture } from '../sun/sky.js';
import { buildGrid, CELL, hit } from '../sun/rays.js';
import { createTracer, LAYER } from '../sun/tracer.js';

export const CITY_LAYER = 'photo-city';
const Z0 = 13.7, // streets begin here
  REST = 20e3; // ms before a tile that failed is asked for again
const LOOK = {
  // sun: direction (compass azimuth, elevation), linear colour x strength; sky: light from above; haze: what distance fades to
  day: {
    az: 228,
    el: 41,
    sun: [5.1, 4.45, 3.55],
    sky: [0.7, 0.78, 0.9],
    env: 0.74,
    haze: [0.5, 0.6, 0.72],
    hazeK: 0.00015,
    night: 0,
    exposure: 0.88,
    amb: 0.47,
    dim: 1,
    warm: [1, 1, 1],
    cool: [1, 1, 1],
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
    dim: 0.25,
    warm: [1, 1, 1],
    cool: [1, 1, 1],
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
    light: LOOK.day, // what lights the streets now: one of the two above, or the real sky (setSun)
    rays: true, // trace rays, where the graphics chip can
    mirror: true, // do puddles and water show the town?
    trains: true, // do trains run? (simulated)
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
    tracer = null,
    pmrem = null,
    heaven = null, // the sky as it is drawn above the horizon, when it follows the real sun
    skyT = null,
    seq = 0,
    wanted = [];
  const q = (C.pending = new Map()),
    failed = new Map(); // tile → when to try it again
  let restT = 0;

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
    const n = LAYERS,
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
  /** the ground up close: asphalt, pavement, wear (tools/street/surfaces.py) → colours + roughness, and slopes */
  async function street() {
    const V = new URL(import.meta.url).search,
      n = phone ? 512 : 1024,
      m = n / 2,
      cv = document.createElement('canvas'),
      cx = cv.getContext('2d', { willReadFrequently: true }),
      px = async (name, w, tall) => {
        const im = await image(`${base}/street/${n}/${name}.webp${V}`);
        cv.width = w;
        cv.height = w * tall;
        cx.drawImage(im, 0, 0, w, w * tall);
        im.close && im.close();
        return cx.getImageData(0, 0, w, w * tall).data;
      },
      A = new Uint8Array(n * n * 4 * 3),
      B = new Uint8Array(m * m * 4 * 3);
    for (let k = 0; k < 3; k++) {
      // the third holds three masks under each other
      const a = await px(`a_${k}`, n, k === 2 ? 3 : 1);
      for (let i = 0; i < n * n; i++)
        for (let c = 0; c < 3; c++)
          A[(k * n * n + i) * 4 + c] = k === 2 ? a[(c * n * n + i) * 4] : a[i * 4 + c];
      const r = await px(`b_${k}`, n, 3);
      for (let i = 0; i < n * n; i++) A[(k * n * n + i) * 4 + 3] = r[(2 * n * n + i) * 4];
      for (let y = 0; y < m; y++)
        for (let x = 0; x < m; x++)
          for (let c = 0; c < 2; c++) {
            const o = ((c * n + 2 * y) * n + 2 * x) * 4;
            B[((k * m + y) * m + x) * 4 + c] = (r[o] + r[o + 4] + r[o + 4 * n] + r[o + 4 * n + 4]) / 4;
          }
    }
    return [A, B].map((d, i) => {
      const t = new T.DataArrayTexture(d, i ? m : n, i ? m : n, 3);
      t.format = T.RGBAFormat;
      t.type = T.UnsignedByteType;
      t.wrapS = t.wrapT = T.RepeatWrapping;
      t.minFilter = T.LinearMipmapLinearFilter;
      t.magFilter = T.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = phone ? 4 : 16;
      t.needsUpdate = true;
      return t;
    });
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

  const load = loadOnce(
    async () => {
      C.state = 'loading';
      onState(C);
      T = await loadThree();
      soften(T);
      const { RGBELoader } = await import('three/addons/loaders/RGBELoader.js'),
        hdr = (n) => new RGBELoader().loadAsync(`${base}/sky/${n}.hdr`);
      const mean = Array.from({ length: LAYERS }, () => new T.Vector3(0.5, 0.5, 0.5)),
        [tA, tB, tTA, tTN, day, night, ways, clouds] = await Promise.all([
          layers('a', phone ? 512 : 1024, mean),
          layers('b', phone ? 256 : 512),
          sprite('trees_a'),
          sprite('trees_n'),
          hdr('day'),
          hdr('night'),
          street(),
          // a sky without clouds will do where they cannot be had
          loadClouds({ T, image, base, phone }).catch(
            (e) => (console.warn('[world] clouds:', e.message || e), null),
          ),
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
      C.clouds = clouds;
      U = {
        tA: { value: tA },
        tB: { value: tB },
        tTA: { value: tTA },
        tTN: { value: tTN },
        tSky: { value: day },
        uGrow: { value: 0 },
        uWhole: { value: 0 }, // 1 = walls do not make way for the parts of the close-up view (reflect)
        uNight: { value: 0 },
        uHaze: { value: new T.Color() },
        uHazeK: { value: 0 },
        uSun: { value: new T.Vector3() },
        uSunC: { value: new T.Vector3() },
        uSky: { value: new T.Vector3() },
        uEye: { value: new T.Vector3() },
        uFade: { value: 0 },
        uAmb: { value: 0.4 },
        uDim: { value: 1 },
        uWarm: { value: new T.Vector3(1, 1, 1) },
        uCool: { value: new T.Vector3(1, 1, 1) },
        uSunAt: { value: new T.Vector3(0, 1, 0) },
        uMoonAt: { value: new T.Vector4(0, -1, 0, 0) },
        uT: { value: 0 },
        tStreet: { value: ways[0] },
        tStreetN: { value: ways[1] },
        uWet: { value: 0.3 }, // how much water the last rain left: 0 = dry, 1 = puddles everywhere
        uExp: { value: 1 },
        tMirror: { value: null },
        uMirror: { value: new T.Vector4(0, 1, 1, 0) }, // is there a mirror picture, 1 ÷ the size of the screen, height of its plane
        tCloud: { value: clouds && clouds.t },
        uCloud: { value: new T.Vector4() },
        uCloudSun: { value: new T.Vector3() },
        uCloudSky: { value: new T.Vector3() },
        uLod: { value: 0 },
        uMean: { value: mean },
        tNoise: { value: relief() },
        tHgt: { value: flatland() },
        uHgt: { value: new T.Vector4(0, 0, 1, 0) },
        uHgt0: { value: 0 },
        uClip: { value: new T.Vector2() },
        uHeadP: { value: new T.Vector4(0, 0, 0, 0) },
        uHeadD: { value: new T.Vector3(0, 0, 1) },
      }; // hills and headlights: only while driving
      tracer = createTracer({ T, U, phone });
      C.rt = tracer.R;
      Object.assign(U, tracer.S);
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
            // the map's terrain writes the ground about a metre too high; set it right for wheels, feet and shadows
            depthFunc: T.AlwaysDepth,
            blending: T.CustomBlending,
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
          // leave the page's own transparency alone, or its background shines through leaf edges as a pale outline
          blending: T.CustomBlending,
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
      C.mats = mats;
      C.motes = createMotes({ T, lit, over, phone });
      scene.add(C.motes.group);
      if (!phone) mats.wall.defines.GLASS_RAYS = 1; // panes show the building across the street
      heaven = new T.Mesh(
        new T.PlaneGeometry(2, 2),
        new T.ShaderMaterial({
          vertexShader: G.heaven.vertex,
          fragmentShader: G.heaven.fragment,
          uniforms: { ...U, uBack: { value: cam.projectionMatrixInverse } },
          depthWrite: false,
          side: T.DoubleSide,
          ...over,
        }),
      );
      heaven.frustumCulled = false;
      heaven.renderOrder = -30;
      heaven.visible = false;
      scene.add(heaven);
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
      C.close = createFacades({
        T,
        U,
        base,
        phone,
        ready: () => map.triggerRepaint(),
        moved: () => dirtyShadow(),
      });
      C.rail = createRail({
        T,
        U,
        base,
        phone,
        shadow: () => (shadow = null),
        paint: () => map.triggerRepaint(),
      });
      C.rail.R.trains = C.trains;
      C.quad = new T.PlaneGeometry(1, 1);
      C.rings = rings();
      for (let i = 0; i < (phone ? 1 : 2); i++) {
        workers.push(null);
      }
      C.state = 'ready';
      shine();
      attach();
      update();
      onState(C);
    },
    (why) => {
      C.state = 'failed';
      C.error = why;
      console.warn('[world] photoreal streets unavailable:', why);
      onState(C);
    },
  );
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
      const n = ++seq,
        w = worker(workers.length - 1);
      C.asked.set(n, { w, ok });
      w.postMessage({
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
    if (C.close) C.close.stir();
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
    C.close.stir();
  }
  const sprite = (n) => picture(`${base}/kit/${phone ? 512 : 1024}/${n}.webp`);

  let theme = 'day', // what light and dark mode ask for
    real = null; // { sun, moon }: where they stand, when the streets follow them (src/sun)
  function setLook(l) {
    theme = l;
    if (!real) {
      C.look = l;
      C.light = LOOK[l];
    }
    shine();
  }
  /** follow the real sun and moon, given as { az, el } (moon: lit too); null: light and dark mode decide again */
  function setSun(s) {
    real = s;
    if (!s) return setLook(theme);
    C.light = lightFor(s.sun, s.moon, LOOK.day, LOOK.night);
    C.look = C.light.night > 0.5 ? 'night' : 'day';
    shine();
  }
  const toward = (az, el, v) => {
    const a = az * RAD,
      e = el * RAD;
    return v.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
  };
  function shine() {
    if (!U) return;
    const k = C.light;
    const was = U.uSun.value.clone();
    toward(k.az, k.el, U.uSun.value);
    if (was.angleTo(U.uSun.value) > 0.03) tracer.stir(true); // the old shadows would shine through
    U.uSunC.value.fromArray(k.sun).multiplyScalar(1 / Math.PI);
    U.uSky.value.fromArray(k.sky).multiplyScalar(0.62);
    U.uHaze.value.setRGB(...k.haze);
    U.uHazeK.value = k.hazeK;
    U.uNight.value = k.night;
    U.uAmb.value = k.amb;
    U.uDim.value = k.dim;
    U.uWarm.value.fromArray(k.warm);
    U.uCool.value.fromArray(k.cool);
    sun.color.setRGB(...k.sun);
    sun.intensity = 1;
    let pic = C.sky[C.look];
    if (real) {
      const data = skyPicture(k, real.sun.az);
      if (C.clouds) {
        const mean = [0, 0, 0];
        for (let i = (SKY_W * SKY_H) / 2; i < SKY_W * SKY_H; i += 3)
          for (let c = 0; c < 3; c++) mean[c] += data[i * 4 + c] / ((SKY_W * SKY_H) / 6);
        const q = cloudLight(k, mean);
        overcast(data, SKY_W, SKY_H, C.clouds.small, q, k.az);
        U.uCloud.value.set(k.az / 360, q.plane, 1, 0);
        U.uCloudSun.value.fromArray(q.sun);
        U.uCloudSky.value.fromArray(q.sky);
      }
      const half = (skyT && skyT.image.data) || new Uint16Array(data.length);
      for (let i = 0; i < data.length; i++) half[i] = T.DataUtils.toHalfFloat(data[i]);
      if (!skyT) {
        skyT = new T.DataTexture(half, SKY_W, SKY_H, T.RGBAFormat, T.HalfFloatType);
        skyT.minFilter = skyT.magFilter = T.LinearFilter;
        skyT.wrapS = T.RepeatWrapping;
      }
      skyT.needsUpdate = true;
      pic = skyT;
      toward(real.sun.az, real.sun.el, U.uSunAt.value);
      const m = toward(real.moon.az, real.moon.el, new T.Vector3());
      U.uMoonAt.value.set(m.x, m.y, m.z, real.moon.lit);
    }
    heaven.visible = !!real;
    pic.mapping = T.EquirectangularReflectionMapping;
    U.tSky.value = pic;
    mats.wall.envMapIntensity = C.envK = k.env;
    C.envFor = null;
    dirtyShadow();
    map.triggerRepaint();
  }

  /* ---------------- which tiles, and building them ---------------- */
  const vsource = () => {
    try {
      const s = map.getSource('openmaptiles');
      return s && s.tiles && s.tiles[0] ? { url: s.tiles[0], max: Math.min(14, s.maxzoom || 14) } : null;
    } catch {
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
      cx = mercX(wrap180(c.lng)) * n,
      cy = mercY(c.lat) * n,
      S = 1 / (mercPerM(c.lat) * n), // metres per tile
      b = map.getBearing() * RAD,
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
    // where a railway runs, its numbers come first: flat tracks, trees and houses in its way are left out while a tile is built
    const first = C.rail.near(c.lng, c.lat) && !C.rail.R.D && C.rail.R.state !== 'failed';
    if (first) C.rail.load().then(update);
    for (const t of first ? [] : list.slice(0, maxTiles))
      if (!C.tiles.has(t.key) && !q.has(t.key) && !(failed.get(t.key) > performance.now())) {
        const w = worker(seq % workers.length),
          n = ++seq;
        q.set(t.key, { w, n });
        w.postMessage({
          key: t.key,
          n,
          id: t.id,
          url: src.url.replace('{z}', t.id.z).replace('{x}', t.id.x).replace('{y}', t.id.y),
          sat: PHOTO.satellite.tiles[0].replace('{z}', t.id.z).replace('{x}', t.id.x).replace('{y}', t.id.y),
          opt: {
            maxTrees: phone ? 2600 : 7500,
            plain: [...plain],
            rail: C.rail.forTile(t.id, tileSize(t.id)),
          },
        });
      }
    for (const k of [...q.keys()]) if (!wanted.includes(k)) cancel(k);
    const spare = [...C.tiles.keys()].filter((k) => !wanted.includes(k));
    while (C.tiles.size > maxTiles + 1 && spare.length) drop(spare.shift());
    grow();
    onState(C);
  }
  /** a background thread; it starts when there is work for it */
  function worker(i) {
    if (workers[i]) return workers[i];
    const u = new URL('./worker.js', import.meta.url);
    u.search = new URL(import.meta.url).search; // the same ?v= as this file
    const w = (workers[i] = new Worker(u, { type: 'module' }));
    w.onmessage = ({ data }) => (data.broken ? broke(i, w, data.broken) : got(data));
    w.onerror = (e) => broke(i, w, e.message || 'it could not be loaded');
    return w;
  }
  /** a thread stopped working, mostly because the connection went while its code was on the way. Its tiles are asked for again
      later, and the next one finds a new thread */
  function broke(i, w, why) {
    if (workers[i] !== w) return;
    C.error = why;
    console.warn('[world] photoreal streets worker:', why);
    w.terminate();
    workers[i] = null;
    for (const [n, asked] of [...C.asked])
      if (asked.w === w) {
        C.asked.delete(n);
        asked.ok(null);
      }
    for (const [k, job] of [...q])
      if (job.w === w) {
        q.delete(k);
        restLater(k);
      }
    onState(C);
  }
  /** leave a failing tile alone for a while, then try again, also when nobody moves the map */
  function restLater(k) {
    failed.set(k, performance.now() + REST);
    clearTimeout(restT);
    restT = setTimeout(update, REST + 100);
  }
  /** the connection is back: no need to wait */
  function retry() {
    failed.clear();
    update();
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
      const asked = C.asked.get(job);
      C.asked.delete(job);
      if (asked) asked.ok(high);
      return;
    }
    if (!q.has(key) || q.get(key).n !== job) return; // cancelled, or asked for again since
    q.delete(key);
    if (error) {
      if (error !== 'cancelled') {
        C.error = error;
        restLater(key);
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
    city.pools = poolsOf(city.water.p, city.water.i);
    if (city.ao.i.length)
      add(
        mk({ position: A(city.ao.p, 3), aA: A(city.ao.a, 1, true) }, city.ao.i, whole()),
        mats.contact,
        -16,
      );
    city.wallT = [];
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
        city.wallT[i] = m.geometry.attributes.aT; // tells how much of a wall has made way for parts (facades.js)
        m.castShadow = true;
        m.customDepthMaterial = mats.wallDepth;
        m.layers.enable(LAYER);
        m.castShadow = !C.tracing;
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
    raise(city, g);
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
    failed.delete(key);
    C.error = '';
    dirtyShadow();
    grow();
    map.triggerRepaint();
    onState(C);
  }
  /* ---------------- landmarks ---------------- */
  const plain = new Set(); // models that could not be fetched: the map's plain building stands there instead
  let monuments = null;
  function raise(city, group) {
    if (!city.marks || !city.marks.length) return;
    monuments ||= createMonuments({
      T,
      U,
      base,
      ready(id) {
        for (const t of C.tiles.values())
          if (t.marks.some((m) => m.id === id)) raise({ marks: t.marks.filter((m) => m.id === id) }, t.group);
        C.hillsFor = null;
        dirtyShadow();
        map.triggerRepaint();
      },
      failed(id, why) {
        console.warn(`[world] landmark ${id}:`, why);
        plain.add(id);
        for (const [k, t] of [...C.tiles]) if (t.marks.some((m) => m.id === id)) drop(k);
        update();
      },
    });
    for (const m of monuments.meshesFor(city.marks)) group.add(m);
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
  onContextLost(map, () => {
    C.envFor = null; // the sky's reflections and the shadows were drawn on the chip that is gone
    pmrem = null;
    if (tracer) tracer.lost();
    dirtyShadow();
  });
  const dirtyShadow = () => {
    shadow = null;
    if (tracer) tracer.stir();
  };
  function attach() {
    if (C.state === 'ready' && C.on) addLayer3d(map, { id: CITY_LAYER, render });
  }
  function render(gl, args) {
    const now = performance.now(),
      dt = C.last ? Math.min(0.1, (now - C.last) / 1000) : 0.016;
    C.last = now;
    pace(now);
    if (C.grow !== C.growTo) {
      const st = reducedMotion() ? 1 : dt / 1.1;
      C.grow = C.growTo > C.grow ? Math.min(1, C.grow + st) : Math.max(0, C.grow - st * 1.6);
      dirtyShadow();
      map.triggerRepaint();
      onState(C);
    }
    const k = C.light,
      c = map.getCenter(),
      mc = { x: mercX(c.lng), y: mercY(c.lat) },
      s = mercPerM(c.lat);
    if (!origin || Math.hypot(origin.x - mc.x, origin.y - mc.y) > 2500 * s) {
      origin = mc;
      dirtyShadow();
    }
    const P = new T.Matrix4()
      .fromArray(flatMatrix(map, args.defaultProjectionData))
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
    // at most 5 % at the middle of the view: the satellite picture has no haze of ours to match
    U.uHazeK.value = Math.min(
      k.hazeK,
      0.22 / Math.max(1, Math.hypot(eye[0] - (mc.x - origin.x) / s, eye[1], eye[2] - (mc.y - origin.y) / s)),
    );
    U.uT.value = (now / 1000) % 1000;
    if (D) U.uHazeK.value = k.hazeK * 1.25;
    {
      const h = C.hills,
        w = C.drive && h ? C.drive.relief : 0;
      U.uHgt.value.set(h ? (h.mx0 - origin.x) / s : 0, h ? (h.my0 - origin.y) / s : 0, h ? s / h.cm : 1, w);
      depthFor(w > 0);
      if (D) U.uClip.value.set((C.drive.cx - origin.x) / s, (C.drive.cy - origin.y) / s);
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
    const r = (C.view.r = sharedRenderer(T, map, gl));
    if (C.envFor !== C.light) {
      const old = C.envRt;
      pmrem ||= new T.PMREMGenerator(r);
      r.resetState();
      C.envRt = pmrem.fromEquirectangular(U.tSky.value);
      scene.environment = C.envRt.texture;
      if (old) old.dispose();
      C.envFor = C.light;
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
    C.motes.update({
      eye,
      origin: [origin.x / s, origin.y / s],
      up: eye[1] - (hilly ? C.heightAt(eye[0], eye[2]) : 0),
      night: C.light.night,
      tiles: C.tiles,
      now,
    });
    C.close.env(C.envK);
    if (
      C.close.update({
        eye,
        P: cam.projectionMatrix,
        tall: map.getContainer().clientHeight,
        tiles: C.tiles,
        hilly,
        lift: C.heightAt,
        scene,
      })
    )
      map.triggerRepaint();
    traceOrNot(r, D, (mc.x - origin.x) / s, (mc.y - origin.y) / s);
    if (
      C.rail.update({
        origin,
        s,
        eye,
        scene,
        renderer: r,
        hilly,
        heightAt: C.heightAt,
        sunAt,
        envK: C.envK,
        key: `${C.hills ? C.hills.h0 : 0} ${C.tracing ? gridFor.key + U.uSun.value.x.toFixed(2) : ''}`,
        lng: c.lng,
        lat: c.lat,
      })
    )
      map.triggerRepaint();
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
      sun.shadow.radius = radiusFor(sc.far - sc.near, px);
      sun.shadow.needsUpdate = true;
      shadow = { x: tx, z: tz, R };
    }
    if (!phone && C.rail.moving()) sun.shadow.needsUpdate = true;
    r.shadowMap.enabled = true;
    r.shadowMap.type = T.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = true;
    const more = C.tracing && tracer.step(r, gl, scene, cam, { sun: U.uSun.value, disc: 0.00465 });
    if (more) map.triggerRepaint();
    takeOver(r, gl, { tone: T.ACESFilmicToneMapping, exposure: k.exposure });
    if (C.close.prepare(r, cam, scene)) map.triggerRepaint();
    reflect(r, P, eye, hilly);
    if (hilly) r.clearDepth();
    r.render(scene, cam);
    C.frames++;
    C.info = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    r.resetState();
  }

  /* ---------------- the town upside down, for puddles and water ---------------- */
  let glass = null;
  /** squares of 60 m with water in them, as x, z, x, z … */
  function poolsOf(p, index) {
    const cells = new Map();
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3],
        x = [p[a], p[b], p[c]],
        z = [p[a + 2], p[b + 2], p[c + 2]],
        from = (q) => Math.floor(Math.min(...q) / 60),
        to = (q) => Math.floor(Math.max(...q) / 60);
      if ((to(x) - from(x)) * (to(z) - from(z)) > 400) continue; // the sea: its smaller pieces tell enough
      for (let i = from(x); i <= to(x); i++)
        for (let j = from(z); j <= to(z); j++) cells.set(i * 4096 + j, [i, j]);
    }
    return [...cells.values()].flatMap(([i, j]) => [i * 60 + 30, j * 60 + 30]);
  }
  const spotAt = [0, 0, 0, 0];
  /** is there water in the picture, near enough to see what it mirrors? */
  function waterNear(eye) {
    const e = cam.projectionMatrix.elements,
      w = cam.matrixWorldInverse.elements;
    for (const t of C.tiles.values()) {
      const { x, z } = t.group.position;
      for (let i = 0; i < t.pools.length; i += 2) {
        const X = t.pools[i] + x,
          Z = t.pools[i + 1] + z,
          d = Math.hypot(X - eye[0], Z - eye[2]);
        if (d > 600) continue;
        if (d < 80) return true;
        for (let k = 0; k < 4; k++)
          spotAt[k] = e[k] * (X + w[12]) + e[k + 4] * w[13] + e[k + 8] * (Z + w[14]) + e[k + 12];
        if (spotAt[3] > 0 && Math.abs(spotAt[0]) < spotAt[3] * 1.15) return true;
      }
    }
    return false;
  }
  /** A level mirror shows what an eye as far below it would see. The picture is also flipped from left to right, so that every face keeps
      its winding; the ground's shader flips it back. */
  function reflect(r, P, eye, hilly) {
    const M = U.uMirror.value,
      plane = hilly ? C.heightAt(eye[0], eye[2]) : 0,
      up = eye[1] - plane;
    M.x = 0;
    // puddles only matter close by; a canal or a river also from higher up
    const wet = up < (phone ? 120 : 300) && waterNear(eye);
    if (!C.mirror || up < 0.1 || (!wet && (phone || up > 12))) return;
    const size = r.getDrawingBufferSize(new T.Vector2()),
      w = Math.round(size.x / (phone ? 3 : 2)),
      h = Math.round(size.y / (phone ? 3 : 2));
    if (!glass) {
      glass = {
        to: new T.WebGLRenderTarget(w, h),
        cam: new T.Camera(),
        m: new T.Matrix4(),
        eye: new T.Vector3(),
      };
      glass.cam.matrixAutoUpdate = glass.cam.matrixWorldAutoUpdate = false;
      // three.js then draws into it just as onto the screen, with the same programs: no second set to compile
      glass.to.isXRRenderTarget = true;
      glass.to.texture.colorSpace = T.SRGBColorSpace;
    }
    if (glass.to.width !== w || glass.to.height !== h) glass.to.setSize(w, h);
    const c = glass.cam;
    glass.eye.set(eye[0], 2 * plane - eye[1], eye[2]);
    c.matrixWorld.makeTranslation(...glass.eye.toArray());
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.projectionMatrix
      .makeScale(-1, 1, 1)
      .multiply(P)
      .multiply(glass.m.set(1, 0, 0, 0, 0, -1, 0, 2 * plane, 0, 0, 1, 0, 0, 0, 0, 1))
      .multiply(c.matrixWorld);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    // it has to be cheap: no ground, no parts on the walls, and nothing far away
    const hidden = [],
      hide = (m) => {
        if (m && m.visible) {
          m.visible = false;
          hidden.push(m);
        }
      },
      far = wet ? (phone ? 300 : 700) : 220;
    hide(C.close.F.group);
    hide(C.motes.group);
    for (const t of C.tiles.values())
      for (const m of t.group.children) {
        const { cx, cz, r: round } = m.userData,
          p = t.group.position;
        if (m.renderOrder < 0 || (round && Math.hypot(p.x + cx - eye[0], p.z + cz - eye[2]) > far + round))
          hide(m);
      }
    U.uWhole.value = 1; // the walls are drawn as they are without those parts
    const back = heaven.material.uniforms.uBack,
      rays = U.uRt.value.z,
      glance = U.uRtOn.value;
    back.value = c.projectionMatrixInverse;
    U.uEye.value.copy(glass.eye);
    U.uRt.value.z = U.uRtOn.value = 0; // what the rays found belongs to the dots of the real picture
    U.tMirror.value = null;
    r.setRenderTarget(glass.to);
    r.clear();
    r.render(scene, c);
    r.setRenderTarget(null);
    for (const m of hidden) m.visible = true;
    U.uWhole.value = 0;
    back.value = cam.projectionMatrixInverse;
    U.uEye.value.fromArray(eye);
    U.uRt.value.z = rays;
    U.uRtOn.value = glance;
    U.tMirror.value = glass.to.texture;
    M.set(1, 1 / size.x, 1 / size.y, plane);
    U.uExp.value = C.light.exposure;
  }

  /* ---------------- ray tracing (src/sun/tracer.js) ---------------- */
  let gridFor = null,
    lastFrame = 0,
    slow = 0;
  /** rays are traced on the level map; while driving, over real hills and at full speed, the shadow map does all the work */
  function traceOrNot(r, D, cx, cz) {
    const want = C.rays && !tracer.R.slow && !!real && !D && !hilly && tracer.R.ok;
    if (want !== !!C.tracing) {
      C.tracing = tracer.R.on = want;
      for (const t of C.tiles.values())
        for (const m of t.group.children) if (m.material === mats.wall) m.castShadow = !want;
      tracer.stir(true);
      dirtyShadow();
      if (!want) tracer.step(r, null, null, null, {});
    }
    if (!want) return;
    const half = clamp(reach() * 1.05, 700, phone ? 1300 : 1900),
      n = Math.ceil((2 * half) / CELL / 16) * 16,
      key = [...C.tiles.keys()].sort().join() + origin.x + n;
    if (gridFor && gridFor.key === key && Math.hypot(gridFor.x - cx, gridFor.z - cz) < half * 0.22) return;
    gridFor = { key, x: cx, z: cz };
    const mean = U.uMean.value,
      t0 = performance.now();
    tracer.setGrid(
      (gridFor.grid = buildGrid(
        [...C.tiles.values()].map((t) => ({ x: t.group.position.x, z: t.group.position.z, rays: t.rays })),
        cx,
        cz,
        n,
        (lay, tint) =>
          ['x', 'y', 'z'].map(
            (a, i) => mean[lay][a] ** 2.2 * (Math.floor(tint / 256 ** i) % 256) * (1 / 128),
          ),
      )),
    );
    tracer.R.grid.ms = performance.now() - t0;
  }
  /** does the sun reach this place, past the houses? For what the traced picture does not hold: the railway */
  const sunAt = (x, y, z) => {
    if (!C.tracing || !gridFor || !gridFor.grid) return 1;
    const d = U.uSun.value;
    return d.y > 0 && hit(gridFor.grid, [x, y, z], [d.x, d.y, d.z], 900, true) ? 0 : 1;
  };
  /** too slow for this device? Fewer dots at first, then ordinary shadows. Only frames in a row count */
  function pace(now) {
    const gap = now - lastFrame;
    lastFrame = now;
    if (!C.tracing || tracer.R.fixed || gap > 400) return;
    slow = clamp(slow + (gap > 55 ? 1 : -0.5), 0, 40);
    if (slow < 24) return;
    slow = 0;
    if (tracer.R.scale > 0.2) tracer.R.scale *= 0.72;
    else tracer.R.slow = true;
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
    retry,
    attach,
    update,
    setLook,
    setSun,
    /** ray tracing on or off */
    setRays(v) {
      C.rays = v;
      if (C.rt) C.rt.slow = false; // someone who switches it on again gets another try
      map.triggerRepaint();
    },
    C,
    LOOK,
    css,
    U: () => U,
    env: () => scene && scene.environment,
    tracer: () => tracer,
    setOn(v) {
      C.on = v;
      if (!v) {
        C.growTo = C.grow = 0;
        removeLayer(map, CITY_LAYER);
      } else if (C.state === 'ready') {
        attach();
        update();
      }
    },
    /** trains on or off */
    setTrains(v) {
      C.trains = v;
      if (C.rail) C.rail.R.trains = v;
      map.triggerRepaint();
    },
    get busy() {
      return q.size > 0 || C.grow !== C.growTo;
    },
  };
}
