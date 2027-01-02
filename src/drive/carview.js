/* What driving adds to the picture: the car or bus, its shadow, tyre marks, smoke and dust, and the line to follow.
   Physically based materials. The car's surfaces are procedural (metal flake paint, tyre tread, brushed rims, grained seats: all worked
   out in the shader, no pictures); a bus has a painted sheet, and light indoors that was worked out beforehand (tools/blender/buses).
   Lit by a key light (the sun, or the moon and passing street lamps), a soft fill from the sky and a rim light.
   Drawn after the street life in the same camera, shadow map and sky as the streets. World frame of the parts: the drive's own metres. */
import { addLayer3d, loadThree, removeLayer, sharedRenderer, takeOver } from '../gl.js';
import { loadOnce } from '../util.js';
import { HILLS, COMMON } from '../photo/shaders.js';
import { SHADE } from '../photo/lifeshaders.js';
import { VEHICLES, vehicleOf } from './vehicles.js';
import { litWhite } from './fx.js';
export const CAR_LAYER = 'drive-car';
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
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.105,.085,.062),dust*.85); roughnessFactor=mix(roughnessFactor,.92,dust); metalnessFactor*=1.-dust; kCoat=1.-dust*.96;
    if(!gl_FrontFacing){ diffuseColor.rgb=vec3(.02); metalnessFactor=0.; roughnessFactor=.9; kCoat=0.; } /* from the driver's seat: the lining */`,
  tyre: /* glsl */ `
    vec3 w=vO*uWheel; float r=length(w.yz), an=atan(w.z,w.y), x=w.x, face=smoothstep(.318,.328,r), blur=1.-uSpin;
    float ribs=smoothstep(.010,.006,abs(abs(x)-.028))+smoothstep(.010,.006,abs(abs(x)-.066)); // two pairs of rain grooves, then slanted blocks between them
    float sl=fract(an*11.5+sign(x)*abs(x)*13.+step(.047,abs(x))*.5), cut=smoothstep(.10,.05,abs(sl-.5))*smoothstep(.030,.036,abs(x)); float tread=face*max(ribs,cut*blur);
    float ring=(1.-face)*(smoothstep(.0022,.0008,abs(r-.292))+smoothstep(.0022,.0008,abs(r-.262))), let=(1.-face)*blur*smoothstep(.012,.010,abs(r-.277))*step(.55,hs3(vec3(floor(an*26.),2.,1.)))*step(.35,fract(an*2.4)); // moulded lines and marks on the side wall
    normal=bumped(normal,-vViewPosition,ring*.0011+let*.0007-tread*.004,1.); diffuseColor.rgb=mix(vec3(.030),vec3(.0042),tread); diffuseColor.rgb+=face*(1.-tread)*.012*ns3(vO*90.); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.10,.085,.065),uDirt*(.35+.4*(1.-tread))*fb3(vO*30.)); roughnessFactor=mix(.80,.96,face);`,
  rim: /* glsl */ `
    vec3 w=vO*uWheel; float r=length(w.yz), an=atan(w.z,w.y), line=ns3(vec3(r*900.,an*3.,w.x*30.)); roughnessFactor=mix(.20,.38,line*(1.-smoothstep(.0008,.004,length(fwidth(vO))))); diffuseColor.rgb*=mix(.86,1.05,line)*mix(.35,1.,smoothstep(-.02,.07,w.x)); // turned on a lathe: fine rings; darker deep inside
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.05,.042,.034),saturate(uDirt*.6+.22)*fb3(vO*24.)*.8);`,
  disc: /* glsl */ `float r=length(vO.yz); float g=ns3(vec3(r*1500.,3.,1.)); roughnessFactor=mix(.25,.5,g); diffuseColor.rgb*=.75+.5*g; totalEmissiveRadiance+=vec3(1.,.16,.02)*uHeat*uHeat*smoothstep(.06,.15,r)*2.2;`,
  seat: /* glsl */ `float g=1.-abs(ns3(vO*260.)-.5)*2.; g=g*.6+(1.-abs(ns3(vO*520.)-.5)*2.)*.4; float st=smoothstep(.0025,.001,abs(abs(abs(vO.x)-.36)-.13))*step(.45,fract(vO.y*90.+vO.z*90.)); normal=bumped(normal,-vViewPosition,g,.0006); diffuseColor.rgb=mix(diffuseColor.rgb*(.75+.35*g),vec3(.45,.05,.03),st); roughnessFactor=.62;`,
  trim: /* glsl */ `float g=ns3(vO*420.)*.6+ns3(vO*900.)*.4; normal=bumped(normal,-vViewPosition,g,.0004*(1.-smoothstep(.001,.004,length(fwidth(vO))))); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.09,.075,.055),saturate(uDirt*.9+.12)*smoothstep(.75,.2,vO.y)*fb3(vO*14.)); roughnessFactor=.72;`,
  lamp: /* glsl */ `vec2 q=vO.xy*vec2(70.,70.); float ribs=.5+.5*cos(vO.x*420.); normal=bumped(normal,-vViewPosition,ribs*.0006,1.); totalEmissiveRadiance+=uGlow*(.55+.45*ribs);`,
  livery: /* glsl */ `
    float low=smoothstep(.95,.25,vO.y), dust=saturate((low*.55+uDirt*.5)*(.35+.9*fb3(vO*vec3(3.,5.,3.)))-(.62-uDirt*.7)); // road film along the skirts, mud after a drive over grass
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.105,.085,.062),dust*.8); roughnessFactor=mix(roughnessFactor,.92,dust); metalnessFactor*=1.-dust; kCoat=1.-dust*.95;`,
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
        `#include <clipping_planes_pars_fragment>\n varying vec3 vO, vWo; uniform float uDirt,uSpin,uHeat,uFloor,uWheel; uniform vec3 uFlake,uGlow; ${SHADE.replace('#include <packing>', '')} ${NOISE} float kCoat, kSh; vec3 kCoatN;`,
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
/** things that shine by themselves or whose light was worked out beforehand: no lamps, no shadows, only the same exposure */
const INDOORS = /* glsl */ `varying vec3 vO, vC; uniform vec3 uDay, uLamps; void main(){ float back=smoothstep(-1.9,-3.4,vO.z); vec3 c=vC*vC; gl_FragColor=vec4(c*(uDay+uLamps*mix(.07,1.,back)),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
  LIT = /* glsl */ `varying vec2 vU; uniform sampler2D tS; uniform float uK; void main(){ gl_FragColor=vec4(texture2D(tS,vU).rgb*uK,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
  // the car's dials: two arcs with ticks and needles, and the speed in figures of seven strokes between them
  GAUGE = /* glsl */ `varying vec2 vP; uniform vec3 uV; uniform float uK;
    float ink(float d, float w){ float f=fwidth(d)*.9; return 1.-smoothstep(w-f,w+f,d); }
    float bar(vec2 p, vec2 a, vec2 b, float w){ vec2 d=b-a; return ink(length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.,1.)),w); }
    float digit(vec2 p, int n){ p.x-=p.y*.12; int k[10]=int[10](63,6,91,79,102,109,125,7,127,111), m=k[n]; float s=0.;
      vec2 v[7]=vec2[7](vec2(0,1),vec2(1,.5),vec2(1,-.5),vec2(0,-1),vec2(-1,-.5),vec2(-1,.5),vec2(0,0));
      for(int i=0;i<7;i++) if((m>>i&1)==1){ vec2 c=v[i]*vec2(.5,1.), h=i%3==0?vec2(.4,0.):vec2(0.,.4); s=max(s,bar(p,c-h,c+h,.085)); } return s; }
    vec3 dial(vec2 p, float k, float red, float ticks){ float r=length(p), a=(atan(p.x,-p.y)/6.2832+.5), t=(a-.125)/.75; a=clamp(t,0.,1.); vec3 c=vec3(0);
      float on=step(0.,t)*step(t,1.), q=a*ticks, d=abs(q-floor(q+.5))/ticks*.75*6.2832*r, big=mod(floor(q+.5),2.);
      c+=on*ink(abs(r-.385),.016)*mix(vec3(.05,.07,.1),a>red?vec3(1.,.05,.02):vec3(.1,.55,1.),step(a,k));
      c+=on*ink(d,.006)*step(r,.36)*step(mix(.3,.33,big),r)*(a>red?vec3(1.,.16,.1):vec3(.75,.8,.85));
      float z=(.125+.75*k)*6.2832; vec2 n=vec2(-sin(z),-cos(z)); c=mix(c,vec3(1.,.28,.06),bar(p,n*.05,n*.34,.009)); return mix(c,vec3(.05,.055,.06),ink(r,.055)); }
    void main(){ vec2 p=vP; vec3 c=vec3(.006,.007,.011);
      c+=dial(p-vec2(-1.,-.02),clamp(uV.x/260.,0.,1.),2.,13.)+dial(p-vec2(1.,-.02),clamp(uV.y,0.,1.),.86,7.);
      int n=int(uV.x+.5); vec2 q=p/.155-vec2(n>99?0.:n>9?-.775:-1.55,.35); float s=digit(q-vec2(1.55,0.),n%10)+(n>9?digit(q,n/10%10):0.)+(n>99?digit(q+vec2(1.55,0.),n/100%10):0.); c+=s*vec3(.85,.9,.95);
      for(int i=0;i<6;i++) c+=ink(length((p-vec2(-.2+.08*float(i),-.33))),i==int(uV.z)-1?.026:.011)*(i==int(uV.z)-1?vec3(.15,.6,1.):vec3(.2,.22,.25));
      gl_FragColor=vec4(c*uK,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
  GLOWS = /* glsl */ `uniform vec3 uC; void main(){ gl_FragColor=vec4(uC,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`;

/** fx: what flies off the car (fx.js); it draws in this layer's turn */
export function createCarView({ map, city, phone, fx = null, base = 'assets/drive' }) {
  const D = {
    state: 'idle',
    error: '',
    on: false,
    frames: 0,
    dirt: 0,
    shade: 1,
    paint: 'red',
    vehicle: 'car',
  };
  let T,
    scene,
    root,
    rig, // what is drawn: the car or a bus
    loader,
    keep,
    U,
    key,
    fill,
    rim,
    lamp,
    mCast,
    mBlur,
    marks,
    puffs,
    line,
    glow,
    M4,
    Mq,
    Mv,
    Ms,
    frame = null;
  const mats = {},
    rigs = {};
  const load = loadOnce(
    async () => {
      D.state = 'loading';
      T = await loadThree();
      const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/libs/meshopt_decoder.module.js'),
      ]);
      loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      const cu = city.U();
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
        tSpot: cu.tSpot,
        uSpot: cu.uSpot,
        tSh: { value: null },
        uShM: { value: new T.Matrix4() },
        uShK: { value: new T.Vector2() },
        uDirt: { value: 0 },
        uSpin: { value: 0 },
        uHeat: { value: 0 },
        uFloor: { value: 0 },
        uWheel: { value: 1 }, // the car's wheel ÷ this one: the tread is written for the car's
        uDay: { value: new T.Vector3() }, // daylight in a bus, and its lamps
        uLamps: { value: new T.Vector3() },
        uFlake: { value: new T.Vector3(1, 1, 1) },
      };
      keep = {
        blending: T.CustomBlending,
        blendSrc: T.SrcAlphaFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        blendSrcAlpha: T.ZeroFactor,
        blendDstAlpha: T.OneFactor,
      };
      const none = { uGlow: { value: new T.Vector3() } },
        phys = (o, kind = 'plain', own = none) => patch(T, new T.MeshPhysicalMaterial(o), kind, U, own);
      const G = (n) => {
          D[n] = { uGlow: { value: new T.Vector3() } };
          return D[n];
        },
        col = (r, g, b) => new T.Color().setRGB(r, g, b),
        pane = {
          color: col(0.012, 0.016, 0.018),
          metalness: 0,
          roughness: 0.02,
          transparent: true,
          depthWrite: false,
          ior: 1.5,
          side: T.DoubleSide,
          ...keep,
          blendSrc: T.OneFactor,
        },
        glowing = (r, g, b) =>
          new T.ShaderMaterial({
            uniforms: { uC: { value: new T.Vector3(r, g, b) } },
            side: T.DoubleSide,
            vertexShader: 'void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
            fragmentShader: GLOWS,
          });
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
        // a bus: lighter glass, whose reflections do not fade with it (they are added, not mixed in)
        window: phys({ ...pane, opacity: 0.44 }),
        screen: phys({ ...pane, opacity: 0.16 }),
        mirror: phys({ color: col(0.9, 0.91, 0.92), metalness: 1, roughness: 0.03, side: T.DoubleSide }),
        metal: phys({ color: col(0.5, 0.51, 0.53), metalness: 0.9, roughness: 0.36, side: T.DoubleSide }),
        inside: new T.ShaderMaterial({
          uniforms: U,
          side: T.DoubleSide,
          vertexShader:
            'attribute vec3 color; varying vec3 vO, vC; void main(){ vO=position; vC=color; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
          fragmentShader: INDOORS,
        }),
        strip: glowing(0.9, 0.92, 0.9),
        needle: glowing(0.9, 0.12, 0.04),
        gauge: new T.ShaderMaterial({
          uniforms: { uV: { value: new T.Vector3() }, uK: { value: 1 } }, // km/h, revs 0…1, gear
          side: T.DoubleSide,
          vertexShader:
            'varying vec2 vP; void main(){ vec3 q=position-vec3(.36,.935,.2); vP=vec2(-q.x,dot(q.yz,vec2(.9553,.2955)))/.108; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', // DIAL and UP in tools/blender/drivecar.py
          fragmentShader: GAUGE,
        }),
      });
      scene = new T.Scene();
      root = new T.Group();
      scene.add(root);
      // when the wheels turn fast, a veil over the spokes: what an eye or a camera sees
      mBlur = new T.ShaderMaterial({
        uniforms: U,
        vertexShader:
          'varying float vR; void main(){ vR=length(position.yz)/.236; gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.); }',
        fragmentShader:
          'varying float vR; uniform float uSpin,uNight; uniform vec3 uSky,uSunC; void main(){ float a=uSpin*.80*smoothstep(.16,.30,vR); vec3 c=mix(vec3(.05),vec3(.17,.175,.185),smoothstep(.25,.95,vR))*(uSky*1.3+uSunC*.35); gl_FragColor=vec4(c,a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        ...keep,
      });
      // the sun's shadow of the vehicle, pressed onto the road
      mCast = new T.ShaderMaterial({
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
      make();
      key = new T.DirectionalLight(0xffffff, 1);
      key.target.position.set(0, 0, 0);
      fill = new T.HemisphereLight(0xffffff, 0x222222, 1);
      rim = new T.DirectionalLight(0xffffff, 1);
      lamp = new T.PointLight(0xffc489, 0, 26, 1.6);
      scene.add(key, key.target, fill, rim, rim.target);
      root.add(lamp);
      setPaint(D.paint);
      if (!(await choose(D.vehicle)) && !(await choose('car'))) throw new Error(D.error);
      D.state = 'ready';
    },
    (why) => {
      D.state = 'failed';
      D.error = why;
      console.warn('[world] the car cannot be drawn:', why);
    },
  );
  function setPaint(n) {
    D.paint = PAINTS[n] ? n : 'red';
    if (!mats.paint) return;
    const c = PAINTS[D.paint];
    mats.paint.color.setRGB(...c);
    mats.paint.metalness = n === 'white' ? 0.15 : n === 'black' ? 0.5 : 0.62;
    const m = Math.max(...c);
    U.uFlake.value.set(...c.map((v) => (v / m) * 0.7 + 0.3));
  }

  /* ---------------- what is drawn: the car or a bus, each from its own file, fetched when it is first wanted ---------------- */
  /** the files are packed small: unpacked to plain metres, so that the surfaces can be written in metres */
  function metres(o) {
    const g = o.geometry,
      n = new T.BufferGeometry();
    n.setIndex(g.index);
    for (const [k, size] of [
      ['position', 3],
      ['normal', 3],
      ['uv', 2],
      ['color', 3],
    ]) {
      const a = g.attributes[k];
      if (!a) continue;
      const f = new Float32Array(a.count * size);
      for (let i = 0; i < a.count; i++) {
        f[size * i] = a.getX(i);
        f[size * i + 1] = a.getY(i);
        if (size > 2) f[size * i + 2] = a.getZ(i);
      }
      n.setAttribute(k, new T.BufferAttribute(f, size));
    }
    return n.applyMatrix4(o.matrixWorld);
  }
  /** relief and roughness at half the size: on a phone nobody sees it, and it saves 30 MB of graphics memory */
  function halve(t) {
    const c = document.createElement('canvas');
    c.width = t.image.width >> 1;
    c.height = t.image.height >> 1;
    c.getContext('2d').drawImage(t.image, 0, 0, c.width, c.height);
    t.image = c;
    t.needsUpdate = true;
  }
  async function build(name) {
    const K = vehicleOf(name),
      gltf = await loader.loadAsync(`${base}/${K.file}.glb${V}`),
      R = {
        name,
        K,
        body: new T.Group(),
        rest: new T.Group(), // wheels and the dark patch: they do not lean with the body
        sets: { wheel: { at: [0, 1, 2, 3].map((w) => ({ w })), list: [] } }, // which wheels a mesh is drawn for
        own: {},
        box: {},
        needles: {},
        sheets: new Set(), // its pictures
      };
    R.sets.front = { at: [{ w: 0 }, { w: 1 }], list: [] };
    R.sets.rear = {
      at: K.axles.slice(1).flatMap((z) => [
        { w: 2, z },
        { w: 3, z },
      ]),
      list: [],
    };
    R.sets.caliper = { at: R.sets.wheel.at, list: [] };
    gltf.scene.updateMatrixWorld(true);
    const rough = [],
      instanced = (set, g, m, order) => {
        const q = new T.InstancedMesh(g, m, set.at.length);
        if (set.matrix) q.instanceMatrix = set.matrix;
        else (set.matrix = q.instanceMatrix).setUsage(T.DynamicDrawUsage);
        q.frustumCulled = false;
        q.renderOrder = order;
        set.list.push(q);
        R.rest.add(q);
      },
      plain = (to, g, m, order) => {
        const q = new T.Mesh(g, m);
        q.frustumCulled = false;
        q.renderOrder = order;
        to.add(q);
        return q;
      },
      lit = (o, k) => {
        R.own[k] ||= new T.ShaderMaterial({
          uniforms: { tS: { value: o.material.map }, uK: { value: 1 } },
          side: T.DoubleSide,
          vertexShader:
            'varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
          fragmentShader: LIT,
        });
        return R.own[k];
      },
      painted = (o) => {
        const q = o.material;
        for (const t of [q.map, q.normalMap, q.roughnessMap]) {
          if (!t) continue;
          t.anisotropy = phone ? 2 : 8;
          if (phone && t !== q.map) halve(t);
          R.sheets.add(t);
        }
        return (R.own.livery ||= patch(
          T,
          new T.MeshPhysicalMaterial({
            map: q.map,
            normalMap: q.normalMap,
            roughnessMap: q.roughnessMap,
            metalnessMap: q.metalnessMap,
            roughness: 1,
            metalness: 1,
            clearcoat: 1,
            clearcoatRoughness: 0.05,
            side: T.DoubleSide,
          }),
          'livery',
          U,
          { uGlow: { value: new T.Vector3() } },
        ));
      };
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const [part, ...more] = o.name.split('_'),
        kind = more.join('_').replace(/\d+$/, ''),
        g = metres(o),
        m =
          kind === 'livery'
            ? painted(o)
            : /^(led|dial|screenlit)$/.test(kind)
              ? lit(o, kind)
              : (K.noun === 'bus' && kind === 'glass' && mats.window) || mats[kind] || mats.trim;
      if (part === 'cast')
        rough.push([g, kind]); // rough copies, only for the shadow
      else if (part === 'body') {
        plain(R.body, g, m, /^(glass|screen)$/.test(kind) ? 6 : 2);
        if (/head|tail/.test(kind)) {
          g.computeBoundingBox();
          R.box[kind] = g.boundingBox.clone();
        }
      } else if (part === 'steer') {
        // the steering wheel: its hub points along +Y in the file
        const [, ay, az] = K.steer.axis;
        if (!R.wheel) R.body.add((R.wheel = new T.Group()));
        plain(R.wheel, g, m, 2);
        R.wheel.position.set(...K.steer.at);
        R.wheel.position.z -= K.from;
        R.hub = new T.Quaternion().setFromRotationMatrix(
          new T.Matrix4().makeBasis(
            new T.Vector3(-1, 0, 0),
            new T.Vector3(0, ay, az),
            new T.Vector3(0, az, -ay),
          ),
        );
      } else if (kind === 'needle') {
        const q = plain(R.body, g, mats.needle, 2),
          { up, out } = K.dials;
        q.position.set(...K.needles[part === 'speed' ? 0 : 1]);
        q.position.z -= K.from;
        R.face = new T.Quaternion().setFromRotationMatrix(
          new T.Matrix4().makeBasis(
            new T.Vector3(-1, 0, 0),
            new T.Vector3(...out),
            new T.Vector3(...up.map((v) => -v)),
          ),
        );
        R.needles[part] = q;
      } else if (R.sets[part]) instanced(R.sets[part], g, m, 1);
    });
    for (const [g, kind] of rough) {
      const set = { tyre: R.sets.wheel, front: R.sets.front, rear: R.sets.rear }[kind];
      if (set) instanced(set, g, mCast, 0);
      else plain(R.body, g, mCast, 0);
    }
    if (R.sets.wheel.list.length) {
      R.blurs = { at: R.sets.wheel.at, list: [] };
      instanced(R.blurs, new T.CircleGeometry(0.236, 40).rotateY(Math.PI / 2), mBlur, 3);
    }
    // the soft dark patch right under it
    const hw = K.W / 2 + 0.525,
      hl = K.L / 2 + 0.65,
      n = (v) => v.toFixed(3);
    R.blob = plain(
      R.rest,
      new T.PlaneGeometry(2 * hw, 2 * hl, 6, Math.round(hl * 3.6)).rotateX(-Math.PI / 2),
      new T.ShaderMaterial({
        uniforms: U,
        transparent: true,
        depthWrite: false,
        ...keep,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
        vertexShader: `varying vec2 vQ; ${HILLS} void main(){ vQ=position.xz/vec2(${n(hw)},${n(hl)}); vec4 w=modelMatrix*vec4(position,1.); w.y=hgt(w.xz)+.03; gl_Position=lift(projectionMatrix*viewMatrix*w); }`,
        fragmentShader: `varying vec2 vQ; uniform float uNight; void main(){ vec2 d=smoothstep(vec2(1.),vec2(${n(1 - 0.7975 / hw)},${n(1 - 1.064 / hl)}),abs(vQ)); gl_FragColor=vec4(.012,.013,.016,d.x*d.y*.66); }`,
      }),
      -1,
    );
    return R;
  }
  /** draws another vehicle. False when its file does not come: then it goes on drawing what it drew */
  let asked = 0;
  const builds = {}; // on their way: whoever asks for the same one again waits for the first
  async function choose(name) {
    const n = ++asked;
    try {
      rigs[name] ||= await (builds[name] ||= build(name).finally(() => delete builds[name]));
      if (n !== asked) return false; // another one was chosen while this one was fetched
    } catch (e) {
      if (n !== asked) return false;
      D.error = String((e && e.message) || e);
      console.warn(`[world] the ${vehicleOf(name).noun} cannot be drawn:`, D.error);
      return false;
    }
    if (rig) {
      root.remove(rig.body, rig.rest);
      if (rig !== rigs[name]) for (const t of rig.sheets) t.dispose(); // off the graphics card; they come back by themselves
    }
    rig = rigs[name];
    root.add(rig.body, rig.rest);
    rig.body.add(glow);
    U.uWheel.value = VEHICLES.car.wheelR / rig.K.wheelR;
    D.vehicle = name;
    D.rig = rig;
    last = [null, null, null, null];
    return true;
  }

  /* ---------------- tyre marks, smoke, the line to follow, lamp glare ---------------- */
  let markAt = 0,
    markN = 0,
    last = [null, null, null, null],
    puffAt = 0;
  const pool = [];
  function make() {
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
    const w = rig.K.wheelW * (i > 1 && rig.K.noun === 'bus' ? 1.06 /* twin tyres */ : 0.46),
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
  /** f: { pose, car, mx, my (the drive's anchor, mercator), lights, brake, dt, lampK, lampAt, seat (seen from the driver's seat) } */
  function set(f) {
    frame = f;
  }
  const B = {};
  function placeWheels(f) {
    B.l ||= new T.Quaternion(0, 0, -Math.SQRT1_2, Math.SQRT1_2);
    B.r ||= B.l.clone().multiply(new T.Quaternion(0, 1, 0, 0));
    B.ax ||= new T.Vector3();
    B.off ||= new T.Vector3();
    B.up ||= new T.Vector3(0, 1, 0);
    B.q2 ||= new T.Quaternion();
    const qb = rig.body.quaternion,
      where = (at, out) => {
        const w = f.pose.w[at.w];
        Mv.fromArray(w.p);
        if (at.z !== undefined) Mv.z = at.z; // one axle in the physics, two in the picture
        Mv.applyQuaternion(qb).add(B.o);
        Mq.fromArray(w.q);
        B.ax.set(0, 1, 0).applyQuaternion(Mq); // the axle, to the right, in the vehicle's frame
        // upright: turned with the steering, but not rolling
        B.q2.setFromAxisAngle(B.up, Math.atan2(B.ax.z, -B.ax.x) + (at.w % 2 ? Math.PI : 0)).premultiply(qb);
        if (out) Mv.add(B.off.set(out, 0, 0).applyQuaternion(B.q2));
        Mq.multiply(at.w % 2 ? B.r : B.l).premultiply(qb);
      },
      put = (set, still, out = 0) => {
        if (!set || !set.list.length) return;
        set.at.forEach((at, k) => {
          where(at, out);
          set.list[0].setMatrixAt(k, M4.compose(Mv, still ? B.q2 : Mq, Ms));
        });
        set.matrix.needsUpdate = true;
      };
    for (const k of ['wheel', 'front', 'rear']) put(rig.sets[k]);
    put(rig.sets.caliper, true);
    put(rig.blurs, true, 0.105);
  }
  /** the driver's place: the steering wheel turns, the needles show speed and revs */
  function dash(c) {
    B.y ||= new T.Vector3(0, 1, 0);
    const turn = (o, base, a) => o.quaternion.copy(base).multiply(B.q2.setFromAxisAngle(B.y, a)),
      K = rig.K;
    if (rig.wheel) turn(rig.wheel, rig.hub, -c.steer * K.steer.turns);
    if (K.noun === 'car')
      mats.gauge.uniforms.uV.value.set(Math.abs(c.fwd) * 3.6, c.rpm / K.revs, c.gear || 0);
    for (const [k, v] of [
      ['speed', (Math.abs(c.fwd) * 3.6) / 100],
      ['revs', c.rpm / 3000],
    ])
      if (rig.needles[k])
        turn(rig.needles[k], rig.face, ((225 - 270 * Math.min(1.04, Math.max(0, v))) * Math.PI) / 180);
  }
  function render(gl) {
    const v = city.C.view,
      f = frame;
    if (!D.on || !v || !f || !rig || D.state !== 'ready') return;
    const c = f.car,
      dt = f.dt || 0.016,
      night = v.night,
      look = city.C.light;
    root.position.set((f.mx - v.origin.x) / v.s, 0, (f.my - v.origin.y) / v.s);
    const { K, body, blob } = rig;
    body.quaternion.fromArray(f.pose.q);
    B.o ||= new T.Vector3();
    B.o.set(f.pose.x, f.pose.y, f.pose.z);
    body.position.set(0, -K.rest, K.from).applyQuaternion(body.quaternion).add(B.o);
    placeWheels(f);
    dash(c);
    const g = f.ground,
      up = Math.abs(1 - 2 * (f.pose.q[0] ** 2 + f.pose.q[2] ** 2)),
      yaw = Math.atan2(c.f ? c.f[0] : 0, c.f ? c.f[2] : 1);
    const mid = (K.nose + K.tail) / 2;
    blob.position.set(f.pose.x + Math.sin(yaw) * mid, 0, f.pose.z + Math.cos(yaw) * mid);
    blob.rotation.set(0, yaw, 0);
    blob.visible = up > 0.7 && f.pose.y - g < K.rest + 0.52;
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
    if (rig.own.livery) rig.own.livery.envMapIntensity = ei;
    // from the driver's seat the panes are clear: what they mirror there is the dark inside
    for (const [k, out, seat] of [
      ['glass', 0.62, 0.06],
      ['window', 0.44, 0.1],
      ['screen', 0.16, 0.03],
    ]) {
      mats[k].opacity = f.seat ? seat : out;
      if (f.seat) mats[k].envMapIntensity *= 0.1;
      mats[k].specularIntensity = f.seat ? 0.15 : 1;
    }
    const on = f.lights ? 1 : 0,
      blink = f.turn && (U.uT.value * 1.5) % 1 < 0.55 ? 1 : 0;
    D.head.uGlow.value.set(1, 0.97, 0.9).multiplyScalar(on ? (night ? 5 : 2.6) : 0.55);
    D.tail.uGlow.value.set(1, 0.035, 0.02).multiplyScalar(f.brake ? 4.2 : on ? 0.9 : 0.05);
    D.turn.uGlow.value.set(1, 0.36, 0.02).multiplyScalar(blink * 3);
    mats.gauge.uniforms.uK.value = 1.1 - 0.7 * night;
    if (K.noun === 'bus') {
      const lamps = on * night;
      U.uDay.value.copy(U.uSky.value).multiplyScalar(1.15).addScaledVector(U.uSunC.value, 0.14);
      U.uLamps.value.set(1, 0.95, 0.86).multiplyScalar(0.62 * lamps);
      mats.strip.uniforms.uC.value
        .set(1, 0.97, 0.9)
        .multiplyScalar(0.55 * (1 - night) * Math.min(1, U.uSky.value.y * 1.6) + 2.2 * lamps + 0.03);
      const k = (1 - night) * 1 + night * 0.3;
      mats.needle.uniforms.uC.value.set(0.9, 0.12, 0.04).multiplyScalar(k);
      rig.own.led.uniforms.uK.value = 3.2 - 1.6 * night;
      rig.own.dial.uniforms.uK.value = k;
      rig.own.screenlit.uniforms.uK.value = k * 1.3;
    }
    {
      const a = glow.geometry.attributes,
        h = rig.box.head,
        t = rig.box.tail,
        hy = K.glare ? K.glare[0] : (h.min.y + h.max.y) / 2,
        ty = K.glare ? K.glare[1] : 1.1,
        hx = h.max.x * 0.82,
        tx = t.max.x * 0.72,
        s = on * (night ? 0.55 : 0.1),
        k = f.brake ? 0.42 + 0.2 * night : on * 0.22 * night;
      a.iP.array.set([
        hx,
        hy,
        h.max.z,
        0.55,
        -hx,
        hy,
        h.max.z,
        0.55,
        tx,
        ty,
        t.min.z,
        0.42,
        -tx,
        ty,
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
    // what goes along with the camera, for the motion blur: the vehicle's own box
    const [q0, q1, q2, q3] = f.pose.q,
      turned = new Float32Array([
        1 - 2 * (q1 * q1 + q2 * q2),
        2 * (q0 * q1 - q3 * q2),
        2 * (q0 * q2 + q3 * q1),
        2 * (q0 * q1 + q3 * q2),
        1 - 2 * (q0 * q0 + q2 * q2),
        2 * (q1 * q2 - q3 * q0),
        2 * (q0 * q2 - q3 * q1),
        2 * (q1 * q2 + q3 * q0),
        1 - 2 * (q0 * q0 + q1 * q1),
      ]),
      high = K.noun === 'bus' ? 2.4 : 0.95;
    B.o.set(0, high - K.rest - 0.2, mid).applyQuaternion(body.quaternion);
    v.box = {
      at: [root.position.x + f.pose.x + B.o.x, f.pose.y + B.o.y, root.position.z + f.pose.z + B.o.z],
      half: [1.45, high + 0.15, Math.abs(K.nose - K.tail) / 2 + 0.25],
      turn: turned,
    };
    const r = sharedRenderer(T, map, gl);
    r.shadowMap.enabled = false;
    takeOver(r, gl, { tone: T.ACESFilmicToneMapping, exposure: v.exposure });
    r.clearStencil();
    r.render(scene, v.cam);
    D.info = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    if (fx) {
      const lamps = night ? 0.25 + 0.75 * (f.lampK || 0) : 0;
      fx.draw(
        gl,
        v.cam,
        root.position,
        litWhite(U.uSky.value.toArray(), U.uSunC.value.toArray(), v.exposure, lamps),
      );
    }
    r.resetState();
    D.frames++;
  }
  function attach() {
    if (D.state === 'ready' && D.on) addLayer3d(map, { id: CAR_LAYER, render });
  }
  const detach = () => removeLayer(map, CAR_LAYER);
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
    choose,
    setOn(v) {
      D.on = v;
      if (v) attach();
      else detach();
    },
  };
}
