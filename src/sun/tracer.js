/* Ray tracing on the graphics chip. For every dot of the streets: a ray to the sun (or moon), aimed at a random spot on its disc, so
   shadows are sharp at a wall's foot and soften with distance, as real ones do; and a ray into the open sky, which darkens courtyards
   and narrow lanes and brings back light from sunlit walls. Each frame adds one pair of rays per dot to the ones before, so the
   picture settles in about a second when the view stands still. Water and glass follow one more ray, to see what they mirror.

   What the rays meet: the walls of every building around the view (rays.js), exactly as drawn, without a grid of dots in between.
   Trees, landmarks and cars are not in there; their shadows come from the ordinary shadow map. */
import { SEG_W } from './rays.js';

/** walking the grid. uGrid: corner x, z, squares per metre, squares per side; uTall: the highest wall */
export const WALK = /* glsl */ `
  uniform highp sampler2D tSeg, tGrid; uniform highp vec4 uGrid; uniform highp float uTall;
  vec4 seg(int i){ return texelFetch(tSeg, ivec2(i%${SEG_W}, i/${SEG_W}), 0); }
  /* distance to the first wall, or -1; w = which one. any: stop at whatever is in the way */
  float march(vec3 o, vec3 d, float far, bool any, out int w){
    w=-1; vec2 e=abs(d.xz); if(e.x+e.y<1e-4||uGrid.w<1.) return -1.;
    vec2 dd=vec2(e.x<1e-6?1e-6:d.x, e.y<1e-6?1e-6:d.z), g=(o.xz-uGrid.xy)*uGrid.z, s=sign(dd), one=1./(uGrid.z*abs(dd)), nx=(floor(g)+max(s,0.)-g)/(uGrid.z*dd);
    ivec2 c=ivec2(floor(g)), st=ivec2(s); int n=int(uGrid.w); float t=0., best=1e9;
    for(int k=0;k<200;k++){
      if(c.x<0||c.y<0||c.x>=n||c.y>=n) break; float out_=min(nx.x,nx.y), ya=o.y+d.y*t, yb=o.y+d.y*out_; if(d.y>=0.&&ya>uTall) break;
      vec4 q=texelFetch(tGrid,c,0);
      if(q.y>.5&&min(ya,yb)<q.z){ int a=int(q.x+.5), b=a+int(q.y+.5);
        for(int i=a;i<b;i++){ vec4 p=seg(i*2); vec2 v=p.zw-p.xy, r=p.xy-o.xz; float den=d.x*v.y-d.z*v.x, T=(r.x*v.y-r.y*v.x)/den, u=(r.x*d.z-r.y*d.x)/den;
          if(T>.002&&T<far&&T<best&&u>=0.&&u<=1.){ float y=o.y+d.y*T; vec4 h=seg(i*2+1); if(y>h.x&&y<h.y){ best=T; w=i; if(any) return T; } } } }
      if(best<=out_||out_>far) break; t=out_; if(nx.x<nx.y){ nx.x+=one.x; c.x+=st.x; } else { nx.y+=one.y; c.y+=st.y; } }
    return w<0?-1.:best; }
  vec3 wallTint(float p){ vec3 c=vec3(mod(p,256.),mod(floor(p/256.),256.),floor(p/65536.))/255.; return c*c; }`;

/** for the things that stand in the streets (trees, people, cars): is this spot in the sun? One picture of the whole area, by rays */
export const SPOT = /* glsl */ `uniform sampler2D tSpot; uniform vec4 uSpot; float spot(vec2 p){ if(uSpot.w<.5) return 1.; vec2 q=(p-uSpot.xy)*uSpot.z; if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) return 1.; return texture2D(tSpot,q).r; }`;

/** for walls and ground: what the rays found for this dot of the screen, picked from the neighbours that lie at the same distance.
    rgb: light from around, 1 = open sky; a: share of the sun's disc in view */
