/* GLSL for the photoreal streets. World frame: metres, x east, y up, z south. */
import { LAYERS, SPAN, REACH } from './citygen.js';
import { FOUND, MIRROR, SPOT, WALK } from '../sun/tracer.js';
import { CLOUDS } from './clouds.js';
const arr = (a) => `float[${a.length}](${a.map((v) => v.toFixed(3)).join(',')})`;

export const COMMON = /* glsl */ `
float h11(float n){ return fract(sin(n*12.9898)*43758.5453); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
/* the player's headlights: uHeadP = lamp position, strength (0 = off); uHeadD = direction */
uniform vec4 uHeadP; uniform vec3 uHeadD;
vec3 headlight(vec3 w, vec3 n){ if(uHeadP.w<=0.) return vec3(0.); vec3 d=w-uHeadP.xyz; float r=length(d); d/=max(r,.01); float a=dot(d,uHeadD), c=smoothstep(.80,.985,a)*.55+smoothstep(.955,.998,a)*.9; return vec3(1.,.93,.80)*c*uHeadP.w*max(.12,-dot(n,d)*1.6)/(1.+r*r*.0042)*smoothstep(95.,40.,r); }
vec3 haze(vec3 c, float d, vec3 col, float k){ float f=1.0-exp(-d*d*k*k); return mix(c,col,f); }
`;

/* Real relief, used while driving. tHgt is a square of ground heights in metres, uHgt = its corner x and z in the scene, cells per metre,
   strength (0 = the level towns of the map); uHgt0 is the height that counts as zero. The same idea as Terrain3D's height maps. */
export const HILLS = /* glsl */ `
uniform highp sampler2D tHgt; uniform vec4 uHgt; uniform float uHgt0;
float hgt(vec2 p){ if(uHgt.w<=0.) return 0.; ivec2 n=textureSize(tHgt,0); vec2 q=clamp((p-uHgt.xy)*uHgt.z,vec2(0.),vec2(n)-1.001); ivec2 i=ivec2(floor(q)); vec2 f=fract(q);
  float a=texelFetch(tHgt,i,0).r, b=texelFetch(tHgt,i+ivec2(1,0),0).r, c=texelFetch(tHgt,i+ivec2(0,1),0).r, d=texelFetch(tHgt,i+ivec2(1,1),0).r; return (mix(mix(a,b,f.x),mix(c,d,f.x),f.y)-uHgt0)*uHgt.w; }
/* paint on a slope: pull it a little towards the eye so the ground under it never pokes through */
vec4 lift(vec4 c){ if(uHgt.w>0.) c.z+=projectionMatrix[3][2]*.045; return c; }
`;

/** in three.js' own materials: the one light is the sun, the rest is the sky's */
export const RAYED = `#include <lights_fragment_end>
  { vec4 ray=found(); reflectedLight.directDiffuse*=ray.a; reflectedLight.directSpecular*=ray.a; reflectedLight.indirectDiffuse*=ray.rgb; reflectedLight.indirectSpecular*=mix(vec3(1.),vec3(dot(ray.rgb,vec3(.333))),.6); }`;

