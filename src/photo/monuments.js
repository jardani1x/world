/* Draws the landmarks of landmarks.js: fetches a Blender model when a street tile that holds it arrives, and gives it glass,
   stone and lights that follow the same sun, sky and night as the streets. */
import { HILLS, RAYED, wallDepth } from './shaders.js';
import { FOUND, LAYER } from '../sun/tracer.js';

const V = new URL(import.meta.url).search; // the page's version tag, so a new model is not mixed with an old one

/* colour (linear), roughness, metal · win: storey height, bay width, how much of both is frame · glass · glow: floodlight at night
   lit: how many windows are lit at night */
const LOOK = {
  iron: { c: [0.2, 0.118, 0.062], r: 0.62, m: 0.25, glow: [1.0, 0.55, 0.16, 0.62] },
  stone: { c: [0.42, 0.38, 0.32], r: 0.9 },
  concrete: { c: [0.46, 0.45, 0.43], r: 0.85, glow: [1, 0.9, 0.75, 0.05] },
  steel: { c: [0.5, 0.52, 0.55], r: 0.32, m: 0.85, glow: [0.95, 0.97, 1, 0.3] },
  white: { c: [0.62, 0.62, 0.61], r: 0.45, m: 0.2, glow: [0.7, 0.8, 1, 0.16] },
  tile: { c: [0.72, 0.69, 0.62], r: 0.34, glow: [1, 0.93, 0.82, 0.42] },
  granite: { c: [0.36, 0.25, 0.2], r: 0.8, glow: [1, 0.75, 0.5, 0.08] },
  deck: { c: [0.3, 0.23, 0.16], r: 0.8, glow: [1, 0.8, 0.55, 0.1] },
  leaf: { c: [0.045, 0.1, 0.022], r: 0.9 },
  pool: { c: [0.03, 0.24, 0.34], r: 0.06, glow: [0.1, 0.75, 1, 0.5] },
  mast: { c: [0.45, 0.46, 0.48], r: 0.35, m: 0.7, glow: [1, 1, 1, 0.85] },
  glass_clear: {
    c: [0.5, 0.52, 0.54],
    r: 0.5,
    win: [4, 2.2, 0.06, 0.08],
    glass: [0.09, 0.13, 0.15],
    lit: 0.75,
  },
  glass_amber: {
    c: [0.16, 0.1, 0.06],
    r: 0.5,
    win: [5, 1.6, 0.08, 0.05],
    glass: [0.12, 0.07, 0.03],
    lit: 0.9,
  },
  sands_glass: {
    c: [0.34, 0.36, 0.38],
    r: 0.5,
    win: [3.5, 3.1, 0.16, 0.09],
    glass: [0.045, 0.07, 0.09],
    lit: 0.34,
  },
  sands_garden: {
    c: [0.46, 0.46, 0.42],
    r: 0.8,
    win: [3.5, 3.1, 0.42, 0.14],
    glass: [0.05, 0.075, 0.05],
    lit: 0.3,
  },
  petronas: {
    c: [0.52, 0.54, 0.57],
    r: 0.3,
    m: 0.8,
    win: [4, 1.7, 0.5, 0.1],
    glass: [0.04, 0.06, 0.07],
    lit: 0.4,
    glow: [0.95, 0.98, 1, 0.22],
  },
  khalifa: {
    c: [0.44, 0.47, 0.5],
    r: 0.28,
    m: 0.8,
    win: [3.6, 1.4, 0.22, 0.2],
    glass: [0.07, 0.1, 0.13],
    lit: 0.24,
  },
  shard: {
    c: [0.55, 0.58, 0.6],
    r: 0.35,
    m: 0.4,
    win: [3.7, 1.5, 0.12, 0.06],
    glass: [0.12, 0.16, 0.18],
    lit: 0.3,
  },
  limestone: {
    c: [0.44, 0.39, 0.32],
    r: 0.85,
    win: [3.75, 2.9, 0.34, 0.46],
    glass: [0.045, 0.055, 0.065],
    lit: 0.3,
    glow: [1, 0.92, 0.8, 0.1],
  },
};

