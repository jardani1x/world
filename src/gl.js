/* three.js, loaded once, and one renderer on the map's own WebGL context, shared by every 3D layer
   (the Starship pin, the photoreal globe, the photoreal streets). */
let lib = null,
  renderer = null,
  owner = null;
export const loadThree = () => (lib ||= import('three'));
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
