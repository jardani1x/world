/* The Earth from space: a MapLibre custom layer over its own globe, shaded like the Blender render
   (tools/blender/stills.py): NASA colour, relief, sea glint, real cloud cover, city lights on the night
   side and an atmosphere. It hands over to live satellite tiles as you zoom in. */
import { loadThree, sharedRenderer, takeOver, eyeOf } from '../gl.js';
import { smooth } from '../util.js';

export const GLOBE_LAYER = 'photo-globe';
const FADE = [3.4, 5.0]; // zoom range in which satellite tiles take over
const BALL_V = /* glsl */ `uniform float uR; varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position*uR,1.); }`;
/* unit sphere, y north, longitude 0 at +z, longitude 90 E at +x (MapLibre's globe frame) */
const EARTH_F = /* glsl */ `uniform sampler2D tDay,tNight,tCloud,tRelief; uniform vec3 uEye,uSun; uniform float uFade,uCloud,uGain,uCity; varying vec3 vP;
  const float PI=3.14159265;
  vec2 ll(vec3 p){ return vec2(atan(p.x,p.z)/(2.*PI)+.5, asin(clamp(p.y,-1.,1.))/PI+.5); }
  vec4 tex(sampler2D t, vec2 u){ vec2 a=vec2(dFdx(u.x),dFdy(u.x)); vec2 f=vec2(fract(u.x+.5)); vec2 b=vec2(dFdx(f.x),dFdy(f.x)); vec2 g=abs(a.x)+abs(a.y)<abs(b.x)+abs(b.y)+1e-6?a:b; return textureGrad(t,vec2(u.x,1.-u.y),vec2(g.x,-dFdx(u.y)),vec2(g.y,-dFdy(u.y))); }
  void main(){ vec3 N=normalize(vP), V=normalize(uEye-vP); vec2 u=ll(N); vec3 E=normalize(vec3(N.z,0.,-N.x)+1e-6), Nn=cross(N,E); vec3 rl=tex(tRelief,u).rgb; vec2 nm=(rl.rg*2.-1.); float sea=rl.b;
    vec3 n=normalize(N+(E*nm.x+Nn*nm.y)*1.15*(1.-sea)); float mu=dot(N,uSun), day=smoothstep(-.06,.22,mu), nl=max(0.,dot(n,uSun))*smoothstep(-.02,.12,mu); vec3 a=pow(tex(tDay,u).rgb,vec3(2.2)); a=mix(a*1.45,a*vec3(.62,.80,.95)*.85,sea);
    vec3 off=normalize(N+(uSun-N*mu)*.0045/max(.25,mu)); float cs=tex(tCloud,ll(off)).r*uCloud, c=tex(tCloud,u).r*uCloud; c=smoothstep(.04,.95,c); vec3 sunC=mix(vec3(1.35,.62,.30),vec3(1.12,1.05,.98),smoothstep(-.02,.38,mu)); vec3 amb=vec3(.035,.05,.085)*day;
    vec3 col=a*(sunC*nl*uGain*(1.-.72*smoothstep(.1,.9,cs))+amb*1.6); vec3 H=normalize(V+uSun); float nh=max(0.,dot(normalize(N+(E*nm.x+Nn*nm.y)*.0),H)), fr=.02+.98*pow(1.-max(0.,dot(N,V)),5.); col+=sea*sunC*day*(pow(nh,90.)*.30+pow(nh,14.)*.05)*(1.-cs*.85); col+=sea*fr*vec3(.16,.27,.46)*day*.55;
    vec3 cc=vec3(.97,.98,1.)*(sunC*(max(0.,mu)*.92+.06)*smoothstep(-.05,.12,mu)*uGain*.80+amb*2.2); col=mix(col,cc,c*.93);
    float dark=1.-smoothstep(-.16,.05,mu); float li=tex(tNight,u).r; col+=pow(li,1.55)*vec3(1.,.70,.38)*2.4*dark*uCity*(1.-c*.75); col+=a*vec3(.020,.028,.050)*dark;
    float rim=1.-max(0.,dot(N,V)); vec3 air=mix(vec3(.95,.42,.16),vec3(.22,.46,1.),smoothstep(-.05,.30,mu)); float dayA=mix(day,smoothstep(-.24,.16,mu),smoothstep(.55,.95,rim)); air=mix(air,mix(vec3(1.,.42,.15),vec3(.25,.52,1.),smoothstep(-.10,.24,mu)),smoothstep(.55,.95,rim)); col=mix(col,air*dayA,clamp(pow(rim,2.6)*.80+.035*day,0.,.9)); gl_FragColor=vec4(col,uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
const AIR_F = /* glsl */ `uniform vec3 uEye,uSun; uniform float uFade,uR; varying vec3 vP;
  void main(){ vec3 ro=uEye, rd=normalize(vP*uR-uEye); float b=dot(ro,rd); vec3 p=ro-rd*b; float h=length(p); float t=clamp((h-1.)/(uR-1.),0.,1.); vec3 n=p/h; float mu=dot(n,uSun); float dens=exp(-t*5.2)*(1.-t)*smoothstep(.975,.995,h); vec3 air=mix(vec3(1.,.36,.12),vec3(.25,.52,1.),smoothstep(-.10,.24,mu)); float day=smoothstep(-.24,.16,mu); vec3 col=air*dens*day*1.35; col=1.-exp(-col*1.6); col=pow(col,vec3(1./2.2))*uFade; gl_FragColor=vec4(col,max(col.r,max(col.g,col.b))); }`;

/** the sun stands over the viewer's shoulder by day; in dark mode it has nearly set, leaving a lit rim and the city lights */
export function sunFor(eye, look, out) {
  const l = Math.hypot(...eye),
    v = eye.map((q) => q / l),
    h = Math.hypot(v[0], v[2]),
    e = h > 1e-3 ? [v[2] / h, 0, -v[0] / h] : [1, 0, 0],
    n = [v[1] * e[2] - v[2] * e[1], v[2] * e[0] - v[0] * e[2], v[0] * e[1] - v[1] * e[0]],
    k = look === 'night' ? [-0.56, -0.8, 0.22] : [0.8, -0.52, 0.3];
  return out.set(...[0, 1, 2].map((i) => v[i] * k[0] + e[i] * k[1] + n[i] * k[2])).normalize();
}

export function createGlobe({ map, phone, base = 'assets/photo', onState = () => {} }) {
  const E = { state: 'idle', look: 'day', on: true, clouds: true, frames: 0 };
  let T,
    scene,
    cam,
    U,
    loading = null,
    m1,
    m2;
  async function tex(n, srgb) {
    const im = await new Promise((ok, no) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = () => no(new Error(`${n} did not load`));
        i.src = `${base}/earth/${n}.webp`;
      }),
      t = new T.Texture(im);
    t.flipY = false;
    t.wrapS = T.RepeatWrapping;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.anisotropy = phone ? 4 : 8;
    t.needsUpdate = true;
    void srgb;
    return t;
  }
  function load() {
    if (loading) return loading;
    E.state = 'loading';
    return (loading = (async () => {
      T = await loadThree();
      const s = phone ? '4k' : '8k',
        h = phone ? '2k' : '4k';
      const [d, n, c, r] = await Promise.all([
        tex(`day_${s}`),
        tex(`night_${h}`),
        tex(`clouds_${h}`),
        tex(`relief_${h}`),
      ]);
      U = {
        tDay: { value: d },
        tNight: { value: n },
        tCloud: { value: c },
        tRelief: { value: r },
        uEye: { value: new T.Vector3() },
        uSun: { value: new T.Vector3(0, 0, 1) },
        uFade: { value: 1 },
        uCloud: { value: 1 },
        uGain: { value: 1.55 },
        uCity: { value: 1 },
      };
      scene = new T.Scene();
      cam = new T.Camera();
      cam.matrixAutoUpdate = false;
      cam.matrixWorldAutoUpdate = false;
      const g = new T.SphereGeometry(1, 192, 96);
      m1 = new T.Mesh(
        g,
        new T.ShaderMaterial({
          vertexShader: BALL_V,
          fragmentShader: EARTH_F,
          uniforms: { ...U, uR: { value: 1.0008 } },
          transparent: true,
          depthTest: false,
          depthWrite: false,
        }),
      );
      m2 = new T.Mesh(
        g,
        new T.ShaderMaterial({
          vertexShader: BALL_V,
          fragmentShader: AIR_F,
          uniforms: { ...U, uR: { value: 1.045 } },
          side: T.BackSide,
          transparent: true,
          blending: T.CustomBlending,
          blendSrc: T.OneFactor,
          blendDst: T.OneMinusSrcAlphaFactor,
          blendSrcAlpha: T.OneFactor,
          blendDstAlpha: T.OneMinusSrcAlphaFactor,
          depthTest: false,
          depthWrite: false,
        }),
      );
      for (const m of [m1, m2]) {
        m.frustumCulled = false;
        scene.add(m);
      }
      m2.renderOrder = -1;
      E.state = 'ready';
      attach();
      map.triggerRepaint();
      onState(E);
    })().catch((e) => {
      E.state = 'failed';
      E.error = String(e.message || e);
      console.warn('[world] photoreal globe unavailable:', E.error);
      onState(E);
    }));
  }
  function attach() {
    if (E.state !== 'ready' || !E.on) return;
    try {
      if (map.getLayer(GLOBE_LAYER)) return;
      const b = (map.getStyle().layers.find((l) => l.type === 'symbol') || {}).id;
      map.addLayer({ id: GLOBE_LAYER, type: 'custom', renderingMode: '3d', render }, b);
    } catch (e) {
      /* style.load calls attach() again */
    }
  }
  function render(gl, args) {
    const z = map.getZoom(),
      tr = map.transform;
    if (!tr.isGlobeRendering || z > FADE[1]) return;
    const f = 1 - smooth(FADE[0], FADE[1], z);
    if (f <= 0) return;
    const P = new T.Matrix4().fromArray(args.defaultProjectionData.mainMatrix),
      eye = eyeOf(P.elements);
    cam.matrixWorld.makeTranslation(...eye);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.projectionMatrix.copy(P).multiply(cam.matrixWorld);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    U.uEye.value.fromArray(eye);
    sunFor(eye, E.look, U.uSun.value);
    U.uFade.value = f;
    U.uCloud.value = E.clouds ? smooth(4.6, 2.6, z) || (z < 2.6 ? 1 : 0) : 0;
    const r = sharedRenderer(T, map, gl);
    r.shadowMap.enabled = false;
    takeOver(r, gl, { tone: T.ACESFilmicToneMapping, exposure: 1.0 });
    r.render(scene, cam);
    r.resetState();
    E.frames++;
  }
  return {
    load,
    attach,
    E,
    setLook(l) {
      E.look = l;
      map.triggerRepaint();
    },
    setOn(v) {
      E.on = v;
      if (!v) {
        try {
          if (map.getLayer(GLOBE_LAYER)) map.removeLayer(GLOBE_LAYER);
        } catch (e) {
          /* mid-swap */
        }
      } else attach();
    },
  };
}
