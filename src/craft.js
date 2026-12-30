/* The 3D location pin: the Starship + Super Heavy stack, drawn with
   three.js r160 in a MapLibre custom 3D layer.

   It flies level above your position with its nose pointing the way you are going (the last known
   direction when you stop; at first side-on, nose to the right of the screen), tethered to the blue
   dot by a thin line, engines firing while you move. It is drawn at its real length (124 m) unless
   that would be shorter than ~100 px on screen; then it is enlarged, and note() says by how much.

   Projections: on the globe the model is placed with MapLibre's own getMatrixForModel(), and while
   the globe morphs into the flat map (around z11–12) the clip-space position is blended exactly the
   way MapLibre blends its own 3D layers (mix(flat, globe, transition)), so the craft stays glued to
   the map through the transition. On the far side of the globe it is not drawn.

   three.js and the model (1.2 MB) load only when location is first switched on. */
import { CRAFT, THEMES } from './config.js';
import { clamp, metresPerPx, reducedMotion } from './util.js';
import { loadThree as three, sharedRenderer, takeOver } from './gl.js';

export const CRAFT_LAYER = 'me-craft3d';

export function createCraft({ map, getFix, getHeading, isMoving, onChange }) {
  const CR = { state: 'idle', promise: null, theme: 'light', yawNow: null, renderer: null };

  function lengthM() {
    const fix = getFix();
    if (!fix) return CRAFT.lengthM;
    return Math.max(CRAFT.lengthM, CRAFT.minPx * metresPerPx(fix.ll[1], map.getZoom()));
  }
  const altM = (L) => Math.max(CRAFT.altM, 0.5 * L);
  const ready = () => CR.state === 'ready';
  function note() {
    if (!ready()) return '';
    const k = lengthM() / CRAFT.lengthM;
    if (k < 1.05) return ` · ${CRAFT.label} true size`;
    // 1.4, 37, 14,000: two significant figures once it is big (the exact factor is noise at globe scale)
    const shown = k < 10 ? k.toFixed(1) : Number(k.toPrecision(2)).toLocaleString('en');
    return ` · ${CRAFT.label} ×${shown} size`;
  }

  function setTheme(theme) {
    CR.theme = theme;
    if (!CR.THREE) return;
    const c = (THEMES[theme] || THEMES.light).craft;
    CR.sunL.intensity = c.sun;
    CR.hemi.intensity = c.hemi;
    CR.hemi.color.setHex(c.sky);
    CR.hemi.groundColor.setHex(c.ground);
    for (const m of CR.mats || []) m.envMapIntensity = c.env;
    map.triggerRepaint();
  }

  async function loadThree() {
    const [THREE, { GLTFLoader }, { MeshoptDecoder }, { RoomEnvironment }] = await Promise.all([
      three(),
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'),
      import('three/addons/environments/RoomEnvironment.js'),
    ]);
    const scene = new THREE.Scene();
    const sunL = new THREE.DirectionalLight(0xffffff, 2),
      hemi = new THREE.HemisphereLight(0xdfe9f3, 0x8a8a80, 0.6);
    scene.add(sunL, sunL.target, hemi);
    const tether = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x0a84ff, transparent: true, opacity: 0.75, depthWrite: false }),
    );
    tether.frustumCulled = false;
    scene.add(tether);
    const yaw = new THREE.Group();
    scene.add(yaw);
    Object.assign(CR, {
      THREE,
      GLTFLoader,
      MeshoptDecoder,
      RoomEnvironment,
      scene,
      sunL,
      hemi,
      tether,
      yaw,
      camera: new THREE.Camera(),
      // scene frame: metres, +x east, +y up, +z south (the frame getMatrixForModel() uses on both projections)
      rotX: new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2),
    });
    return THREE;
  }

  /* put the model in a common frame: nose along -Z, up +Y, centred, 1 unit long.
     It is modelled standing (nose +Y): pitch it nose-forward, then roll the heat-shield tiles to the ground. */
  function normalise(model, THREE) {
    const inner = new THREE.Group(),
      outer = new THREE.Group(),
      unit = new THREE.Group();
    inner.add(model);
    outer.add(inner);
    unit.add(outer);
    let tiles = null;
    model.traverse((o) => {
      if (o.isMesh && o.material && o.material.name === 'Heatshield_Tiles') tiles = o;
    });
    inner.rotation.x = -Math.PI / 2;
    if (tiles) {
      model.updateMatrixWorld(true);
      const c = new THREE.Box3().setFromObject(tiles).getCenter(new THREE.Vector3()); // body axis = model origin
      outer.rotation.z = -Math.PI / 2 - Math.atan2(c.z, c.x);
    }
    unit.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(outer),
      c = box.getCenter(new THREE.Vector3());
    outer.position.copy(c).multiplyScalar(-1);
    unit.scale.setScalar(1 / (box.max.z - box.min.z));
    return unit;
  }

  function load() {
    if (CR.promise) return CR.promise;
    CR.state = 'loading';
    CR.promise = (async () => {
      try {
        const THREE = await loadThree();
        const gltf = await new CR.GLTFLoader().setMeshoptDecoder(CR.MeshoptDecoder).loadAsync(CRAFT.url);
        const model = gltf.scene,
          mats = new Set();
        model.traverse((o) => {
          if (o.isMesh) {
            mats.add(o.material);
            o.frustumCulled = false;
          }
        });
        const unit = normalise(model, THREE);
        // engine plume: two plain cones off the tail (craft frame: tail at +Z 0.5)
        const flame = new THREE.Group();
        const cone = (r, h, col, op) => {
          const m = new THREE.Mesh(
            new THREE.ConeGeometry(r, h, 24, 1, true),
            new THREE.MeshBasicMaterial({
              color: col,
              transparent: true,
              opacity: op,
              depthWrite: false,
              side: THREE.DoubleSide,
            }),
          );
          m.rotation.x = -Math.PI / 2;
          m.position.z = 0.5 + h / 2;
          m.frustumCulled = false;
          return m;
        };
        flame.add(cone(0.05, 0.28, 0xff6a14, 0.8), cone(0.03, 0.16, 0xffd060, 0.95));
        flame.children[1].renderOrder = 1;
        flame.visible = false;
        const size = new THREE.Group(); // unit-length craft, scaled to metres each frame
        size.add(unit, flame);
        CR.yaw.add(size);
        Object.assign(CR, { size, flame, mats: [...mats], state: 'ready' });
        setTheme(CR.theme);
        attach();
      } catch (e) {
        CR.state = 'failed';
        console.warn('[world] 3D Starship unavailable, keeping the flat rocket:', e && (e.message || e));
      }
      onChange();
    })();
    return CR.promise;
  }

  const M4 = (a) => new CR.THREE.Matrix4().fromArray(a);
  /** the ground under the pin when the photoreal map's 3D terrain is on, metres as drawn */
  const groundM = (ll) => {
    try {
      return map.terrain ? map.queryTerrainElevation(ll) || 0 : 0;
    } catch (e) {
      return 0;
    }
  };
  /** model matrix on the flat (Web Mercator) map: metres in the scene frame → mercator units */
  function mercatorModel(ll) {
    const mc = maplibregl.MercatorCoordinate.fromLngLat(ll, groundM(ll)),
      s = mc.meterInMercatorCoordinateUnits();
    return new CR.THREE.Matrix4()
      .makeTranslation(mc.x, mc.y, mc.z)
      .scale(new CR.THREE.Vector3(s, -s, s))
      .multiply(CR.rotX);
  }
  /** the craft's clip matrix, or null when it is on the far side of the globe */
  function clipMatrix(ll, pd) {
    const tr = map.transform;
    // getMatrixForModel / isLocationOccluded are MapLibre 5 transform methods (used by its own globe + three.js example);
    // if a future version drops them, fall back to the flat-map placement rather than throwing every frame
    if (!tr.isGlobeRendering || typeof tr.getMatrixForModel !== 'function')
      return M4(pd.mainMatrix).multiply(mercatorModel(ll));
    if (
      typeof tr.isLocationOccluded === 'function' &&
      tr.isLocationOccluded(new maplibregl.LngLat(ll[0], ll[1]))
    )
      return null;
    const globe = M4(pd.mainMatrix).multiply(M4(tr.getMatrixForModel(ll, groundM(ll))));
    const proj = map.style && map.style.projection;
    const t = clamp(proj && Number.isFinite(proj.transitionState) ? proj.transitionState : 1, 0, 1);
    if (t > 0.999 || !pd.fallbackMatrix) return globe;
    // MapLibre's 3D shader: mix(fallback * flatPos, main * globePos, t) — linear, so blend the matrices.
    // (Measured: at z10.6–13 the two placements differ by under 2 px, so this is exactness, not a visible fix.)
    const flat = M4(pd.fallbackMatrix).multiply(mercatorModel(ll));
    const g = globe.elements,
      f = flat.elements;
    for (let i = 0; i < 16; i++) g[i] = f[i] + (g[i] - f[i]) * t;
    return globe;
  }

  function attach() {
    if (!ready() || !map.style) return;
    try {
      if (map.getLayer(CRAFT_LAYER)) return;
    } catch (e) {
      return;
    } // style mid-swap: 'style.load' calls attach() again
    const THREE = CR.THREE;
    let last = 0,
      flickerT = 0;
    try {
      map.addLayer({
        id: CRAFT_LAYER,
        type: 'custom',
        renderingMode: '3d',
        onAdd(m, gl) {
          if (CR.renderer) return; // one renderer for the map's GL context, reused across style swaps
          CR.renderer = sharedRenderer(THREE, m, gl);
          const pm = new THREE.PMREMGenerator(CR.renderer);
          CR.scene.environment = pm.fromScene(new CR.RoomEnvironment(), 0.04).texture;
          pm.dispose();
        },
        render(gl, args) {
          const fix = getFix();
          if (!fix || !ready() || document.body.classList.contains('driving')) {
            last = 0;
            return;
          } // while driving, the car is there instead
          const P = clipMatrix(fix.ll, args.defaultProjectionData);
          if (!P) {
            last = 0;
            return;
          }
          const now = performance.now(),
            dt = last ? Math.min(0.25, (now - last) / 1000) : 1;
          last = now;
          const still = reducedMotion(),
            k = still ? 1 : 1 - Math.exp(-dt / 0.35); // time-based turn, ~1 s to settle
          const target = getHeading();
          if (CR.yawNow == null) CR.yawNow = target;
          const dYaw = ((target - CR.yawNow + 540) % 360) - 180; // shortest turn
          CR.yawNow = (CR.yawNow + dYaw * k + 360) % 360;
          const settling = Math.abs(dYaw) * (1 - k) > 0.05;
          const L = lengthM(),
            H = altM(L);
          CR.size.scale.setScalar(L);
          CR.yaw.position.set(0, H, 0);
          CR.yaw.rotation.y = (-CR.yawNow * Math.PI) / 180; // nose (-Z) to the heading, clockwise from north
          const moving = isMoving();
          CR.flame.visible = moving;
          if (moving && !still) CR.flame.scale.set(1, 1, 0.85 + 0.15 * Math.sin(now / 55));
          // key light from behind the viewer's left shoulder, so the side you see is lit in either theme
          const az = ((map.getBearing() + 180 - 40) * Math.PI) / 180,
            el = (50 * Math.PI) / 180;
          CR.sunL.position
            .set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
            .multiplyScalar(100);
          const px = metresPerPx(fix.ll[1], map.getZoom());
          CR.tether.scale.set(0.8 * px, H, 0.8 * px);
          CR.tether.position.set(0, H / 2, 0);
          CR.camera.projectionMatrix = P;
          CR.renderer.shadowMap.enabled = false;
          takeOver(CR.renderer, gl);
          CR.renderer.render(CR.scene, CR.camera);
          if (settling) map.triggerRepaint();
          else if (moving && !still && !flickerT)
            flickerT = setTimeout(() => {
              flickerT = 0;
              map.triggerRepaint();
            }, 60); // ~15 fps flicker
        },
      });
    } catch (e) {
      /* the style is still loading: 'style.load' calls attach() again */
    }
  }

  return {
    load,
    attach,
    setTheme,
    lengthM,
    altM,
    note,
    ready,
    get state() {
      return CR.state;
    },
    get yaw() {
      return CR.yawNow;
    },
    resetYaw() {
      CR.yawNow = null;
    },
    debug: CR,
  };
}
