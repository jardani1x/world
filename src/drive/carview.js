/* What driving adds to the picture: the car, its shadow, tyre marks, smoke and dust, and the line to follow.
   Physically based materials with procedural surfaces (metal flake paint, tyre tread, brushed rims, grained seats: all worked out in the
   shader, no pictures), lit by a key light (the sun, or the moon and passing street lamps), a soft fill from the sky and a rim light.
   Drawn after the street life in the same camera, shadow map and sky as the streets. World frame of the parts: the drive's own metres. */
import { loadThree, sharedRenderer, takeOver } from '../gl.js';
import { HILLS, COMMON } from '../photo/shaders.js';
import { SHADE } from '../photo/lifeshaders.js';
import { CAR } from './physics.js';
export const CAR_LAYER = 'drive-car',
  REST = 0.58; // the physics body's middle rests this far above the road
const V = new URL(import.meta.url).search,
  MARKS = 900,
  PUFFS = 90;
export const PAINTS = {
  red: [0.42, 0.012, 0.01],
  blue: [0.012, 0.075, 0.36],
  silver: [0.5, 0.52, 0.55],
  green: [0.012, 0.15, 0.075],
  orange: [0.62, 0.15, 0.008],
  black: [0.01, 0.011, 0.014],
  white: [0.74, 0.75, 0.76],
};

/* ---------------- procedural surfaces ---------------- */
const NOISE = /* glsl */ `
  float hs3(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
  float ns3(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(hs3(i),hs3(i+vec3(1,0,0)),f.x),mix(hs3(i+vec3(0,1,0)),hs3(i+vec3(1,1,0)),f.x),f.y),mix(mix(hs3(i+vec3(0,0,1)),hs3(i+vec3(1,0,1)),f.x),mix(hs3(i+vec3(0,1,1)),hs3(i+vec3(1,1,1)),f.x),f.y),f.z); }
  float fb3(vec3 p){ return ns3(p)*.55+ns3(p*2.1+7.)*.28+ns3(p*4.3+3.)*.17; }
  /* a height written as a function becomes a slope for the light: no texture and no tangents needed */
  vec3 bumped(vec3 N, vec3 P, float h, float k){ vec3 a=dFdx(P), b=dFdy(P); vec2 d=vec2(dFdx(h),dFdy(h))*k; vec3 r1=cross(b,N), r2=cross(N,a); float t=dot(a,r1); return normalize(abs(t)*N-sign(t)*(d.x*r1+d.y*r2)); }`;