/* ---------------- buildings: MeshStandardMaterial with the kit's texture layers ---------------- */
export function patchWalls(m, U) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
      attribute vec2 aUv; attribute vec4 aM; attribute vec4 aT; attribute vec2 aAnchor; uniform float uGrow, uWhole; ${HILLS} varying vec2 vU; flat varying vec4 vM; varying vec3 vT; varying float vY;`,
      )
      .replace(
        '#include <begin_vertex>',
        `float gone=0.; vU=aUv; if(aUv.y<0.){ // the foot of a wall that parts can take the place of (citygen.js: makeWay): it goes up by as many rows as are there
          bool low=aUv.y>-1.; float row=low?0.:floor(-aUv.y), high=low?-aUv.y*1000.:fract(-aUv.y)*10.; float rows=uWhole>.5?0.:floor(255.5-aT.w*255.); gone=rows*high; vU.y=row+rows; }
        vec3 transformed=vec3(position.x,(position.y+gone)*uGrow,position.z); if(uHgt.w>0.){ vec2 o=modelMatrix[3].xz; float h=hgt(o+aAnchor*${REACH}.); transformed.y=position.y+gone<.01?min(h,hgt(o+position.xz))-.5:transformed.y+h; } vM=aM; vT=aT.rgb*1.9921875; vY=position.y+gone;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
      precision highp sampler2DArray; uniform sampler2DArray tA, tB; uniform float uNight, uHazeK, uLod; uniform vec3 uHaze, uEye; uniform sampler2D tSky; varying vec2 vU; flat varying vec4 vM; varying vec3 vT; varying float vY; ${COMMON} ${FOUND}
      #ifdef GLASS_RAYS
      uniform vec3 uSun,uSunC,uSky; ${WALK} ${SPOT} ${MIRROR}
      #endif
      const float SP[${LAYERS}]=float[${LAYERS}](${Array.from({ length: LAYERS }, (_, i) => (SPAN[i - 10] || 0).toFixed(1)).join(',')});
      vec3 kA; vec3 kB; float kGlass; vec2 kCell; float kLit;`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `{
        float lay=vM.x; vec2 uv=vU, q;
        if(vM.w<.5){ if(vM.y<100. && uv.y<1.) lay=vM.y; q=uv*.25; q.y=1.-q.y; kCell=floor(uv); } else { q=vec2(uv.x,1.-uv.y); kCell=vec2(0.); }
        vec2 gx=dFdx(vU)*(vM.w<.5?.25:1.), gy=dFdy(vU)*(vM.w<.5?.25:1.); gx.y=-gx.y; gy.y=-gy.y;
        kA=textureGrad(tA,vec3(q,lay),gx,gy).rgb; kB=textureGrad(tB,vec3(q,lay),gx,gy).rgb; kA=pow(kA,vec3(2.2));
        kGlass=vM.w<.5?kB.b:0.; float sd=vM.z; float r1=h21(kCell+sd*1.7), r2=h21(kCell*1.3+sd*3.1+9.);
        float fd=length(max(fwidth(vU),1e-6)); kGlass*=1.-smoothstep(.9,3.,fd)*.35;
        // every window differs a little: brighter or darker rooms, some blinds
        vec3 glassC=kA*(lay<.5?mix(.85,1.12,r1):mix(.55,1.25,r1))+vec3(.012,.016,.02); if(lay<.5) glassC=mix(glassC,glassC*vT,.75);
        vec3 wall=kA*vT; float grime=vM.w<.5?mix(.80,1.,smoothstep(0.,6.,vY)):1.;
        diffuseColor.rgb=mix(wall*grime,glassC,kGlass);
        vec2 room=lay<2.?vec2(floor(kCell.x/(3.+floor(h21(vec2(kCell.y,sd))*5.))),kCell.y):kCell; float lit=step(1.-mix(.16,.50,h11(sd))*uNight, h21(room*1.3+sd*3.1+9.))*uNight; // offices light whole stretches of a floor
        kLit=lit; }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor=mix(vM.x==7.||vM.x==14.?.42:.86, .07+.05*h21(kCell+vM.z), kGlass);',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        'float metalnessFactor=mix(vM.x==7.||vM.x==14.?.35:0., vM.x<.5?.52:.30, kGlass);',
      )
      // normals come from the generator, whatever way a face is wound
      .replace(
        '#include <normal_fragment_begin>',
        'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;',
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `{
        vec3 dp1=dFdx(vViewPosition), dp2=dFdy(vViewPosition); vec2 d1=dFdx(vU), d2=dFdy(vU); vec3 N=normal; vec3 p2=cross(dp2,N), p1=cross(N,dp1); vec3 T=p2*d1.x+p1*d2.x, B=p2*d1.y+p1*d2.y; float im=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-20));
        vec2 nm=(kB.rg*2.-1.)*(1.-kGlass*.9); float near=1.-smoothstep(.12,.7,length(fwidth(vU))); nm*=near;
        // glass panes are never perfectly flat or aligned: this breaks up the sky's reflection
        nm+=kGlass*(vec2(h21(kCell*2.+vM.z),h21(kCell*2.7+vM.z+4.))-.5)*.035;
        normal=normalize(-T*im*nm.x*-1.+-B*im*nm.y*-1.+N*sqrt(max(0.,1.-dot(nm,nm)))); }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `{
        // panes mirror the Blender sky (the camera frame is unrotated, so view space is world space)
        vec3 V=normalize(vViewPosition), R=reflect(-V,normal); vec3 sk=texture2D(tSky,vec2(atan(R.x,-R.z)*.15915494+.5,asin(clamp(abs(R.y)*.96+.02,0.,1.))*.31830989+.5)).rgb; sk=mix(sk,vec3(dot(sk,vec3(.333))),.25); sk=mix(sk*vec3(.20,.21,.18),sk,smoothstep(-.10,.16,R.y+(h21(kCell*3.1+vM.z)-.5)*.10));
        
        #ifdef GLASS_RAYS
        if(kGlass>.3&&length(vViewPosition)<900.){ vec4 seen=mirrored(uEye-vViewPosition+normalize(vNormal)*.12,R,uSun,uSunC,uSky,uNight); sk=mix(sk,seen.rgb,seen.a*.9); } // a pane shows the building across the street
        #endif
        float fr=(vM.x<.5?.24:.10)+.72*pow(1.-max(0.,dot(normal,V)),5.); totalEmissiveRadiance+=kGlass*sk*fr*(vM.x<.5?mix(vec3(1.),vT,.6):vec3(1.))*mix(1.,.8,uNight);
        // night: rooms in mixed colours, shop fronts, and street light washing up the lower walls
        float warm=h21(kCell*1.9+vM.z*2.); vec3 lc=warm<.55?vec3(1.,.66,.34):warm<.82?vec3(1.,.82,.58):vec3(.80,.90,1.); if(vM.x<2.) lc=mix(lc,vec3(.98,.93,.82),.6);
        float shop=(vM.y<100.&&vU.y<1.&&vM.w<.5)?1.:0.; float on=max(kLit*mix(.18,1.,pow(h21(kCell+7.),1.6)),shop*uNight*step(.35,warm)*.9); totalEmissiveRadiance+=on*kGlass*lc*(kA*1.9+.13)*(vM.x<.5?.62:1.);
        totalEmissiveRadiance+=uNight*diffuseColor.rgb*(1.-kGlass)*(vec3(1.,.66,.38)*.26*exp(-vY/8.)*step(vM.w,.5)+vec3(.050,.043,.052)); }`,
      )
      .replace('#include <lights_fragment_end>', RAYED)
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight+=diffuseColor.rgb*headlight(uEye-vViewPosition,normal)*1.4+kGlass*headlight(uEye-vViewPosition,normal)*.12; outgoingLight=haze(outgoingLight,length(vViewPosition),uHaze,uHazeK);\n#include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => 'world-walls-5';
  return m;
}
export const wallDepth = {
  vertex: /* glsl */ `uniform float uGrow; attribute vec2 aAnchor; varying vec2 vZW; ${HILLS} void main(){ vec3 p=vec3(position.x,position.y*uGrow,position.z); if(uHgt.w>0.) p.y+=hgt(modelMatrix[3].xz+aAnchor*${REACH}.); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); vZW=gl_Position.zw; }`,
  fragment: /* glsl */ `#include <packing>\nvarying vec2 vZW; void main(){ gl_FragColor=packDepthToRGBA(.5*vZW.x/vZW.y+.5); }`,
};