export const FOUND = /* glsl */ `uniform sampler2D tRt, tRtD; uniform vec4 uRt; uniform vec2 uRtZ;
  vec4 found(){ if(uRt.z<.5) return vec4(1.); vec2 q=gl_FragCoord.xy*uRt.xy-.5, b=floor(q), f=q-b; float d=1./gl_FragCoord.w, sum=0.; vec4 c=vec4(0.); ivec2 top=textureSize(tRt,0)-1;
    for(int i=0;i<4;i++){ vec2 o=vec2(float(i&1),float(i>>1)); ivec2 p=clamp(ivec2(b+o),ivec2(0),top); float z=uRtZ.y/(texelFetch(tRtD,p,0).r*2.-1.-uRtZ.x); vec2 m=mix(1.-f,f,o); float w=(m.x*m.y+.002)/(1.+pow(abs(z-d)/(d*.012+.05),2.)*4.)+1e-6; c+=texelFetch(tRt,p,0)*w; sum+=w; }
    c/=sum; c=mix(vec4(1.),c,uRt.w); return c; }`;

/** for water and glass: the building a mirrored ray meets. → rgb its light, a: 1 if there is one */
export const MIRROR = /* glsl */ `uniform float uRtOn;
  vec4 mirrored(vec3 o, vec3 d, vec3 sun, vec3 sunC, vec3 sky, float night){ if(uRtOn<.5) return vec4(0.); int w; float t=march(o,d,900.,false,w); if(t<0.) return vec4(0.);
    vec4 p=seg(w*2), h=seg(w*2+1); vec3 q=o+d*t; vec2 e=p.zw-p.xy; float L=length(e), u=dot(q.xz-p.xy,e)/L; vec2 n=vec2(e.y,-e.x)/L; if(dot(n,d.xz)>0.) n=-n;
    vec3 a=wallTint(h.z), c=a*(sunC*max(0.,dot(n,sun.xz))*spot(q.xz+n*1.5)+sky*.85); vec2 k=vec2(u/3.1,q.y/3.4), cell=floor(k), f=fract(k); float far=smoothstep(.35,1.2,t*.004), pane=mix(step(.24,f.x)*step(f.x,.80)*step(.28,f.y)*step(f.y,.86),.32,far);
    vec3 z=fract(vec3(cell.xyx+h.y)*.1031); z+=dot(z,z.yzx+33.33); float r=fract((z.x+z.y)*z.z); c=mix(c,c*.35+sky*.12,pane); c+=night*pane*mix(step(.66,r),.34,far)*vec3(1.,.72,.42)*.55; return vec4(c,1.); }`;

/** what is drawn on this layer as well is seen by the first look */
export const LAYER = 1;
const FULL = 'varying vec2 vQ; void main(){ vQ=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }';
const LOOKUP = /* glsl */ `precision highp float; precision highp int; varying vec2 vQ; uniform highp sampler2D tD; uniform sampler2D tN; uniform vec2 uZ; uniform mat4 uInv;
  float away(ivec2 p){ return uZ.y/(texelFetch(tD,p,0).r*2.-1.-uZ.x); }`;

