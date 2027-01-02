import { HILLS, COMMON } from './shaders.js';
import { SPOT } from '../sun/tracer.js';
/* GLSL for the moving things: one vertex program poses them (steps, wing beats, wagging tails), one lights them.
   Instance data: iP = x, y, z, heading · iQ = size (negative: mirrored, for a bus whose doors are on the other side), phase, stride (vehicles: brake; people: gait), seed · iR = roll, pitch, fade, gloss · iA, iB = tints
   People (limb 5) have bones. tMoves holds four movements, sampled with ozz-animation: tools/people/retarget.py says how it is laid out.
   Gait: -1 talking … 0 standing … 1 walking … 2 jogging; anything between is a blend. */
export const POSE = /* glsl */ `
  attribute vec4 aC, aL, iP, iQ, iR; attribute vec3 iA, iB; uniform float uT; ${HILLS}
  uniform highp sampler2D tMoves; uniform vec4 uMoves; // 1 / width, 1 / height, frames a movement, 1 / (2 pi)
  uniform vec2 uIdle; // rounds a second of standing and of talking
  vec3 turned(vec4 q, vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
  void row(float bone, float clip, float round, out vec4 q, out vec3 t){ float v=(clip*(uMoves.z+1.)+fract(round)*uMoves.z+.5)*uMoves.y; q=textureLod(tMoves,vec2((bone*2.+.5)*uMoves.x,v),0.); t=textureLod(tMoves,vec2((bone*2.+1.5)*uMoves.x,v),0.).xyz; }
  void skin(float bone, inout vec3 p, inout vec3 n){ float g=iQ.z, walk=iQ.y*uMoves.w, k=g<0.?-g:g>1.?g-1.:g; vec4 q, r; vec3 t, u;
    if(g>1.) row(bone,2.,walk,q,t); else row(bone,0.,uT*uIdle.x+iQ.w*17.,q,t);
    if(k>0.){ if(g<0.) row(bone,1.,uT*uIdle.y+iQ.w*9.,r,u); else row(bone,g>1.?3.:2.,walk,r,u); q=mix(q,r,k); t=mix(t,u,k); }
    q=normalize(q); p=turned(q,p)+t; n=turned(q,n); }
  /* things with height 0 stand on the ground, wherever that is; birds, planes and tumbling cars bring their own height */
  float under(vec2 p){ return iP.y==0.?hgt(p):0.; }
  void turn(inout vec2 v, float a){ float c=cos(a), s=sin(a); v=vec2(v.x*c-v.y*s, v.x*s+v.y*c); }
  vec3 posed(out vec3 n){
    vec3 p=position; n=normal; float k=aL.x, g=aL.y/1000., px=aL.z/32767., py=aL.w/32767.;
    if(k>.5&&k<1.5){ float a=sin(iQ.y)*g*.52*iQ.z; vec2 q=p.xy-vec2(px,py); turn(q,a); p.xy=q+vec2(px,py); turn(n.xy,a); }
    else if(k>1.5&&k<2.5){ float w=abs(p.z), a=(sin(iQ.y-w*1.3)*.62+.10)*iQ.z+.10*(1.-iQ.z); p.y+=a*w; p.z*=1.-.18*abs(a); n=normalize(n+vec3(0.,0.,-sign(p.z)*a*.7)); }
    else if(k>2.5&&k<3.5){ vec2 q=vec2(p.x-px,p.z); turn(q,sin(uT*(3.+6.*fract(iQ.w*7.))+iQ.w*40.)*.32*g); p.xz=q+vec2(px,0.); }
    else if(k>4.5){ float m=aL.w/1000., two=floor(aL.y/16.), w=aL.z/32767.; p*=m; vec3 p2=p, n2=n; skin(aL.y-16.*two,p,n); if(w>0.){ skin(two,p2,n2); p=mix(p,p2,w); n=mix(n,n2,w); } p/=m; n=normalize(n); }
    else if(k>3.5) p.y+=abs(cos(iQ.y))*.014*iQ.z;
    p*=abs(iQ.x); if(iQ.x<0.){ p.z=-p.z; n.xy=-n.xy; } turn(p.yz,iR.x); turn(n.yz,iR.x); turn(p.xy,iR.y); turn(n.xy,iR.y); turn(p.xz,iP.w); turn(n.xz,iP.w); return p; }`;
export const SHADE = /* glsl */ `
  #include <packing>
  uniform sampler2D tSh; uniform mat4 uShM; uniform vec2 uShK;
  ${SPOT}
  float shadeAt(vec3 w){ if(uShK.x<.5) return 1.; float sun=spot(w.xz); vec3 q=(uShM*vec4(w,1.)).xyz; if(q.x<.002||q.y<.002||q.x>.998||q.y>.998||q.z>1.) return sun; float s=0.; for(int i=0;i<4;i++){ vec2 o=vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)*uShK.y; s+=step(q.z-.0012,unpackRGBAToDepth(texture2D(tSh,q.xy+o))); } return s*.25*sun; }`;
const DITHER =
  'float dth(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }';

