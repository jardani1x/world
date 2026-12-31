/* The scene itself: a canvas of its own, three.js, and the tiles of the whole Earth in metres, Earth-centred.
   The camera is told where to be in the map's own terms (latitude, longitude, zoom, bearing, pitch) and gives them back. */
import { clamp, metresPerPx, RAD, wrap180 } from '../util.js';
import { loadThree } from '../gl.js';
import { createFeed, creditLine } from './google.js';

const DRACO = import.meta.resolve ? import.meta.resolve('three/addons/libs/draco/gltf/') : '',
  FOV = 36.87, // the map's own
  SKY = { light: [0x9cc4ea, 0xe8f0f6], dark: [0x0a1226, 0x2a2f42] };

export async function createView({ canvas, key, phone, failed, onCredits, onBusy }) {
  const T = await loadThree(),
    [{ TilesRenderer }, { GlobeControls }, { GLTFLoader }, { DRACOLoader }] = await Promise.all([
      import('3d-tiles-renderer/three/TilesRenderer.js'),
      import('3d-tiles-renderer/three/controls/GlobeControls.js'),
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/loaders/DRACOLoader.js'),
    ]);
  const gl = new T.WebGLRenderer({ canvas, antialias: !phone, powerPreference: 'high-performance' }),
    scene = new T.Scene(),
    cam = new T.PerspectiveCamera(FOV, 1, 1, 1e8),
    tiles = new TilesRenderer(),
    feed = createFeed({ key, failed }),
    draco = new DRACOLoader().setDecoderPath(DRACO);
  gl.setClearColor(SKY.light[0]);
  tiles.registerPlugin(feed);
  tiles.manager.addHandler(/\.gltf$/, new GLTFLoader(tiles.manager).setDRACOLoader(draco));
  tiles.group.rotation.x = -Math.PI / 2; // the north pole up, as three.js likes it
  tiles.errorTarget = phone ? 28 : 18; // Google's tiles are made for about 20
  tiles.downloadQueue.maxJobs = phone ? 12 : 24;
  tiles.parseQueue.maxJobs = phone ? 3 : 8;
  if (phone) {
    tiles.lruCache.minBytesSize = 1.4e8;
    tiles.lruCache.maxBytesSize = 2e8;
  }
  scene.add(tiles.group);
  tiles.group.updateMatrixWorld(true);
  const controls = new GlobeControls(scene, cam, canvas, tiles);
  controls.enableDamping = true;
  controls.minDistance = 20;
  tiles.setCamera(cam);

  const V = { tiles, feed, cam, controls, gl, scene, frames: 0, ground: 0 },
    E = tiles.ellipsoid,
    ray = new T.Raycaster(),
    out = new T.Matrix4(),
    vec = () => new T.Vector3();
  ray.firstHitOnly = true;
  let raf = 0,
    creditT = 0,
    settle = null; // the view that was asked for, until its ground is known or someone moves the camera
  const world = (lat, lon, h) =>
      E.getCartographicToPosition(lat * RAD, lon * RAD, h, vec()).applyMatrix4(tiles.group.matrixWorld),
    axes = (lat, lon) => {
      const e = vec(),
        n = vec(),
        u = vec();
      E.getEastNorthUpAxes(lat * RAD, lon * RAD, e, n, u);
      return [e, n, u].map((a) => a.transformDirection(tiles.group.matrixWorld));
    },
    place = (p) => {
      const lla = E.getPositionToCartographic(
        p.clone().applyMatrix4(out.copy(tiles.group.matrixWorld).invert()),
        {},
      );
      return { lat: lla.lat / RAD, lon: lla.lon / RAD, h: lla.height };
    };

  /** the height of whatever stands at a place, in metres over the ellipsoid; null while nothing is loaded there */
  function heightAt(lat, lon) {
    const [, , up] = axes(lat, lon);
    ray.set(world(lat, lon, 12000), up.negate());
    ray.far = 13000;
    const hit = ray.intersectObject(tiles.group, true)[0];
    return hit ? 12000 - hit.distance : null;
  }
  function put({ lat, lon, zoom, bearing, pitch }, ground) {
    const [e, n, u] = axes(lat, lon),
      b = bearing * RAD,
      p = clamp(pitch, 0, 80) * RAD,
      far = clamp((metresPerPx(lat, zoom) * canvas.clientHeight) / 2 / Math.tan((FOV * RAD) / 2), 60, 2.6e7),
      ahead = n.clone().multiplyScalar(Math.cos(b)).addScaledVector(e, Math.sin(b)),
      at = world(lat, lon, ground);
    cam.position
      .copy(at)
      .addScaledVector(u, Math.cos(p) * far)
      .addScaledVector(ahead, -Math.sin(p) * far);
    cam.up.copy(ahead.multiplyScalar(Math.cos(p)).addScaledVector(u, Math.sin(p)));
    cam.lookAt(at);
    cam.updateMatrixWorld();
    controls.resetState();
    controls.adjustCamera(cam);
  }
  /** where the camera is, in the map's terms, looking at what is in the middle of the picture */
  V.where = () => {
    const dir = cam.getWorldDirection(vec());
    ray.set(cam.position, dir);
    ray.far = Infinity;
    const hit = ray.intersectObject(tiles.group, true)[0],
      at = hit ? hit.point : controls.getPivotPoint(vec()),
      { lat, lon, h } = place(at),
      [e, n, u] = axes(lat, lon),
      far = cam.position.distanceTo(at),
      flat = Math.abs(dir.dot(u)) > 0.999 ? cam.up : dir;
    return {
      lat,
      lon,
      ground: h,
      zoom: Math.log2(
        (metresPerPx(lat, 0) * canvas.clientHeight) / 2 / Math.tan((FOV * RAD) / 2) / Math.max(far, 1),
      ),
      bearing: wrap180(Math.atan2(flat.dot(e), flat.dot(n)) / RAD),
      pitch: clamp(Math.acos(clamp(-dir.dot(u), -1, 1)) / RAD, 0, 85),
    };
  };
  V.go = (view) => {
    V.ground = 0;
    settle = { view, tries: 0, same: 0, until: performance.now() + 12000 };
    put(view, 0);
  };
  const touched = () => (settle = null);
  for (const type of ['pointerdown', 'wheel']) canvas.addEventListener(type, touched, { passive: true });

  function resize() {
    const w = canvas.clientWidth || 1,
      h = canvas.clientHeight || 1;
    gl.setPixelRatio(Math.min(devicePixelRatio || 1, phone ? 1.5 : 2));
    gl.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    tiles.setResolutionFromRenderer(cam, gl);
  }
  function frame() {
    raf = requestAnimationFrame(frame);
    V.frames++;
    // the ground lies up to some thousand metres from where a bare ellipsoid has it: lift the camera as soon as it is known
    if (settle && V.frames % 12 === 0 && tiles.visibleTiles.size) {
      const h = heightAt(settle.view.lat, settle.view.lon);
      if (h != null) {
        if (Math.abs(h - V.ground) > 1) {
          V.ground = h;
          put(settle.view, h);
        }
      }
      if (performance.now() > settle.until) settle = null;
    }
    controls.update();
    cam.updateMatrixWorld();
    tiles.update();
    gl.render(scene, cam);
    if (performance.now() - creditT > 500) {
      creditT = performance.now();
      const lines = [];
      tiles.visibleTiles.forEach((t) => {
        const m = t.cached.metadata;
        if (m && m.asset && m.asset.copyright) lines.push(m.asset.copyright);
      });
      onCredits(creditLine(lines));
      onBusy(tiles.stats.downloading + tiles.stats.parsing > 0, tiles.visibleTiles.size);
    }
  }
  V.start = () => {
    resize();
    addEventListener('resize', resize);
    controls.enabled = true;
    cancelAnimationFrame(raf);
    frame();
  };
  /** stops drawing but keeps the session: opening it again within three hours costs nothing */
  V.stop = () => {
    cancelAnimationFrame(raf);
    removeEventListener('resize', resize);
    controls.enabled = false;
    settle = null;
  };
  V.north = () => {
    const w = V.where();
    V.go({ ...w, bearing: 0 });
    V.ground = w.ground;
    put({ ...w, bearing: 0 }, w.ground);
  };
  V.setTheme = (t) => gl.setClearColor(SKY[t] ? SKY[t][0] : SKY.light[0]);
  V.destroy = () => {
    V.stop();
    for (const type of ['pointerdown', 'wheel']) canvas.removeEventListener(type, touched);
    controls.dispose();
    tiles.dispose();
    draco.dispose();
    gl.dispose();
  };
  return V;
}
