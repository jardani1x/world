/* The picture stage: what a camera and the air add to the streets. It runs after every 3D layer and before the labels: takes the picture
   and its depth off the screen, works out
     1. shade where surfaces meet (ambient occlusion) and the thin shadows right under things (contact shadows),
     2. light hanging in the air, with shafts where the shadow map knows what stands in the way,
     3. glow around bright spots, motion blur while driving, and the colours of film,
   and puts the picture back. Plain WebGL2, no library: it has to read the map's own screen. A device that is too slow for it gets fewer of
   these, in steps; one that cannot do it at all gets the picture as it was. */
import { addLayer3d, onContextLost, removeLayer } from '../gl.js';
import { reducedMotion } from '../util.js';

export const CINEMA_LAYER = 'photo-cinema';

const V = `#version 300 es
out vec2 uv; void main(){ uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(uv*2.-1.,0.,1.); }`;
/* uInv: screen → metres from the eye, along the world's axes. uS: size of a dot, size of the picture. uZ: the part of the depth range in use */
const DEPTH = `#version 300 es
precision highp float; precision highp sampler2D; in vec2 uv; out vec4 o; uniform sampler2D tD; uniform mat4 uInv, uP; uniform vec4 uS; uniform vec2 uZ; uniform vec4 uFwd; // the way the camera looks; w: how many dots a metre is, a metre away
float dep(vec2 p){ return (textureLod(tD,p,0.).r-uZ.x)/(uZ.y-uZ.x); }
vec3 rel(vec2 p,float d){ vec4 q=uInv*vec4(p*2.-1.,d*2.-1.,1.); return q.xyz/q.w; }
float noise(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;
const SHADE = (n, steps) => `${DEPTH}
uniform vec3 uSun, uEye; uniform vec4 uAir; uniform mat4 uShM; uniform sampler2D tSh; uniform float uTurn;
float unpack(vec4 v){ return dot(v,vec4(1.,1./256.,1./65536.,1./16777216.)*(255./256.)); }
float open(vec3 w){ vec4 q=uShM*vec4(w,1.); q.xyz/=q.w; if(min(q.x,q.y)<0.||max(q.x,q.y)>1.||q.z>1.) return 1.; return step(q.z-.0006,unpack(textureLod(tSh,q.xy,0.))); }
void main(){
  vec2 px=gl_FragCoord.xy; float d=dep(uv), rnd=noise(px+uTurn); bool far=d>=.999999; vec3 p=rel(uv,far?.9999:d); float ao=1., touch=1., air=0.;
  float z=dot(p,uFwd.xyz);
  if(!far&&z<1400.){
    vec2 e=uS.xy; vec3 l=p-rel(uv-vec2(e.x,0.),dep(uv-vec2(e.x,0.))), r=rel(uv+vec2(e.x,0.),dep(uv+vec2(e.x,0.)))-p, b=p-rel(uv-vec2(0.,e.y),dep(uv-vec2(0.,e.y))), t=rel(uv+vec2(0.,e.y),dep(uv+vec2(0.,e.y)))-p;
    vec3 n=normalize(cross(dot(l,l)<dot(r,r)?l:r,dot(b,b)<dot(t,t)?b:t)); if(dot(n,p)>0.) n=-n;
    float R=1.5+.014*z, k=min(R*uFwd.w/z,.16*uS.w), sum=0., a=rnd*6.2832;
    if(k>2.) for(int i=0;i<${n};i++){
      float q=(float(i)+.5+rnd*.5)/${n}.; q=q*sqrt(q); a+=2.39996; vec2 s=uv+vec2(cos(a),sin(a))*max(2.,q*k)*uS.xy; float c=dep(s); if(c>=.999999) continue;
      vec3 v=rel(s,c)-p; float vv=dot(v,v), f=max(0.,1.-vv/(R*R)); sum+=f*max(0.,(dot(v,n)-.004*z*.25-.012)*inversesqrt(vv+1e-4)); }
    ao=clamp(1.-sum*2.3/${n}.,0.,1.); ao=mix(ao,1.,smoothstep(700.,1400.,z));
    // towards the sun, a hand's breadth to a metre and a half: what the shadow map is too coarse for
    float face=dot(n,uSun); if(face>.02&&z<160.){ float L=min(1.5,.35+z*.02); vec3 from=p+n*(.01+z*.0016); float hide=0.; for(int i=0;i<${steps};i++){ float s=(float(i)+rnd)/${steps}.; vec3 w=from+uSun*L*s*s; vec4 q=uP*vec4(w,1.); vec2 u=q.xy/q.w*.5+.5; if(u.x<0.||u.x>1.||u.y<0.||u.y>1.) break; float gap=dot(w,uFwd.xyz)-dot(rel(u,dep(u)),uFwd.xyz); if(gap>.012+z*.0012&&gap<.35+z*.004){ hide=1.-s*.6; break; } } touch=1.-hide*smoothstep(160.,90.,z)*smoothstep(.02,.15,face); }
  }
  if(uAir.x>0.){ float len=min(length(p),uAir.y), c=dot(normalize(p),uSun), g=.62, ph=(1.-g*g)/pow(1.+g*g-2.*g*c,1.5)*.25+.12; vec3 dir=normalize(p); float lit=0.;
    if(uAir.z>0.) for(int i=0;i<${steps};i++) lit+=open(uEye+dir*len*(float(i)+rnd)/${steps}.)/${steps}.; else lit=.6;
    air=lit*ph*(1.-exp(-len*uAir.x)); }
  o=vec4(ao,touch,min(1.,air),1.);
}`;
const BLUR = `${DEPTH} uniform sampler2D tA; uniform vec2 uH;
void main(){ float z=dot(rel(uv,min(.9999,dep(uv))),uFwd.xyz), W=0.; vec3 s=vec3(0.); for(int y=0;y<4;y++) for(int x=0;x<4;x++){ vec2 p=uv+(vec2(x,y)-1.5)*uH; float q=dot(rel(p,min(.9999,dep(p))),uFwd.xyz), w=1./(.02+abs(q-z)/z*12.); s+=textureLod(tA,p,0.).rgb*w; W+=w; } o=vec4(s/W,1.); }`;
/* shade and air onto the picture, in linear light */
const JOIN = `${DEPTH} uniform sampler2D tC, tA; uniform vec4 uH; uniform vec3 uAirC; uniform vec2 uK;
void main(){ vec4 C=textureLod(tC,uv,0.); float d=dep(uv), z=dot(rel(uv,min(.9999,d)),uFwd.xyz); vec3 s=vec3(0.); float W=0.; vec2 b=uv*uH.zw-.5, f=fract(b); b=(floor(b)+.5)*uH.xy;
  for(int i=0;i<4;i++){ vec2 k=vec2(i&1,i>>1), p=b+k*uH.xy; float q=dot(rel(p,min(.9999,dep(p))),uFwd.xyz), w=(abs(1.-k.x-f.x)+.02)*(abs(1.-k.y-f.y)+.02)/(.004+abs(q-z)/z); s+=textureLod(tA,p,0.).rgb*w; W+=w; } s/=W;
  vec3 c=pow(C.rgb,vec3(2.2)); float l=dot(c,vec3(.25,.65,.1)); if(d<.999999){ float ao=mix(1.,s.r,uK.x*(1.-.5*smoothstep(.25,.85,l))); c*=mix(vec3(ao),vec3(pow(ao,.82),pow(ao,.92),ao),.6); c*=mix(1.,s.g,uK.y); }
  c+=uAirC*s.b*(1.-.6*l); o=vec4(pow(c,vec3(1./2.2)),C.a); }`;
const BRIGHT = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tC; uniform vec2 uH; uniform float uT;
void main(){ vec3 s=vec3(0.); for(int i=0;i<4;i++){ vec3 c=pow(texture(tC,uv+(vec2(i&1,i>>1)-.5)*uH).rgb,vec3(2.2)); float m=max(c.r,max(c.g,c.b)); s+=c*smoothstep(uT,1.02,m)/(1.+m*.5); } o=vec4(s*.25,1.); }`;
const DOWN = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tC; uniform vec2 uH;
void main(){ vec3 s=texture(tC,uv).rgb*4.; for(int i=0;i<4;i++) s+=texture(tC,uv+(vec2(i&1,i>>1)*2.-1.)*uH).rgb; o=vec4(s/8.,1.); }`;
const UP = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tC; uniform vec2 uH;
void main(){ vec3 s=texture(tC,uv).rgb*4.; for(int i=0;i<4;i++){ vec2 k=vec2(i&1,i>>1)*2.-1.; s+=texture(tC,uv+k*uH).rgb; s+=2.*texture(tC,uv+(i<2?vec2(k.x,0.):vec2(0.,k.x))*uH).rgb; } o=vec4(s/16.,1.); }`;
/* the shutter, the glow and the film. uWas: metres from the eye → where that was on the screen in the last picture. uCar: what moves along with
   the camera stays sharp */