export const body = {
  vertex: /* glsl */ `${POSE}\n${SHADE}
  varying vec3 vN, vW, vC; flat varying vec4 vK; flat varying float vSh;
  vec3 lin(vec3 c){ return pow(c,vec3(2.2)); }
  void main(){ vec3 n, p=posed(n); vec4 w=modelMatrix*vec4(p+iP.xyz,1.); w.y+=under(w.xz); vN=n; vW=w.xyz; float c=aC.w; vec3 col=lin(aC.rgb/255.); float s=iQ.w;
    if(c==1.) col*=iA; else if(c==2.) col*=iB; else if(c==3.) col=mix(mix(vec3(.62,.38,.26),vec3(.44,.25,.15),smoothstep(.1,.5,s)),vec3(.13,.065,.04),smoothstep(.72,.95,s)); else if(c==4.) col=s<.62?vec3(.018,.014,.012):s<.82?vec3(.09,.045,.02):s<.93?vec3(.30,.28,.26):vec3(.38,.24,.09);
    vC=col; vK=vec4(c,iR.z,iR.w,iQ.z); vSh=shadeAt((modelMatrix*vec4(iP.xyz,1.)).xyz+vec3(0.,1.1+under(iP.xz),0.)); gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragment: /* glsl */ `uniform vec3 uSun,uSunC,uSky,uEye,uHaze; uniform float uHazeK,uNight,uT; uniform sampler2D tSky; varying vec3 vN,vW,vC; flat varying vec4 vK; flat varying float vSh; ${DITHER} ${COMMON}
  vec3 sky(vec3 d){ return texture2D(tSky,vec2(atan(d.x,-d.z)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5)).rgb; }
  void main(){ if(vK.y<.999&&dth(gl_FragCoord.xy)>vK.y) discard; vec3 n=normalize(vN), v=uEye-vW; float d=length(v); v/=d; if(!gl_FrontFacing) n=-n; float c=vK.x; vec3 soft=c==3.?vec3(.42,.17,.09):c<=2.&&vK.z<=0.?vec3(.10):vec3(0.), nl=clamp((dot(n,uSun)+soft)/(1.+soft),0.,1.); /* light goes into skin and comes out redder a little further on */ vec3 col=vC*(uSunC*nl*vSh+uSky*(.62+.42*n.y)*mix(.72,1.,vSh)); bool glass=c==5.||c==11.; float gl=glass?1.:c<=2.?vK.z:0.;
    if(gl>0.){ vec3 r=reflect(-v,n); vec3 s=sky(vec3(r.x,abs(r.y)*.95+.03,r.z)); s=mix(s,vec3(dot(s,vec3(.333))),.35)*mix(.30,1.,smoothstep(-.15,.2,r.y)); float f=.04+.96*pow(1.-max(0.,dot(n,v)),5.); col+=s*(glass?.10+.8*f:f*.55)*gl*mix(1.,.7,uNight); col+=uSunC*vSh*pow(max(0.,dot(normalize(v+uSun),n)),160.)*(glass?1.1:.7)*gl; }
    float on=1.;
    if(c==6.) col+=vec3(1.,.93,.78)*mix(.10,2.6,uNight); else if(c==7.) col+=vec3(1.,.035,.02)*(vK.w>.5?1.1:mix(.02,.55,uNight)); else if(c==8.) col+=vec3(1.,.05,.03)*(.25+.9*uNight)*step(.5,fract(uT*.9)); else if(c==9.) col+=vec3(.05,1.,.25)*(.2+.9*uNight); else if(c==10.) col+=vec3(1.)*3.*step(.93,fract(uT*.8)); else if(c==11.) col+=vec3(1.,.86,.62)*uNight*.42;
    if(c<5.) col+=vC*min(headlight(vW,n)*.42,vec3(.85)); if(uNight>.5&&c<5.) col+=vC*vec3(1.,.68,.40)*.085*(.6+.4*n.y); // street light
    float hz=1.-exp(-d*d*uHazeK*uHazeK); col=mix(col,uHaze,hz); gl_FragColor=vec4(col*on,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
};

/* the same shapes pressed flat onto the ground along the sunlight; the stencil buffer keeps overlaps from doubling up */
export const cast = {
  vertex: /* glsl */ `${POSE}\n${SHADE} uniform vec3 uSun; flat varying vec2 vA;
  void main(){ vec3 n, p=posed(n)+iP.xyz; if(iP.y!=0.) p.y-=hgt(iP.xz); p.xz-=uSun.xz/uSun.y*(p.y-.05); p.y=.05; vec4 w=modelMatrix*vec4(p,1.); w.y+=hgt(w.xz); vA=vec2(shadeAt((modelMatrix*vec4(iP.x,1.1+hgt(iP.xz),iP.z,1.)).xyz),iR.z)*vec2(1.,smoothstep(1100.,300.,iP.y)); gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragment: /* glsl */ `uniform float uNight; flat varying vec2 vA; void main(){ gl_FragColor=vec4(.02,.023,.03,mix(.20,mix(.60,.42,uNight),vA.x)*vA.y); }`,
};

/* headlights on the road, at night */
export const beam = {
  vertex: /* glsl */ `attribute vec4 iP; attribute vec4 iR; attribute vec4 iD; varying vec2 vC; flat varying float vF; ${HILLS} void main(){ vec2 q=vec2(iD.x*.5+position.x*13.+6.5,position.z*(1.6+ (position.x+.5)*5.)); float c=cos(iP.w), s=sin(iP.w); vC=vec2(position.x+.5,position.z*2.); vF=iR.z; vec4 w=modelMatrix*vec4(iP.x+q.x*c-q.y*s,.07,iP.z+q.x*s+q.y*c,1.); w.y+=hgt(w.xz); gl_Position=lift(projectionMatrix*viewMatrix*w); }`,
  fragment: /* glsl */ `uniform float uNight; varying vec2 vC; flat varying float vF; void main(){ float a=smoothstep(0.,.10,vC.x)*pow(1.-vC.x,1.6)*pow(max(0.,1.-vC.y*vC.y),1.5); gl_FragColor=vec4(vec3(1.,.88,.66)*a*.42*uNight*vF,1.); }`,
};
