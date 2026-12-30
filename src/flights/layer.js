/* Draws the live aircraft: 3D models at their real position, heading, height and tilt, on the globe, the flat map, in the 3D streets
   and in the sky while you drive. Never smaller than a few pixels, and life size once you are close.
   One vertex program places everything on both of MapLibre's projections and blends between them as the globe unrolls. */
import { loadThree, sharedRenderer, takeOver, eyeOf } from '../gl.js';
import { loadModels } from '../photo/models.js';
import { clamp } from '../util.js';
import { CIRC } from '../photo/citygen.js';
import { shape } from './names.js';
import { distKm, greatCircle } from './traffic.js';
export const LIVE_LAYER = 'live-flights';
const RAD = Math.PI / 180,
  RE = 6371008.8,
  STRIDE = 18,
  SEG = 19,
  MODEL_L = 37.72; // the airliner model's length, metres

const PLACE = /* glsl */ `uniform mat4 uFlat, uGlobe; uniform float uMix; uniform vec3 uEye;
  /* o: mercator offset from the origin and height in metres; l: longitude, latitude, mercator units per metre; m: metres east, up, south */
  vec3 onBall(vec3 l){ float c=cos(l.y); return vec3(c*sin(l.x),sin(l.y),c*cos(l.x)); }
  vec4 place(vec3 o, vec3 l, vec3 m){ vec4 f=uMix<.999?uFlat*vec4(o.xy+m.xz*l.z,(o.z+m.y)*l.z,1.):vec4(0.); if(uMix<=0.) return f; vec3 P=onBall(l), E=vec3(cos(l.x),0.,-sin(l.x)), S=cross(E,P); vec4 g=uGlobe*vec4(P*(1.+(o.z+m.y)/${RE.toFixed(1)})+(E*m.x+S*m.z)/${RE.toFixed(1)},1.); return mix(f,g,uMix); }
  float facing(vec3 l){ return uMix<=0.?1.:smoothstep(0.,.05,(dot(onBall(l),uEye)-1.)/(length(uEye)-1.)); }`;
const PLANE = {
  vertex: `attribute vec4 aC, iH, iC, iP; attribute vec3 iO, iL; uniform float uNear, uEdge; ${PLACE} varying vec3 vN, vC; flat varying vec3 vF; varying float vK;
  void turn(inout vec2 v, float a){ float c=cos(a), s=sin(a); v=vec2(v.x*c-v.y*s,v.x*s+v.y*c); }
  void main(){ vec3 n=normal.xyz, p=position.xyz*iH.w+n*iP.w*uEdge; turn(p.yz,iH.z); turn(n.yz,iH.z); turn(p.xy,iH.y); turn(n.xy,iH.y); turn(p.xz,iH.x); turn(n.xz,iH.x); vN=n; vK=aC.w; vC=aC.w==1.?iC.rgb:aC.w==2.?vec3(.70,.71,.73):pow(aC.rgb/255.,vec3(2.2)); vF=vec3(iC.a,iP.x,iP.y); vec4 c=place(iO,iL,p+vec3(0.,iP.z,0.)); c.z=uNear>0.?c.w-2.*uNear:min(c.z,c.w*.99999); gl_Position=c; }`,
  fragment: /* glsl */ `uniform vec3 uSun, uInk; uniform float uNight, uT, uPlain, uEdge; varying vec3 vN, vC; flat varying vec3 vF; varying float vK;
  void main(){ vec3 n=normalize(vN); float nl=max(0.,dot(n,uSun)), sel=vF.x>1.5?1.:0., a=min(vF.x-sel*2.+sel,1.); if(uEdge>0.){ if(vK>29.5) discard; gl_FragColor=vec4(vec3(uPlain*(1.-uNight)),a*mix(.5,.7,uPlain)); return; } vec3 c=mix(vC,uInk*(vK==5.||vK==11.?.35:vK==1.?.62:1.),uPlain); c*=mix(.40+.92*nl+.16*n.y,.40+.30*nl+.10*n.y,uNight*(1.-uPlain)); if(uPlain>.5) c=mix(c,uInk*(.62+.5*nl),.35);
    c=mix(c,vec3(1.,.36,.02)*(.55+.75*nl),sel*.78); if(vF.z>.5) c=mix(c,vec3(1.,.02,.02),.6+.4*sin(uT*7.)); c+=uNight*(1.-uPlain)*vec3(1.)*.8*step(.93,fract(uT*.9+vF.y)); if(vK>29.5) a*=.22; /* the blur of a rotor */ gl_FragColor=vec4(pow(clamp(c,0.,1.),vec3(1./2.2)),a); }`,
};
const LINE = {
  vertex: `attribute vec3 iA, iAl, iB, iBl; attribute vec4 iK; attribute vec3 iV; uniform vec2 uRes; ${PLACE} varying vec4 vC; varying float vE;
  void main(){ vec4 a=place(iA,iAl,vec3(0.)), b=place(iB,iBl,vec3(0.)); if(a.w<=1e-7||b.w<=1e-7){ gl_Position=vec4(2.,2.,2.,1.); vC=vec4(0.); return; } vec2 d=(b.xy/b.w-a.xy/a.w)*uRes; float l=length(d); d=l<1e-4?vec2(1.,0.):d/l; float t=position.x; vec4 p=mix(a,b,t); p.xy+=(vec2(-d.y,d.x)*position.y+d*(t*2.-1.)*.35)*iK.w/uRes*p.w; vC=vec4(iK.rgb,mix(iV.x*facing(iAl),iV.y*facing(iBl),t)); vE=position.y; gl_Position=vec4(p.xy,0.,p.w); }`,
  fragment:
    'varying vec4 vC; varying float vE; void main(){ gl_FragColor=vec4(vC.rgb,vC.a*smoothstep(1.,.45,abs(vE))); }',
};

