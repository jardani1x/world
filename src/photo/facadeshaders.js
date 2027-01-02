/* GLSL for the close-up walls (facades.js). World frame: metres, x east, y up, z south. A part has a frame of its own: x to the right
   along the wall, y up from the floor of its storey, z out towards the street, 0 = the wall's face. */
import { COMMON, HILLS, wallDepth } from './shaders.js';
import { FOUND, MIRROR, SPOT, WALK } from '../sun/tracer.js';

/* metres covered by one repeat of each surface (tools/blender/archkit/parts.py: SPAN) */
const SPAN = [4, 4, 2, 2, 2, 2, 2, 2, 4, 2, 2, 2, 2.4, 2.4, 2, 2];

/* where a part goes. i0: place, height ÷ modelled height · i1: x and z of its right-hand side, width ÷ modelled width, bay
   The bay's fraction, ÷ .99: how much shallower than modelled is what lies behind the wall, where the house has no room for it
   i2: tint, seed, storey, façade (255 = stands on a roof, + 64 shop front, + 128 front door)
   i3: where the ground's height is read, then the rows in the table of cells of itself + 256 × the one above, of the left + 256 × the right one */
const PUT = /* glsl */ `attribute vec4 i0, i1, i2, i3; uniform float uGrow; ${HILLS}
  vec3 put(inout vec3 q){ if(q.z<0.) q.z*=1.-fract(i1.w)/.99; vec3 w=i0.xyz+vec3(i1.x*q.x*i1.z-i1.y*q.z, q.y*i0.w, i1.y*q.x*i1.z+i1.x*q.z); w.y*=uGrow; if(uHgt.w>0.) w.y+=hgt(modelMatrix[3].xz+i3.xy); return w; }`;

const VERTEX = {
  '#include <common>': /* glsl */ `#include <common>
    attribute vec4 aC, aO; attribute vec2 aP; uniform vec3 uSun; uniform highp sampler2D tCell; ${PUT}
    varying vec3 vL, vP; flat varying vec4 vC, vO, vK, vR, vT, vI;`,
  '#include <beginnormal_vertex>': /* glsl */ `vec3 m=vec3(normal.x/i1.z, normal.y/i0.w, normal.z);
    vec3 objectNormal=normalize(vec3(i1.x*m.x-i1.y*m.z, m.y, i1.y*m.x+i1.x*m.z));`,
  '#include <begin_vertex>': /* glsl */ `vec3 q=position/4096.; vec3 transformed=put(q);
    vI=vec4(mod(i3.z,256.),floor(i3.z/256.),mod(i3.w,256.),floor(i3.w/256.));
    vec2 k=vec2(i1.z,i0.w), cell=vI.x>.5?texelFetch(tCell,ivec2(1,int(vI.x+.5)),0).xy:vec2(1.); vec3 an=abs(normal);
    vL=vec3(q.xy*k,q.z); vC=aC; vO=aO/4096.*k.xxyy; vR=vec4(i1.xy,cell*k);
    float lay=i2.w; vK=vec4(floor(i1.w),i2.z,lay>254.?255.:mod(lay,64.),lay>254.?0.:floor(lay/64.));
    vT=vec4(mod(i2.x,256.),mod(floor(i2.x/256.),256.),floor(i2.x/65536.),0.)/128.; vT.w=i2.y;
    // the pattern of a surface runs on from bay to bay and from storey to storey
    vec2 pl=aP/1024.; if(an.x<.75) pl.x=(pl.x+floor(i1.w)*cell.x)*k.x; if(an.y<.75) pl.y=(pl.y+(lay>254.?0.:i2.z)*cell.y)*k.y; vP=vec3(pl+fract(vec2(vT.w*.37,vT.w*.71))*4.,i0.y+q.y*i0.w);`,
  /* the shadow map knows only the flat wall. Ask it for the spot of that wall where the light comes in, not for a pane behind it */
  '#include <shadowmap_vertex>': /* glsl */ `#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS>0
    { vec3 at=worldPosition.xyz, N=vec3(-i1.y,0.,i1.x); float sn=dot(uSun,N), b=directionalLightShadows[0].shadowNormalBias;
      if(i2.w>254.) at+=uSun*2.8; else if(q.z<0.) at+=(sn>.02?uSun*min(3.,-q.z/sn):N*-q.z)+N*b; else at+=N*max(0.,b-q.z);
      vDirectionalShadowCoord[0]=directionalShadowMatrix[0]*vec4(at,1.); }
    #endif`,
};

