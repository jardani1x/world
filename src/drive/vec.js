/* Small vector maths on plain arrays: [x, y, z], and quaternions as [x, y, z, w]. Pure. */
/** turn (x, y, z) by the quaternion q */
export const rot = (q, x, y, z) => {
  const tx = 2 * (q[1] * z - q[2] * y),
    ty = 2 * (q[2] * x - q[0] * z),
    tz = 2 * (q[0] * y - q[1] * x);
  return [
    x + q[3] * tx + q[1] * tz - q[2] * ty,
    y + q[3] * ty + q[2] * tx - q[0] * tz,
    z + q[3] * tz + q[0] * ty - q[1] * tx,
  ];
};
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  unit = (v) => {
    const l = Math.hypot(...v) || 1;
    return v.map((x) => x / l);
  },
  cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  mix3 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