const FILM = `${DEPTH} uniform sampler2D tC, tB; uniform mat4 uWas; uniform vec4 uBlur; uniform vec3 uCarP, uCarH; uniform mat3 uCarR; uniform vec4 uGlow; uniform vec4 uFilm; uniform float uTurn;
float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
bool own(vec3 p){ vec3 q=abs(uCarR*(p-uCarP))-uCarH; return max(q.x,max(q.y,q.z))<0.; }
void main(){ vec4 C=textureLod(tC,uv,0.); vec3 c=C.rgb;
  if(uBlur.x>0.){ vec3 p=rel(uv,min(.99999,dep(uv))); if(!(uBlur.y>0.&&own(p))){ vec4 q=uWas*vec4(p,1.); vec2 v=q.w>0.?(uv-(q.xy/q.w*.5+.5))*uBlur.x:vec2(0.); float l=length(v*uS.zw); v*=min(1.,uBlur.z/max(l,1e-3)); if(l>1.5){ float r=noise(gl_FragCoord.xy), W=1.; for(int i=0;i<8;i++){ vec2 s=uv+v*((float(i)+r)/8.-.5); float ok=1.; if(uBlur.y>0.&&own(rel(s,min(.99999,dep(s))))) ok=0.; c+=textureLod(tC,s,0.).rgb*ok; W+=ok; } c/=W; } } }
  c+=(1.-c)*pow(max(vec3(0.),texture(tB,uv).rgb*uGlow.rgb*uGlow.w),vec3(1./1.6));
  // film: greens turn olive and lose colour, shadows lean blue, lights lean warm, black is not quite black
  float day=1.-uFilm.y, k=uFilm.x; vec3 g=c; float green=clamp((g.g-max(g.r,g.b))*5.,0.,1.)*(1.-smoothstep(.52,.68,g.g)); float l=dot(g,vec3(.25,.65,.10)); g=mix(g,mix(vec3(l),g,.62)*vec3(1.07,.98,.86),green*day*.85); l=dot(g,vec3(.25,.65,.10)); g=mix(vec3(l),g,mix(.95,.87,day));
  vec3 s=g*g*(3.-2.*g); g=mix(g,s,mix(.36,.26,uFilm.w)); l=dot(g,vec3(.25,.65,.10)); g*=mix(vec3(.955,.995,1.05),vec3(1.022,1.004,.962),smoothstep(.12,.72,l)); g=g*.975+vec3(.012,.013,.016);
  vec2 q=(uv-.5)*vec2(uS.z/uS.w,1.); g*=1.-mix(.20,.10,uFilm.w)*smoothstep(.25,1.1,dot(q,q)*1.15);
  c=mix(c,g,k); c+=(h(gl_FragCoord.xy+uTurn*17.)+h(gl_FragCoord.yx*1.3+uTurn*31.)-1.)*mix(1./255.,uFilm.z*(.35+.65*(1.-l)),k);
  o=vec4(clamp(c,0.,1.)*C.a,C.a); }`;