/* a high-wing light aircraft and a helicopter, from plain solids: nose along +x, up +y, half their length = 1 */
function solids(T, parts) {
  const P = [],
    N = [],
    C = [],
    I = [];
  for (const [g, m, col, k] of parts) {
    g.applyMatrix4(m);
    const o = P.length / 3,
      p = g.attributes.position,
      n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      P.push(p.getX(i), p.getY(i), p.getZ(i));
      N.push(n.getX(i), n.getY(i), n.getZ(i));
      C.push(...col, k);
    }
    for (const v of g.index.array) I.push(v + o);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('normal', new T.BufferAttribute(new Float32Array(N), 3));
  g.setAttribute('aC', new T.BufferAttribute(new Uint8Array(C), 4));
  g.setIndex(I);
  return g;
}
function small(T) {
  const M = (x, y, z, sx = 1, sy = 1, sz = 1, rz = 0) =>
      new T.Matrix4().compose(
        new T.Vector3(x, y, z),
        new T.Quaternion().setFromEuler(new T.Euler(0, 0, rz)),
        new T.Vector3(sx, sy, sz),
      ),
    ball = () => new T.SphereGeometry(1, 14, 10),
    box = () => new T.BoxGeometry(1, 1, 1),
    disc = () => new T.CylinderGeometry(1, 1, 0.02, 24),
    W = [228, 230, 233],
    G = [40, 48, 58],
    D = [70, 72, 76];
  return {
    light: solids(T, [
      [ball(), M(0.42, 0, 0, 0.62, 0.17, 0.15), W, 2],
      [ball(), M(-0.3, 0.02, 0, 0.72, 0.1, 0.08), W, 2],
      [ball(), M(0.42, 0.11, 0, 0.27, 0.11, 0.125), G, 5],
      [box(), M(0.34, 0.2, 0, 0.36, 0.035, 2.66), W, 2],
      [box(), M(-0.86, 0.06, 0, 0.24, 0.025, 0.86), W, 2],
      [box(), M(-0.88, 0.2, 0, 0.26, 0.32, 0.03, 0.35), W, 1],
      [box(), M(0.3, -0.24, 0, 0.12, 0.09, 0.55), D, 3],
    ]),
    heli: solids(T, [
      [ball(), M(0.38, 0, 0, 0.6, 0.31, 0.3), W, 2],
      [ball(), M(0.66, 0.04, 0, 0.34, 0.24, 0.26), G, 5],
      [ball(), M(-0.42, 0.08, 0, 0.64, 0.1, 0.09), W, 2],
      [box(), M(-0.94, 0.17, 0, 0.18, 0.36, 0.05, 0.3), W, 1],
      [box(), M(-0.86, 0.1, 0, 0.12, 0.03, 0.5), W, 2],
      [box(), M(0.3, 0.36, 0, 0.12, 0.14, 0.1), D, 3],
      ...[0.6, 2.17].map((a) => [
        box(),
        new T.Matrix4()
          .makeTranslation(0.3, 0.435, 0)
          .multiply(new T.Matrix4().makeRotationY(a))
          .multiply(new T.Matrix4().makeScale(2.0, 0.025, 0.06)),
        D,
        3,
      ]),
      [box(), M(0.36, -0.36, 0.24, 0.86, 0.04, 0.04), D, 3],
      [box(), M(0.36, -0.36, -0.24, 0.86, 0.04, 0.04), D, 3],
      [disc(), M(0.3, 0.44, 0, 1.0, 1, 1.0), W, 30],
    ]),
  };
}