const SURFACE = {
  // runs after three.js has the normal; may change diffuseColor, roughnessFactor, metalnessFactor, normal and kCoat (share of clear coat)
  paint: /* glsl */ `
    float fw=max(length(fwidth(vO)),1e-5); vec3 VV=normalize(vViewPosition); float nv=saturate(dot(normal,VV));
    vec3 c1=floor(vO*760.); float f1=hs3(c1), keep=(1.-smoothstep(.0008,.0034,fw))*smoothstep(.55,2.4,length(vViewPosition)); vec3 j=vec3(hs3(c1+3.1),hs3(c1+5.7),hs3(c1+9.3))-.5; // flakes of about a millimetre, each lying a little differently
    normal=normalize(normal+j*.42*keep*step(.35,f1)); float orange=ns3(vO*150.)*.5+ns3(vO*310.)*.5; kCoatN=bumped(nonPerturbedNormal,-vViewPosition,orange,.00006*(1.-smoothstep(.001,.006,fw)));
    diffuseColor.rgb*=mix(.42,1.22,pow(nv,1.35)); diffuseColor.rgb+=uFlake*step(.82,f1)*keep*.35*nv; roughnessFactor=mix(.42,.30,keep*f1);
    float low=smoothstep(.62,.22,vO.y)+smoothstep(.55,.15,length(vec2(vO.y-.33,abs(vO.z)-1.3)))*.8, dust=saturate((low*.9+uDirt*.55)*(.35+.9*fb3(vO*vec3(7.,11.,5.)))-(.72-uDirt*.8)); // road film first, mud after a drive over grass
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.105,.085,.062),dust*.85); roughnessFactor=mix(roughnessFactor,.92,dust); metalnessFactor*=1.-dust; kCoat=1.-dust*.96;`,
  tyre: /* glsl */ `
    float r=length(vO.yz), an=atan(vO.z,vO.y), x=vO.x, face=smoothstep(.318,.328,r), blur=1.-uSpin;
    float ribs=smoothstep(.010,.006,abs(abs(x)-.028))+smoothstep(.010,.006,abs(abs(x)-.066)); // two pairs of rain grooves, then slanted blocks between them
    float sl=fract(an*11.5+sign(x)*abs(x)*13.+step(.047,abs(x))*.5), cut=smoothstep(.10,.05,abs(sl-.5))*smoothstep(.030,.036,abs(x)); float tread=face*max(ribs,cut*blur);
    float ring=(1.-face)*(smoothstep(.0022,.0008,abs(r-.292))+smoothstep(.0022,.0008,abs(r-.262))), let=(1.-face)*blur*smoothstep(.012,.010,abs(r-.277))*step(.55,hs3(vec3(floor(an*26.),2.,1.)))*step(.35,fract(an*2.4)); // moulded lines and marks on the side wall
    normal=bumped(normal,-vViewPosition,ring*.0011+let*.0007-tread*.004,1.); diffuseColor.rgb=mix(vec3(.030),vec3(.0042),tread); diffuseColor.rgb+=face*(1.-tread)*.012*ns3(vO*90.); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.10,.085,.065),uDirt*(.35+.4*(1.-tread))*fb3(vO*30.)); roughnessFactor=mix(.80,.96,face);`,
  rim: /* glsl */ `
    float r=length(vO.yz), an=atan(vO.z,vO.y), line=ns3(vec3(r*900.,an*3.,vO.x*30.)); roughnessFactor=mix(.20,.38,line*(1.-smoothstep(.0008,.004,length(fwidth(vO))))); diffuseColor.rgb*=mix(.86,1.05,line)*mix(.35,1.,smoothstep(-.02,.07,vO.x)); // turned on a lathe: fine rings; darker deep inside
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.05,.042,.034),saturate(uDirt*.6+.22)*fb3(vO*24.)*.8);`,
  disc: /* glsl */ `float r=length(vO.yz); float g=ns3(vec3(r*1500.,3.,1.)); roughnessFactor=mix(.25,.5,g); diffuseColor.rgb*=.75+.5*g; totalEmissiveRadiance+=vec3(1.,.16,.02)*uHeat*uHeat*smoothstep(.06,.15,r)*2.2;`,
  seat: /* glsl */ `float g=1.-abs(ns3(vO*260.)-.5)*2.; g=g*.6+(1.-abs(ns3(vO*520.)-.5)*2.)*.4; float st=smoothstep(.0025,.001,abs(abs(abs(vO.x)-.36)-.13))*step(.45,fract(vO.y*90.+vO.z*90.)); normal=bumped(normal,-vViewPosition,g,.0006); diffuseColor.rgb=mix(diffuseColor.rgb*(.75+.35*g),vec3(.45,.05,.03),st); roughnessFactor=.62;`,
  trim: /* glsl */ `float g=ns3(vO*420.)*.6+ns3(vO*900.)*.4; normal=bumped(normal,-vViewPosition,g,.0004*(1.-smoothstep(.001,.004,length(fwidth(vO))))); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.09,.075,.055),saturate(uDirt*.9+.12)*smoothstep(.75,.2,vO.y)*fb3(vO*14.)); roughnessFactor=.72;`,
  lamp: /* glsl */ `vec2 q=vO.xy*vec2(70.,70.); float ribs=.5+.5*cos(vO.x*420.); normal=bumped(normal,-vViewPosition,ribs*.0006,1.); totalEmissiveRadiance+=uGlow*(.55+.45*ribs);`,
  plain: '',
};
/** three.js' own physical material, with one of the surfaces above, the streets' shadows on the key light, and shade under the car */
function patch(T, m, kind, U, own = {}) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, own);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n varying vec3 vO, vWo;`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>\n vO=position; vec4 wo=vec4(transformed,1.);\n #ifdef USE_INSTANCING\n wo=instanceMatrix*wo;\n #endif\n vWo=(modelMatrix*wo).xyz;`,
      );
    const light = T.ShaderChunk.lights_fragment_begin.replace(
      'getDirectionalLightInfo( directionalLight, directLight );',
      'getDirectionalLightInfo( directionalLight, directLight );\n#if UNROLLED_LOOP_INDEX == 0\ndirectLight.color*=kSh;\n#endif\n',
    );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <clipping_planes_pars_fragment>',
        `#include <clipping_planes_pars_fragment>\n varying vec3 vO, vWo; uniform float uDirt,uSpin,uHeat,uFloor; uniform vec3 uFlake,uGlow; ${SHADE.replace('#include <packing>', '')} ${NOISE} float kCoat, kSh; vec3 kCoatN;`,
      )
      .replace(
        '#include <clearcoat_normal_fragment_begin>',
        `kCoat=1.; kCoatN=nonPerturbedNormal; { ${SURFACE[kind] || ''} }\n#ifdef USE_CLEARCOAT\n vec3 clearcoatNormal=kCoatN;\n#endif`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\n material.clearcoat*=kCoat;\n#endif`,
      )
      .replace('#include <lights_fragment_begin>', `kSh=shadeAt(vWo+vec3(0.,.12,0.));\n${light}`)
      .replace(
        '#include <aomap_fragment>',
        `float kAo=mix(.22,1.,smoothstep(.02,.75,vWo.y-uFloor+.35*normal.y)); reflectedLight.indirectDiffuse*=kAo; reflectedLight.indirectSpecular*=mix(kAo,1.,.25)*mix(.55,1.,kSh);\n#ifdef USE_CLEARCOAT\n clearcoatSpecularIndirect*=mix(.35,1.,kAo)*mix(.6,1.,kSh);\n#endif`,
      );
  };
  m.customProgramCacheKey = () => 'drive-' + kind + (m.clearcoat ? 'c' : '');
  return m;
}

