/* Made-up outlines in the shape a map would show each landmark, for the tests: in the model's own frame (x right, y ahead, metres),
   with the height the map would give. The tests lay them down shifted and turned, and see whether the model follows. */
const box = (x, y, a, b) => [
    [x - a, y - b],
    [x + a, y - b],
    [x + a, y + b],
    [x - a, y + b],
  ],
  disc = (x, y, r) =>
    Array.from({ length: 24 }, (_, k) => [
      x + r * Math.cos((k * Math.PI) / 12),
      y + r * Math.sin((k * Math.PI) / 12),
    ]),
  wing = (a) =>
    box(0, 31, 11, 31).map(([x, y]) => [
      x * Math.cos(a) - y * Math.sin(a),
      x * Math.sin(a) + y * Math.cos(a),
    ]);
export const SHAPES = {
  eiffel: [[box(0, 0, 62, 62), 330]],
  sands: [
    [box(0, 74, 18, 33), 195],
    [box(0, -22, 18, 33), 195],
    [box(0, -114, 18, 33), 195],
    [box(0, 0, 19, 170), 207],
  ],
  petronas: [
    [disc(-50.5, 0, 23), 452],
    [disc(50.5, 0, 23), 452],
    [disc(-59.5, -28.5, 11.5), 186],
    [disc(59.5, -28.5, 11.5), 186],
  ],
  khalifa: [
    [wing(0), 500],
    [wing((2 * Math.PI) / 3), 450],
    [wing((4 * Math.PI) / 3), 400],
  ],
  opera: [[box(0, 0, 58, 90), 65]],
  shard: [[box(0, 0, 30, 28), 310]],
  empire: [
    [box(0, 0, 64.6, 28.5), 24],
    [box(0, 0, 28.5, 20.7), 381],
  ],
};
/** a shape's corners as east and north of the landmark's place, moved by (east, north) and turned clockwise */
export const laid = (ring, turn, east = 0, north = 0) => {
  const c = Math.cos((turn * Math.PI) / 180),
    s = Math.sin((turn * Math.PI) / 180);
  return ring.map(([x, y]) => [x * c + y * s + east, -x * s + y * c + north]);
};