export function createLayer({ map, phone, photo, traffic, base = 'assets/photo', onFrame = () => {} }) {
  const L = {
      state: 'idle',
      on: false,
      frames: 0,
      sel: null,
      line: null,
      ride: false,
      at: 0,
      true3d: false,
      shown: [],
      seen: 0,
      theme: 'light',
      gap: 500,
      error: '',
    },
    cap = phone ? 500 : 1100,
    segCap = phone ? 1500 : 3600;
  let T,
    scene,
    cam,
    U,
    sets = {},
    seg,
    loading = null,
    timer = 0;
  const o = {},
    grounds = new Map();
  function load() {
    return (loading ||= (async () => {
      L.state = 'loading';
      T = await loadThree();
      const jet = (await loadModels(T, base)).airliner;
      scene = new T.Scene();
      cam = new T.Camera();
      U = {
        uFlat: { value: new T.Matrix4() },
        uGlobe: { value: new T.Matrix4() },
        uMix: { value: 0 },
        uNear: { value: 0 },
        uEdge: { value: 0 },
        uEye: { value: new T.Vector3() },
        uSun: { value: new T.Vector3(-0.42, 0.78, -0.46).normalize() },
        uInk: { value: new T.Color() },
        uNight: { value: 0 },
        uPlain: { value: 0 },
        uT: { value: 0 },
        uRes: { value: new T.Vector2(1, 1) },
      };
      const over = {
          transparent: true,
          blending: T.CustomBlending,
          blendSrc: T.SrcAlphaFactor,
          blendDst: T.OneMinusSrcAlphaFactor,
          blendSrcAlpha: T.OneFactor,
          blendDstAlpha: T.OneMinusSrcAlphaFactor,
        },
        mat = new T.ShaderMaterial({
          vertexShader: PLANE.vertex,
          fragmentShader: PLANE.fragment,
          uniforms: U,
          side: T.DoubleSide,
          ...over,
          depthTest: true,
          depthWrite: true,
        }),
        edge = new T.ShaderMaterial({
          vertexShader: PLANE.vertex,
          fragmentShader: PLANE.fragment,
          uniforms: { ...U, uEdge: { value: 1 } },
          side: T.DoubleSide,
          ...over,
          depthTest: true,
          depthWrite: false,
        }); // a thin rim, or a white aircraft is lost over pale roofs and clouds
      const add = (name, g0, unit, low) => {
        const n = name === 'jet' ? cap : 160,
          data = new Float32Array(n * STRIDE),
          ib = new T.InstancedInterleavedBuffer(data, STRIDE);
        ib.setUsage(T.DynamicDrawUsage);
        const g = new T.InstancedBufferGeometry();
        g.index = g0.index;
        for (const k of ['position', 'normal', 'aC']) g.setAttribute(k, g0.attributes[k]);
        [
          ['iO', 3, 0],
          ['iL', 3, 3],
          ['iH', 4, 6],
          ['iC', 4, 10],
          ['iP', 4, 14],
        ].forEach(([k, c, at]) => g.setAttribute(k, new T.InterleavedBufferAttribute(ib, c, at)));
        g.instanceCount = 0;
        const m = new T.Mesh(g, mat);
        m.frustumCulled = false;
        m.renderOrder = 3;
        const e = new T.Mesh(g, edge);
        e.frustumCulled = false;
        e.renderOrder = 2;
        scene.add(m, e);
        sets[name] = { data, ib, g, m, e, cap: n, n: 0, unit, low };
      };
      const s = small(T);
      add('jet', jet, jet.scale / MODEL_L, 2.9 / MODEL_L);
      add('light', s.light, 0.5, 0.15);
      add('heli', s.heli, 0.5, 0.17);
      const g = new T.InstancedBufferGeometry(),
        data = new Float32Array(segCap * SEG),
        ib = new T.InstancedInterleavedBuffer(data, SEG);
      ib.setUsage(T.DynamicDrawUsage);
      g.setAttribute(
        'position',
        new T.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3),
      );
      g.setIndex([0, 1, 2, 0, 2, 3]);
      [
        ['iA', 3, 0],
        ['iAl', 3, 3],
        ['iB', 3, 6],
        ['iBl', 3, 9],
        ['iK', 4, 12],
        ['iV', 3, 16],
      ].forEach(([k, c, at]) => g.setAttribute(k, new T.InterleavedBufferAttribute(ib, c, at)));
      g.instanceCount = 0;
      const m = new T.Mesh(
        g,
        new T.ShaderMaterial({
          vertexShader: LINE.vertex,
          fragmentShader: LINE.fragment,
          uniforms: U,
          side: T.DoubleSide,
          ...over,
          depthTest: false,
          depthWrite: false,
        }),
      );
      m.frustumCulled = false;
      m.renderOrder = 1;
      scene.add(m);
      seg = { data, ib, g, n: 0 };
      L.state = 'ready';
      attach();
      map.triggerRepaint();
    })().catch((e) => {
      L.state = 'failed';
      L.error = String(e && (e.message || e));
      loading = null;
      console.warn('[world] live flights cannot be drawn:', L.error);
      throw e;
    }));
  }
  function attach() {
    if (L.state !== 'ready' || !L.on) return;
    try {
      if (map.getLayer(LIVE_LAYER)) return;
      const b = (map.getStyle().layers.find((l) => l.type === 'symbol') || {}).id;
      map.addLayer({ id: LIVE_LAYER, type: 'custom', renderingMode: '3d', render }, b);
    } catch (e) {
      /* the style is still loading: attach() runs again on style.load */
    }
  }

  /** the globe, the streets and their traffic arrive later and would be painted over the aircraft: stay on top of them, below the labels */
  function onTop() {
    try {
      const l = map.getLayersOrder(),
        i = l.indexOf(LIVE_LAYER);
      if (i < 0 || !l.some((id, k) => k > i && id.startsWith('photo-'))) return;
      map.moveLayer(LIVE_LAYER, (map.getStyle().layers.find((q) => q.type === 'symbol') || {}).id);
    } catch (e) {
      /* between two styles */
    }
  }
  map.on('styledata', onTop);

  /* ---------------- the view: MapLibre's matrices, and the same sums in JavaScript for labels and taps ---------------- */
  let V = null;
  const F = new Float64Array(16),
    G = new Float64Array(16);
  const merc = (lon, lat) => [
      (lon + 180) / 360,
      0.5 - Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85.05, 85.05) * RAD) / 2)) / (2 * Math.PI),
    ],
    mul = (m, v) => [0, 1, 2, 3].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r]);
  function look(args) {
    const tr = map.transform,
      pd = args.defaultProjectionData,
      C = photo.city.C,
      D = C.drive && C.drive.cam && C.view ? C.view : null,
      ball = !D && !!tr.isGlobeRendering && !!pd.fallbackMatrix,
      st = map.style && map.style.projection && map.style.projection.transitionState,
      mix = ball ? clamp(Number.isFinite(st) ? st : 1, 0, 1) : 0,
      c = map.getCenter(),
      org = D ? [C.drive.cx, C.drive.cy] : merc(c.lng, c.lat),
      s = 1 / (CIRC * Math.cos(c.lat * RAD));
    const m = D
      ? D.P.clone().multiply(
          new T.Matrix4().set(
            1 / D.s,
            0,
            0,
            -D.origin.x / D.s,
            0,
            0,
            1 / D.s,
            0,
            0,
            1 / D.s,
            0,
            -D.origin.y / D.s,
            0,
            0,
            0,
            1,
          ),
        )
      : new T.Matrix4().fromArray(ball ? pd.fallbackMatrix : pd.mainMatrix);
    m.multiply(new T.Matrix4().makeTranslation(org[0], org[1], 0));
    F.set(m.elements);
    if (ball) G.set(pd.mainMatrix);
    const el = map.getContainer(),
      eyeB = ball ? eyeOf(G) : [0, 0, 0],
      high = mix > 0.5 ? (Math.hypot(...eyeB) - 1) * RE : eyeOf(F)[2] / s;
    const ex = map.terrain ? map.terrain.exaggeration : 0,
      base0 = D && C.hills ? C.hills.h0 : 0;
    return {
      ball,
      mix,
      org,
      eyeB,
      high: Math.max(60, high - (D ? 0 : ex ? (map.getCenterElevation ? map.getCenterElevation() : 0) : 0)),
      w: el.clientWidth,
      h: el.clientHeight,
      z: map.getZoom(),
      drive: !!D,
      ex,
      base0,
      flat: m,
    };
  }
  /** clip position of a point m = [east, up, south] metres away from lon, lat, height h */
  function clip(p, h, e, u, so) {
    const f = V.mix < 0.999 ? mul(F, [p.ox + e * p.s, p.oy + so * p.s, (h + u) * p.s]) : null;
    if (V.mix <= 0) return f;
    const a = p.lon * RAD,
      b = p.lat * RAD,
      cl = Math.cos(b),
      sl = Math.sin(b),
      sa = Math.sin(a),
      ca = Math.cos(a),
      k = 1 + (h + u) / RE,
      g = mul(G, [
        cl * sa * k + (ca * e + sl * sa * so) / RE,
        sl * k - (cl * so) / RE,
        cl * ca * k + (-sa * e + sl * ca * so) / RE,
      ]);
    return f ? f.map((v, i) => v + (g[i] - v) * V.mix) : g;
  }
  const point = (lon, lat) => {
    const [x, y] = merc(lon, lat);
    let dx = x - V.org[0];
    dx -= Math.round(dx);
    return { lon, lat, ox: dx, oy: y - V.org[1], s: 1 / (CIRC * Math.cos(lat * RAD)) };
  };
  /** height to draw at. From above, an airliner at 11 km would be behind your back as soon as you zoom into a town, so heights are squeezed below the eye; in the driving and riding views they are true */
  function lift(h) {
    if (V.drive || L.true3d) return h;
    const k = V.high * 0.38;
    return h <= k ? h : k + V.high * 0.16 * (1 - Math.exp(-(h - k) / (V.high * 0.6)));
  }
  /** ground height, from the elevation tiles, where the picture is close enough for it to matter */
  function ground(a, lon, lat) {
    if (!map.terrain || V.z < 9.3 || a.fix.alt > 5200) return 0;
    let g = grounds.get(a.hex);
    const now = performance.now();
    if (!g || now - g.t > 2500) {
      let q = 0;
      try {
        const t = map.terrain,
          e = t.exaggeration;
        if (e < 1) t.exaggeration = 1;
        q = map.queryTerrainElevation([lon, lat]) || 0;
        if (e < 1) t.exaggeration = e;
      } catch (e) {
        /* no elevation here yet */
      }
      grounds.set(a.hex, (g = { t: now, q }));
      if (grounds.size > 1500) grounds.clear();
    }
    return g.q;
  }
  const height = (a, lon, lat, alt) => {
    const g = ground(a, lon, lat),
      up = a.ground
        ? 0
        : Math.max(0, map.terrain && V.z >= 9.3 && a.fix.alt <= 5200 ? alt - g : alt - V.base0);
    return map.terrain && V.z >= 9.3 && a.fix.alt <= 5200 ? lift(up) + g * V.ex - V.base0 : lift(up);
  };
  const HUE = [
      [0.02, 0.1, 0.42],
      [0.55, 0.02, 0.02],
      [0.02, 0.34, 0.28],
      [0.7, 0.32, 0.02],
      [0.28, 0.05, 0.34],
      [0.06, 0.38, 0.1],
      [0.62, 0.62, 0.66],
      [0.02, 0.02, 0.05],
    ],
    tint = (a) =>
      HUE[[...(a.call || a.hex).slice(0, 3)].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) % HUE.length];
  function segment(p, h, q, h2, col, w, a0, a1) {
    if (seg.n >= segCap) return;
    const d = seg.data,
      i = seg.n++ * SEG;
    d[i] = p.ox;
    d[i + 1] = p.oy;
    d[i + 2] = h;
    d[i + 3] = p.lon * RAD;
    d[i + 4] = p.lat * RAD;
    d[i + 5] = p.s;
    let ox = q.ox;
    if (Math.abs(ox - p.ox) > 0.5) ox -= Math.sign(ox - p.ox);
    d[i + 6] = ox;
    d[i + 7] = q.oy;
    d[i + 8] = h2;
    d[i + 9] = q.lon * RAD;
    d[i + 10] = q.lat * RAD;
    d[i + 11] = q.s;
    d[i + 12] = col[0];
    d[i + 13] = col[1];
    d[i + 14] = col[2];
    d[i + 15] = w;
    d[i + 16] = a0;
    d[i + 17] = a1;
  }

  /* ---------------- one frame ---------------- */
  function render(gl, args) {
    if (!L.on || document.hidden) return;
    const now = L.ride && L.at ? L.at : Date.now(),
      dpr = map.getPixelRatio();
    V = look(args);
    const dark = L.theme === 'dark',
      plain = !photo.P.on;
    U.uFlat.value.copy(V.flat);
    if (V.ball) U.uGlobe.value.fromArray(G);
    U.uMix.value = V.mix;
    U.uEye.value.fromArray(V.eyeB);
    U.uRes.value.set(V.w / 2, V.h / 2);
    U.uNight.value = dark ? 1 : 0;
    U.uPlain.value = plain ? 1 : 0;
    U.uT.value = (now / 1000) % 1000;
    U.uNear.value = 0;
    if (dark) U.uInk.value.setRGB(1, 0.6, 0.12);
    else U.uInk.value.setRGB(0.012, 0.09, 0.42);
    for (const k in sets) sets[k].n = 0;
    seg.n = 0;
    L.shown.length = 0;
    let fast = 0,
      seen = 0;
    const z = V.z,
      want = clamp(11 + (z - 3.2) * 2.7, 12, phone ? 29 : 32),
      n = traffic.S.all.size,
      crowd = n > 260 ? Math.max(0.62, Math.sqrt(260 / n)) : 1,
      W2 = V.w / 2,
      H2 = V.h / 2;
    const all = [...traffic.S.all.values()];
    if (L.sel) {
      const i = all.findIndex((a) => a.hex === L.sel);
      if (i >= 0) all.push(...all.splice(i, 1));
    }
    for (const a of all) {
      traffic.where(a, now, o);
      if (o.fade <= 0.01) continue;
      const sel = a.hex === L.sel,
        p = point(o.lon, o.lat);
      const h = height(a, o.lon, o.lat, o.alt);
      if (V.ball) {
        const b = p.lat * RAD,
          l = p.lon * RAD,
          k = 1 + h / RE,
          e = V.eyeB;
        if (
          Math.hypot(
            Math.cos(b) * Math.sin(l) * k - e[0],
            Math.sin(b) * k - e[1],
            Math.cos(b) * Math.cos(l) * k - e[2],
          ) >
          Math.sqrt(Math.max(0, e[0] ** 2 + e[1] ** 2 + e[2] ** 2 - 1)) + Math.sqrt(k * k - 1) + 0.004
        )
          continue;
      } /* behind the curve of the Earth */
      const c = clip(p, h, 0, 0, 0);
      if (c[3] <= 0) continue;
      const sx = (c[0] / c[3] + 1) * W2,
        sy = (1 - c[1] / c[3]) * H2,
        m = 200;
      if (sx < -m || sy < -m || sx > V.w + m || sy > V.h + m) continue;
      let ppm = 0;
      for (const d of [
        [100, 0, 0],
        [0, 100, 0],
        [0, 0, 100],
      ]) {
        const q = clip(p, h, ...d);
        ppm += ((q[0] / q[3] + 1) * W2 - sx) ** 2 + ((1 - q[1] / q[3]) * H2 - sy) ** 2;
      }
      ppm = Math.sqrt(ppm / 2) / 100;
      const sh = shape(a),
        big = sh.kind === 'jet' ? clamp(0.72 + sh.L / 130, 0.8, 1.25) : sh.kind === 'heli' ? 0.92 : 0.8,
        px = want * big * crowd * (sel ? 1.25 : 1),
        len = Math.max(sh.L, (L.true3d ? (sel ? 0 : 9) : px) / ppm),
        S = sets[sh.kind];
      seen++;
      if (S.n < S.cap) {
        const d = S.data,
          i = S.n++ * STRIDE,
          k = len * S.unit,
          t = tint(a);
        d[i] = p.ox;
        d[i + 1] = p.oy;
        d[i + 2] = h;
        d[i + 3] = p.lon * RAD;
        d[i + 4] = p.lat * RAD;
        d[i + 5] = p.s;
        d[i + 6] = (o.head - 90) * RAD;
        d[i + 7] = o.pitch * RAD;
        d[i + 8] = o.roll * RAD;
        d[i + 9] = k;
        d[i + 10] = t[0];
        d[i + 11] = t[1];
        d[i + 12] = t[2];
        d[i + 13] = (sel && !L.ride ? 2 : 0) + Math.min(o.fade, 0.999) * (a.ground && !sel ? 0.75 : 1);
        d[i + 14] = a.seed;
        d[i + 15] = a.alarm ? 1 : 0;
        d[i + 16] = a.ground ? len * S.low : 0;
        d[i + 17] = L.ride ? 0 : 1.35 / ppm;
      }
      L.shown.push({ a, x: sx, y: sy, px: Math.max(px, len * ppm), h });
      if (!a.ground) fast = Math.max(fast, a.fix.v * ppm);
      const tr = a.trail,
        ink = sel ? [1, 0.45, 0.05] : plain ? (dark ? [1, 0.72, 0.3] : [0.1, 0.3, 0.75]) : [1, 1, 1],
        from = sel ? 0 : Math.max(0, tr.length - 7);
      let q = p,
        qh = h,
        qa = sel ? 0.95 : 0.55 * o.fade;
      if (!a.ground && (sel || z > 5.5))
        for (let i = tr.length - 1; i >= from; i--) {
          const t = tr[i];
          if (
            i > tr.length - 3 &&
            (t.lat - o.lat) * Math.cos(o.head * RAD) +
              (t.lon - o.lon) * Math.cos(o.lat * RAD) * Math.sin(o.head * RAD) >
              0
          )
            continue;
          /* a report it is still catching up with */ const r = point(t.lon, t.lat),
            rh = height(a, t.lon, t.lat, t.alt),
            ra = sel
              ? Math.max(0.25, 0.95 - (tr.length - i) * 0.006)
              : 0.55 * o.fade * (1 - (tr.length - i) / 8);
          segment(q, qh, r, rh, ink, sel ? 2.4 : 1.5, qa, ra);
          q = r;
          qh = rh;
          qa = ra;
        }
      if (sel) {
        if (L.ride) U.uNear.value = c[3] * 0.05;
        if (!a.ground && !L.ride)
          segment(
            p,
            h,
            p,
            V.ex ? ground(a, o.lon, o.lat) * V.ex - V.base0 : 0,
            [1, 0.45, 0.05],
            1.3,
            0.75,
            0.25,
          );
        if (L.line) {
          const sea = 2.4 * Math.sqrt(V.high),
            dim = (q) =>
              V.ball
                ? 1
                : clamp(
                    ((sea - distKm(q, [o.lon, o.lat])) / sea) * 2.5,
                    0,
                    1,
                  ) /* the flat map has no horizon to hide what is beyond it */,
            go = (pts, al, w, dash) => {
              let b = point(...pts[0]),
                u = dim(pts[0]);
              for (let i = 1; i < pts.length; i++) {
                const e = point(...pts[i]),
                  v = dim(pts[i]);
                if ((!dash || i % 2) && u + v > 0) segment(b, 0, e, 0, ink, w, al * u, al * v);
                b = e;
                u = v;
              }
            };
          go(greatCircle([o.lon, o.lat], L.line.to.ll, phone ? 80 : 130, 11 / ppm / 1000), 0.9, 2, true);
          go(greatCircle(L.line.from.ll, [o.lon, o.lat], phone ? 40 : 60), 0.38, 1.6, false);
        }
      }
    }
    L.seen = seen;
    for (const k in sets) {
      const s = sets[k];
      s.g.instanceCount = s.n;
      s.m.visible = s.n > 0;
      s.e.visible = s.n > 0 && seen < 260;
      s.ib.needsUpdate = s.n > 0;
    }
    seg.g.instanceCount = seg.n;
    seg.ib.needsUpdate = seg.n > 0;
    if (seen) {
      const r = sharedRenderer(T, map, gl);
      r.shadowMap.enabled = false;
      takeOver(r, gl);
      if ((z < 13 && !V.drive) || U.uNear.value) r.clearDepth();
      r.render(scene, cam);
      L.info = { calls: r.info.render.calls, triangles: r.info.render.triangles };
      r.resetState();
    }
    L.frames++;
    onFrame(V, now, dpr);
    // draw again when something will have moved about half a pixel: about once a second over a continent, 30 times a second up close
    L.gap = L.ride ? 0 : clamp(500 / Math.max(fast, 0.01), phone ? 40 : 30, 900);
    if (!timer && n && !photo.city.C.drive)
      timer = setTimeout(() => {
        timer = 0;
        map.triggerRepaint();
      }, L.gap);
  }
  /** the aircraft under a tap, if any */
  function pick(x, y) {
    let best = null,
      bd = Infinity;
    for (const s of L.shown) {
      const d = Math.hypot(s.x - x, s.y - y),
        r = Math.max(phone ? 24 : 16, s.px * 0.55);
      if (d < r && d < bd) {
        bd = d;
        best = s.a;
      }
    }
    return best;
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && L.on) map.triggerRepaint();
  });
  return {
    L,
    load,
    attach,
    pick,
    height: (a, lon, lat, alt) => (V ? height(a, lon, lat, alt) : alt),
    get view() {
      return V;
    },
    setOn(v) {
      L.on = v;
      if (v) {
        if (L.state === 'ready') attach();
      } else {
        L.shown.length = 0;
        try {
          if (map.getLayer(LIVE_LAYER)) map.removeLayer(LIVE_LAYER);
        } catch (e) {
          /* mid-swap */
        }
      }
      map.triggerRepaint();
    },
  };
}