export function createCarView({ map, city, phone, base = 'assets/drive' }) {
  const D = { state: 'idle', error: '', on: false, frames: 0, dirt: 0, shade: 1, paint: 'red' };
  let T,
    scene,
    root,
    body,
    U,
    key,
    fill,
    rim,
    lamp,
    wheels = {},
    calipers,
    blurs,
    marks,
    puffs,
    line,
    glow,
    cast,
    blob,
    loading = null,
    M4,
    Mq,
    Mv,
    Ms,
    frame = null;
  const mats = {};
  function load() {
    return (loading ||= (async () => {
      D.state = 'loading';
      T = await loadThree();
      const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/libs/meshopt_decoder.module.js'),
      ]);
      const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${base}/car.glb${V}`),
        cu = city.U();
      gltf.scene.updateMatrixWorld(true);
      M4 = new T.Matrix4();
      Mq = new T.Quaternion();
      Mv = new T.Vector3();
      Ms = new T.Vector3(1, 1, 1);
      U = {
        uSun: cu.uSun,
        uSunC: cu.uSunC,
        uSky: cu.uSky,
        uEye: cu.uEye,
        uHaze: cu.uHaze,
        uHazeK: cu.uHazeK,
        uNight: cu.uNight,
        uT: cu.uT,
        tHgt: cu.tHgt,
        uHgt: cu.uHgt,
        uHgt0: cu.uHgt0,
        uHeadP: cu.uHeadP,
        uHeadD: cu.uHeadD,
        tSh: { value: null },
        uShM: { value: new T.Matrix4() },
        uShK: { value: new T.Vector2() },
        uDirt: { value: 0 },
        uSpin: { value: 0 },
        uHeat: { value: 0 },
        uFloor: { value: 0 },
        uFlake: { value: new T.Vector3(1, 1, 1) },
      };
      const none = { uGlow: { value: new T.Vector3() } },
        keep = {
          blending: T.CustomBlending,
          blendSrc: T.SrcAlphaFactor,
          blendDst: T.OneMinusSrcAlphaFactor,
          blendSrcAlpha: T.ZeroFactor,
          blendDstAlpha: T.OneFactor,
        },
        phys = (o, kind = 'plain', own = none) => patch(T, new T.MeshPhysicalMaterial(o), kind, U, own);
      const G = (n) => {
          D[n] = { uGlow: { value: new T.Vector3() } };
          return D[n];
        },
        col = (r, g, b) => new T.Color().setRGB(r, g, b);
      Object.assign(mats, {
        paint: phys(
          { metalness: 0.62, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.035, side: T.DoubleSide },
          'paint',
        ),
        glass: phys({
          color: col(0.012, 0.016, 0.018),
          metalness: 0,
          roughness: 0.03,
          transparent: true,
          opacity: 0.62,
          depthWrite: false,
          ior: 1.5,
          specularIntensity: 1,
          side: T.DoubleSide,
          ...keep,
        }),
        trim: phys({ color: col(0.018, 0.018, 0.02), roughness: 0.7, side: T.DoubleSide }, 'trim'),
        gloss: phys({
          color: col(0.008, 0.008, 0.01),
          roughness: 0.16,
          clearcoat: 1,
          clearcoatRoughness: 0.04,
          side: T.DoubleSide,
        }),
        chrome: phys({ color: col(0.76, 0.77, 0.79), metalness: 1, roughness: 0.12, side: T.DoubleSide }),
        seam: phys({ color: col(0.004, 0.004, 0.005), roughness: 0.9, side: T.DoubleSide }),
        cabin: phys({ color: col(0.026, 0.026, 0.03), roughness: 0.8, side: T.DoubleSide }, 'trim'),
        seat: phys({ color: col(0.07, 0.064, 0.06), roughness: 0.65, side: T.DoubleSide }, 'seat'),
        head: phys(
          { color: col(0.75, 0.78, 0.82), roughness: 0.1, clearcoat: 1, side: T.DoubleSide },
          'lamp',
          G('head'),
        ),
        tail: phys(
          { color: col(0.32, 0.006, 0.008), roughness: 0.12, clearcoat: 1, side: T.DoubleSide },
          'lamp',
          G('tail'),
        ),
        turn: phys(
          { color: col(0.55, 0.19, 0.012), roughness: 0.15, clearcoat: 1, side: T.DoubleSide },
          'lamp',
          G('turn'),
        ),
        plate: phys({ color: col(0.78, 0.78, 0.75), roughness: 0.45, side: T.DoubleSide }),
        tyre: phys({ color: col(0.02, 0.02, 0.021), roughness: 0.9, side: T.DoubleSide }, 'tyre'),
        rim: phys({ color: col(0.4, 0.41, 0.43), metalness: 1, roughness: 0.28, side: T.DoubleSide }, 'rim'),
        disc: phys(
          { color: col(0.42, 0.41, 0.4), metalness: 0.9, roughness: 0.4, side: T.DoubleSide },
          'disc',
        ),
        caliper: phys({ color: col(0.5, 0.035, 0.02), roughness: 0.35, clearcoat: 0.8, side: T.DoubleSide }),
      });
      scene = new T.Scene();
      root = new T.Group();
      scene.add(root);
      body = new T.Group();
      root.add(body);
      const castable = [];
      const metres = (o) => {
        const g = o.geometry,
          n = new T.BufferGeometry();
        n.setIndex(g.index);
        for (const k of ['position', 'normal']) {
          const a = g.attributes[k],
            f = new Float32Array(a.count * 3);
          for (let i = 0; i < a.count; i++) {
            f[3 * i] = a.getX(i);
            f[3 * i + 1] = a.getY(i);
            f[3 * i + 2] = a.getZ(i);
          }
          n.setAttribute(k, new T.BufferAttribute(f, 3));
        }
        n.applyMatrix4(o.matrixWorld);
        return n;
      }; // the file is packed small: unpack to plain metres so the surfaces can be written in metres
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const [part, ...rest] = o.name.split('_'),
          name = rest.join('_').replace(/\d+$/, ''),
          g = metres(o),
          m = mats[name] || mats.trim;
        if (part === 'body') {
          const q = new T.Mesh(g, m);
          q.frustumCulled = false;
          q.renderOrder = name === 'glass' ? 6 : 2;
          body.add(q);
          if (/paint|glass/.test(name)) castable.push([g, null]);
          if (/head|tail/.test(name)) {
            g.computeBoundingBox();
            D[name + 'Box'] = g.boundingBox.clone();
          }
        } else {
          const q = new T.InstancedMesh(g, m, 4);
          q.frustumCulled = false;
          q.renderOrder = 1;
          q.instanceMatrix.setUsage(T.DynamicDrawUsage);
          root.add(q);
          if (part === 'caliper') calipers = q;
          else {
            wheels[name] = q;
            if (name === 'tyre') castable.push([g, q]);
          }
        }
      });
      // when the wheels turn fast, a veil over the spokes: what an eye or a camera sees
      blurs = new T.InstancedMesh(
        new T.CircleGeometry(0.236, 40).rotateY(Math.PI / 2),
        new T.ShaderMaterial({
          uniforms: U,
          vertexShader:
            'varying float vR; void main(){ vR=length(position.yz)/.236; gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.); }',
          fragmentShader:
            'varying float vR; uniform float uSpin,uNight; uniform vec3 uSky,uSunC; void main(){ float a=uSpin*.80*smoothstep(.16,.30,vR); vec3 c=mix(vec3(.05),vec3(.17,.175,.185),smoothstep(.25,.95,vR))*(uSky*1.3+uSunC*.35); gl_FragColor=vec4(c,a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
          transparent: true,
          depthWrite: false,
          side: T.DoubleSide,
          ...keep,
        }),
        4,
      );
      blurs.frustumCulled = false;
      blurs.renderOrder = 3;
      root.add(blurs);
      // the sun's shadow of the car, pressed onto the road, and the soft dark patch right under it
      const mCast = new T.ShaderMaterial({
        uniforms: U,
        side: T.DoubleSide,
        transparent: true,
        ...keep,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
        stencilWrite: true,
        stencilRef: 2,
        stencilFunc: T.NotEqualStencilFunc,
        stencilZPass: T.ReplaceStencilOp,
        vertexShader: `uniform vec3 uSun; varying float vS; ${SHADE} ${HILLS} void main(){ vec4 w=vec4(position,1.);\n#ifdef USE_INSTANCING\n w=instanceMatrix*w;\n#endif\n w=modelMatrix*w; float g=hgt(w.xz); vec2 q=w.xz-uSun.xz/uSun.y*max(0.,w.y-g); g=hgt(q); vS=shadeAt(w.xyz+vec3(0.,.4,0.)); gl_Position=projectionMatrix*viewMatrix*vec4(q.x,g+.035,q.y,1.); }`,
        fragmentShader:
          'uniform float uNight; varying float vS; void main(){ gl_FragColor=vec4(.02,.023,.03,mix(.62,.40,uNight)*vS); }',
      });
      cast = castable.map(([g, inst]) => {
        const q = inst ? new T.InstancedMesh(g, mCast, 4) : new T.Mesh(g, mCast);
        if (inst) q.instanceMatrix = inst.instanceMatrix;
        q.frustumCulled = false;
        q.renderOrder = 0;
        (inst ? root : body).add(q);
        return q;
      });
      blob = new T.Mesh(
        new T.PlaneGeometry(2.9, 5.6, 6, 10).rotateX(-Math.PI / 2),
        new T.ShaderMaterial({
          uniforms: U,
          transparent: true,
          depthWrite: false,
          ...keep,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -4,
          vertexShader: `varying vec2 vQ; ${HILLS} void main(){ vQ=position.xz/vec2(1.45,2.8); vec4 w=modelMatrix*vec4(position,1.); w.y=hgt(w.xz)+.03; gl_Position=lift(projectionMatrix*viewMatrix*w); }`,
          fragmentShader:
            'varying vec2 vQ; uniform float uNight; void main(){ vec2 d=smoothstep(vec2(1.),vec2(.45,.62),abs(vQ)); gl_FragColor=vec4(.012,.013,.016,d.x*d.y*.66); }',
        }),
      );
      blob.frustumCulled = false;
      blob.renderOrder = -1;
      root.add(blob);
      make(keep);
      D.state = 'ready';
      key = new T.DirectionalLight(0xffffff, 1);
      key.target.position.set(0, 0, 0);
      fill = new T.HemisphereLight(0xffffff, 0x222222, 1);
      rim = new T.DirectionalLight(0xffffff, 1);
      lamp = new T.PointLight(0xffc489, 0, 26, 1.6);
      scene.add(key, key.target, fill, rim, rim.target);
      root.add(lamp);
      setPaint(D.paint);
    })().catch((e) => {
      D.state = 'failed';
      D.error = String(e && (e.message || e));
      loading = null;
      throw e;
    }));
  }
  function setPaint(n) {
    D.paint = PAINTS[n] ? n : 'red';
    if (!mats.paint) return;
    const c = PAINTS[D.paint];
    mats.paint.color.setRGB(...c);
    mats.paint.metalness = n === 'white' ? 0.15 : n === 'black' ? 0.5 : 0.62;
    const m = Math.max(...c);
    U.uFlake.value.set(...c.map((v) => (v / m) * 0.7 + 0.3));
  }

  /* ---------------- tyre marks, smoke, the line to follow, lamp glare ---------------- */
  let markAt = 0,
    markN = 0,
    last = [null, null, null, null],
    puffAt = 0;
  const pool = [];
  function make(keep) {
    const g = new T.BufferGeometry(),
      p = new T.BufferAttribute(new Float32Array(MARKS * 12), 3),
      a = new T.BufferAttribute(new Float32Array(MARKS * 8), 2),
      ix = new Uint16Array(MARKS * 6);
    for (let i = 0; i < MARKS; i++)
      ix.set(
        [0, 1, 2, 2, 1, 3].map((v) => v + i * 4),
        i * 6,
      );
    p.setUsage(T.DynamicDrawUsage);
    a.setUsage(T.DynamicDrawUsage);
    g.setAttribute('position', p);
    g.setAttribute('aS', a);
    g.setIndex(new T.BufferAttribute(ix, 1));
    g.setDrawRange(0, 0);
    marks = new T.Mesh(
      g,
      new T.ShaderMaterial({
        uniforms: U,
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        ...keep,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
        vertexShader:
          'attribute vec2 aS; varying vec2 vS; void main(){ vS=aS; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
        fragmentShader:
          'varying vec2 vS; void main(){ float e=smoothstep(1.,.55,abs(vS.x)), r=.75+.25*sin(vS.x*14.); gl_FragColor=vec4(.012,.012,.013,e*r*vS.y); }',
      }),
    );
    marks.frustumCulled = false;
    marks.renderOrder = -2;
    root.add(marks);
    const q = new T.InstancedBufferGeometry();
    q.setAttribute(
      'position',
      new T.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    );
    q.setIndex([0, 1, 2, 0, 2, 3]);
    q.setAttribute('iP', new T.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4));
    q.setAttribute('iC', new T.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4));
    q.instanceCount = 0;
    for (const k of ['iP', 'iC']) q.attributes[k].setUsage(T.DynamicDrawUsage);
    puffs = new T.Mesh(
      q,
      new T.ShaderMaterial({
        uniforms: U,
        transparent: true,
        depthWrite: false,
        ...keep,
        vertexShader: /* glsl */ `attribute vec4 iP, iC; varying vec2 vQ; varying vec4 vC; varying float vR; void main(){ vQ=position.xy; vC=iC; vR=fract(iP.x*7.13+iP.z*3.7); vec4 c=viewMatrix*modelMatrix*vec4(iP.xyz,1.); vec4 k=projectionMatrix*c; vec3 e=normalize(-c.xyz), r=normalize(cross(vec3(0.,1.,0.),e)), u=cross(e,r); gl_Position=projectionMatrix*(c+vec4((r*position.x+u*position.y)*iP.w,0.)); }`,
        fragmentShader: /* glsl */ `varying vec2 vQ; varying vec4 vC; varying float vR; uniform vec3 uSky, uSunC; ${COMMON} float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
      void main(){ float d=length(vQ), n=n2(vQ*2.3+vR*40.)*.6+n2(vQ*5.1+vR*90.)*.4, a=smoothstep(1.,.15,d+(n-.5)*.9)*vC.a; if(a<.004) discard; gl_FragColor=vec4(vC.rgb*(uSky*1.5+uSunC*(.42+.22*vQ.y)),a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
      }),
    );
    puffs.frustumCulled = false;
    puffs.renderOrder = 7;
    root.add(puffs);
    const l = new T.BufferGeometry(),
      N = 160;
    l.setAttribute('position', new T.BufferAttribute(new Float32Array(N * 6), 3));
    l.setAttribute('aS', new T.BufferAttribute(new Float32Array(N * 4), 2));
    const li = [];
    for (let i = 0; i < N - 1; i++) li.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
    l.setIndex(li);
    l.setDrawRange(0, 0);
    line = new T.Mesh(
      l,
      new T.ShaderMaterial({
        uniforms: U,
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        ...keep,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
        vertexShader:
          'attribute vec2 aS; varying vec2 vS; void main(){ vS=aS; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
        fragmentShader:
          'varying vec2 vS; uniform float uT,uNight; void main(){ float w=fwidth(vS.x)*1.2, e=smoothstep(1.,1.-w-.12,abs(vS.x)), k=fract((vS.y+abs(vS.x)*.75)/5.-uT*.7), c=smoothstep(.0,.06,k)*smoothstep(.46,.40,k), f=smoothstep(3.,9.,vS.y)*smoothstep(210.,90.,vS.y); gl_FragColor=vec4(mix(vec3(.02,.34,1.),vec3(.45,.78,1.),c),e*f*mix(.34,.86,c)); }',
      }),
    );
    line.frustumCulled = false;
    line.renderOrder = -1;
    root.add(line);
    const gl = new T.InstancedBufferGeometry();
    gl.setAttribute('position', puffs.geometry.attributes.position);
    gl.setIndex([0, 1, 2, 0, 2, 3]);
    gl.setAttribute('iP', new T.InstancedBufferAttribute(new Float32Array(16), 4));
    gl.setAttribute('iC', new T.InstancedBufferAttribute(new Float32Array(16), 4));
    gl.instanceCount = 4;
    glow = new T.Mesh(
      gl,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: T.CustomBlending,
        blendSrc: T.OneFactor,
        blendDst: T.OneFactor,
        blendSrcAlpha: T.ZeroFactor,
        blendDstAlpha: T.OneFactor,
        vertexShader:
          'attribute vec4 iP, iC; varying vec2 vQ; varying vec3 vC; void main(){ vQ=position.xy; vec4 c=viewMatrix*modelMatrix*vec4(iP.xyz,1.); vec3 e=normalize(-c.xyz), r=normalize(cross(vec3(0.,1.,0.),e)), u=cross(e,r); vec3 f=normalize((viewMatrix*modelMatrix*vec4(0.,0.,sign(iC.a),0.)).xyz); vC=iC.rgb*pow(max(0.,dot(f,e)),1.5); gl_Position=projectionMatrix*(c+vec4((r*position.x*1.9+u*position.y)*iP.w+e*.12,0.)); }',
        fragmentShader:
          'varying vec2 vQ; varying vec3 vC; void main(){ float d=length(vQ); gl_FragColor=vec4(vC*(pow(max(0.,1.-d),3.)*.8+pow(max(0.,1.-d*3.),2.)*.5),1.); }',
      }),
    );
    glow.frustumCulled = false;
    glow.renderOrder = 8;
    body.add(glow);
  }
  /** wheel i leaves a mark of this strength (0…1) at a point on the ground, in the drive's metres */
  function mark(i, x, y, z, rx, rz, k) {
    const l = last[i];
    if (k < 0.08) {
      last[i] = null;
      return;
    }
    if (!l) {
      last[i] = [x, y, z, rx, rz, k];
      return;
    }
    if (Math.hypot(x - l[0], z - l[2]) < 0.28) return;
    if (Math.hypot(x - l[0], z - l[2]) > 4) {
      last[i] = null;
      return;
    }
    const w = CAR.wheelW * 0.46,
      p = marks.geometry.attributes.position.array,
      a = marks.geometry.attributes.aS.array,
      o = markAt * 12,
      q = markAt * 8;
    p.set(
      [
        l[0] - l[3] * w,
        l[1] + 0.022,
        l[2] - l[4] * w,
        l[0] + l[3] * w,
        l[1] + 0.022,
        l[2] + l[4] * w,
        x - rx * w,
        y + 0.022,
        z - rz * w,
        x + rx * w,
        y + 0.022,
        z + rz * w,
      ],
      o,
    );
    a.set([-1, l[5], 1, l[5], -1, k, 1, k], q);
    markAt = (markAt + 1) % MARKS;
    markN = Math.min(MARKS, markN + 1);
    marks.geometry.setDrawRange(0, markN * 6);
    marks.geometry.attributes.position.needsUpdate = marks.geometry.attributes.aS.needsUpdate = true;
    last[i] = [x, y, z, rx, rz, k];
  }
  /** kind: smoke, dust or spray */
  function puff(kind, x, y, z, vx, vz, k = 1) {
    const c =
      kind === 'dust' ? [0.42, 0.33, 0.22] : kind === 'spray' ? [0.55, 0.6, 0.64] : [0.62, 0.62, 0.64];
    pool[puffAt] = {
      x,
      y,
      z,
      vx,
      vz,
      vy: kind === 'spray' ? 2.4 : 0.55 + Math.random() * 0.5,
      r: 0.22 + Math.random() * 0.12,
      grow: kind === 'smoke' ? 1.5 : 1.2,
      t: 0,
      life: kind === 'spray' ? 0.7 : 1.1 + Math.random() * 0.7,
      c,
      a: (kind === 'smoke' ? 0.42 : 0.34) * k,
    };
    puffAt = (puffAt + 1) % (phone ? 48 : PUFFS);
  }
  function follow(pts, from, heightAt) {
    // pts: [{x, z, s}]; draws the next 210 m from index `from`
    const g = line.geometry,
      p = g.attributes.position.array,
      a = g.attributes.aS.array;
    let n = 0;
    if (pts)
      for (let i = Math.max(0, from); i < pts.length && n < 160; i++) {
        const q = pts[i],
          r = pts[Math.min(pts.length - 1, i + 1)],
          b = pts[Math.max(0, i - 1)],
          dx = r.x - b.x,
          dz = r.z - b.z,
          l = Math.hypot(dx, dz) || 1,
          s = q.s - pts[from].s;
        if (s > 210) break;
        const y = heightAt(q.x, q.z) + 0.045,
          w = 0.55;
        p.set([q.x - (dz / l) * w, y, q.z + (dx / l) * w, q.x + (dz / l) * w, y, q.z - (dx / l) * w], n * 6);
        a.set([-1, s, 1, s], n * 4);
        n++;
      }
    g.setDrawRange(0, Math.max(0, n - 1) * 6);
    g.attributes.position.needsUpdate = g.attributes.aS.needsUpdate = true;
  }
  function shift(dx, dz) {
    const p = marks.geometry.attributes.position;
    for (let i = 0; i < markN * 4; i++) {
      p.array[3 * i] += dx;
      p.array[3 * i + 2] += dz;
    }
    p.needsUpdate = true;
    last = [null, null, null, null];
    for (const q of pool)
      if (q) {
        q.x += dx;
        q.z += dz;
      }
  }
  function clear() {
    markN = markAt = 0;
    pool.length = 0;
    puffAt = 0;
    last = [null, null, null, null];
    if (marks) {
      marks.geometry.setDrawRange(0, 0);
      line.geometry.setDrawRange(0, 0);
    }
    D.dirt = 0;
  }

  /* ---------------- one frame ---------------- */
  /** f: { pose, car, mx, my (the drive's anchor, mercator), lights, brake, dt, hide, lampK, lampAt, steer } */
  function set(f) {
    frame = f;
  }
  const left = [],
    B = {};
  function placeWheels(f) {
    B.l ||= new T.Quaternion(0, 0, -Math.SQRT1_2, Math.SQRT1_2);
    B.r ||= B.l.clone().multiply(new T.Quaternion(0, 1, 0, 0));
    const p = f.pose,
      qb = body.quaternion;
    for (let i = 0; i < 4; i++) {
      const w = p.w[i],
        L = i % 2 === 0;
      Mv.fromArray(w.p).applyQuaternion(qb).add(B.o);
      Mq.fromArray(w.q);
      const ax = (B.ax ||= new T.Vector3());
      ax.set(0, 1, 0).applyQuaternion(Mq);
      /* axle, to the right, in the car's frame */ Mq.multiply(L ? B.l : B.r).premultiply(qb);
      M4.compose(Mv, Mq, Ms);
      for (const k in wheels) wheels[k].setMatrixAt(i, M4);
      const st = Math.atan2(ax.z, -ax.x),
        q2 = (B.q2 ||= new T.Quaternion()),
        q3 = (B.q3 ||= new T.Quaternion());
      q2.setFromAxisAngle((B.up ||= new T.Vector3(0, 1, 0)), st + (L ? 0 : Math.PI)).premultiply(qb);
      M4.compose(Mv, q2, Ms);
      calipers.setMatrixAt(i, M4);
      q3.copy(q2);
      left[i] = L;
      Mv.add((B.off ||= new T.Vector3()).set(0.105, 0, 0).applyQuaternion(q3));
      M4.compose(Mv, q3, Ms);
      blurs.setMatrixAt(i, M4);
    }
    for (const k in wheels) wheels[k].instanceMatrix.needsUpdate = true;
    calipers.instanceMatrix.needsUpdate = blurs.instanceMatrix.needsUpdate = true;
  }
  function render(gl) {
    const v = city.C.view,
      f = frame;
    if (!D.on || !v || !f || D.state !== 'ready') return;
    const c = f.car,
      dt = f.dt || 0.016,
      night = v.night,
      look = city.LOOK[city.C.look];
    root.position.set((f.mx - v.origin.x) / v.s, 0, (f.my - v.origin.y) / v.s);
    body.quaternion.fromArray(f.pose.q);
    B.o ||= new T.Vector3();
    B.o.set(f.pose.x, f.pose.y, f.pose.z);
    body.position.set(0, -REST, 0).applyQuaternion(body.quaternion).add(B.o);
    placeWheels(f);
    const g = f.ground,
      up = Math.abs(1 - 2 * (f.pose.q[0] ** 2 + f.pose.q[2] ** 2)),
      yaw = Math.atan2(c.f ? c.f[0] : 0, c.f ? c.f[2] : 1);
    blob.position.set(f.pose.x, 0, f.pose.z);
    blob.rotation.set(0, yaw, 0);
    blob.visible = up > 0.7 && f.pose.y - g < 1.1;
    U.uFloor.value = g;
    U.uSpin.value = Math.min(1, Math.max(0, (Math.abs(c.fwd) - 5) / 11));
    const off = c.surf.filter((s, i) => c.touch[i] && s === 'off').length / 4,
      wet = c.surf.includes('wet');
    D.dirt = Math.max(
      0,
      Math.min(1, D.dirt + (off * c.speed * 0.006 - (wet ? 0.6 : 0) - 0.0006 * c.speed) * dt),
    );
    U.uDirt.value = D.dirt;
    D.heat = Math.max(
      0,
      Math.min(
        1,
        (D.heat || 0) + ((f.brake && c.speed > 12 ? c.speed * 0.01 : 0) - 0.22 * (D.heat || 0)) * dt,
      ),
    );
    U.uHeat.value = D.heat > 0.35 ? (D.heat - 0.35) * 1.5 : 0;
    // lights: key = sun or moon, fill = sky, rim = from behind the car as seen by the camera; at night the street lamps slide over as you pass
    key.position.copy(U.uSun.value);
    key.color.setRGB(...look.sun);
    fill.color.setRGB(...look.sky);
    fill.groundColor.setRGB(...(night ? [0.02, 0.017, 0.013] : [0.2, 0.19, 0.17]));
    fill.intensity = night ? 0.9 : 0.55;
    const e = v.eye,
      dx = root.position.x + f.pose.x - e[0],
      dz = root.position.z + f.pose.z - e[2],
      dl = Math.hypot(dx, dz) || 1;
    rim.position.set((dx / dl) * 0.8 + (dz / dl) * 0.35, 0.55, (dz / dl) * 0.8 - (dx / dl) * 0.35);
    rim.color.setRGB(...(night ? [0.3, 0.36, 0.55] : [1.0, 0.97, 0.92]));
    rim.intensity = night ? 0.55 : 0.8;
    lamp.intensity = night * (f.lampK || 0) * 95;
    if (f.lampAt) lamp.position.fromArray(f.lampAt);
    scene.environment = city.env();
    const ei = night ? 1.5 : 0.95;
    for (const k in mats) mats[k].envMapIntensity = ei * (k === 'cabin' || k === 'seat' ? 0.5 : 1);
    const on = f.lights ? 1 : 0,
      blink = f.turn && (U.uT.value * 1.5) % 1 < 0.55 ? 1 : 0;
    D.head.uGlow.value.set(1, 0.97, 0.9).multiplyScalar(on ? (night ? 5 : 2.6) : 0.55);
    D.tail.uGlow.value.set(1, 0.035, 0.02).multiplyScalar(f.brake ? 4.2 : on ? 0.9 : 0.05);
    D.turn.uGlow.value.set(1, 0.36, 0.02).multiplyScalar(blink * 3);
    {
      const a = glow.geometry.attributes,
        h = D.headBox,
        t = D.tailBox,
        hx = h.max.x * 0.82,
        tx = t.max.x * 0.72,
        s = on * (night ? 0.55 : 0.1),
        k = f.brake ? 0.42 + 0.2 * night : on * 0.22 * night;
      a.iP.array.set([
        hx,
        0.63,
        h.max.z,
        0.55,
        -hx,
        0.63,
        h.max.z,
        0.55,
        tx,
        0.8,
        t.min.z,
        0.42,
        -tx,
        0.8,
        t.min.z,
        0.42,
      ]);
      a.iC.array.set([
        s,
        s * 0.95,
        s * 0.82,
        1,
        s,
        s * 0.95,
        s * 0.82,
        1,
        k,
        k * 0.05,
        k * 0.03,
        -1,
        k,
        k * 0.05,
        k * 0.03,
        -1,
      ]);
      a.iP.needsUpdate = a.iC.needsUpdate = true;
    }
    let n = 0;
    {
      const P = puffs.geometry.attributes.iP.array,
        C = puffs.geometry.attributes.iC.array;
      for (const q of pool) {
        if (!q || (q.t += dt) > q.life) continue;
        const d = Math.exp(-1.7 * dt);
        q.vx *= d;
        q.vz *= d;
        q.x += q.vx * dt;
        q.z += q.vz * dt;
        q.y += q.vy * dt;
        q.r += q.grow * dt * (1 - (q.t / q.life) * 0.6);
        const k = q.t / q.life;
        P.set([q.x, q.y + q.r * 0.5, q.z, q.r], n * 4);
        C.set([...q.c, q.a * Math.min(1, q.t * 9) * (1 - k) ** 1.4], n * 4);
        n++;
      }
      puffs.geometry.instanceCount = n;
      puffs.geometry.attributes.iP.needsUpdate = puffs.geometry.attributes.iC.needsUpdate = true;
      puffs.visible = n > 0;
    }
    const sh = v.sun.shadow;
    U.uShK.value.set(v.streets && sh.map ? 1 : 0, 1.2 / sh.mapSize.x);
    if (sh.map) {
      U.tSh.value = sh.map.texture;
      U.uShM.value.copy(sh.matrix);
    }
    body.visible = !f.hide;
    for (const k in wheels) wheels[k].visible = !f.hide;
    calipers.visible = blurs.visible = !f.hide;
    if (f.hide) {
      cast.forEach((q) => {
        if (q.parent === root) q.visible = false;
      });
    } else
      cast.forEach((q) => {
        q.visible = true;
      });
    const r = sharedRenderer(T, map, gl);
    r.shadowMap.enabled = false;
    takeOver(r, gl, { tone: T.ACESFilmicToneMapping, exposure: v.exposure });
    r.clearStencil();
    r.render(scene, v.cam);
    D.info = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    r.resetState();
    D.frames++;
  }
  function attach() {
    try {
      if (!D.on || D.state !== 'ready' || map.getLayer(CAR_LAYER)) return;
      const b = (map.getStyle().layers.find((l) => l.type === 'symbol') || {}).id;
      map.addLayer({ id: CAR_LAYER, type: 'custom', renderingMode: '3d', render }, b);
    } catch (e) {
      /* the style is still loading: attach() runs again on style.load */
    }
  }
  function detach() {
    try {
      if (map.getLayer(CAR_LAYER)) map.removeLayer(CAR_LAYER);
    } catch (e) {
      /* mid-swap */
    }
  }
  return {
    D,
    load,
    attach,
    set,
    mark,
    puff,
    follow,
    shift,
    clear,
    setPaint,
    setOn(v) {
      D.on = v;
      if (v) attach();
      else detach();
    },
  };
}