export function createCinema({ map, phone, city }) {
  const F = {
    on: !/[?&]film=off/.test(location.search),
    state: 'idle',
    level: phone ? 2 : 3, // 3: all; 2: fewer rays; 1: no shade, no air; 0: film colours only
    fixed: false,
    blur: true,
    frames: 0,
    error: '',
    k: { ao: 0.9, touch: 0.5, air: 1, glow: 1, film: 1 },
  };
  let gl = null,
    G = null, // what lives on the chip
    size = '',
    was = null,
    slow = 0,
    last = 0,
    range = [0, 1],
    asked = 0;
  onContextLost(map, () => {
    G = null;
    size = '';
    F.state = 'idle';
  });

  function program(fs) {
    const p = gl.createProgram();
    for (const [t, s] of [
      [gl.VERTEX_SHADER, V],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const o = gl.createShader(t);
      gl.shaderSource(o, s);
      gl.compileShader(o);
      gl.attachShader(p, o);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(
        `picture stage: ${gl.getProgramInfoLog(p)} ${gl.getShaderInfoLog(gl.getAttachedShaders(p)[1])}`.slice(
          0,
          500,
        ),
      );
    const at = {};
    return { p, at: (n) => (n in at ? at[n] : (at[n] = gl.getUniformLocation(p, n))) };
  }
  function texture(w, h, [inside, format, type], linear) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, inside, w, h, 0, format, type, null);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function target(w, h, kind, linear = true) {
    const t = texture(w, h, kind, linear),
      f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  const RGBA = () => [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
  function drop() {
    if (!G) return;
    for (const o of G.targets) {
      gl.deleteTexture(o.t);
      if (o.d) gl.deleteTexture(o.d);
      gl.deleteFramebuffer(o.f);
    }
    G.targets = [];
  }
  /** a place for the picture and its depth. The screen's own depth format cannot be asked for: try what there is */
  function resize(w, h) {
    drop();
    const keep = (o) => (G.targets.push(o), o);
    const copy = (G.copy = keep(target(w, h, RGBA())));
    G.deep = false;
    for (const [inside, type] of [
      [gl.DEPTH24_STENCIL8, gl.UNSIGNED_INT_24_8],
      [gl.DEPTH32F_STENCIL8, gl.FLOAT_32_UNSIGNED_INT_24_8_REV],
    ]) {
      while (gl.getError());
      copy.d = texture(w, h, [inside, gl.DEPTH_STENCIL, type], false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, copy.f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, copy.d, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        take(w, h, true);
        if (!gl.getError()) {
          G.deep = true;
          break;
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, copy.f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, null, 0);
      gl.deleteTexture(copy.d);
      copy.d = null;
    }
    const hw = Math.ceil(w / 2),
      hh = Math.ceil(h / 2);
    G.shade = keep(target(hw, hh, RGBA(), false));
    G.soft = keep(target(hw, hh, RGBA(), false));
    G.join = keep(target(w, h, RGBA()));
    G.glow = [];
    G.back = [];
    for (
      let k = 1, a = hw, b = hh;
      k <= 6 && Math.min(a, b) > 6;
      k++, a = Math.ceil(a / 2), b = Math.ceil(b / 2)
    ) {
      G.glow.push(keep(target(a, b, [gl.R11F_G11F_B10F, gl.RGB, gl.UNSIGNED_INT_10F_11F_11F_REV])));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.glow[0].f);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      // no small floats to draw on here: eight bits will do
      G.glow = G.glow.map(({ w, h }) => keep(target(w, h, RGBA())));
    }
  }
  /** the picture as it stands on the screen, edges already smooth */
  function take(w, h, deep) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, G.copy.f);
    gl.blitFramebuffer(
      0,
      0,
      w,
      h,
      0,
      0,
      w,
      h,
      gl.COLOR_BUFFER_BIT | (deep ? gl.DEPTH_BUFFER_BIT : 0),
      gl.NEAREST,
    );
  }
  let cur = null;
  function pass(p, to, pics) {
    cur = p;
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null);
    gl.viewport(0, 0, to ? to.w : gl.drawingBufferWidth, to ? to.h : gl.drawingBufferHeight);
    let i = 0;
    for (const k in pics) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, pics[k]);
      gl.bindSampler(i, null);
      gl.uniform1i(p.at(k), i++);
    }
  }
  const set = (n, ...v) => gl[`uniform${v.length}f`](cur.at(n), ...v),
    mat = (n, m) => gl[m.length === 9 ? 'uniformMatrix3fv' : 'uniformMatrix4fv'](cur.at(n), false, m),
    draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

  function render(g, args) {
    const v = city.C.view,
      now = performance.now(),
      gap = now - last;
    last = now;
    if (!F.on || !v || !v.streets || F.state === 'failed') {
      was = null;
      return;
    }
    gl = g;
    try {
      if (!G) {
        G = { targets: [], vao: gl.createVertexArray() };
        G.p = {
          shade: [null, null, program(SHADE(8, 6)), program(SHADE(14, 12))],
          blur: program(BLUR),
          join: program(JOIN),
          bright: program(BRIGHT),
          down: program(DOWN),
          up: program(UP),
          film: program(FILM),
        };
      }
      stage(v, gap, args);
      F.state = 'ready';
      F.frames++;
    } catch (e) {
      F.state = 'failed';
      F.error = String((e && e.message) || e);
      console.warn('[world]', F.error);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    if (G) {
      for (let i = 0; i < 4; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.bindVertexArray(null);
      gl.useProgram(null);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
    }
  }
  /** a device that cannot keep up while driving gets fewer of these. Only frames in a row count */
  function pace(gap) {
    if (F.fixed || gap > 400 || !city.C.drive) return;
    slow = Math.min(60, Math.max(0, slow + (gap > 42 ? 1 : -0.6)));
    if (slow > 45 && F.level) {
      F.level--;
      slow = 0;
    }
  }
  function stage(v, gap) {
    const w = gl.drawingBufferWidth,
      h = gl.drawingBufferHeight,
      D = city.C.drive,
      P = v.cam.projectionMatrix,
      e = P.elements;
    pace(gap);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(G.vao);
    if (size !== `${w}x${h}`) {
      size = `${w}x${h}`;
      resize(w, h);
      was = null;
    }
    if (now2() - asked > 2000) {
      range = gl.getParameter(gl.DEPTH_RANGE);
      asked = now2();
    }
    take(w, h, G.deep);
    const len = (a, b, c) => Math.hypot(e[a], e[b], e[c]),
      along = len(3, 7, 11),
      fwd = [e[3] / along, e[7] / along, e[11] / along, ((len(1, 5, 9) / along) * h) / 2],
      level = G.deep ? F.level : 0,
      deep = () => {
        mat('uInv', v.cam.projectionMatrixInverse.elements);
        mat('uP', e);
        set('uS', 1 / w, 1 / h, w, h);
        set('uZ', range[0], range[1]);
        set('uFwd', ...fwd);
      },
      day = 1 - v.night,
      S = v.U.uSun.value,
      turn = D && !reducedMotion() ? F.frames % 64 : 0;
    let pic = G.copy;
    if (level > 1) {
      const sh = v.sun.shadow,
        tex = sh.map && v.r && v.r.properties.get(sh.map.texture).__webglTexture,
        low = Math.min(1, Math.max(0, 1 - S.y / 0.6)); // the lower the sun, the more of its light hangs in the air
      pass(G.p.shade[level], G.shade, { tD: G.copy.d, tSh: tex || G.copy.t });
      deep();
      set('uSun', S.x, S.y, S.z);
      set('uEye', ...v.eye);
      set('uTurn', turn);
      set('uAir', 0.0011 * (1 + 2.2 * low) * F.k.air, D ? 220 : 900, tex && !city.C.tracing ? 1 : 0, 0);
      mat('uShM', sh.matrix.elements);
      draw();
      pass(G.p.blur, G.soft, { tD: G.copy.d, tA: G.shade.t });
      deep();
      set('uH', 1 / G.shade.w, 1 / G.shade.h);
      draw();
      pass(G.p.join, G.join, { tD: G.copy.d, tC: G.copy.t, tA: G.soft.t });
      deep();
      set('uH', 1 / G.soft.w, 1 / G.soft.h, G.soft.w, G.soft.h);
      const c = v.U.uSunC.value,
        x = (0.9 * v.exposure * (D ? 1 : 0.5)) / 0.6;
      set('uAirC', c.x * x, c.y * x, c.z * x);
      set('uK', F.k.ao * (D ? 1 : 0.85), F.k.touch * (v.night > 0.5 ? 0.4 : 1));
      draw();
      pic = G.join;
    }
    // glow: six pictures, each half the size of the one before, and back up again
    pass(G.p.bright, G.glow[0], { tC: pic.t });
    set('uH', 1 / w, 1 / h);
    set('uT', 0.3 + 0.48 * day);
    draw();
    for (let i = 1; i < G.glow.length; i++) {
      pass(G.p.down, G.glow[i], { tC: G.glow[i - 1].t });
      set('uH', 1 / G.glow[i - 1].w, 1 / G.glow[i - 1].h);
      draw();
    }
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = G.glow.length - 1; i > 0; i--) {
      pass(G.p.up, G.glow[i - 1], { tC: G.glow[i].t });
      set('uH', 1 / G.glow[i].w, 1 / G.glow[i].h);
      draw();
    }
    gl.disable(gl.BLEND);
    pass(G.p.film, null, { tD: G.deep ? G.copy.d : G.copy.t, tC: pic.t, tB: G.glow[0].t });
    deep();
    // the shutter stays open for half a picture, as film does; told to hold still, or when the camera jumped, it does not blur
    const M = new Float32Array(16),
      go =
        was &&
        D &&
        was.D === D &&
        F.blur &&
        G.deep &&
        level &&
        !reducedMotion() &&
        gap < 250 &&
        was.origin === v.origin;
    if (go) {
      // metres from this eye → the last picture
      const d = [v.eye[0] - was.eye[0], v.eye[1] - was.eye[1], v.eye[2] - was.eye[2]];
      M.set(was.e);
      for (let r = 0; r < 4; r++) M[12 + r] += was.e[r] * d[0] + was.e[4 + r] * d[1] + was.e[8 + r] * d[2];
      if (Math.hypot(...d) > 12) M.fill(0);
    }
    mat('uWas', M);
    const box = v.box;
    set(
      'uBlur',
      go && M[15] + M[11] !== 0 ? Math.min(1, 16.7 / Math.max(8, gap)) * 0.9 : 0,
      box ? 1 : 0,
      0.035 * w,
      0,
    );
    if (box) {
      set('uCarP', box.at[0] - v.eye[0], box.at[1] - v.eye[1], box.at[2] - v.eye[2]);
      set('uCarH', ...box.half);
      mat('uCarR', box.turn);
    }
    was = { e: Float32Array.from(e), eye: [...v.eye], D, origin: v.origin };
    const glow = (0.05 + 0.1 * v.night) * F.k.glow;
    set('uGlow', 1, 0.94, 0.86, glow);
    set('uFilm', F.k.film * smooth(city.C.grow), v.night, D ? 0.022 : 0.014, D ? 0 : 1);
    set('uTurn', turn);
    draw();
  }
  const now2 = () => performance.now(),
    smooth = (x) => x * x * (3 - 2 * x);

  /** it has to come after every other 3D layer: they join whenever they are ready */
  function attach() {
    if (!F.on || !map.style) return;
    addLayer3d(map, { id: CINEMA_LAYER, render });
    try {
      const all = map.getLayersOrder(),
        i = all.indexOf(CINEMA_LAYER),
        label = all.findIndex((id) => map.getLayer(id).type === 'symbol'),
        next = all.slice(i + 1, label < 0 ? undefined : label);
      if (i >= 0 && next.some((id) => map.getLayer(id).type === 'custom' && id !== 'me-craft3d'))
        map.moveLayer(CINEMA_LAYER, label < 0 ? undefined : all[label]);
    } catch {
      /* between two styles */
    }
  }
  return {
    F,
    attach,
    attached: () => !F.on || !map.style || !!map.getLayer(CINEMA_LAYER),
    detach: () => removeLayer(map, CINEMA_LAYER),
    setOn(v) {
      F.on = v;
      if (v && F.state === 'failed') F.state = 'idle';
      map.triggerRepaint();
    },
  };
}
