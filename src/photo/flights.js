/* Airliners over the globe: great-circle routes between big airports, sped up so you can see them move and drawn far
   larger than life. Made-up flights for the look of it, not live air traffic. Close to the ground life.js takes over. */
import { loadThree, sharedRenderer, takeOver, eyeOf } from '../gl.js';
import { clamp, metresPerPx, smooth } from '../util.js';
import { mulberry } from './lifesim.js';
import { loadModels } from './models.js';
import { sunFor } from './globe.js';

export const FLIGHT_LAYER = 'photo-flights';
const TO = [8.9, 9.7]; // zoom range in which they hand over to the street-level airliners
const HUBS = {
  SIN: [1.36, 103.99],
  KUL: [2.75, 101.71],
  CGK: [-6.13, 106.66],
  BKK: [13.69, 100.75],
  SGN: [10.82, 106.65],
  MNL: [14.51, 121.02],
  HKG: [22.31, 113.91],
  TPE: [25.08, 121.23],
  ICN: [37.46, 126.44],
  HND: [35.55, 139.78],
  PVG: [31.14, 121.81],
  PEK: [40.08, 116.58],
  CTU: [30.31, 104.44],
  DEL: [28.57, 77.1],
  BOM: [19.09, 72.87],
  CMB: [7.18, 79.88],
  DXB: [25.25, 55.36],
  DOH: [25.27, 51.61],
  RUH: [24.96, 46.7],
  IST: [41.26, 28.74],
  CAI: [30.12, 31.41],
  ADD: [8.98, 38.8],
  NBO: [-1.32, 36.93],
  JNB: [-26.14, 28.25],
  LOS: [6.58, 3.32],
  CMN: [33.37, -7.59],
  LHR: [51.47, -0.45],
  CDG: [49.01, 2.55],
  FRA: [50.03, 8.57],
  AMS: [52.31, 4.76],
  MAD: [40.47, -3.56],
  FCO: [41.8, 12.25],
  ARN: [59.65, 17.92],
  KEF: [63.98, -22.61],
  JFK: [40.64, -73.78],
  YYZ: [43.68, -79.63],
  ORD: [41.97, -87.91],
  ATL: [33.64, -84.43],
  MIA: [25.79, -80.29],
  DFW: [32.9, -97.04],
  DEN: [39.86, -104.67],
  LAX: [33.94, -118.41],
  SFO: [37.62, -122.38],
  YVR: [49.19, -123.18],
  ANC: [61.17, -149.99],
  HNL: [21.32, -157.92],
  MEX: [19.44, -99.07],
  PTY: [9.07, -79.38],
  BOG: [4.7, -74.15],
  LIM: [-12.02, -77.11],
  GRU: [-23.43, -46.47],
  SCL: [-33.39, -70.79],
  EZE: [-34.82, -58.54],
  PER: [-31.94, 115.97],
  SYD: [-33.95, 151.18],
  MEL: [-37.67, 144.84],
  AKL: [-37.01, 174.79],
  NAN: [-17.76, 177.44],
};
const TAILS = [
  [0.05, 0.16, 0.5],
  [0.6, 0.06, 0.05],
  [0.05, 0.4, 0.36],
  [0.75, 0.45, 0.05],
  [0.35, 0.1, 0.36],
  [0.12, 0.45, 0.16],
  [0.75, 0.75, 0.78],
];
const vec = ([la, lo]) => {
  const a = (la * Math.PI) / 180,
    o = (lo * Math.PI) / 180;
  return [Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o)];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** made-up schedule: n flights part-way along their routes */
export function schedule(n, seed = 11) {
  const r = mulberry(seed),
    codes = Object.keys(HUBS),
    P = Object.fromEntries(codes.map((c) => [c, vec(HUBS[c])]));
  const route = () => {
    for (;;) {
      const a = codes[Math.floor(r() * codes.length)],
        b = codes[Math.floor(r() * codes.length)];
      if (a === b) continue;
      const w = Math.acos(clamp(dot(P[a], P[b]), -1, 1));
      if (w > 0.12 && w < 2.3 && r() < Math.exp(-w * 0.5))
        return { from: a, to: b, a: P[a], b: P[b], w, sin: Math.sin(w) };
    }
  };
  return {
    route,
    list: Array.from({ length: n }, () => ({
      ...route(),
      u: r(),
      tint: TAILS[Math.floor(r() * TAILS.length)],
      seed: r(),
      pace: 0.85 + r() * 0.3,
    })),
  };
}
/** the point a share u along a great circle */
export const onRoute = (f, u) => {
  const p = Math.sin((1 - u) * f.w) / f.sin,
    q = Math.sin(u * f.w) / f.sin;
  return [f.a[0] * p + f.b[0] * q, f.a[1] * p + f.b[1] * q, f.a[2] * p + f.b[2] * q];
};

