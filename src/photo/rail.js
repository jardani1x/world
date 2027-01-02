/* The railway in the photo view: track, viaduct, piers, stations and trains, made in Blender (tools/blender/rail), laid out by raildata.js.
   The pieces are ten metres of track or one bay of a station; the graphics chip bends each along the line, so curves and slopes have no
   corners. Everything stands in the streets' own scene and shares their sun, shadows, sky and haze.
   The trains follow a made-up timetable: SIMULATED, not where the real ones are. */
import {
  along,
  BAY,
  CARS,
  DRAWN,
  forTile,
  LEFT,
  railwayAt,
  RIGHT,
  SOFFIT,
  storeys,
  toMerc,
  trainsOn,
  unpack,
  VIADUCT,
} from './raildata.js';

const V = new URL(import.meta.url).search, // the page's version tag, so a new model is not mixed with an old one
  NOMINAL = { gap: 16, keep: 1.7, half: 4.3, deep: 3.7, roof: 10.85, lip: 1.7, hall: 10.1 }, // tools/blender/rail/station.py
  DECK = 2.6,
  JOIN = 2.5; // track.py
const LIVERY = ['a', 'b', 'c'],
  SAMPLE = 7.6; // half the distance between the bogies of a car

/* where a corner of a piece goes. iA, iB: both ends (x, y, z, direction) · iC: stretch sideways at both ends, length, height of the rails
   over the ground · iD: kind of piece, row on the sheet of names, share of the sun at both ends */
const BEND = /* glsl */ `attribute vec4 iA, iB, iC, iD; varying float vSunny, vLow;
  vec3 bent(vec3 p, vec3 n, out vec3 N){
    float t=-p.z/iC.z, k=mix(iC.x,iC.y,clamp(t,0.,1.)), X=p.x, Y=p.y, L=distance(iA.xz,iB.xz);
    if(iD.x>.5&&iD.x<1.5) X=sign(X)*(min(abs(X),${NOMINAL.keep})+max(0.,abs(X)-${NOMINAL.keep})*k); else X*=k; // benches keep their size
    if(iD.x>1.5&&iD.x<2.5) Y=Y<-4.1?mix(-iC.w,-4.05,clamp((Y+10.)/5.95,0.,1.)):Y; // the hall reaches down to the street
    if(iD.x>2.5&&iD.x<3.5) Y=Y<-3.5?-iC.w-.4:Y*min(1.,iC.w/3.7); // and so does a pier
    if(iD.x>3.5&&Y<-.45) Y=-iC.w-.08; // track on the ground: its stones run out on it
    vec2 a=vec2(cos(iA.w),sin(iA.w))*L, b=vec2(cos(iB.w),sin(iB.w))*L; float s=t*t, c=s*t;
    vec2 m=iA.xz*(2.*c-3.*s+1.)+a*(c-2.*s+t)+iB.xz*(3.*s-2.*c)+b*(c-s), g=normalize((iA.xz-iB.xz)*(6.*s-6.*t)+a*(3.*s-4.*t+1.)+b*(3.*s-2.*t)), r=vec2(-g.y,g.x);
    N=vec3(r.x*n.x-g.x*n.z,n.y,r.y*n.x-g.y*n.z); vSunny=mix(iD.z,iD.w,clamp(t,0.,1.)); vLow=Y+iC.w; return vec3(m.x+r.x*X,mix(iA.y,iB.y,t)+Y,m.y+r.y*X); }`;
const PACK = /* glsl */ `#include <packing>\nvarying vec2 vZW; void main(){ gl_FragColor=packDepthToRGBA(.5*vZW.x/vZW.y+.5); }`;