const TOOLS = /* glsl */ `
  const vec3 CLOTH[5]=vec3[5](vec3(.42,.40,.36),vec3(.30,.29,.27),vec3(.20,.16,.12),vec3(.34,.33,.35),vec3(.38,.30,.22));
  const float SPAN[16]=float[16](${SPAN.map((v) => v.toFixed(1)).join(',')});
  int kKind; vec3 kR, kN, kS, kD; vec4 kRay, kMouth; vec2 kBump; float kRough, kMetal, kAo, kSunny, kFine;
  vec3 safe(vec3 d){ return vec3(d.x<0.?min(d.x,-1e-4):max(d.x,1e-4), d.y<0.?min(d.y,-1e-4):max(d.y,1e-4), d.z<0.?min(d.z,-1e-4):max(d.z,1e-4)); }
  float inside(vec2 q, vec4 o, float s){ vec2 a=smoothstep(o.xz-s,o.xz+s,q)-smoothstep(o.yw-s,o.yw+s,q); return max(0.,a.x)*max(0.,a.y); }
  /* how much of a thin beam from p towards s is stopped by the balconies and ledges of one cell */
  float hits(vec3 p, vec3 s, float row, vec2 off){ if(row<.5) return 0.; int id=int(row+.5); vec4 h=texelFetch(tCell,ivec2(1,id),0); int n=int(h.z+.5); if(n==0) return 0.;
    vec2 k=vR.zw/h.xy; vec3 e=1./safe(s); float f=0.;
    for(int i=0;i<4;i++){ if(i>=n) break; vec4 a=texelFetch(tCell,ivec2(2+i*2,id),0), b=texelFetch(tCell,ivec2(3+i*2,id),0);
      vec3 A=(vec3(a.xz*k+off,b.x)-p)*e, B=(vec3(a.yw*k+off,b.y)-p)*e, lo=min(A,B), hi=max(A,B); float t0=max(lo.x,max(lo.y,lo.z)), t1=min(hi.x,min(hi.y,hi.z));
      if(t0>.012&&t1>t0) f=max(f,smoothstep(0.,.01+t0*.02,t1-t0)); }
    return f; }
  /* can the sun see this spot, past the edges of its opening and what sticks out of the wall? */
  float seen(vec3 p){ if(kS.z<=0.&&p.z<-kS.z*1.8) return 0.; float f=1.; // the sun stands behind the house. (The shadow map alone lets light through the last metre and a half)
    if(p.z<-.012){ vec4 o=vO.y>vO.x?vO:kKind==4?kMouth:vec4(0.); if(o.y>o.x){ if(kS.z<.01) return 0.; float t=-p.z/kS.z; f=inside(p.xy+kS.xy*t,o,.006+t*.006); if(f<=0.) return 0.; } else if(kKind==4) return 0.; }
    float a=max(hits(p,kS,vI.x,vec2(0.)),hits(p,kS,vI.y,vec2(0.,vR.w)));
    #ifndef LITE
    a=max(a,kS.x<0.?hits(p,kS,vI.z,vec2(-vR.z,0.)):hits(p,kS,vI.w,vec2(vR.z,0.)));
    #endif
    return f*(1.-a); }
  vec3 skyAt(vec3 r, float lift_){ vec3 c=texture2D(tSky,vec2(atan(r.x,-r.z)*.15915494+.5,asin(clamp(abs(r.y)*.96+.02,0.,1.))*.31830989+.5)).rgb; c=mix(c,vec3(dot(c,vec3(.333))),.25); return mix(c*vec3(.20,.21,.18),c,smoothstep(-.10,.16,r.y+lift_)); }
  /* the room behind a pane, without a single triangle: follow the look to the floor, a wall or a piece of furniture. p, d: place and
     direction in the part's frame; o: the opening; sun: what the sun brings through it; on: its lamps, lc: their colour */
  vec3 room(vec3 p, vec3 d, vec4 o, float sun, float on, vec3 lc, float r, float r2){
    bool office=vK.z<1.5; float g=1., gx=0.; if(office){ g=3.+floor(h21(vec2(vK.y,vT.w))*5.); gx=mod(vK.x,g); }
    float bay=vR.z, W=g*bay, H=vR.w, D=office?8.5:3.6+2.*r; d.z=min(d.z,-.02);
    vec3 q=vec3(clamp(p.x+gx*bay,.07,W-.07),clamp(p.y,.14,H-.3),-.02), e=1./safe(d), lo=vec3(.06,.12,-D), hi=vec3(W-.06,H-.28,0.), T=(mix(lo,hi,step(0.,d))-q)*e; float t=min(T.x,min(T.y,T.z)); vec3 h=q+d*t, n, c, em=vec3(0.);
    vec3 paint=office?vec3(.60,.60,.58):r<.3?vec3(.62,.57,.47):r<.55?vec3(.60,.60,.58):r<.75?vec3(.45,.50,.48):r<.9?vec3(.55,.42,.34):vec3(.33,.38,.45);
    if(t==T.y){ n=vec3(0.,-sign(d.y),0.); if(d.y<0.) c=office?vec3(.15,.16,.18)*(.85+.3*step(.5,fract((h.x+h.z)*.5))):mix(vec3(.30,.18,.10),vec3(.42,.30,.19),r2)*(.82+.3*h21(floor(vec2(h.x*7.,h.z*.7))));
      else { c=vec3(.68); if(office){ vec2 l=abs(fract(vec2(h.x/1.8,h.z/2.4))-.5); em=lc*on*1.7*step(l.x,.33)*step(l.y,.07); } } }
    else if(t==T.x){ n=vec3(-sign(d.x),0.,0.); c=paint*.92; }
    else { n=vec3(0.,0.,1.); c=paint; float x=h.x-W*(.2+.6*r2); if(abs(x)<.45&&h.y<2.15) c=mix(vec3(.50,.47,.42),vec3(.24,.15,.09),step(.5,r)); x=h.x-W*(.75-.5*r2); if(!office&&max(abs(x)/.42,abs(h.y-1.65)/.30)<1.) c=vec3(.12+.3*r,.16+.2*r2,.22); if(office&&h.y<2.&&fract(h.x*.8+r)<.55) c*=.45+.4*h21(floor(vec2(h.x*14.,h.y*2.8))); }
    for(int i=0;i<2;i++){ float u=h11(r*31.+float(i)*7.7), v=h11(r2*53.+float(i)*3.1); vec3 a, m;
      if(office){ a=i==0?vec3(W*.5-.6,.37,.40):vec3(W*.5-.8,.62,.03); m=vec3(W*.5,.12+a.y,i==0?-1.5:-1.93); }
      else if(i==0){ a=vec3(.55+.45*u,.34+.12*v,.42); m=vec3(W*(.25+.5*v),.12+a.y,-1.-1.1*u); }
      else { a=vec3(.40+.35*u,.75+.35*v,.22); m=vec3(W*(.18+.64*u),.12+a.y,-D+.23); }
      vec3 A=(m-a-q)*e, B=(m+a-q)*e, L=min(A,B), M=max(A,B); float t0=max(L.x,max(L.y,L.z)), t1=min(M.x,min(M.y,M.z)); if(t0>0.&&t0<t1&&t0<t){ t=t0; h=q+d*t; n=t0==L.x?vec3(-sign(d.x),0.,0.):t0==L.y?vec3(0.,-sign(d.y),0.):vec3(0.,0.,1.); c=office?(i==0?vec3(.42,.36,.28):vec3(.24,.28,.33)):i==0?CLOTH[int(u*4.99)]*(n.y>.5?1.2:.9):mix(vec3(.26,.16,.09),vec3(.50,.48,.44),step(.55,v)); em=vec3(0.); } }
    vec3 w=vec3(office?h.x:gx*bay+(o.x+o.y)*.5,(o.z+o.w)*.5,0.)-h; float dd=dot(w,w), open=clamp((o.y-o.x)*(o.w-o.z)*.55,.25,1.6);
    vec3 light=uSky*kRay.rgb*open*(.25+.75*max(0.,dot(n,w)*inversesqrt(dd)))*.85/(1.+dd*.30)+uSunC*sun*max(0.,kS.z)*open*.10/(1.+dd*.16);
    if(kS.z>.03&&sun>0.){ float k=-h.z/kS.z; vec2 s=h.xy+kS.xy*k; s.x=office?mod(s.x,bay):s.x-gx*bay; light+=uSunC*sun*.75*max(0.,dot(n,kS))*inside(s,o,.01+k*.006); }
    vec3 lamp=office?vec3(h.x,H-.3,h.z+.2):vec3(W*.5,H-.75,-D*.45), l=lamp-h; float ll=dot(l,l); light+=lc*on*(office?.42:.95*(.35+.65*max(0.,dot(n,l)*inversesqrt(ll)))/(1.+ll*.22));
    c=c*light+em; if(!office){ vec3 z=lamp-q; float k=dot(z,d); if(k>0.&&k<t+.1) c=mix(c,lc*on*2.6+vec3(.55)*uSky*.25,smoothstep(.17,.15,length(z-d*k))); } return c; }`;