/** what a level wet place shows: the picture of the town upside down (city.js, reflect), or the sky where there is none */
const LOOKING_GLASS = /* glsl */ `
  uniform sampler2D tMirror; uniform vec4 uMirror; uniform float uExp;
  vec3 heaven(vec3 d){ return texture2D(tSky,vec2(atan(d.x,-d.z)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5)).rgb; }
  vec3 glass(vec3 r, vec3 n, float d){ if(uMirror.x<=0.) return heaven(normalize(r)); vec2 p=gl_FragCoord.xy*uMirror.yz; float k=clamp(18./d,.11,1.); p=vec2(1.-p.x-n.x*.13*k,p.y-abs(n.z)*.16*k); vec3 c=pow(texture2D(tMirror,clamp(p,.002,.998)).rgb,vec3(2.2)); c=c/max(vec3(.09),1.07-c)*.56/uExp; return min(mix(vec3(dot(c,vec3(.3,.6,.1))),c,.78),vec3(1.15))*.82; } // and back from the film's curve to light
`;

/* ---------------- ground: roads, parks, pavements, contact shadows; "base" lays detail over the satellite picture ---------------- */
const SHADOW_V = /* glsl */ `#include <common>\n#include <shadowmap_pars_vertex>`;
const SHADOW_F = /* glsl */ `#include <common>\n#include <packing>\n#include <bsdfs>\n#include <lights_pars_begin>\n#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>`;
export const ground = {
  vertex: /* glsl */ `${SHADOW_V}
  attribute vec4 aM; attribute vec3 aR; varying vec2 vL; varying vec3 vW; varying vec3 vR; flat varying vec4 vM; ${HILLS}
  void main(){ vec4 worldPosition=modelMatrix*vec4(position,1.); worldPosition.y+=hgt(worldPosition.xz); vec3 transformedNormal=vec3(0.,1.,0.); vL=position.xz; vW=worldPosition.xyz; vR=aR; vM=aM;
  #include <shadowmap_vertex>
  gl_Position=lift(projectionMatrix*viewMatrix*worldPosition); }`,
  fragment: /* glsl */ `precision highp sampler2DArray;
${SHADOW_F}
  uniform sampler2DArray tA,tB,tStreet,tStreetN; uniform sampler2D tSky; uniform vec3 uSun,uSunC,uSky,uEye,uHaze; uniform float uHazeK,uNight,uFade,uWet; varying vec2 vL; varying vec3 vW; varying vec3 vR; flat varying vec4 vM; ${COMMON} ${FOUND} ${LOOKING_GLASS}
  const float SP[8]=${arr(SPAN.slice(6))};
  float ln(float x,float w){ float f=max(fwidth(x),.012); return (1.-smoothstep(w-f,w+f,abs(x)))*min(1.,w*2.2/f); }
  void main(){
    float lay=vM.x; int k=int(lay)-16; float d=length(vW-uEye), op=vM.y/255.; int flag=int(vM.z), kind=flag&15; bool one=(flag&16)!=0, stone=(flag&32)!=0; float al=vR.x, ac=vR.y, hw=vM.w/16.; vec3 v=(uEye-vW)/d, n=vec3(0.,1.,0.), em=vec3(0.), a; float rough=.9, water=0., cover=1.;
    vec2 st=vL.yx/43.+.31; vec4 far2=texture(tStreet,vec3(st,2.));
    if(k<2){ // asphalt and pavement, up close: real sizes, cracks, patches, puddles (tools/street/surfaces.py)
      vec4 wear=texture(tStreet,vec3(vL/17.,2.)); bool road=k==0; float near=1.-smoothstep(25.,120.,d);
      vec2 uv=road?vL/2.4:(hw>0.?vec2(al,ac):vL)/3.6; vec4 s=texture(tStreet,vec3(uv,lay-16.)); a=pow(s.rgb,vec3(2.2)); rough=s.a; vec2 g=(texture(tStreetN,vec3(uv,lay-16.)).rg*2.-1.)*near; if(road) g+=(texture(tStreetN,vec3(vL/17.,2.)).rg*2.-1.)*near*.8; else if(hw>0.) { vec2 t=normalize(vec2(dFdx(al),dFdy(al))+1e-9); }
      float old=(wear.g-.5)*1.5+(far2.g-.5)*1.5, low=wear.b*.5+far2.b*.5; a*=clamp(1.+old*(road?1.:.55),.45,1.6);
      if(road){ a=mix(a,vec3(.016),wear.r*.8); rough=mix(rough,.55,wear.r*wear.a); }
      float e=hw-abs(ac), edge=0.;
      if(kind>0&&kind<6){
        float track=.5+.5*cos(ac/max(1.6,hw*.5)*3.1416); a*=mix(.90,1.06,track); rough-=.05*(1.-track); // wheels polish two bands
        float paint=0., dash=step(.42,fract(al/9.)), shut=1.-vR.z;
        if(kind==3) paint=one?0.:ln(ac,.06)*dash; if(kind==4){ paint=one?ln(ac,.06)*dash:max(ln(ac-.14,.05),ln(ac+.14,.05)); paint=max(paint,ln(e-.62,.055)*shut); if(!one) paint=max(paint,ln(abs(ac)-hw*.5,.055)*dash*step(4.4,hw)); }
        if(kind==5){ paint=ln(e-.9,.08)*shut; float lane=(hw-.9)*2./3.; paint=max(paint,ln(abs(ac)-lane*.5,.07)*dash); if(!one) paint=max(paint,max(ln(ac-.35,.06),ln(ac+.35,.06))); }
        cover=paint; if(stone){ // the kerb: pale stones, and the gutter at their foot with its dirt
          float soft=max(fwidth(e),.006), joint=ln(mod(al,.92)-.46,.006), on=shut*(1.-smoothstep(.15,.15+soft,e)), face=shut*smoothstep(.15-soft,.15,e)*(1.-smoothstep(.20,.20+soft,e)); edge=shut*(1.-smoothstep(.2,.75,e));
          vec3 ks=pow(texture(tStreet,vec3(vec2(al,ac)/2.1,1.)).rgb,vec3(2.2)); ks=vec3(dot(ks,vec3(.333)))*vec3(1.16,1.13,1.07)*(1.-.5*joint)*mix(.86,1.1,h11(floor(al/.92-.5)));
          a=mix(a,a*vec3(.62,.58,.52),edge*.8*smoothstep(.3,.6,far2.g+.1)); a=mix(a,ks*.30,face); a=mix(a,ks,on); rough=mix(rough,.8,on); low-=edge*.10*(1.-on); cover*=1.-max(on,face); } }
      else if(kind==7) cover=step(.5,fract((ac+hw)/max(.9,2.*hw/floor(2.*hw/.95+.5)))); else if(kind==8) cover=one||ac<0.?1.:0.;
      else cover=0.;
      if(cover>0.){ // thermoplastic paint, worn off where the stones stand out and where it cracked
        float left=clamp(.62+.9*(far2.b-.5)+.7*(wear.b-.5)+(s.a-.80)*1.6,.12,1.)*(1.-.75*wear.r); cover*=left; a=mix(a,vec3(.56,.55,.51)*(1.+old*.5),cover); rough=mix(rough,.62,cover); g*=1.-.6*cover; }
      if(kind>=7){ op*=max(cover,.0); }
      n=normalize(vec3(g.x*1.1,1.,g.y*1.1));
      // what the rain left stands where the ground lies low; round it the stone is dark with wet
      if(uWet>0.){ float line=mix(.10,.50,uWet)*(road?1.:.80), damp=smoothstep(line+.10,line+.02,low)*near; water=smoothstep(line+.005,line-.03,low)*(1.-smoothstep(60.,140.,d)); a*=mix(1.,.50,max(damp,smoothstep(line+.10,line+.02,low)*.6)); rough=mix(rough,.38,damp*.8); rough=mix(rough,.03,water); n=normalize(mix(n,vec3(0.,1.,0.),water*.97)); }
      if(kind>0&&kind<6){ float s2=mod(al,34.)-17.; em=vec3(1.,.66,.36)*uNight*(.10+.95*exp(-s2*s2/70.))*(kind>1?1.15:.7); } else em=vec3(1.,.70,.42)*uNight*.22;
    } else {
      float sp=SP[k]; vec2 uv=vL/sp; a=texture(tA,vec3(uv,lay)).rgb; vec3 a2=texture(tA,vec3(uv.yx*.273+.37,lay)).rgb; a=pow(mix(a,a2,.3),vec3(2.2)); // a second, larger copy hides the repeats
      vec2 nb=(texture(tB,vec3(uv,lay)).rg*2.-1.)*(1.-smoothstep(150.,700.,d)); n=normalize(vec3(nb.x,1.4,-nb.y));
      if(lay==18.||lay==19.){ float l=dot(a,vec3(.25,.65,.1)); a=mix(vec3(l),a,.72)*vec3(1.10,.96,.82)*clamp(1.+(far2.g-.5)*2.4+(far2.b-.5)*.5,.5,1.6); }
      if(kind==6){ a=mix(a,vec3(.17,.14,.12),step(.55,fract(al/.65))*step(abs(ac),1.25)*.8); a=mix(a,vec3(.52,.5,.48),max(ln(ac-.72,.05),ln(ac+.72,.05))); }
    }
    vec4 ray=found(); float sh=getShadowMask()*ray.a; float nl=max(0.,dot(n,uSun)), nv=max(.02,dot(n,v)); vec3 c=a*(1.-water*.5)*(uSunC*nl*sh+uSky*ray.rgb+headlight(vW,n))+a*em;
    if(k<2&&d<400.){ // stone shines a little, most of all towards a low sun; water mirrors
      vec3 h=normalize(v+uSun); float nh=max(0.,dot(n,h)), r2=max(rough*rough,.02), q=nh*nh*(r2*r2-1.)+1., D=min(60.,r2*r2/(3.14159*q*q)), F=.04+.96*pow(1.-max(0.,dot(v,h)),5.); c+=uSunC*3.14159*nl*sh*D*F*.25/max(.12,mix(nl,1.,.5)*mix(nv,1.,.5));
      float fr=.02+.98*pow(1.-nv,5.); vec3 rd=reflect(-v,n); rd.y=abs(rd.y)+.01; if(water>.01) c=mix(c,glass(rd,n,d),fr*water); c+=mix(uHaze,uSky*1.6,.5)*ray.rgb*fr*(1.-rough)*(1.-water)*.9; }
    c=haze(c,d,uHaze,uHazeK); gl_FragColor=vec4(c,op*uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
};
/* The bare ground is one flat square per tile on the map. While driving it is a clipmap, as in Terrain3D: rings of squares around the
   car, each ring twice as coarse as the one inside it. position.y holds the size of the ring's squares; every ring snaps to its own grid. */
export const base = {
  vertex: /* glsl */ `${SHADOW_V}
  varying vec2 vL; varying vec3 vW; varying vec3 vR; flat varying vec4 vM; uniform vec2 uClip; ${HILLS}
  void main(){ vec4 worldPosition=modelMatrix*vec4(position,1.); vec2 o=modelMatrix[3].xz; if(position.y>.5){ float c=position.y; worldPosition.xz=floor(uClip/(2.*c)+.5)*2.*c+position.xz*c; worldPosition.y=0.; } worldPosition.y+=hgt(worldPosition.xz); vec3 transformedNormal=vec3(0.,1.,0.); vL=worldPosition.xz-o; vW=worldPosition.xyz; vR=vec3(0.); vM=vec4(17.,0.,0.,0.);
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*worldPosition; }`,
  fragment: /* glsl */ `precision highp sampler2DArray;
${SHADOW_F}
  uniform sampler2DArray tA; uniform vec3 uEye; uniform vec2 uTile; uniform float uAmb,uFade; varying vec2 vL; varying vec3 vW; varying vec3 vR; flat varying vec4 vM; ${FOUND}
  void main(){ if(uTile.x>0.&&max(abs(vL.x),abs(vL.y))>uTile.x*.5) discard; float d=length(vW-uEye); float g=dot(texture(tA,vec3(vL/11.,16.)).rgb,vec3(.333))/.402, g2=dot(texture(tA,vec3(vL.yx/47.,20.)).rgb,vec3(.333))/.655, g3=dot(texture(tA,vec3(vL/7.3,18.)).rgb,vec3(.333))/.36;
    float det=mix(1.,g*mix(1.,g2,.6)*mix(1.,g3,.35),(1.-smoothstep(300.,1600.,d))*.85); vec4 ray=found(); float f=det*(uAmb*dot(ray.rgb,vec3(.333))+(1.-uAmb)*getShadowMask()*ray.a); gl_FragColor=vec4(vec3(clamp(mix(1.,f,uFade)*.5,0.,1.)),1.); }`,
};
/* the same ground where the satellite picture has been sorted into kinds (groundmap.js): crisp edges, fine textures, the satellite's own colours.
   Lengths are stretched by up to 3 % so that every texture repeats a whole number of times per tile and neighbours join. */
export const HEM = 20; // metres a tile's ground reaches over its neighbour, fading out, so that no straight line shows between them
export const land = {
  vertex: base.vertex,
  fragment: /* glsl */ `precision highp sampler2DArray;
${SHADOW_F}
  uniform sampler2DArray tA,tB,tPal; uniform sampler2D tCol,tKind,tNoise; uniform vec3 uSun,uMean[${LAYERS}]; uniform vec2 uTile; uniform float uAmb,uFade,uNight,uTexel,uDim; uniform vec3 uWarm,uCool; varying vec2 vL; varying vec3 vW; varying vec3 vR; flat varying vec4 vM; ${COMMON} ${FOUND}
  vec3 rel(vec2 p,float sp,int lay){ return texture(tA,vec3(p/sp,float(lay))).rgb/uMean[lay]; }
  float lum(vec3 c){ return dot(c,vec3(.3,.55,.15)); }
  void main(){
    if(max(abs(vL.x),abs(vL.y))>uTile.x*.5+${HEM.toFixed(1)}) discard; vec2 q=vL/uTile.x+.5, p=q*uTile.y; vec3 nc=texture(tB,vec3(p/36.,23.)).rgb;
    vec4 A=texture2D(tNoise,p/252.)*2.-1., B=texture2D(tNoise,p.yx/63.)*2.-1.; float big=A.z, mid=B.z, fine=B.w; // relief of three sizes: about 60, 15 and 4 m
    vec2 uv=(q+(A.xy*11.+B.xy*6.)/uTile.x)/uTexel-.5; uv=(floor(uv)+smoothstep(.2,.8,fract(uv))+.5)*uTexel; uv=clamp(uv,uTexel*.5,1.-uTexel*.5); // change over from dot to dot within a few metres
    vec3 C=texture2D(tCol,uv).rgb; vec4 w=texture2D(tKind,uv); w/=max(.01,dot(w,vec4(1.))); float open=w.y+w.z, L0=lum(C);
    #ifdef LITE
    vec3 tc=rel(p,36.,23), tg=mix(vec3(1.),rel(p,18.,18),.7), ts=rel(p,21.,20), tp=rel(p,14.,16);
    #else
    vec3 tc=rel(p,36.,23), tg=mix(rel(p,18.,18),rel(p.yx,84.,19),.45), ts=mix(rel(p,14.,20),rel(p.yx,63.,20),.5), tp=mix(rel(p,6.,17),rel(p.yx,42.,16),.5);
    #endif
    tg=pow(mix(vec3(lum(tg)),tg,.45),vec3(.8)); tc=min(pow(tc,vec3(.72)),vec3(1.55)); // a crown's brightest leaves are small: from up here they do not flash white
    // darker open ground carries bushes, brighter ground wears through to earth: what a 10 m dot averages away
    vec4 k=w; k.x+=w.y*(.42*smoothstep(.44,.27,L0)+.04); k.z+=w.y*(.04+.20*smoothstep(.34,.46,L0)); k.y+=w.z*.16;
    // the higher surface wins: crowns stand over grass, grass over earth, so borders follow leaves and tufts, not dots
    vec4 h=k+vec4((lum(tc)-1.)*.30+mid*.34+big*.12,(lum(tg)-1.)*.2-mid*.14,(lum(ts)-1.)*.2+fine*.22-big*.22,(lum(tp)-1.)*.1+fine*.06); float top=max(max(h.x,h.y),max(h.z,h.w)); vec4 b=max(h-top+.17,0.); b*=b; b/=dot(b,vec4(1.));
    vec4 pure=smoothstep(.55,.95,w); vec3 c0=mix(texture(tPal,vec3(uv,0.)).rgb,C,pure.x), c1=mix(texture(tPal,vec3(uv,1.)).rgb,C,pure.y*.8), c2=mix(texture(tPal,vec3(uv,2.)).rgb,C,pure.z), c3=mix(texture(tPal,vec3(uv,3.)).rgb,C,pure.w);
    c0*=1.+.16*big+.10*mid; c1*=vec3(1.+.12*fine+.07*mid+.04*big,1.+.10*fine+.04*mid,1.+.08*fine+.03*mid); c2*=1.+.13*fine-.08*mid; c3*=1.+.06*fine+.03*mid; // patches a few metres to a few tens of metres wide
    { float y=lum(c1); c1=mix(c1,y*vec3(.90,1.12,.52),.55*smoothstep(-.02,.10,(c1.g-c1.r)/max(y,.01))); } // the satellite's haze leaves lawns bluish grey
    vec3 n=normalize(vec3(nc.r*2.-1.,.75,1.-nc.g*2.)); float lit=mix(1.,.45+.75*max(0.,dot(n,uSun)),.8);
    vec3 c=b.x*c0*tc*lit+b.y*c1*mix(vec3(1.),tg,.9)+b.z*mix(c2,c1,.30)*mix(vec3(1.),ts,.50)+b.w*c3*mix(vec3(1.),tp,.85);
    vec3 day=c; // the same colour settings as the satellite layer around it (photostyle.js)
    float av=(c.r+c.g+c.b)/3.; c+=(av-c)*mix(-.0627,.35,uNight); c=(c-.5)*mix(1.0638,1.1111,uNight)+.5; c*=uDim; c+=day*min(vec3(1.),headlight(vW,vec3(0.,1.,0.))*.55);
    vec2 o=abs(vL)-uTile.x*.5; float out_=max(o.x,o.y)/${HEM.toFixed(1)}*(1.+.5*mid); vec4 ray=found(); gl_FragColor=vec4(clamp(c*(uAmb*uCool*ray.rgb+(1.-uAmb)*uWarm*getShadowMask()*ray.a),0.,1.),uFade*(1.-smoothstep(0.,1.,out_))); }`,
};
export const contact = {
  vertex: /* glsl */ `attribute float aA; varying float vA; ${HILLS} void main(){ vA=aA; vec4 w=modelMatrix*vec4(position,1.); w.y+=hgt(w.xz); gl_Position=lift(projectionMatrix*viewMatrix*w); }`,
  fragment: /* glsl */ `uniform float uFade; varying float vA; void main(){ gl_FragColor=vec4(0.02,0.022,0.028,vA*vA*uFade); }`,
};

/* ---------------- water: rippled, reflecting the Blender sky, with sun glitter ---------------- */
export const water = {
  vertex: ground.vertex
    .replace('attribute vec4 aM; attribute vec3 aR;', '')
    .replace('vR=aR; vM=aM;', 'vR=vec3(0.); vM=vec4(22.,0.,0.,0.);'),
  fragment: /* glsl */ `precision highp sampler2DArray;
${SHADOW_F}
  uniform sampler2DArray tB; uniform sampler2D tSky; uniform vec3 uSun,uSunC,uSky,uEye,uHaze; uniform float uHazeK,uNight,uFade,uT; varying vec2 vL; varying vec3 vW; varying vec3 vR; flat varying vec4 vM; ${COMMON} ${FOUND} ${WALK} ${SPOT} ${MIRROR} ${LOOKING_GLASS}
  vec3 sky(vec3 d){ return texture2D(tSky,vec2(atan(d.x,-d.z)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5)).rgb; }
  void main(){ vec3 v=normalize(uEye-vW); float d=length(uEye-vW); vec2 t=vec2(uT*.35,uT*.22); vec2 n1=texture(tB,vec3((vL+t*3.)/24.,22.)).rg*2.-1., n2=texture(tB,vec3((vL.yx-t*2.)/67.,22.)).rg*2.-1., n3=texture(tB,vec3((vL-t)/173.,22.)).rg*2.-1.;
    vec2 nn=n1*.35*(1.-smoothstep(200.,900.,d))+n2*.35*(1.-smoothstep(700.,3000.,d))+n3*.4; vec3 n=normalize(vec3(nn.x*.42,1.,nn.y*.42)); float f=.02+.98*pow(1.-max(0.,dot(n,v)),5.); vec3 r=reflect(-v,n); r.y=abs(r.y)+.02; r=normalize(r);
    vec4 ray=found(); float sh=getShadowMask()*ray.a; vec3 deep=mix(vec3(.018,.040,.040),vec3(.036,.060,.050),.5+.5*n3.x); vec3 c=deep*(uSunC*max(0.,uSun.y)*.55*mix(.55,1.,sh)+uSky*1.2); vec3 up=mix(sky(r),vec3(dot(sky(r),vec3(.333))),.45)*mix(.5,1.,uNight); if(uMirror.x>0.) up=glass(r,n*vec3(.7,1.,.7),d); else if(d<2500.){ vec4 seen=mirrored(vW+vec3(0.,.05,0.),normalize(vec3(r.x,max(.01,r.y),r.z)),uSun,uSunC,uSky,uNight); up=mix(up,seen.rgb,seen.a); } c=mix(c,up,f*.85); vec3 h=normalize(v+uSun); float fine=mix(420.,46.,smoothstep(25.,260.,d)); c+=uSunC*sh*pow(max(0.,dot(n,h)),fine)*3.2*pow(fine/420.,.8)*(1.-uNight*.8);
    c=haze(c,d,uHaze,uHazeK); gl_FragColor=vec4(c,uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
};

/* ---------------- trees: camera-facing pictures of Blender trees, relit by the scene's sun ---------------- */
const SPRITE = /* glsl */ `${HILLS} ${SPOT} flat varying float vLit; attribute vec4 aI; uniform float uGrow; varying vec2 vC; flat varying vec2 vS; flat varying vec3 vE;
  vec3 place(vec3 toward, float h, float sp, vec3 b, out vec3 R, out vec3 Up){ R=normalize(cross(vec3(0.,1.,0.),toward)); Up=cross(toward,R); float span=h*1.16*(sp==1.?1.4:1.); vC=position.xy+.5; return b+vec3(0.,h*.5,0.)+R*position.x*span+Up*position.y*span; }
  float row(float sp, float rnd){ return sp+4.*step(.5,fract(rnd*5.3)); } // two trees of every kind
  vec3 cells(float y){ float e=degrees(asin(clamp(y,-1.,1.))); float k=e<32.?(e-8.)/24.:e<58.?1.+(e-32.)/26.:2.+(e-58.)/27.; k=clamp(k,0.,3.); float c=min(2.,floor(k)); return vec3(c,c+1.,k-c); }`;
export const tree = {
  vertex: /* glsl */ `${SHADOW_V}\n${SPRITE} uniform vec3 uEye,uSun; flat varying vec3 vRt,vUp,vTo; flat varying float vF; varying float vD; varying vec3 vP;
  void main(){ float sp=mod(floor(aI.w),4.), rnd=fract(aI.w), h=aI.z*uGrow; vec3 b=(modelMatrix*vec4(aI.x,0.,aI.y,1.)).xyz; b.y+=hgt(b.xz); vec3 to=normalize(uEye-b-vec3(0.,h*.5,0.)); vec3 R,Up; vec3 w=place(to,h,sp,b,R,Up); vS=vec2(row(sp,rnd),rnd); vF=step(4.,aI.w); vE=cells(to.y); vRt=R; vUp=Up; vTo=to; vD=length(uEye-w); vP=w; vLit=spot(b.xz);
  vec4 worldPosition=vec4(mix(w,b+vec3(0.,h*.6,0.),.35)+uSun*h*.62,1.); vec3 transformedNormal=uSun;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); }`,
  fragment: /* glsl */ `
${SHADOW_F}
 uniform sampler2D tTA,tTN; uniform vec3 uSun,uSunC,uSky,uHaze; uniform float uHazeK,uNight; varying vec2 vC; flat varying vec2 vS; flat varying vec3 vE,vRt,vUp,vTo; flat varying float vF; varying float vD; varying vec3 vP; flat varying float vLit; ${COMMON}
  vec2 cell(float c){ float x=vS.y>.5?1.-vC.x:vC.x; return (vec2(c,vS.x)+clamp(vec2(x,1.-vC.y),.004,.996))*vec2(.25,.125); }
  void main(){ vec4 a=mix(texture2D(tTA,cell(vE.x)),texture2D(tTA,cell(vE.y)),vE.z); float al=a.a; al=(al-.42)/max(fwidth(al),.02)+.5; if(al<.04) discard; vec3 q=mix(texture2D(tTN,cell(vE.x)).rgb,texture2D(tTN,cell(vE.y)).rgb,vE.z), n=vec3(q.xy*2.-1.,0.); n.z=sqrt(max(.04,1.-dot(n.xy,n.xy))); if(vS.y>.5) n.x=-n.x; vec3 N=normalize(vRt*n.x+vUp*n.y+vTo*n.z);
    vec3 c=pow(a.rgb,vec3(2.2)); float leaf=smoothstep(.98,1.22,c.g/max(c.r,.001)), r=fract(vS.y*7.13); c=pow(a.rgb,vec3(1.75))*.74; c*=mix(1.3,2.05,leaf)*mix(vec3(1.),mix(vec3(.84,.94,.80),vec3(1.24,1.06,.90),r),leaf)*mix(vec3(1.),vec3(.56,.60,.58),vF);
    float sh=getShadowMask()*vLit, nl=dot(N,uSun), w=max(0.,nl*.80+.20), sheen=leaf*pow(max(0.,dot(N,normalize(uSun+vTo))),18.)*.035;
    // leaves let light through: a thin crown with the sun behind it glows yellow green, its heart stays dark
    float back=max(0.,dot(-vTo,uSun)), thin=q.b; vec3 tr=leaf*(.16+.84*thin)*vec3(1.22,1.24,.34)*(.34*max(0.,-nl)+.16+1.25*pow(back,3.));
    c=c*(uSunC*sh*(w+tr)+uSky*(.82+.36*N.y)*1.30)+uSunC*sh*sheen; c+=pow(a.rgb,vec3(2.2))*(vec3(1.,.66,.36)*uNight*.16*(1.-vC.y)+headlight(vP,-uHeadD)*.9); c=haze(c,vD,uHaze,uHazeK); gl_FragColor=vec4(c,clamp(al,0.,1.));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
};
export const treeDepth = {
  vertex: /* glsl */ `${SPRITE} uniform vec3 uSun; varying vec2 vZW; void main(){ float sp=mod(floor(aI.w),4.), rnd=fract(aI.w), h=aI.z*uGrow; vec3 b=(modelMatrix*vec4(aI.x,0.,aI.y,1.)).xyz, R, Up; b.y+=hgt(b.xz); vec3 w=place(uSun,h,sp,b,R,Up); vS=vec2(row(sp,rnd),rnd); vE=cells(uSun.y); gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); vZW=gl_Position.zw; }`,
  fragment: /* glsl */ `#include <packing>\nuniform sampler2D tTA; varying vec2 vC, vZW; flat varying vec2 vS; flat varying vec3 vE; void main(){ vec2 c=(vec2(vE.z<.5?vE.x:vE.y,vS.x)+clamp(vec2(vC.x,1.-vC.y),.004,.996))*vec2(.25,.125); if(texture2D(tTA,c).a<.4) discard; gl_FragColor=packDepthToRGBA(.5*vZW.x/vZW.y+.5); }`,
};

/* ---------------- the sky above the horizon, under the real sun: computed colours (src/sun/sky.js), the discs of sun and moon at
   their true size and place, and at night stars, which are made up ---------------- */
export const heaven = {
  vertex:
    'varying vec3 vD; uniform mat4 uBack; void main(){ vec4 p=uBack*vec4(position.xy,.5,1.); vD=p.xyz/p.w; gl_Position=vec4(position.xy,.999999,1.); }',
  fragment: /* glsl */ `uniform sampler2D tSky; uniform vec3 uSunAt,uHaze; uniform vec4 uMoonAt; uniform float uNight,uFade; varying vec3 vD; ${CLOUDS}
  float r3(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
  void main(){ vec3 d=normalize(vD); if(d.y<-.04) discard; vec3 c=texture2D(tSky,vec2(atan(d.x,-d.z)*.15915494+.5,.5+max(.0052,asin(clamp(d.y,0.,1.))*.31830989))).rgb; c=mix(uHaze,c,smoothstep(-.004,.05,d.y));
    if(uNight>.3){ vec3 g=d*170., i=floor(g), f=fract(g)-.5; float s=r3(i); c+=step(.9965,s)*smoothstep(.34,.05,length(f-(vec3(r3(i+7.),r3(i+13.),r3(i+29.))-.5)*.5))*(s-.9965)*170.*smoothstep(.03,.35,d.y)*smoothstep(.55,1.,uNight); }
    float a=acos(clamp(dot(d,uSunAt),-1.,1.)); c+=vec3(1.,.72,.42)*exp(-a*26.)*.9*smoothstep(-.03,.03,uSunAt.y)+vec3(1.,.93,.80)*14.*smoothstep(.0052,.0044,a);
    vec3 m=uMoonAt.xyz; float b=acos(clamp(dot(d,m),-1.,1.)); if(b<.0048){ vec3 x=normalize(cross(vec3(0.,1.,0.),m)), y=cross(m,x); vec2 q=vec2(dot(d,x),dot(d,y))/.00455; vec3 n=normalize(x*q.x+y*q.y-m*sqrt(max(0.,1.-dot(q,q)))); c=mix(c,c+vec3(1.,.97,.9)*(.02+max(0.,dot(n,uSunAt))*1.3),smoothstep(.0048,.0043,b)); } c+=vec3(.75,.82,1.)*exp(-b*40.)*.10*uMoonAt.w*uNight;
    vec4 q=clouds(d); c=c*(1.-q.a)+q.rgb; c=mix(uHaze,c,smoothstep(-.004,.06,d.y));
    gl_FragColor=vec4(c,uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
};
