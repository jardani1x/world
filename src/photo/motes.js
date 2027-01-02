/* What floats in the air of a street: dust and pollen that glow where the sun is behind them, and now and then a leaf coming down where
   there are trees. Each piece lives in a box round the eye that repeats in all directions, so a few hundred are enough for a whole town.
   Made up, as the traffic is. One draw call each; all movement is in the vertex program. */
import { reducedMotion } from '../util.js';
import { COMMON, HILLS } from './shaders.js';

const WORLD = /* glsl */ `#include <common>
#include <shadowmap_pars_vertex>
  ${HILLS} attribute vec4 iS; uniform vec3 uEye, uOff, uBox, uSun; uniform float uT; varying vec2 vC; varying vec3 vP; varying float vA; flat varying vec3 vI;
  vec3 place(vec3 drift){ vec3 q=mod(iS.xyz*uBox+drift-uOff,uBox)-uBox*.5; return vec3(uEye.x+q.x,0.,uEye.z+q.z); }`;
const PIXEL = /* glsl */ `#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
  uniform vec3 uSun, uSunC, uSky, uEye; uniform float uMuch; varying vec2 vC; varying vec3 vP; varying float vA; flat varying vec3 vI; ${COMMON}`;
const SHADED = /* glsl */ `vec4 worldPosition=vec4(w,1.); vec3 transformedNormal=uSun;
  #include <shadowmap_vertex>
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); }`;
const LAST = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}';

const dust = {
  vertex: `${WORLD}
  void main(){ float s=iS.w*6.283; vec3 drift=vec3(.16,0.,.07)*uT+vec3(sin(uT*.31+s),0.,cos(uT*.27+s*1.7))*.5; vec3 w=place(drift); float d;
    w.y=mod(iS.y*uBox.y+sin(uT*.23+s)*.4+uT*(iS.w-.5)*.09,uBox.y)+hgt(w.xz); d=length(w-uEye); vec3 to=(uEye-w)/max(d,.01), R=normalize(cross(vec3(0.,1.,0.),to)), Up=cross(to,R);
    float size=max(.0035+.0045*iS.w*iS.w,d*.0011); // never thinner than a dot of the picture, but fainter instead
    vC=position.xy*2.; vP=w; vI=vec3(iS.w,0.,0.); vA=smoothstep(uBox.x*.5,uBox.x*.25,d)*smoothstep(.5,1.6,d)*min(1.,.006/(d*.0011))*smoothstep(uBox.y,uBox.y*.7,w.y-hgt(w.xz)); w+=(R*position.x+Up*position.y)*size*2.; ${SHADED}`,
  fragment: `${PIXEL}
  void main(){ float r=1.-dot(vC,vC); if(r<=0.) discard; vec3 v=normalize(vP-uEye); float sh=getShadowMask(), on=max(0.,dot(v,uSun)); vec3 c=uSunC*sh*(.25+3.2*pow(on,9.)+.6*pow(on,2.))+uSky*.25;
    gl_FragColor=vec4(c,r*vA*uMuch*(.20+.60*pow(on,3.))*mix(.25,1.,sh)); ${LAST}`,
};
const leaf = {
  vertex: `${WORLD}
  void main(){ float s=iS.w*6.283, H=uBox.y, fall=mod(iS.y*H-uT*(.55+.5*iS.w),H); vec3 drift=vec3(.35,0.,.15)*uT+vec3(sin(fall*1.9+s),0.,cos(fall*1.4+s*2.))*.55; vec3 w=place(drift); float d; w.y=fall+hgt(w.xz)+.02; d=length(w-uEye);
    float a=fall*5.2+s*3., b=sin(fall*2.6+s)*1.1; vec3 x=vec3(cos(a),sin(b)*.6,sin(a)), y=normalize(vec3(-sin(a)*cos(b),sin(b)+.3,cos(a)*cos(b))); x=normalize(x-y*dot(x,y));
    vC=position.xy*2.; vP=w; vI=vec3(iS.w,cross(x,y).y,dot(cross(x,y),uSun)); vA=smoothstep(uBox.x*.5,uBox.x*.35,d)*smoothstep(.9,2.,d); w+=(x*position.x*1.6+y*position.y)*mix(.055,.095,iS.w)*smoothstep(0.,.4,fall)*smoothstep(H,H-1.,fall); ${SHADED}`,
  fragment: `${PIXEL}
  void main(){ vec2 p=vC; float e=1.-p.x*p.x-pow(abs(p.y)/(.72*(1.-.35*p.x)),2.); if(e<0.) discard; vec3 a=mix(vec3(.11,.15,.035),mix(vec3(.34,.24,.05),vec3(.22,.10,.035),fract(vI.x*7.)),step(.45,vI.x)); a*=1.-.35*step(abs(p.y),.06); float sh=getShadowMask();
    // the side away from the sun glows with what comes through
    vec3 c=a*(uSunC*sh*(abs(vI.z)*.75+.25)+uSky*(.8+.3*abs(vI.y))); gl_FragColor=vec4(c,vA*uMuch); ${LAST}`,
};

export function createMotes({ T, lit, over, phone }) {
  const M = { on: !reducedMotion(), group: new T.Group(), much: [0, 0] },
    quad = new T.PlaneGeometry(1, 1),
    sets = [
      [dust, phone ? 130 : 420, [22, 7, 22]],
      [leaf, phone ? 30 : 90, [64, 11, 64]],
    ].map(([shader, count, box], k) => {
      const g = new T.InstancedBufferGeometry(),
        seeds = new Float32Array(count * 4);
      g.index = quad.index;
      g.attributes.position = quad.attributes.position;
      let s = 7 + k * 991;
      for (let i = 0; i < seeds.length; i++) seeds[i] = (s = (s * 16807) % 2147483647) / 2147483647;
      g.setAttribute('iS', new T.InstancedBufferAttribute(seeds, 4));
      g.instanceCount = count;
      const own = {
          uOff: { value: new T.Vector3() },
          uBox: { value: new T.Vector3(...box) },
          uMuch: { value: 0 },
        },
        m = new T.Mesh(g, lit(shader, { ...over, depthTest: true, side: T.DoubleSide }, own));
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.renderOrder = 40 + k;
      M.group.add(m);
      return { m, own, count, box };
    });
  let due = 0,
    trees = 0;
  /** eye: in the scene; origin: where the scene's zero is, in metres on the map, so that nothing jumps when the scene moves on */
  M.update = ({ eye, origin, up, night, tiles, now }) => {
    M.group.visible = M.on && up < 45;
    if (!M.group.visible) return;
    if (now > due) {
      due = now + 900;
      trees = 0;
      for (const t of tiles.values())
        for (const list of t.trunks || [])
          for (let i = 0; i < list.length; i += 4)
            if (
              Math.hypot(list[i] + t.group.position.x - eye[0], list[i + 1] + t.group.position.z - eye[2]) <
              42
            )
              trees++;
    }
    const near = 1 - Math.min(1, Math.max(0, (up - 25) / 20));
    M.much = [near * (1 - night), near * Math.min(1, trees / 5)];
    sets.forEach(({ m, own, box }, k) => {
      own.uMuch.value = M.much[k];
      m.visible = M.much[k] > 0.02;
      const wrap = (v, n) => ((v % n) + n) % n;
      own.uOff.value.set(wrap(origin[0] + eye[0], box[0]), 0, wrap(origin[1] + eye[2], box[2]));
    });
  };
  return M;
}