const FRAGMENT = {
  '#include <common>': /* glsl */ `#include <common>
    precision highp sampler2DArray; uniform sampler2DArray tPa, tPb; uniform sampler2D tWear, tSky; uniform highp sampler2D tCell; uniform vec3 uSun, uSunC, uSky, uHaze, uEye; uniform float uNight, uHazeK;
    varying vec3 vL, vP; flat varying vec4 vC, vO, vK, vR, vT, vI; ${COMMON} ${FOUND}
    #ifdef GLASS_RAYS
    ${WALK} ${SPOT} ${MIRROR}
    #endif
    ${TOOLS}`,
  '#include <map_fragment>': /* glsl */ `int code=int(vC.a*255.+.5), lay=code&15; kKind=code>>5; vec3 paint=vC.rgb*vC.rgb; bool roof=vK.z>254.; float seed=vT.w, old=mix(.12,1.,h11(seed*.37+2.));
    kR=vec3(vR.x,0.,vR.y); kN=vec3(-vR.y,0.,vR.x); { vec3 d=normalize(-vViewPosition); kD=vec3(dot(d,kR),d.y,dot(d,kN)); } kS=vec3(dot(uSun,kR),uSun.y,dot(uSun,kN)); kRay=found(); kFine=1.-smoothstep(.030,.075,length(fwidth(vL))); // 1: a pixel is smaller than 3 cm
    kMouth=vec4(0.); if(kKind==4&&vI.x>.5){ int id=int(vI.x+.5); kMouth=texelFetch(tCell,ivec2(0,id),0)*(vR.zw/texelFetch(tCell,ivec2(1,id),0).xy).xxyy; }
    kSunny=roof?1.:seen(vL); kAo=1.; kBump=vec2(0.); kRough=.08; kMetal=0.;
    if(kKind==1||kKind==2){ diffuseColor.rgb=vec3(.020,.023,.026); kRough=.07+.05*h21(vK.xy+seed); kMetal=vK.z<.5?.45:.25; }
    else { vec3 uv=vec3(vec2(vP.x,-vP.y)/SPAN[lay],float(lay)); // pictures begin at their top
       vec4 A=texture(tPa,uv), B=texture(tPb,uv); diffuseColor.rgb=paint*4.*A.rgb*A.rgb*((code&16)>0?vT.rgb:vec3(1.)); kBump=B.rg*2.-1.; kRough=B.b; kMetal=B.a; kAo=A.a;
      if(kKind==0&&!roof){ // what the years do: rain draws streaks, plaster cracks and comes off, dirt gathers at the foot
        vec4 w=texture2D(tWear,vec2(vP.x,-vP.y)*.25), v=texture2D(tWear,vP.yx*.071+.3); bool wall=lay<4||lay==6||lay==9; float k=old*(wall?1.:.45);
        diffuseColor.rgb*=1.-k*(.30*w.r*(.4+.6*v.b)+.26*w.b*v.b+(wall?.30*w.g*smoothstep(.45,.8,old):0.));
        if(lay==0||lay==1) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.33,.30,.26)*(.8+.4*v.b),smoothstep(.45,.6,w.a*v.b*1.7)*smoothstep(.55,.95,old)*.85);
        else if(lay==3||lay==14) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.21,.12),smoothstep(.4,.8,w.a)*.35*old);
        diffuseColor.rgb*=mix(.80,1.,smoothstep(0.,6.,vP.z))*mix(.72,1.,smoothstep(-.05,.35+.5*v.b,vP.z)); kRough=clamp(kRough+.12*k*w.b,.04,1.); }
      vec4 o=vO; if(vL.z<-.012&&o.y>o.x){ float d=vL.z*2./min(o.y-o.x,o.w-o.z); vec2 e=min(vL.xy-o.xz,o.yw-vL.xy); kAo*=mix(.34,1.,1./(1.+d*d*1.3))*mix(.72,1.,smoothstep(0.,.10,min(e.x,e.y)+.03)); }
      if(kKind==4) kAo=0.;
      #ifndef LITE
      else if(!roof&&kFine>0.){ vec3 up=vec3(0.,.72,.69); kAo*=1.-.55*kFine*max(hits(vL,up,vI.x,vec2(0.)),hits(vL,up,vI.y,vec2(0.,vR.w))); }
      #endif
    }`,
  '#include <roughnessmap_fragment>': 'float roughnessFactor=kRough;',
  '#include <metalnessmap_fragment>': 'float metalnessFactor=kMetal;',
  '#include <normal_fragment_begin>':
    'vec3 normal=normalize(vNormal); if(kKind==2&&dot(normal,vViewPosition)<0.) normal=-normal; vec3 nonPerturbedNormal=normal;',
  '#include <normal_fragment_maps>': /* glsl */ `if(kKind==1||kKind==2) normal=normalize(normal+(vec3(h21(vK.xy*2.+seed),h21(vK.xy*2.7+seed+4.),h21(vK.xy*3.3+seed+8.))-.5)*.03); // panes are never quite flat or straight
    else { vec3 dp1=dFdx(-vViewPosition), dp2=dFdy(-vViewPosition), N=normal; vec2 d1=dFdx(vP.xy), d2=dFdy(vP.xy); vec3 p2=cross(dp2,N), p1=cross(N,dp1), Tg=p2*d1.x+p1*d2.x, Bt=p2*d1.y+p1*d2.y; float im=inversesqrt(max(max(dot(Tg,Tg),dot(Bt,Bt)),1e-20));
      vec2 nm=kBump*(1.-smoothstep(.02,.16,length(fwidth(vP.xy)))); normal=normalize(Tg*im*nm.x+Bt*im*nm.y+N*sqrt(max(0.,1.-dot(nm,nm)))); }`,
  '#include <emissivemap_fragment>': /* glsl */ `{ vec3 V=normalize(vViewPosition); float warm=h21(vK.xy*1.9+seed*2.); vec3 lc=warm<.55?vec3(1.,.66,.34):warm<.82?vec3(1.,.82,.58):vec3(.80,.90,1.); if(vK.z<2.) lc=mix(lc,vec3(.98,.93,.82),.6);
    // the same windows are lit as on the flat walls (shaders.js)
    vec2 rm=vK.z<2.?vec2(floor(vK.x/(3.+floor(h21(vec2(vK.y,seed))*5.))),vK.y):vK.xy; float lit=step(1.-mix(.16,.50,h11(seed))*uNight,h21(rm*1.3+seed*3.1+9.))*uNight, shop=vK.w==1.?1.:0.;
    float on=max(lit*mix(.18,1.,pow(h21(vK.xy+7.),1.6)),shop*uNight*step(.35,warm)*.9);
    if(kKind==1||kKind==2){ vec3 R=reflect(-V,normal), sk=skyAt(R,(h21(vK.xy*3.1+seed)-.5)*.10);
      #ifdef GLASS_RAYS
      if(length(vViewPosition)<900.){ vec4 m=mirrored(uEye-vViewPosition+normalize(vNormal)*.12,R,uSun,uSunC,uSky,uNight); sk=mix(sk,m.rgb,m.a*.9); }
      #endif
      bool tower=vK.z<.5; float fr=(tower?.24:.08)+.76*pow(1.-max(0.,dot(normal,V)),5.); vec3 mirror=sk*(tower?mix(vec3(1.),vT.rgb,.6):vec3(1.))*mix(1.,.8,uNight);
      if(kKind==2){ diffuseColor.a=min(1.,fr+.05); diffuseColor.rgb=vec3(0.); totalEmissiveRadiance+=mirror*fr/diffuseColor.a; }
      else { vec4 o=vO.y>vO.x?vO:vec4(0.,vR.z,0.,vR.w); float r=paint.b, hide=0.; vec3 cloth=vec3(0.), far_=vec3(.030,.038,.046)+vec3(.030,.032,.032)*r, back;
        float sun=kRay.a*step(.01,kS.z);
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS>0
        if(receiveShadow) sun*=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
        #endif
        float k=paint.r; vec2 f=(vL.xy-o.xz)/max(vec2(.01),o.yw-o.xz);
        if(k>.24){ cloth=CLOTH[int(paint.g*4.999)]; float folds=1.; if(k<.5){ float w=.15+(k-.25)*3.2; hide=step(1.-w,f.y); folds=mix(1.,mix(.72,1.06,smoothstep(.0,.35,abs(fract(vL.y*22.)-.5)*2.)),kFine*step(.35,paint.g)); } else { float w=.1+(k-.5)*1.5; hide=step(f.x,w)+step(1.-w,f.x); folds=mix(1.,.80+.28*sin(vL.x*46.+sin(vL.x*17.)*2.),kFine); } cloth*=folds; hide=min(1.,hide); }
        if(roof||(tower&&o.w-o.z<.95)) { back=vec3(.03)*uSky; on=0.; hide=0.; } // not a window: the end of a floor behind dark glass, or a skylight
        else { vec3 rough_=far_*(uSunC*sun*max(0.,kS.z)+uSky*kRay.rgb*1.1)+on*lc*(far_*1.9+.13)*(tower?.62:1.); back=rough_; if(kFine>0.&&hide<1.) back=mix(rough_,room(vL,kD,o,sun,on,lc,r,h21(vK.xy*4.3+seed)),kFine); }
        vec3 lightOn=uSunC*sun*kSunny*max(0.,kS.z)*.8+uSky*kRay.rgb*.55; back=mix(back,cloth*(lightOn+lc*on*1.7),hide);
        if(tower) back*=mix(vec3(1.),vT.rgb,.75)*.8; totalEmissiveRadiance+=back*(1.-fr)+mirror*fr; } }
    else if(kKind==3) totalEmissiveRadiance+=paint*(vL.z<0.||shop>0.?mix(1.1,2.2*max(on,.25),uNight):mix(.12,2.2,uNight));
    else if(kKind==4){ float d=max(0.,-vL.z); vec3 l=uSky*kRay.rgb*.9/(1.+d*d*.12)+vec3(1.,.86,.66)*(1.-uNight)*.16+lc*uNight*(shop>0.?on*.85+.03:.42); totalEmissiveRadiance+=diffuseColor.rgb*l; }
    if(kKind==0) totalEmissiveRadiance+=uNight*diffuseColor.rgb*(vec3(1.,.66,.38)*.26*exp(-vP.z/8.)*(roof?0.:1.)+vec3(.050,.043,.052)); }`,
  '#include <lights_fragment_end>': /* glsl */ `#include <lights_fragment_end>
    { float s=kRay.a*(kKind==1||kKind==2?0.:kSunny); reflectedLight.directDiffuse*=s; reflectedLight.directSpecular*=kKind==1||kKind==2?kRay.a*kSunny:s; reflectedLight.indirectDiffuse*=kRay.rgb*kAo; reflectedLight.indirectSpecular*=mix(vec3(1.),vec3(dot(kRay.rgb,vec3(.333))),.6)*mix(.3,1.,kAo); }`,
  '#include <opaque_fragment>': `{ vec3 w=uEye-vViewPosition; outgoingLight+=(kKind==1?vec3(.12):diffuseColor.rgb*1.4)*headlight(w,normal); } outgoingLight=haze(outgoingLight,length(vViewPosition),uHaze,uHazeK);\n#include <opaque_fragment>`,
};