export function createMonuments({ T, U, base, ready, failed }) {
  const got = new Map(), // id → 'loading', or its parts
    mats = {};
  let depth;
  function material(name) {
    if (mats[name]) return mats[name];
    const k = LOOK[name] || LOOK.concrete,
      m = new T.MeshStandardMaterial({
        color: new T.Color(...k.c),
        roughness: k.r,
        metalness: k.m || 0,
        side: T.DoubleSide,
      }),
      own = {
        uWin: { value: new T.Vector4(...(k.win || [0, 0, 0, 0])) },
        uGlass: { value: new T.Vector3(...(k.glass || [0, 0, 0])) },
        uGlow: { value: new T.Vector4(...(k.glow || [0, 0, 0, 0])) },
        uLit: { value: k.lit || 0 },
      };
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, own);
      for (const n of [
        'uGrow',
        'tHgt',
        'uHgt',
        'uHgt0',
        'uNight',
        'uHaze',
        'uHazeK',
        'tRt',
        'tRtD',
        'uRt',
        'uRtZ',
      ])
        s.uniforms[n] = U[n];
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\nattribute float aU; uniform float uGrow; varying vec3 vP; varying float vUp; ${HILLS}`,
        )
        .replace(
          '#include <begin_vertex>',
          'vec3 transformed=vec3(position.x,position.y*uGrow,position.z); if(uHgt.w>0.) transformed.y+=hgt(modelMatrix[3].xz); vP=vec3(aU,position.y,0.); vUp=abs(normal.y);',
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          ${FOUND} uniform vec4 uWin, uGlow; uniform vec3 uGlass, uHaze; uniform float uLit, uNight, uHazeK; varying vec3 vP; varying float vUp;
          float kG=0., kOn=0., kWarm=0.;
          float rnd(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
          /* share of a pixel that lies between the frame's edges, however far away */
          float pane(float x, float edge){ float w=max(fwidth(x),1e-4), f=fract(x), a=edge*.5; return w>.7?1.-edge:smoothstep(a-w*.5,a+w*.5,f)*(1.-smoothstep(1.-a-w*.5,1.-a+w*.5,f)); }`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `if(uWin.x>0.&&vUp<.75){ vec2 q=vec2(vP.x/uWin.y,vP.y/uWin.x), cell=floor(q); kG=pane(q.y,uWin.z)*pane(q.x,uWin.w);
            float r=rnd(cell), far=smoothstep(.25,.8,max(fwidth(q.x),fwidth(q.y))); diffuseColor.rgb=mix(diffuseColor.rgb,uGlass*mix(.7+.6*r,1.,far),kG);
            float room=rnd(vec2(floor(cell.x/(2.+floor(rnd(vec2(cell.y,3.))*4.))),cell.y+.5)); kOn=mix(step(1.-uLit,room)*(.35+.65*r),uLit*.62,far); kWarm=mix(rnd(cell+7.),.5,far); }`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.09,kG);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=mix(metalness,.45,kG);')
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `{ vec3 V=normalize(vViewPosition); float fr=.10+.6*pow(1.-abs(dot(normal,V)),4.); totalEmissiveRadiance+=kG*uHaze*fr*(1.-uNight)*.55;
            totalEmissiveRadiance+=uNight*(kG*kOn*mix(vec3(1.,.66,.36),vec3(.92,.95,1.),kWarm)*.95+(1.-kG)*(uGlow.rgb*uGlow.a*(.35+diffuseColor.rgb)+diffuseColor.rgb*vec3(.075,.066,.072))); }`,
        )
        .replace('#include <lights_fragment_end>', RAYED)
        .replace(
          '#include <opaque_fragment>',
          'outgoingLight=mix(outgoingLight,uHaze,1.-exp(-dot(vViewPosition,vViewPosition)*uHazeK*uHazeK));\n#include <opaque_fragment>',
        );
    };
    m.customProgramCacheKey = () => 'world-landmark-2';
    return (mats[name] = m);
  }
  async function fetchModel(id) {
    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/libs/meshopt_decoder.module.js'),
      ]),
      { scene } = await new GLTFLoader()
        .setMeshoptDecoder(MeshoptDecoder)
        .loadAsync(`${base}/landmarks/${id}.glb${V}`),
      parts = [],
      p = new T.Vector3();
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      if (!o.isMesh) return;
      // the file is packed tight; unpack it to plain metres once, so the shaders can count storeys
      const a = o.geometry.attributes,
        n = a.position.count,
        pos = new Float32Array(n * 3),
        nor = new Float32Array(n * 3),
        u = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        p.fromBufferAttribute(a.position, i)
          .applyMatrix4(o.matrixWorld)
          .toArray(pos, i * 3);
        p.fromBufferAttribute(a.normal, i)
          .normalize()
          .toArray(nor, i * 3);
        u[i] = a.uv ? a.uv.getX(i) * 512 : 0;
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.BufferAttribute(nor, 3));
      g.setAttribute('aU', new T.BufferAttribute(u, 1));
      g.setIndex(o.geometry.index);
      g.computeBoundingSphere();
      parts.push({ g, name: o.material.name });
    });
    if (!parts.length) throw new Error('the file is empty');
    return parts;
  }
  /** the landmarks of one tile, as meshes for its group; models still on their way come with ready() */
  function meshesFor(list) {
    const out = [];
    for (const m of list) {
      const parts = got.get(m.id);
      if (!parts) {
        got.set(m.id, 'loading');
        fetchModel(m.id).then(
          (p) => {
            got.set(m.id, p);
            ready(m.id);
          },
          (e) => {
            got.delete(m.id);
            failed(m.id, String((e && e.message) || e));
          },
        );
      }
      if (!Array.isArray(parts)) continue;
      depth ||= new T.ShaderMaterial({
        vertexShader: wallDepth.vertex,
        fragmentShader: wallDepth.fragment,
        uniforms: { uGrow: U.uGrow, tHgt: U.tHgt, uHgt: U.uHgt, uHgt0: U.uHgt0 },
        side: T.DoubleSide,
      });
      for (const { g, name } of parts) {
        // the ball that decides whether it is on screen, in this mesh's own copy, because hills lift it (city.js)
        const geo = new T.BufferGeometry();
        geo.index = g.index;
        geo.attributes = { ...g.attributes };
        geo.boundingSphere = g.boundingSphere.clone();
        const o = new T.Mesh(geo, material(name));
        o.name = `landmark:${m.id}`;
        o.layers.enable(LAYER);
        o.matrixAutoUpdate = false;
        o.matrix.makeRotationY((-m.turn * Math.PI) / 180).setPosition(m.x, 0, m.z);
        o.castShadow = o.receiveShadow = true;
        o.customDepthMaterial = depth;
        o.userData = { cx: m.x, cz: m.z, cy: geo.boundingSphere.center.y, r: geo.boundingSphere.radius };
        out.push(o);
      }
    }
    return out;
  }
  return { meshesFor, got };
}