export function createRail({ T, U, base, phone, shadow, paint }) {
  const R = {
      state: 'idle',
      D: null,
      on: true,
      trains: true,
      draws: 0,
      pieces: 0,
      cars: 0,
      clock: null, // a fixed moment in seconds, for the tests
      F: {
        near: phone ? 60 : 110,
        far: phone ? 1500 : 2600,
        hall: phone ? 500 : 900,
        train: phone ? 110 : 190,
      },
    },
    dir = `${base}/rail`;
  let wait = null,
    failed = 0,
    group = null,
    parts = null, // name → { mesh, add }
    cars = null,
    looks = null,
    signs = null,
    anchor = null, // the sample that places are counted from
    last = null;
  const seen = new Map(); // station → its storeys

  /* ---------------- fetching ---------------- */
  /** the numbers alone: city.js needs them before it builds a tile here */
  function load() {
    if (R.D) return Promise.resolve(R);
    if (failed && performance.now() - failed < 20e3) return Promise.resolve(R);
    return (wait ||= (async () => {
      R.state = 'loading';
      try {
        const get = async (f) => {
            const r = await fetch(`${dir}/${f}${V}`);
            if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
            return r;
          },
          [head, bin] = await Promise.all([
            get('singapore.json').then((r) => r.json()),
            get('singapore.bin').then((r) => r.arrayBuffer()),
          ]);
        R.D = unpack(head, bin);
        R.state = 'numbers';
      } catch (e) {
        failed = performance.now();
        R.state = 'failed';
        R.error = String((e && e.message) || e);
        console.warn('[world] railway:', R.error);
      }
      wait = null;
      return R;
    })());
  }
  let models = null;
  function loadModels(renderer) {
    if (models || (failed && performance.now() - failed < 20e3)) return;
    models = (async () => {
      const [{ GLTFLoader }, { MeshoptDecoder }, { KTX2Loader }, { RGBELoader }] = await Promise.all([
          import('three/addons/loaders/GLTFLoader.js'),
          import('three/addons/libs/meshopt_decoder.module.js'),
          import('three/addons/loaders/KTX2Loader.js'),
          import('three/addons/loaders/RGBELoader.js'),
        ]),
        gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),
        ktx = new KTX2Loader()
          .setTranscoderPath(
            new URL('../libs/basis/', import.meta.resolve('three/addons/loaders/KTX2Loader.js')).href,
          )
          .detectSupport(renderer)
          .setWorkerLimit(2),
        pic = async (name) => {
          const t = await ktx.loadAsync(`${dir}/${name}.ktx2${V}`);
          t.flipY = false;
          t.anisotropy = phone ? 4 : 8;
          t.wrapS = t.wrapT = T.ClampToEdgeWrapping;
          return t;
        },
        sheet = async (name) => {
          const [map, normalMap, orm] = await Promise.all(
            ['colour', 'normal', 'orm'].map((k) => pic(`${name}_${k}`)),
          );
          return { map, normalMap, orm };
        },
        scene = async (name) => unpackScene((await gltf.loadAsync(`${dir}/${name}.glb${V}`)).scene),
        [line, station, trains, stone, hall, ...paints] = await Promise.all([
          scene('line'),
          scene('station'),
          scene('trains'),
          sheet('line'),
          new RGBELoader().loadAsync(`${dir}/hall.hdr${V}`),
          ...LIVERY.map((l) => sheet(`train_${l}`)),
        ]);
      ktx.dispose();
      hall.flipY = false; // the second set of texture places counts from the top, as glTF does
      hall.channel = 1;
      hall.minFilter = hall.magFilter = T.LinearFilter;
      hall.needsUpdate = true;
      // both files have an `edge`: that of the deck, and that of the platform
      for (const k of ['', 'far']) {
        line[`${k}deck_kit`] = line[`${k}edge_kit`];
        delete line[`${k}edge_kit`];
      }
      build({ ...line, ...station }, stone, hall, trains, paints);
      R.state = 'ready';
      last = null;
      shadow();
      paint();
    })().catch((e) => {
      failed = performance.now();
      models = null;
      R.error = String((e && e.message) || e);
      console.warn('[world] railway models:', R.error);
    });
  }
  /** packed tight in the file; plain metres for the shaders */
  function unpackScene(scene) {
    const out = {},
      v = new T.Vector3();
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const a = o.geometry.attributes,
        n = a.position.count,
        pos = new Float32Array(n * 3),
        nor = new Float32Array(n * 3),
        g = new T.BufferGeometry();
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(a.position, i)
          .applyMatrix4(o.matrixWorld)
          .toArray(pos, i * 3);
        v.fromBufferAttribute(a.normal, i)
          .normalize()
          .toArray(nor, i * 3);
      }
      g.setAttribute('position', new T.BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.BufferAttribute(nor, 3));
      for (const k of ['uv', 'uv1', 'color']) if (a[k]) g.setAttribute(k, a[k]);
      g.setIndex(o.geometry.index);
      out[o.name] = g;
    });
    return out;
  }

  /* ---------------- materials ---------------- */
  const shared = ['uNight', 'uHaze', 'uHazeK', 'uSky', 'uSunC', 'uSun', 'uHeadP', 'uHeadD'];
  /** three's own physical material, in the light of the streets. bend: the pieces; otherwise whole cars */
  function dress(m, key, { bend = false, hall = false, glow = '' } = {}) {
    m.onBeforeCompile = (s) => {
      for (const k of shared) s.uniforms[k] = U[k];
      s.vertexShader = s.vertexShader.replace(
        '#include <common>',
        `#include <common>\n${bend ? BEND : 'attribute vec2 iS; varying float vSunny, vLow;'}`,
      );
      if (bend)
        s.vertexShader = s.vertexShader
          .replace(
            '#include <beginnormal_vertex>',
            'vec3 objectNormal; vec3 place=bent(position,normal,objectNormal);',
          )
          .replace('#include <begin_vertex>', 'vec3 transformed=place;')
          .replace(
            '#include <uv_vertex>',
            `#include <uv_vertex>${key === 'names' ? '\n vMapUv=vec2(uv.x,(uv.y+iD.y)*.0625);' : ''}`,
          );
      else
        s.vertexShader = s.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vSunny=iS.x; vLow=6.;',
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          uniform float uNight, uHazeK; uniform vec3 uHaze, uSky, uSunC, uSun, uHeadD; uniform vec4 uHeadP; varying float vSunny, vLow; float aoHere=1.;
          vec3 lamplight(vec3 w, vec3 n){ if(uHeadP.w<=0.) return vec3(0.); vec3 d=w-uHeadP.xyz; float r=length(d); d/=max(r,.01); float a=dot(d,uHeadD); return vec3(1.,.93,.80)*(smoothstep(.80,.985,a)*.55+smoothstep(.955,.998,a)*.9)*uHeadP.w*max(.12,-dot(n,d)*1.6)/(1.+r*r*.0042)*smoothstep(95.,40.,r); }`,
        )
        .replace(
          '#include <lights_fragment_end>',
          /* glsl */ `#include <lights_fragment_end>
          reflectedLight.directDiffuse*=vSunny; reflectedLight.directSpecular*=vSunny;
          ${
            hall // the light under the roof was worked out in Blender: red from the sky, green from the lamps
              ? `{ vec2 L=texture2D(lightMap,vLightMapUv).rg; reflectedLight.indirectDiffuse=material.diffuseColor*((uSky*2.1+uSunC*.16)*L.r+vec3(1.,.93,.82)*L.g*mix(.22,.62,uNight)); float open=clamp(L.r*1.6+.12,0.,1.); reflectedLight.indirectSpecular*=open; aoHere=1.; }`
              : bend
                ? `{ float up=clamp(normal.y*.5+.5,0.,1.); float under=smoothstep(-.2,-1.,normal.y); reflectedLight.indirectDiffuse*=mix(1.,.55,under); }`
                : ''
          }`,
        )
        .replace(
          '#include <aomap_fragment>',
          'reflectedLight.indirectDiffuse*=aoHere; reflectedLight.indirectSpecular*=aoHere;',
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `${glow} vec3 seen=-vViewPosition;
          outgoingLight+=diffuseColor.rgb*lamplight(cameraPosition+seen,normal)*.5+diffuseColor.rgb*uNight*vec3(1.,.70,.42)*.10*exp(-max(0.,vLow)/5.);
          outgoingLight=mix(outgoingLight,uHaze,1.-exp(-dot(seen,seen)*uHazeK*uHazeK));\n#include <opaque_fragment>`,
        );
      if (m.map && m.userData.orm) {
        s.uniforms.tOrm = { value: m.userData.orm };
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D tOrm; vec3 orm;')
          .replace('#include <map_fragment>', '#include <map_fragment>\n orm=texture2D(tOrm,vMapUv).rgb;')
          .replace(
            '#include <roughnessmap_fragment>',
            'float roughnessFactor=max(.06,orm.g); aoHere=orm.r<.02?1.:mix(.35,1.,orm.r);',
          )
          .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=orm.b;');
      }
      if (m.vertexColors && bend)
        s.fragmentShader = s.fragmentShader.replace(
          '#include <color_fragment>',
          'diffuseColor.rgb*=vColor.rgb*1.3;',
        );
    };
    m.customProgramCacheKey = () => `world-rail-3-${key}`;
    return m;
  }
  const LAMP = 'if(orm.r<.02) outgoingLight=diffuseColor.rgb*mix(.9,2.6,uNight);';
  function build(geos, stone, hall, trains, paints) {
    group = new T.Group();
    group.matrixAutoUpdate = false;
    const std = (o) => new T.MeshStandardMaterial(o),
      of = (p, o) => {
        const m = std({ map: p.map, normalMap: p.normalMap, ...o });
        m.userData.orm = p.orm;
        return m;
      },
      kit = dress(of(stone, { vertexColors: true }), 'kit', { bend: true, glow: LAMP }),
      roofed = dress(of(stone, { vertexColors: true, lightMap: hall }), 'hall', {
        bend: true,
        hall: true,
        glow: LAMP,
      }),
      clear = dress(
        std({
          color: 0x9fb4b4,
          roughness: 0.05,
          metalness: 0,
          transparent: true,
          opacity: 0.26,
          depthWrite: false,
        }),
        'clear',
        { bend: true },
      );
    signs = names();
    const sign = dress(std({ map: signs.t, roughness: 0.35 }), 'names', {
      bend: true,
      glow: 'outgoingLight+=diffuseColor.rgb*mix(.10,1.1,uNight);',
    });
    const depth = new T.ShaderMaterial({
      vertexShader: `${BEND} varying vec2 vZW; void main(){ vec3 n; gl_Position=projectionMatrix*modelViewMatrix*vec4(bent(position,normal,n),1.); vZW=gl_Position.zw; }`,
      fragmentShader: PACK,
      side: T.DoubleSide,
    });
    looks = { kit, roofed, clear, sign, depth, hall };
    parts = {};
    for (const [name, g] of Object.entries(geos)) {
      const [what, mat] = name.split('_'),
        m = mat === 'clear' ? clear : mat === 'sign' ? sign : g.attributes.uv1 ? roofed : kit;
      parts[name] = piece(name, g, m);
      if (
        [
          'deck_kit',
          'edge_kit',
          'join_kit',
          'third_kit',
          'fardeck_kit',
          'farjoin_kit',
          'edge_clear',
          'edge_sign',
        ].includes(name)
      )
        parts[`${name}_l`] = piece(`${name}_l`, mirrored(g, mat === 'sign'), m);
      if (what === 'board') parts[`${name}_l`] = piece(`${name}_l`, mirrored(g, mat === 'sign'), m);
    }
    cars = trainsets(trains, paints, of, std);
  }
  /** the same piece for the other side: a copy, so that its faces still look outwards. Names must not be mirrored */
  function mirrored(g, text) {
    const o = g.clone(),
      p = o.attributes.position.array,
      n = o.attributes.normal.array,
      idx = Uint32Array.from(g.index.array);
    for (let i = 0; i < p.length; i += 3) {
      p[i] = -p[i];
      n[i] = -n[i];
    }
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    o.setIndex(new T.BufferAttribute(idx, 1));
    if (text) {
      const u = g.attributes.uv,
        a = new Float32Array(u.count * 2);
      for (let i = 0; i < u.count; i++) a.set([1 - u.getX(i), u.getY(i)], i * 2);
      o.setAttribute('uv', new T.BufferAttribute(a, 2));
    }
    return o;
  }
  function piece(name, geo, mat) {
    const g = new T.InstancedBufferGeometry();
    g.index = geo.index;
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    let most = 64;
    const at = { iA: null, iB: null, iC: null, iD: null },
      room = (n) => {
        for (const k in at) {
          const a = new Float32Array(n * 4);
          if (at[k]) a.set(at[k].array);
          at[k] = new T.InstancedBufferAttribute(a, 4);
          at[k].setUsage(T.DynamicDrawUsage);
          g.setAttribute(k, at[k]);
        }
        most = n;
      };
    room(most);
    g.instanceCount = 0;
    const mesh = new T.Mesh(g, mat);
    mesh.name = `rail:${name}`;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.castShadow = !/clear|sign|third|farbed|track|join/.test(name);
    mesh.customDepthMaterial = looks.depth;
    mesh.visible = false;
    if (mat === looks.clear) mesh.renderOrder = 3;
    group.add(mesh);
    let n = 0;
    return {
      mesh,
      clear: () => (n = 0),
      /** a, b: ends [x, y, z, direction, sun] · w0, w1: stretch · len · ground: rails over the ground · kind · row */
      add(a, b, w0 = 1, w1 = 1, len = 10, ground = 0, kind = 0, row = 0) {
        if (n === most) {
          room(most * 2);
          g._maxInstanceCount = undefined;
        }
        const o = n * 4;
        for (let i = 0; i < 4; i++) {
          at.iA.array[o + i] = a[i];
          at.iB.array[o + i] = b[i];
        }
        at.iC.array.set([w0, w1, len, ground], o);
        at.iD.array.set([kind, row, a[4], b[4]], o);
        n++;
      },
      done() {
        g.instanceCount = n;
        mesh.visible = n > 0;
        if (n)
          for (const k in at) {
            at[k].clearUpdateRanges();
            at[k].addUpdateRange(0, n * 4);
            at[k].needsUpdate = true;
          }
        return n;
      },
    };
  }

  /* ---------------- names of stations ---------------- */
  const ROWS = 16;
  function names() {
    const cv = document.createElement('canvas');
    cv.width = phone ? 512 : 1024;
    cv.height = (cv.width * ROWS) / 6.4; // a strip for each name
    const t = new T.CanvasTexture(cv);
    t.flipY = false;
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 8;
    const rows = new Map();
    return {
      t,
      row(st) {
        if (rows.has(st.name)) return rows.get(st.name);
        const i = rows.size % ROWS,
          c = cv.getContext('2d'),
          w = cv.width,
          h = cv.height / ROWS,
          y = i * h;
        for (const [k, v] of rows) if (v === i) rows.delete(k);
        rows.set(st.name, i);
        c.fillStyle = '#101214';
        c.fillRect(0, y, w, h);
        c.textBaseline = 'middle';
        let x = h * 0.28;
        for (const code of st.codes) {
          const line = R.D.lines[code.slice(0, 2)] || Object.values(R.D.lines)[0];
          c.font = `700 ${h * 0.36}px "Helvetica Neue", Arial, sans-serif`;
          const tw = c.measureText(code).width + h * 0.3;
          c.fillStyle = line.colour;
          c.beginPath();
          c.roundRect(x, y + h * 0.24, tw, h * 0.52, h * 0.12);
          c.fill();
          c.fillStyle = '#fff';
          c.fillText(code, x + h * 0.15, y + h * 0.515);
          x += tw + h * 0.08;
        }
        let size = h * 0.5;
        const font = () => (c.font = `600 ${size}px "Helvetica Neue", Arial, sans-serif`);
        font();
        while (c.measureText(st.name).width > w - x - h * 0.5 && size > 8) {
          size *= 0.94;
          font();
        }
        c.fillStyle = '#f2f4f4';
        c.fillText(st.name, x + h * 0.16, y + h * 0.52);
        t.needsUpdate = true;
        return i;
      },
    };
  }

  /* ---------------- trains ---------------- */
  function trainsets(geos, paints, of, std) {
    const out = {},
      most = 160,
      inner = new T.MeshBasicMaterial({ vertexColors: true }),
      pane = dress(
        std({
          color: 0x2a3436,
          roughness: 0.04,
          metalness: 0,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        }),
        'pane',
      );
    inner.onBeforeCompile = (s) => {
      for (const k of ['uNight', 'uHaze', 'uHazeK', 'uSky', 'uSunC']) s.uniforms[k] = U[k];
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSeen;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSeen=mvPosition.xyz;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uNight,uHazeK; uniform vec3 uHaze; varying vec3 vSeen;',
        )
        // the light indoors was worked out in Blender and is kept as its square root
        .replace('#include <color_fragment>', 'diffuseColor.rgb=vColor.rgb*vColor.rgb*mix(1.5,2.0,uNight);')
        .replace(
          '#include <opaque_fragment>',
          'outgoingLight=mix(outgoingLight,uHaze,1.-exp(-dot(vSeen,vSeen)*uHazeK*uHazeK));\n#include <opaque_fragment>',
        );
    };
    inner.customProgramCacheKey = () => 'world-rail-inside-1';
    const body = paints.map((p) => {
      const m = of(p, {});
      // behind the far trains' painted windows there is light at night
      return dress(m, 'train', { glow: 'if(orm.r<.02) outgoingLight=diffuseColor.rgb*mix(.55,3.,uNight);' });
    });
    const set = (geo, mat, cast) => {
      const g = new T.InstancedBufferGeometry();
      g.index = geo.index;
      for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
      const sun = new T.InstancedBufferAttribute(new Float32Array(most * 2), 2);
      g.setAttribute('iS', sun);
      const m = new T.InstancedMesh(g, mat, most);
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.castShadow = cast;
      m.receiveShadow = mat !== inner;
      m.count = 0;
      m.visible = false;
      group.add(m);
      return m;
    };
    for (const end of ['cab', 'mid'])
      for (const [lod, mats] of [
        ['body', ['sheet', 'inside', 'glass']],
        ['far', ['sheet']],
        ['speck', ['sheet']],
      ])
        for (const mat of mats) {
          const geo = geos[`${end}${lod}_${mat}`];
          if (!geo) continue;
          if (mat === 'sheet')
            body.forEach((m, l) => (out[`${end}${lod}${l}`] = [set(geo, m, lod !== 'speck')]));
          else {
            const s = set(geo, mat === 'glass' ? pane : inner, false);
            if (mat === 'glass') s.renderOrder = 3;
            for (let l = 0; l < 3; l++) out[`${end}${lod}${l}`].push(s);
          }
        }
    return { sets: out, all: [...new Set(Object.values(out).flat())], body, pane };
  }

  /* ---------------- laying it out ---------------- */
  /** how high the ground lies under a sample, smoothed along the line: a railway does not follow every bump */
  const lifts = new Map();
  function lift(o, heightAt) {
    if (!heightAt) return 0;
    let v = lifts.get(o);
    if (v === undefined) {
      const c = R.D.chains[R.D.of[o]];
      let sum = 0,
        n = 0;
      for (let k = -12; k <= 12; k += 3) {
        const i = Math.min(c.first + c.n - 1, Math.max(c.first, o + k));
        sum += heightAt(...anchor.scene(R.D.x[i], R.D.z[i]));
        n++;
      }
      lifts.set(o, (v = sum / n));
    }
    return v;
  }
  /** everything but the trains, around the eye */
  function lay(eye, heightAt, sunAt) {
    const D = R.D,
      { near, far, hall } = R.F;
    for (const k in parts) parts[k].clear();
    lifts.clear();
    const [ex, ez] = [eye[0], eye[2]],
      node = (x, y, z, way) => {
        const [sx, sz] = anchor.scene(x, z);
        return [x - anchor.x, y, z - anchor.z, way, sunAt(sx, y + 2.2, sz)];
      },
      inStation = new Map(); // sample → side on which a platform stands
    const halls = [];
    for (const st of D.stations) {
      const [sx, sz] = anchor.scene(...st.at),
        d = Math.hypot(sx - ex, sz - ez);
      if (d > far + 80) continue;
      if (!seen.has(st)) seen.set(st, storeys(D, st));
      halls.push([d, st, seen.get(st)]);
      for (const l of seen.get(st))
        for (const p of l.platforms)
          for (const [t, side] of p.b
            ? [
                [p.a, 1],
                [p.b, -1],
              ]
            : [[p.a, p.side]]) {
            const a = Math.floor((t.s - st.len / 2) / t.c.step),
              b = Math.ceil((t.s + st.len / 2) / t.c.step);
            for (let i = a; i <= b; i++) {
              const o = t.c.first + i,
                q = side * t.dir; // right (1) or left (-1) of the way the samples run
              inStation.set(o, (inStation.get(o) || 0) | (q > 0 ? 2 : 1));
            }
          }
    }
    for (const c of D.chains) {
      let before = null,
        at = -2;
      for (let i = 0; i < c.n; i++) {
        const o = c.first + i,
          k = D.kind[o];
        if (!(k & DRAWN)) continue;
        const [sx, sz] = anchor.scene(D.x[o], D.z[o]),
          d = Math.hypot(sx - ex, sz - ez);
        if (d > far) continue;
        const end = node(D.x[o], D.h[o] + lift(o, heightAt), D.z[o], D.way[o]);
        if (at === o - 1) {
          const a = o - 1,
            fine = Math.hypot(d, eye[1] - end[1]) < near,
            len = 10,
            ground = (D.h[a] + D.h[o]) / 2,
            up = (D.kind[a] & 3) === VIADUCT || (k & 3) === VIADUCT,
            plat = inStation.get(a) || 0,
            pre = fine ? '' : 'far';
          parts[fine ? 'track_kit' : 'farbed_kit'].add(before, end, 1, 1, len, ground, up ? 0 : 4);
          if (fine) parts[plat & 1 && !(plat & 2) ? 'third_kit_l' : 'third_kit'].add(before, end, 1, 1, len);
          if (up)
            for (const [side, bit, w, tail] of [
              [2, RIGHT, D.right, ''],
              [1, LEFT, D.left, '_l'],
            ]) {
              const both = D.kind[a] & bit && k & bit;
              if (both) parts[`${pre}join_kit${tail}`].add(before, end, w[a] / JOIN, w[o] / JOIN, len);
              else
                parts[`${plat & side ? 'far' : pre}deck_kit${tail}`].add(
                  before,
                  end,
                  w[a] / DECK,
                  w[o] / DECK,
                  len,
                );
            }
        }
        before = end;
        at = o;
      }
    }
    for (const p of D.poles) {
      const [sx, sz] = anchor.scene(p.x, p.z);
      if (Math.hypot(sx - ex, sz - ez) > far) continue;
      const y = heightAt ? heightAt(sx, sz) : 0,
        top = p.h + SOFFIT - 0.13;
      if (top < 1) continue;
      const a = node(p.x, y + top, p.z, p.turn);
      parts[p.two ? 'pier2_kit' : 'pier1_kit'].add(a, [...a.slice(0, 4), a[4]], 1, 1, 1e6, top, 3);
    }
    for (const [d, st, levels] of halls) for (const l of levels) raise(st, l, d < hall, heightAt, node);
    R.pieces = 0;
    R.draws = 0;
    for (const k in parts) {
      const n = parts[k].done();
      R.pieces += n;
      R.draws += n > 0;
    }
  }
  /** one storey of a station */
  function raise(st, l, near, heightAt, node) {
    const row = signs.row(st),
      bays = 12,
      first = l.tracks[0],
      high = first.h + (heightAt ? lift(first.c.first + Math.round(first.s / first.c.step), heightAt) : 0),
      over = l.h > 5,
      // a place beside a track: b bays from the middle, off metres to the right of the station's direction
      on = (t, b, off) => {
        const q = along(R.D, t.c, t.s + b * BAY * t.dir),
          w = q.way + (t.dir > 0 ? 0 : Math.PI);
        return node(q.x - Math.sin(w) * off, high + (q.h - t.h), q.z + Math.cos(w) * off, w);
      };
    for (const p of l.platforms) {
      const half = p.b ? p.gap / 2 - NOMINAL.deep : 2.75,
        mode = half > NOMINAL.keep * 1.1 ? 1 : 0,
        k = mode ? (half - NOMINAL.keep) / (NOMINAL.half - NOMINAL.keep) : half / NOMINAL.half;
      for (let b = -bays / 2; b < bays / 2; b++) {
        const e0 = on(p.a, b, 0),
          e1 = on(p.a, b + 1, 0),
          right = p.side > 0 ? '' : '_l';
        let m0, m1;
        if (p.b) {
          const o0 = on(p.b, b, 0),
            o1 = on(p.b, b + 1, 0),
            mean = (u, v) => [
              (u[0] + v[0]) / 2,
              (u[1] + v[1]) / 2,
              (u[2] + v[2]) / 2,
              u[3],
              Math.min(u[4], v[4]),
            ];
          m0 = mean(e0, o0);
          m1 = mean(e1, o1);
          if (near)
            for (const q of ['kit', 'clear', 'sign'])
              if (q !== 'sign' || !(b & 1)) parts[`edge_${q}_l`].add(o0, o1, 1, 1, BAY, l.h, 0, row);
        } else {
          const off = p.side * (NOMINAL.deep + half);
          m0 = on(p.a, b, off);
          m1 = on(p.a, b + 1, off);
          // its outer edge: a deck of its own with a parapet
          const s = p.side > 0 ? '' : '_l',
            w = p.side * (NOMINAL.deep + 2 * half + 0.25),
            d0 = on(p.a, b, w),
            d1 = on(p.a, b + 1, w);
          if (over) parts[`fardeck_kit${s}`].add(d0, d1, 1, 1, BAY * 1.0001 * (10 / BAY), l.h);
        }
        if (near)
          for (const q of ['kit', 'clear', 'sign'])
            if (q !== 'sign' || !(b & 1)) parts[`edge_${q}${right}`].add(e0, e1, 1, 1, BAY, l.h, 0, row);
        const stairs = over && mode && [-4, -1, 2].includes(b) && p.b;
        parts[stairs ? 'stairs_kit' : 'mid_kit'].add(m0, m1, k, k, BAY, l.h, mode);
        if (stairs && near) parts.stairs_clear.add(m0, m1, k, k, BAY, l.h, mode);
        for (const end of [-bays / 2, bays / 2 - 1])
          if (b === end) {
            const w = p.b ? (p.gap / 2 - NOMINAL.lip) / (NOMINAL.gap / 2 - NOMINAL.lip) : half / NOMINAL.half,
              z = end < 0 ? m0 : [...m1.slice(0, 3), m1[3] + Math.PI, m1[4]];
            parts.endwall_kit.add(z, z, w, w, 1e6, l.h);
          }
      }
    }
    // one roof over everything on this storey
    const c = (l.lo + l.hi) / 2 - first.off,
      w = ((l.hi - l.lo) / 2 + 0.25) / NOMINAL.roof;
    for (let b = -bays / 2; b < bays / 2; b++) {
      const r0 = on(first, b, c),
        r1 = on(first, b + 1, c);
      parts.roof_kit.add(r0, r1, w, w, BAY, l.h);
      if (b === -bays / 2) parts.gable_kit.add(r0, r0, w, w, 1e6, l.h);
      if (b === bays / 2 - 1) parts.gable_kit.add(r1, r1, w, w, 1e6, l.h);
      if (b === -1)
        for (const s of ['', '_l']) {
          // the name over the eaves, not stretched: counted from where the roof ends
          const off = (s ? -1 : 1) * (w - 1) * NOMINAL.roof * 1.1,
            a0 = on(first, b + 0.5, c + off),
            a1 = on(first, b + 1.5, c + off);
          parts[`board_kit${s}`].add(a0, a1, 1, 1, BAY, l.h);
          parts[`board_sign${s}`].add(a0, a1, 1, 1, BAY, l.h, 0, row);
        }
    }
    const H = st.hall;
    if (H && over && l.tracks.includes(first)) {
      const hw = ((l.hi - l.lo) / 2 - 0.5) / NOMINAL.hall;
      for (let b = H[0]; b < H[0] + H[1]; b++)
        parts.hall_kit.add(on(first, b, c), on(first, b + 1, c), hw, hw, BAY, l.h, 2);
      const a = on(first, H[0], c),
        z = on(first, H[0] + H[1], c);
      parts.hallend_kit.add(a, a, hw, hw, 1e6, l.h, 2);
      parts.hallend_kit.add(
        [...z.slice(0, 3), z[3] + Math.PI, z[4]],
        [...z.slice(0, 3), z[3] + Math.PI, z[4]],
        hw,
        hw,
        1e6,
        l.h,
        2,
      );
    }
  }

  /* ---------------- running ---------------- */
  const M = { m: null, x: null, y: null, z: null };
  let moved = false;
  function drive(now, eye, heightAt, sunAt) {
    M.m ||= new T.Matrix4();
    for (const k of ['x', 'y', 'z']) M[k] ||= new T.Vector3();
    const D = R.D,
      far = R.F.far;
    for (const s of cars.all) s.count = 0;
    let n = 0,
      close = false;
    if (R.trains)
      D.chains.forEach((c, ci) => {
        if (!c.halts) return;
        for (const t of trainsOn(c, now, ci)) {
          const livery = (t.id * 7) % 3;
          for (const car of CARS) {
            const s = t.s + car.at,
              a = along(D, c, s + SAMPLE),
              b = along(D, c, s - SAMPLE),
              X = (a.x + b.x) / 2,
              Z = (a.z + b.z) / 2,
              [sx, sz] = anchor.scene(X, Z),
              d = Math.hypot(sx - eye[0], sz - eye[2]);
            if (d > far || !(a.kind & 3) || !(b.kind & 3)) continue;
            const ya = a.h + lift(a.i, heightAt) * (1 - a.f) + lift(a.i + 1, heightAt) * a.f,
              yb = b.h + lift(b.i, heightAt) * (1 - b.f) + lift(b.i + 1, heightAt) * b.f,
              dist = Math.hypot(d, eye[1] - ya),
              lod = dist < R.F.train ? 'body' : dist < R.F.train * 5 ? 'far' : 'speck',
              list = cars.sets[`${car.cab ? 'cab' : 'mid'}${lod}${livery}`];
            // a car looks along its own y in Blender, which is −z here; the last one looks back
            M.z.set(b.x - a.x, yb - ya, b.z - a.z).normalize();
            if (car.cab && car.at < 0) M.z.negate();
            M.x.set(0, 1, 0).cross(M.z).normalize();
            M.y.copy(M.z).cross(M.x);
            M.m.makeBasis(M.x, M.y, M.z).setPosition(X - anchor.x, (ya + yb) / 2, Z - anchor.z);
            const sun = sunAt(sx, ya + 2.4, sz);
            for (const m of list) {
              if (m.count >= m.instanceMatrix.count) continue;
              m.geometry.attributes.iS.setXY(m.count, sun, 0);
              m.setMatrixAt(m.count++, M.m);
            }
            n++;
            if (lod !== 'speck') close = true;
          }
        }
      });
    for (const s of cars.all) {
      s.visible = s.count > 0;
      if (s.count) s.instanceMatrix.needsUpdate = s.geometry.attributes.iS.needsUpdate = true;
    }
    R.cars = n;
    moved = close;
  }

  /** once per picture. view: { origin (on the world's square map), s (its width of a metre), eye, scene, renderer, hilly, heightAt, sunAt, lng, lat } */
  function update(v) {
    const here = R.on && railwayAt(v.lng, v.lat);
    if (group && group.visible !== !!(here && R.state === 'ready')) {
      group.visible = !!(here && R.state === 'ready');
      shadow();
    }
    if (!here) return false;
    if (!R.D) {
      load().then((r) => r.D && paint());
      return false;
    }
    if (R.state !== 'ready') {
      loadModels(v.renderer);
      return false;
    }
    if (group.parent !== v.scene) v.scene.add(group);
    // places are counted from a point of the railway close by, so that the chip's numbers stay exact
    const place = (x, z) => {
        const [mx, my] = toMerc(R.D, x, z);
        return [(mx - v.origin.x) / v.s, (my - v.origin.y) / v.s];
      },
      at = R.D.stations[0].at;
    if (
      !anchor ||
      anchor.origin !== v.origin ||
      anchor.s !== v.s ||
      Math.hypot(...sub(place(anchor.x, anchor.z), v.eye)) > 4000
    ) {
      let x = at[0],
        z = at[1],
        best = 1e12;
      for (let o = 0; o < R.D.samples; o += 25) {
        const [X, Z] = place(R.D.x[o], R.D.z[o]),
          d = (X - v.eye[0]) ** 2 + (Z - v.eye[2]) ** 2;
        if (d < best) [best, x, z] = [d, R.D.x[o], R.D.z[o]];
      }
      const [ox, oz] = place(x, z),
        kx = place(x + 1000, z)[0] - ox,
        kz = place(x, z + 1000)[1] - oz;
      const fx = kx / 1000,
        fz = kz / 1000;
      if (!anchor || Math.hypot(anchor.x - x, anchor.z - z) > 1 || anchor.origin !== v.origin) last = null;
      anchor = { x, z, origin: v.origin, s: v.s, scene: (X, Z) => [ox + (X - x) * fx, oz + (Z - z) * fz] };
      group.matrix.makeScale(fx, 1, fz).setPosition(ox, 0, oz);
    }
    group.updateMatrixWorld(true);
    const h = v.hilly ? v.heightAt : null,
      step = Math.max(8, Math.min(60, v.eye[1] * 0.12));
    if (
      !last ||
      last.hilly !== v.hilly ||
      last.key !== v.key ||
      Math.hypot(v.eye[0] - last.x, v.eye[2] - last.z, (v.eye[1] - last.y) * 0.5) > step
    ) {
      last = { x: v.eye[0], y: v.eye[1], z: v.eye[2], hilly: v.hilly, key: v.key };
      const t0 = performance.now();
      lay(v.eye, h, v.sunAt);
      R.ms = performance.now() - t0;
      shadow();
    }
    for (const m of [looks.kit, looks.roofed, looks.clear, looks.sign, cars.pane, ...cars.body])
      m.envMapIntensity = v.envK;
    drive(R.clock ?? Date.now() / 1000, v.eye, h, v.sunAt);
    return R.trains && R.cars > 0 && R.clock === null;
  }
  const sub = (p, e) => [p[0] - e[0], p[1] - e[2]];

  return {
    R,
    load,
    update,
    /** does a near train move, so that the shadows are old by the next picture? */
    moving: () => moved,
    near: (lng, lat) => !!railwayAt(lng, lat),
    forTile: (id, size) => (R.D ? forTile(R.D, id, size) : null),
    stir() {
      last = null;
    },
  };
}