export function createTracer({ T, U, phone }) {
  const R = {
    ok: true,
    on: false,
    scale: phone ? 0.34 : 0.5,
    n: 0, // frames gathered since the view last moved
    enough: phone ? 40 : 56,
    frames: 0,
    ms: 0,
    grid: null,
  };
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2)),
    flat = new T.Scene(),
    eye = new T.Camera();
  quad.frustumCulled = false;
  flat.add(quad);
  const none = new T.DataTexture(new Float32Array(4), 1, 1, T.RGBAFormat, T.FloatType);
  none.needsUpdate = true;
  // read by the streets' own materials as well; all zero = not there yet (a new Vector4 would end in 1)
  const S = {
    tSeg: { value: none },
    tGrid: { value: none },
    uGrid: { value: new T.Vector4(0, 0, 0, 0) },
    uTall: { value: 0 },
    tSpot: { value: none },
    uSpot: { value: new T.Vector4(0, 0, 0, 0) },
    tRt: { value: none },
    tRtD: { value: none },
    uRt: { value: new T.Vector4(0, 0, 0, 0) },
    uRtZ: { value: new T.Vector2(0, 1) },
    uRtOn: { value: 0 },
  };
  const pass = (fragmentShader, uniforms) =>
    new T.ShaderMaterial({
      vertexShader: FULL,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: T.NoBlending,
    });
  /* the first look: how far away every dot is, and which way its surface faces */
  const mask = new T.ShaderMaterial({
    vertexShader:
      'uniform float uGrow; varying vec3 vN; void main(){ vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position.x,position.y*uGrow,position.z,1.); }',
    fragmentShader: 'varying vec3 vN; void main(){ gl_FragColor=vec4(normalize(vN)*.5+.5,1.); }',
    uniforms: { uGrow: U.uGrow },
    side: T.DoubleSide,
    toneMapped: false,
    blending: T.NoBlending,
  });
  const floor = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).scale(9000, 1, 9000), mask);
  floor.frustumCulled = false;
  floor.layers.set(LAYER);
  const own = {
    tD: { value: none },
    tN: { value: none },
    uZ: S.uRtZ,
    uInv: { value: new T.Matrix4() },
    uEye: U.uEye,
  };
  const trace = pass(
    /* glsl */ `${LOOKUP} ${WALK} ${SPOT}
  uniform vec3 uEye,uSun,uSunC,uSky; uniform float uDisc,uSeed,uMix; uniform vec2 uSize; uniform sampler2D tSky, tOld; uniform highp sampler2D tOldD; uniform mat4 uWas; uniform vec2 uWasZ; uniform vec3 uWasEye;
  float dots(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
  float rnd(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec4 N=texelFetch(tN,p,0); if(N.a<.5){ gl_FragColor=vec4(1.); return; }
    vec4 h=uInv*vec4((gl_FragCoord.xy/uSize)*2.-1.,texelFetch(tD,p,0).r*2.-1.,1.); vec3 r=h.xyz/h.w, w=uEye+r, n=normalize(N.xyz*2.-1.); if(dot(n,r)>0.) n=-n; float away_=length(r); vec3 o=w+n*(.04+away_*.0006);
    vec2 g=gl_FragCoord.xy; vec4 x=fract(vec4(dots(g),rnd(g+17.),dots(g.yx+31.),rnd(g+71.))+uSeed*vec4(.7548776662,.5698402910,.6180339887,.3247179572));
    // the sun: a ray to a random spot on its disc
    float sun=0.; int k; if(dot(n,uSun)>0.){ vec3 a=normalize(cross(uSun,vec3(.0,1.,.001))), b=cross(uSun,a); float q=sqrt(x.x)*uDisc, f=x.y*6.2831853; vec3 l=normalize(uSun+(a*cos(f)+b*sin(f))*q); sun=march(o,l,2400.,true,k)<0.?1.:0.; }
    // the surroundings: a ray in any direction, straight ahead more often than sideways
    vec3 a=normalize(abs(n.y)<.9?cross(n,vec3(0.,1.,0.)):cross(n,vec3(1.,0.,0.))), b=cross(n,a); float q=sqrt(x.z), f=x.w*6.2831853; vec3 d=normalize(a*cos(f)*q+b*sin(f)*q+n*sqrt(max(0.,1.-x.z))); vec3 c;
    float t=march(o,d,d.y>0.?220.:min(220.,o.y/max(.001,-d.y)),false,k); float room=dot(uSky,vec3(.333))+1e-4;
    if(t>0.){ vec4 e=seg(k*2), m=seg(k*2+1); vec2 v=normalize(vec2(e.w-e.y,e.x-e.z)); if(dot(v,d.xz)>0.) v=-v; vec3 z=o+d*t; float lit=spot(z.xz+v*1.5); c=wallTint(m.z)*(uSunC*max(0.,dot(v,uSun.xz))*lit+uSky*.55)/room; }
    else if(d.y<0.){ vec3 z=o-d*(o.y/d.y); c=vec3(.52+.48*spot(z.xz)); }
    else c=vec3(1.);
    c=min(c,vec3(2.2)); vec4 now=vec4(c,sun);
    // where was this dot in the last picture? keep what was gathered there, if it is still the same surface
    float keep=1.-uMix; vec4 u=uWas*vec4(w-uWasEye,1.); vec2 s=u.xy/u.w*.5+.5; if(u.w<=0.||s.x<0.||s.y<0.||s.x>1.||s.y>1.) keep=0.; else { ivec2 i=ivec2(s*uSize); float z=uWasZ.y/(texelFetch(tOldD,i,0).r*2.-1.-uWasZ.x); if(abs(z-u.w)>u.w*.02+.15) keep=0.; }
    gl_FragColor=mix(now,texture2D(tOld,s),keep); }`,
    {
      ...own,
      ...S,
      uSun: U.uSun,
      uSunC: U.uSunC,
      uSky: U.uSky,
      tSky: U.tSky,
      uDisc: { value: 0.00465 },
      uSeed: { value: 0 },
      uMix: { value: 1 },
      uSize: { value: new T.Vector2() },
      tOld: { value: none },
      tOldD: { value: none },
      uWas: { value: new T.Matrix4() },
      uWasZ: { value: new T.Vector2(0, 1) },
      uWasEye: { value: new T.Vector3() },
    },
  );
  /* grain is wiped off along each surface, less and less as rays add up */
  const wipe = pass(
    /* glsl */ `${LOOKUP} uniform sampler2D tIn; uniform float uStep;
  void main(){ ivec2 p=ivec2(gl_FragCoord.xy), m=textureSize(tIn,0)-1; vec4 N=texelFetch(tN,p,0), c=texelFetch(tIn,p,0); if(N.a<.5||uStep<.5){ gl_FragColor=c; return; } float z=away(p), dx=away(min(p+ivec2(1,0),m))-z, dy=away(min(p+ivec2(0,1),m))-z; vec3 n=N.xyz*2.-1.; vec4 s=c; vec2 sum=vec2(1.);
    for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ if(i==0&&j==0) continue; ivec2 o=ivec2(i,j)*int(uStep), q=p+o; if(q.x<0||q.y<0||q.x>m.x||q.y>m.y) continue; vec4 M=texelFetch(tN,q,0); if(M.a<.5) continue; vec3 k=M.xyz*2.-1.; float e=away(q)-z, plane=abs(dx*float(o.x)+dy*float(o.y)); float w=pow(max(0.,dot(n,k)),24.)*exp(-abs(e)/(plane*1.4+z*.004+.02)); float r=float(i*i+j*j); vec2 g=w*vec2(exp(-r*.16),exp(-r*.55)); vec4 v=texelFetch(tIn,q,0); s+=v*g.xxxy; sum+=g; }
    gl_FragColor=s/sum.xxxy; }`,
    { ...own, tIn: { value: none }, uStep: { value: 1 } },
  );
  const spots = pass(
    /* glsl */ `precision highp float; precision highp int; varying vec2 vQ; ${WALK} uniform vec3 uSun; uniform float uDisc;
  void main(){ vec3 o=vec3(uGrid.x+vQ.x*uGrid.w/uGrid.z,2.4,uGrid.y+vQ.y*uGrid.w/uGrid.z); float s=0.; int k; for(int i=0;i<3;i++){ vec2 j=(vec2(fract(float(i)*.618),fract(float(i)*.382))-.5)*uGrid.w/uGrid.z*uDisc; vec3 q=o+vec3(j.x,0.,j.y); s+=march(q,uSun,2400.,true,k)<0.?1.:0.; } gl_FragColor=vec4(s/3.); }`,
    { ...S, uSun: U.uSun, uDisc: { value: 1 / 512 } },
  );

  let W = 0,
    H = 0,
    G = [], // the first look, this time and last time
    A = [], // what the rays gathered, this time and last time
    done = null,
    spotT = null,
    turn = 0,
    asked = '';
  const target = (w, h, o = {}) =>
    new T.WebGLRenderTarget(w, h, {
      type: T.HalfFloatType,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      depthBuffer: false,
      generateMipmaps: false,
      ...o,
    });
  function size(w, h) {
    if (w === W && h === H) return;
    free();
    W = w;
    H = h;
    G = [0, 1].map(() => {
      const d = new T.DepthTexture(w, h, T.UnsignedIntType);
      return target(w, h, {
        type: T.UnsignedByteType,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
        depthBuffer: true,
        depthTexture: d,
      });
    });
    A = [target(w, h), target(w, h)];
    done = target(w, h);
    R.n = 0;
    asked = '';
  }
  function free() {
    for (const t of [...G, ...A, done]) {
      if (!t) continue;
      if (t.depthTexture) t.depthTexture.dispose();
      t.dispose();
    }
    G = [];
    A = [];
    done = null;
    W = H = 0;
  }
  const texture = (data, w, h) => {
    const t = new T.DataTexture(data, w, h, T.RGBAFormat, T.FloatType);
    t.needsUpdate = true;
    return t;
  };
  /** new walls around the view (rays.js) */
  function setGrid(g) {
    for (const k of ['tSeg', 'tGrid']) if (S[k].value !== none) S[k].value.dispose();
    S.tSeg.value = texture(g.segs, SEG_W, g.rows);
    S.tGrid.value = texture(g.grid, g.n, g.n);
    S.uGrid.value.set(g.x0, g.z0, 1 / g.cell, g.n);
    S.uTall.value = g.top;
    R.grid = { walls: g.walls, refs: g.refs, x0: g.x0, z0: g.z0, side: g.n * g.cell };
    R.spotsFor = '';
    stir(true);
  }
  /** something changed that the gathered light does not know about yet: let new rays count for more; hard: start afresh */
  function stir(hard = false) {
    R.n = hard ? 0 : Math.min(R.n, 6);
  }
  const was = { m: new T.Matrix4(), eye: new T.Vector3(), z: new T.Vector2(0, 1) },
    here = new T.Matrix4();
  /** one more round of rays. r: the shared renderer; scene, cam: the streets'; sun: its direction; disc: its size in radians, from
      the middle. → true while more rounds would still improve the picture */
  function step(r, gl, scene, cam, { sun, disc }) {
    if (!R.on || !R.ok || !R.grid) {
      S.uRt.value.z = 0;
      S.uRtOn.value = S.uSpot.value.w = 0;
      return false;
    }
    if (!r.extensions.has('EXT_color_buffer_float') && !r.extensions.has('EXT_color_buffer_half_float')) {
      R.ok = false;
      return false;
    }
    const range = gl.getParameter(gl.DEPTH_RANGE);
    r.resetState();
    gl.depthRange(0, 1);
    r.shadowMap.enabled = false;
    const tone = r.toneMapping,
      clear = r.autoClear;
    r.toneMapping = T.NoToneMapping;
    r.autoClear = false;
    const draw = (mat, to) => {
      quad.material = mat;
      r.setRenderTarget(to);
      r.render(flat, eye);
    };
    // which spots of the streets are in the sun: once for each new sun and each new set of walls
    const key = sun.toArray().map((v) => v.toFixed(4)) + '';
    if (R.spotsFor !== key) {
      R.spotsFor = key;
      spotT ||= target(phone ? 512 : 1024, phone ? 512 : 1024, { type: T.UnsignedByteType });
      spots.uniforms.uDisc.value = 1 / spotT.width;
      draw(spots, spotT);
      S.tSpot.value = spotT.texture;
      S.uSpot.value.set(R.grid.x0, R.grid.z0, 1 / R.grid.side, 1);
      stir();
    }
    const w = Math.max(16, Math.round(gl.drawingBufferWidth * R.scale)),
      h = Math.max(16, Math.round(gl.drawingBufferHeight * R.scale));
    size(w, h);
    // the view from the eye: small numbers, so nothing trembles
    here.copy(cam.projectionMatrix);
    const e = here.elements,
      moved =
        asked === '' ||
        U.uGrow.value !== R.grew ||
        here.elements.some((v, i) => Math.abs(v - was.m.elements[i]) > Math.abs(v) * 1e-6 + 1e-9) ||
        was.eye.distanceTo(U.uEye.value) > 1e-3;
    if (R.grew !== U.uGrow.value) stir(true); // houses are still rising
    R.grew = U.uGrow.value;
    if (moved) R.n = Math.min(R.n, 8);
    if (R.n < R.enough) {
      const t0 = performance.now();
      const first = asked === '';
      asked = 'yes';
      if (moved || first) {
        turn ^= 1;
        // depth = a + b / distance, read off the matrix at two distances along the view
        const f = new T.Vector3(-e[3], -e[7], -e[11]),
          l = f.lengthSq(),
          at = (d) => {
            const p = f.clone().multiplyScalar(-d / l),
              zc = e[2] * p.x + e[6] * p.y + e[10] * p.z + e[14],
              wc = e[3] * p.x + e[7] * p.y + e[11] * p.z + e[15];
            return [zc / wc, wc];
          },
          [z1, w1] = at(100),
          [z2, w2] = at(1000),
          b = (z1 - z2) / (1 / w1 - 1 / w2);
        was.z.copy(S.uRtZ.value);
        S.uRtZ.value.set(z1 - b / w1, b);
        r.setRenderTarget(G[turn]);
        r.setClearColor(0, 0);
        r.clear(true, true, false);
        // walls, landmarks and the bare ground, each dot coloured by the way it faces (they carry layer LAYER)
        floor.position.set(U.uEye.value.x, 0, U.uEye.value.z);
        floor.updateMatrixWorld();
        scene.add(floor);
        scene.overrideMaterial = mask;
        cam.layers.set(LAYER);
        r.render(scene, cam);
        cam.layers.set(0);
        scene.overrideMaterial = null;
        scene.remove(floor);
        own.uInv.value.copy(here).invert();
      }
      const g = G[turn],
        u = trace.uniforms;
      own.tD.value = g.depthTexture;
      own.tN.value = g.texture;
      S.tRtD.value = g.depthTexture;
      u.uSize.value.set(w, h);
      u.uDisc.value = disc;
      u.uSeed.value = R.frames % 4096;
      u.uMix.value = first ? 1 : 1 / (R.n + 1);
      u.tOld.value = A[R.frames & 1].texture;
      u.tOldD.value = moved && !first ? G[turn ^ 1].depthTexture : g.depthTexture;
      u.uWas.value.copy(moved && !first ? was.m : here);
      u.uWasZ.value.copy(moved && !first ? was.z : S.uRtZ.value);
      u.uWasEye.value.copy(moved && !first ? was.eye : U.uEye.value);
      draw(trace, A[(R.frames + 1) & 1]);
      wipe.uniforms.tIn.value = A[(R.frames + 1) & 1].texture;
      wipe.uniforms.uStep.value = R.n < 14 ? 2 : R.n < 40 ? 1 : 0;
      draw(wipe, done);
      was.m.copy(here);
      was.eye.copy(U.uEye.value);
      R.frames++;
      R.n++;
      R.ms = performance.now() - t0;
    }
    S.tRt.value = done.texture;
    S.uRt.value.set(w / gl.drawingBufferWidth, h / gl.drawingBufferHeight, 1, U.uFade.value);
    S.uRtOn.value = 1;
    r.setRenderTarget(null);
    gl.depthRange(range[0], range[1]);
    r.toneMapping = tone;
    r.autoClear = clear;
    r.shadowMap.enabled = true;
    r.resetState();
    return R.n < R.enough;
  }
  return {
    R,
    S,
    step,
    setGrid,
    stir,
    /** for the tests: what the rays found, bottom row first: [width, height, [r, g, b, sun] …] */
    peek(r) {
      const px = new Uint16Array(W * H * 4);
      r.readRenderTargetPixels(done, 0, 0, W, H, px);
      return [W, H, Array.from(px, (v) => T.DataUtils.fromHalfFloat(v))];
    },
    /** the graphics chip was taken away: everything drawn on it is gone */
    lost() {
      free();
      spotT = null;
      R.spotsFor = '';
    },
  };
}