/** solid: walls, frames, machines · clear: panes you can see through · depth: the shadows of what stands on roofs */
export function materials(T, U, own, phone) {
  const patch = (m, name) => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, U, own);
      for (const [k, v] of Object.entries(VERTEX)) s.vertexShader = s.vertexShader.replace(k, () => v);
      for (const [k, v] of Object.entries(FRAGMENT)) s.fragmentShader = s.fragmentShader.replace(k, () => v);
    };
    m.customProgramCacheKey = () => `world-parts-${name}`;
    if (phone) m.defines.LITE = 1;
    else m.defines.GLASS_RAYS = 1; // panes show the building across the street
    return m;
  };
  return {
    solid: patch(new T.MeshStandardMaterial(), 'solid'),
    clear: patch(
      new T.MeshStandardMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        forceSinglePass: true,
        // leave the page's own transparency alone (city.js: over)
        blending: T.CustomBlending,
        blendSrc: T.SrcAlphaFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        blendSrcAlpha: T.ZeroFactor,
        blendDstAlpha: T.OneFactor,
      }),
      'clear',
    ),
    depth: new T.ShaderMaterial({
      vertexShader: `varying vec2 vZW; ${PUT} void main(){ vec3 q=position/4096.; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(put(q),1.); vZW=gl_Position.zw; }`,
      fragmentShader: wallDepth.fragment,
      uniforms: { uGrow: U.uGrow, tHgt: U.tHgt, uHgt: U.uHgt, uHgt0: U.uHgt0 },
      side: T.DoubleSide,
    }),
  };
}
