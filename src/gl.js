/* three.js, loaded once, and one renderer on the map's own WebGL context, shared by every 3D layer
   (the Starship pin, the photoreal globe, the photoreal streets). */
let lib = null,
  renderer = null,
  owner = null;
export const loadThree = () =>
  (lib ||= import('three').catch((e) => {
    lib = null; // a lost connection: the next one who asks tries again
    throw e;
  }));
export function sharedRenderer(THREE, map, gl) {
  if (renderer && owner === gl) return renderer;
  renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
  renderer.autoClear = false;
  renderer.info.autoReset = true;
  owner = gl;
  return renderer;
}
/** call before each render: MapLibre has changed the GL state, and maybe the canvas size */
export function takeOver(r, gl, { tone = 0, exposure = 1 } = {}) {
  r.resetState();
  r.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  r.toneMapping = tone;
  r.toneMappingExposure = exposure;
}
/** the camera's position from a model-view-projection matrix: the point the first, second and fourth rows send to zero */
export function eyeOf(e) {
  const a = [e[0], e[4], e[8], e[12]],
    b = [e[1], e[5], e[9], e[13]],
    c = [e[3], e[7], e[11], e[15]];
  const cr = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]],
    bc = cr(b, c),
    ca = cr(c, a),
    ab = cr(a, b),
    d = a[0] * bc[0] + a[1] * bc[1] + a[2] * bc[2];
  return [0, 1, 2].map((i) => -(a[3] * bc[i] + b[3] * ca[i] + c[3] * ab[i]) / d);
}

/* ---------- what the 3D layers ask MapLibre ---------- */
/** puts one of our 3D layers just under the labels (or on top of everything), unless it is there. While a style is still
    loading this does nothing: 'style.load' comes by here again. */
export function addLayer3d(map, layer, { onTop = false } = {}) {
  try {
    if (!map.style || map.getLayer(layer.id)) return;
    const label = onTop ? undefined : map.getLayersOrder().find((id) => map.getLayer(id).type === 'symbol');
    map.addLayer({ type: 'custom', renderingMode: '3d', ...layer }, label);
  } catch {
    /* between two styles */
  }
}
export function removeLayer(map, id) {
  try {
    if (map.getLayer(id)) map.removeLayer(id);
  } catch {
    /* between two styles */
  }
}
/** is the map a ball right now? (Zoomed in, the globe is drawn flat.) */
export const onGlobe = (map) => !!map.transform.isGlobeRendering;
/** where the flat map draws: MapLibre's matrix for it, also while it is a ball */
export const flatMatrix = (map, data) =>
  onGlobe(map) && data.fallbackMatrix ? data.fallbackMatrix : data.mainMatrix;
/** 1 on the globe, 0 on the flat map, and in between while the one unrolls into the other */
export function globeShare(map) {
  const p = map.style && map.style.projection;
  return Math.min(1, Math.max(0, p && Number.isFinite(p.transitionState) ? p.transitionState : 1));
}
/** something 1 m tall and d metres away is focalPx / d pixels tall on the map */
export const focalPx = (map) =>
  map.getContainer().clientHeight / 2 / Math.tan((map.getVerticalFieldOfView() * Math.PI) / 360);
/** A phone takes the graphics chip away from a page in the background and gives it back later. MapLibre and three.js bring back
    what they were given; what we drew on the chip ourselves, such as reflections, has to be made again. */
export const onContextLost = (map, fn) => map.getCanvas().addEventListener('webglcontextlost', fn);