const PLANE = {
  vertex: /* glsl */ `attribute vec4 aC, iA; attribute vec3 iX, iY, iZ, iO, iS; uniform float uCast; varying vec3 vN, vC; flat varying vec2 vF;
  void main(){ vec3 p=iX*position.x+iY*position.y*(1.-uCast)+iZ*position.z+(uCast>.5?iS:iO); vN=normalize(iX)*normal.x+normalize(iY)*normal.y+normalize(iZ)*normal.z; vC=pow(aC.rgb/255.,vec3(2.2)); if(aC.w==1.) vC=iA.rgb; else if(aC.w==2.) vC=vec3(.62); vF=vec2(fract(iA.w),floor(iA.w)/255.); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
  fragment: /* glsl */ `uniform vec3 uSun; uniform float uCast,uNight,uFade,uT; varying vec3 vN, vC; flat varying vec2 vF; void main(){ float a=vF.y*uFade; if(uCast>.5){ gl_FragColor=vec4(0.,.01,.03,.30*a*(1.-uNight)); return; } float nl=max(0.,dot(normalize(vN),uSun)); vec3 c=vC*mix(.42+1.05*nl,.36+.35*nl,uNight); c+=uNight*vec3(1.,.9,.75)*.55*step(.86,fract(uT*.7+vF.x*9.)); gl_FragColor=vec4(pow(min(c,vec3(1.)),vec3(1./2.2)),a); }`,
};
const TRAIL = {
  vertex:
    'attribute float aA; varying float vA; void main(){ vA=aA; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragment:
    'uniform float uFade,uNight; varying float vA; void main(){ gl_FragColor=vec4(mix(vec3(1.),vec3(.62,.72,.95),uNight),vA*uFade*mix(.62,.34,uNight)); }',
};

export function createFlights({ map, phone, base = 'assets/photo' }) {
  const count = phone ? 55 : 95,
    K = 14,
    Q = { state: 'idle', on: true, look: 'day', frames: 0, seen: 0, minMs: phone ? 33 : 16 },
    sched = schedule(count);
  let T,
    scene,
    cam,
    U,
    geo,
    buf,
    trail,
    mats,
    loading = null,
    last = 0,
    timer = 0;
  function load() {
    if (loading) return loading;
    Q.state = 'loading';
    return (loading = (async () => {
      T = await loadThree();
      const m = (await loadModels(T, base)).airliner;
      scene = new T.Scene();
      cam = new T.Camera();
      cam.matrixAutoUpdate = false;
      cam.matrixWorldAutoUpdate = false;
      U = {
        uSun: { value: new T.Vector3(0, 0, 1) },
        uFade: { value: 1 },
        uNight: { value: 0 },
        uT: { value: 0 },
      };
      const over = {
        transparent: true,
        blending: T.CustomBlending,
        blendSrc: T.SrcAlphaFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        blendSrcAlpha: T.OneFactor,
        blendDstAlpha: T.OneMinusSrcAlphaFactor,
        depthTest: false,
        depthWrite: false,
      };
      geo = new T.InstancedBufferGeometry();
      geo.index = m.index;
      for (const k of ['position', 'normal', 'aC']) geo.setAttribute(k, m.attributes[k]);
      buf = new Float32Array(count * 19);
      const ib = new T.InstancedInterleavedBuffer(buf, 19);
      ib.setUsage(T.DynamicDrawUsage);
      geo.userData.ib = ib;
      [
        ['iX', 3, 0],
        ['iY', 3, 3],
        ['iZ', 3, 6],
        ['iO', 3, 9],
        ['iS', 3, 12],
        ['iA', 4, 15],
      ].forEach(([k, n, o]) => geo.setAttribute(k, new T.InterleavedBufferAttribute(ib, n, o)));
      mats = [1, 0].map(
        (c) =>
          new T.ShaderMaterial({
            vertexShader: PLANE.vertex,
            fragmentShader: PLANE.fragment,
            uniforms: { ...U, uCast: { value: c } },
            ...over,
          }),
      );
      trail = new T.BufferGeometry();
      trail.setAttribute(
        'position',
        new T.BufferAttribute(new Float32Array(count * K * 2 * 3), 3).setUsage(T.DynamicDrawUsage),
      );
      trail.setAttribute(
        'aA',
        new T.BufferAttribute(new Float32Array(count * K * 2), 1).setUsage(T.DynamicDrawUsage),
      );
      const ix = [];
      for (let f = 0; f < count; f++)
        for (let i = 0; i < K - 1; i++) {
          const o = (f * K + i) * 2;
          ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
      trail.setIndex(new T.BufferAttribute(new Uint16Array(ix), 1));
      [
        [geo, mats[0], 0],
        [
          trail,
          new T.ShaderMaterial({
            vertexShader: TRAIL.vertex,
            fragmentShader: TRAIL.fragment,
            uniforms: U,
            side: T.DoubleSide,
            ...over,
          }),
          1,
        ],
        [geo, mats[1], 2],
      ].forEach(([g, m2, o]) => {
        const q = new T.Mesh(g, m2);
        q.frustumCulled = false;
        q.renderOrder = o;
        scene.add(q);
      });
      Q.state = 'ready';
      attach();
      map.triggerRepaint();
    })().catch((e) => {
      Q.state = 'failed';
      Q.error = String(e.message || e);
      console.warn('[world] flights unavailable:', Q.error);
    }));
  }
  function attach() {
    if (Q.state !== 'ready' || !Q.on) return;
    try {
      if (map.getLayer(FLIGHT_LAYER)) return;
      const b = (map.getStyle().layers.find((l) => l.type === 'symbol') || {}).id;
      map.addLayer({ id: FLIGHT_LAYER, type: 'custom', renderingMode: '3d', render }, b);
    } catch (e) {
      /* style.load calls attach() again */
    }
  }

  function render(gl, args) {
    const z = map.getZoom(),
      fade = 1 - smooth(TO[0], TO[1], z);
    if (!Q.on || fade <= 0 || document.hidden) {
      last = 0;
      return;
    }
    const now = performance.now(),
      dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    const tr = map.transform,
      globe = !!tr.isGlobeRendering,
      el = map.getContainer(),
      fpx = el.clientHeight / 2 / Math.tan(((tr.fov || 36.87) * Math.PI) / 360),
      c = map.getCenter(),
      mpp = metresPerPx(c.lat, z),
      P = new T.Matrix4().fromArray(args.defaultProjectionData.mainMatrix),
      eye = eyeOf(P.elements),
      len = clamp(12 + z * 1.7, 14, 27),
      rush = Math.max(1, (9 * mpp) / 250),
      step = ((250 * rush) / 6371008.8) * dt;
    cam.projectionMatrix.copy(P);
    cam.projectionMatrixInverse.copy(P).invert();
    if (globe) sunFor(eye, Q.look, U.uSun.value);
    else U.uSun.value.set(-0.45, 0.35, 0.82);
    U.uFade.value = fade;
    U.uNight.value = Q.look === 'night' ? 1 : 0;
    U.uT.value = (now / 1000) % 1000;
    for (const m of mats) m.side = globe ? T.FrontSide : T.BackSide;
    const tp = trail.attributes.position.array,
      ta = trail.attributes.aA.array,
      mx0 = (c.lng + 180) / 360,
      e2 = Math.hypot(...eye),
      back = clamp((46 * mpp) / 6371008.8, 0.004, 0.3);
    let seen = 0;
    const flat = (p) => {
      const la = Math.asin(clamp(p[1], -1, 1)),
        x = Math.atan2(p[0], p[2]) / Math.PI / 2 + 0.5;
      return [x + Math.round(mx0 - x), 0.5 - Math.log(Math.tan(Math.PI / 4 + la / 2)) / (2 * Math.PI), 0];
    };
    sched.list.forEach((f, i) => {
      f.u += (step * f.pace) / f.w;
      if (f.u >= 1) Object.assign(f, sched.route(), { u: 0 });
      const p = onRoute(f, f.u),
        q = onRoute(f, Math.min(1.02, f.u + 0.004)),
        h = 0.0025 + 0.01 * Math.min(1, Math.sin(Math.PI * f.u) * 3),
        o = i * 19;
      let X,
        Y,
        Zr,
        O,
        S,
        k,
        a = Math.min(1, Math.min(f.u, 1 - f.u) * 14);
      if (globe) {
        a *= smooth(1, 1 + 0.1 * Math.min(3, e2 - 1) + 1e-4, dot(p, eye));
        Y = p;
        const t = [0, 1, 2].map((j) => q[j] - p[j] * dot(p, q)),
          l = Math.hypot(...t) || 1;
        X = t.map((v) => v / l);
        Zr = cross(X, Y);
        O = p.map((v) => v * (1 + h * Math.min(1, e2 - 1)));
        k = ((len / fpx) * Math.hypot(O[0] - eye[0], O[1] - eye[1], O[2] - eye[2])) / 2;
        S = p.map(
          (v, j) =>
            v * 1.0009 - (U.uSun.value.getComponent(j) - v * dot(p, U.uSun.value.toArray())) * k * 0.9,
        );
      } else {
        O = flat(p);
        const g = flat(q);
        let dx = g[0] - O[0],
          dy = g[1] - O[1];
        dx -= Math.round(dx);
        const l = Math.hypot(dx, dy) || 1;
        X = [dx / l, dy / l, 0];
        Y = [0, 0, 1];
        Zr = [-dy / l, dx / l, 0];
        k = len / 512 / 2 ** z / 2;
        S = [O[0] + k * 0.5, O[1] + k * 0.6, 0];
      }
      if (a > 0.02) seen++;
      for (let j = 0; j < 3; j++) {
        buf[o + j] = X[j] * k;
        buf[o + 3 + j] = Y[j] * k;
        buf[o + 6 + j] = Zr[j] * k;
        buf[o + 9 + j] = O[j];
        buf[o + 12 + j] = S[j];
        buf[o + 15 + j] = f.tint[j];
      }
      buf[o + 18] = Math.round(a * 255) + f.seed * 0.98;
      for (let n = 0; n < K; n++) {
        const u = f.u - (back * n) / (K - 1) / f.w,
          on = u > 0,
          pt = onRoute(f, Math.max(0, u)),
          al = on ? a * (1 - n / (K - 1)) ** 1.6 : 0,
          w = k * 0.055 * (1 + n * 0.12),
          m = (i * K + n) * 2;
        let c0, sd;
        if (globe) {
          c0 = pt.map((v) => v * (1 + h * Math.min(1, e2 - 1)));
          sd = Zr;
        } else {
          c0 = flat(pt);
          c0[0] += Math.round(O[0] - c0[0]);
          sd = Zr;
        }
        for (const [g, s] of [
          [0, 1],
          [1, -1],
        ]) {
          for (let j = 0; j < 3; j++) tp[(m + g) * 3 + j] = c0[j] + sd[j] * w * s;
          ta[m + g] = n === 0 ? 0 : al;
        }
      }
    });
    Q.seen = seen;
    geo.instanceCount = count;
    geo.userData.ib.needsUpdate = true;
    trail.attributes.position.needsUpdate = trail.attributes.aA.needsUpdate = true;
    const r = sharedRenderer(T, map, gl);
    r.shadowMap.enabled = false;
    takeOver(r, gl);
    r.render(scene, cam);
    r.resetState();
    Q.frames++;
    if (!timer) {
      const wait = Q.minMs - (performance.now() - now) - 4;
      if (wait <= 0) map.triggerRepaint();
      else
        timer = setTimeout(() => {
          timer = 0;
          map.triggerRepaint();
        }, wait);
    }
  }
  return {
    load,
    attach,
    Q,
    list: sched.list,
    setLook(l) {
      Q.look = l;
    },
    setOn(v) {
      Q.on = v;
      last = 0;
      if (!v) {
        try {
          if (map.getLayer(FLIGHT_LAYER)) map.removeLayer(FLIGHT_LAYER);
        } catch (e) {
          /* mid-swap */
        }
      } else attach();
      map.triggerRepaint();
    },
  };
}
