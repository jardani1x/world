/* What you can drive: the car and the two buses. Numbers only, no drawing and no DOM, so that tests read them in Node.
   The physics (physics.js), the self-driver (nav.js), Follow me (followme.js), the drawing (carview.js), the camera (chase.js) and the
   sound all take what they need from here. Metres, kilograms, newton metres; a vehicle's own axes are Jolt's: +Z forward, +X left,
   +Y up, from the middle of its body: halfway between the axles that the physics knows, `rest` metres above the road. */

const TYRE = {
  // share of the slip (along) or slip angle in degrees (side) → grip
  along: [
    [0, 0.85],
    [0.06, 1.25],
    [0.2, 1.02],
    [1, 0.92],
  ],
  // not from 0: a tyre with no hold until it slips flips between spinning and gripping at every step
  side: [
    [0, 0],
    [4, 1.22],
    [16, 1.04],
    [60, 0.9],
  ],
};
/** the big tyres of a bus are harder and hold less: it slides before it could tip over */
const HARD = {
  along: TYRE.along.map(([s, g]) => [s, g * 0.72]),
  side: TYRE.side.map(([s, g]) => [s, g * 0.72]),
};

const car = {
  name: 'Car',
  noun: 'car',
  file: 'car',
  L: 4.3,
  W: 1.85,
  H: 1.35,
  mass: 1380,
  rest: 0.58, // the middle of the body rests this far above the road
  spawn: 0.62,
  place: 0.55,
  halfW: 0.88,
  halfL: 2.08,
  tail: -2.08, // its ends, from the middle of the body
  nose: 2.08,
  from: 0, // where its drawing begins: so far ahead of the middle
  glare: [0.63, 0.8], // how high its lamps glare, front and back
  hull: [
    // boxes: middle x, y, z · half sizes · how round the edges are
    [0, 0.06, 0, 0.88, 0.26, 2.08, 0.09],
    [0, 0.56, -0.22, 0.66, 0.24, 1.05, 0.12],
  ],
  sink: [0, -0.3, 0.04], // the centre of mass, from the middle of those boxes
  wheelR: 0.335,
  wheelW: 0.225,
  track: 0.79, // half the distance between left and right
  front: 1.31, // the axles, from the middle
  rear: 1.3,
  hub: 0.02,
  travel: [0.12, 0.34],
  spring: [1.75, 1.85], // Hz, front and rear
  damping: 0.55,
  // The bars that keep it from leaning, front and rear. Not N/m: this version of Jolt (they repaired it later) takes their push
  // for a speed, which makes them about 80 times as strong on the car and 400 to 600 times on a bus. Too strong, and they throw it
  // into the air as soon as left and right differ: with 14000 the buses fell over on every slope.
  bars: [1500, 1200],
  inertia: [1.1, 1.1],
  tyre: TYRE,
  lock: 0.6, // how far the front wheels turn, radians
  calm: 17, // m/s at which half of that is left
  hands: [5.5, 3.4], // how quickly the steering wheel comes back and turns in
  brakes: [2300, 1500, 3600], // front, rear, handbrake
  hold: [0.5, 0.25], // slower than this, m/s, it is held by this much of the brake
  engine: {
    torque: 330,
    idle: 850,
    most: 6900,
    inertia: 0.28,
    curve: [
      [0, 0.72],
      [0.25, 0.92],
      [0.5, 1],
      [0.8, 0.94],
      [1, 0.74],
    ],
  },
  gears: [3.45, 2.1, 1.46, 1.1, 0.87, 0.7],
  back: -3.3,
  final: 3.75,
  clutch: 12,
  change: 0.16, // seconds
  up: [2900, 3000], // change up at this speed of the engine, and so much later with the foot down
  down: [1300, 900],
  drive: [
    [0, 1, 0.42],
    [2, 3, 0.58],
  ], // left wheel, right wheel, share of the engine
  drag: 0.42,
  press: 0.9, // what the wind presses it onto the road with
  limit: Infinity, // m/s: where a speed limiter lets go of the engine
  // the self-driver: how far ahead it looks (at least, standing, per m/s), and what counts as off its line
  look: [5.5, 3.5, 0.75],
  astray: 3.5,
  bend: [2.3, 5.2], // m/s² sideways it takes bends at: self-driving, following you
  wild: true, // drives over open ground to where you are
  axles: [1.31, -1.3],
  camera: {
    behind: [5.9, 7.7, 2.0, 2.55], // how far back and how high, on a wide and on a tall screen
    wide: [12, 15, 6.2, 6.2],
    top: 0.75, // the point it turns about, above the middle
    aim: [1.1, 1.45, 0.4], // and how high it looks: wide screen, tall screen, from high up
    nose: [1.12, 0.62, 0.75, 1.2, 0.95, 0.35], // on the bonnet: height, forward, height of what it looks at; the same for a tall screen
    seat: [0.36, 1.13, -0.46], // the driver's eyes: left of the middle, above the road, forward
    down: 0.12, // and how far down they look
  },
  lights: [0.66, 2.2], // the headlights: above the road, forward
  steer: { at: [0.36, 0.875, 0.02], axis: [0, 0.408, -0.913], turns: 4 }, // the steering wheel: where, which way its hub looks, how far it turns
  sound: { rpm: 1, rate: 1, horn: 1 },
  revs: 7000, // the full circle of the gauge
};

/** what both buses share. y: how far behind the nose, in the drawings of tools/blender/buses */
function bus({ L, H, front, rear, axles, mass, low, name, file, seat, steer, needles, sink, torque }) {
  const mid = (front + rear) / 2,
    rest = 1,
    at = ([x, y, z]) => [x, z, mid - y], // from the drawing to the body's own axes, above the road
    floor = 0.4, // the underside, clear of the road
    top = H - 0.06,
    box = (half, a, b, lo, hi, r) => [
      0,
      (lo + hi) / 2 - rest,
      mid - (a + b) / 2,
      half,
      (hi - lo) / 2,
      (b - a) / 2,
      r,
    ];
  return {
    name,
    noun: 'bus',
    file,
    L,
    W: 2.55,
    H,
    mass,
    rest,
    spawn: 1.03,
    place: 0.99,
    halfW: 1.27,
    halfL: L / 2,
    nose: mid,
    tail: mid - L,
    from: mid,
    glare: null, // as high as the lamps are drawn
    hull: [
      // the long box ends before the corners do: those are rounded, and slide along a wall instead of hooking into it
      box(1.27, 0.42, L - 0.3, floor, low, 0.1),
      box(0.95, 0.02, L - 0.02, floor + 0.06, low - 0.05, 0.1),
      box(1.2, 0.3, L - 0.25, low, top, 0.1),
    ],
    sink,
    wheelR: 0.48,
    wheelW: 0.275,
    track: 1.1,
    front: mid - front,
    rear: rear - mid,
    hub: -0.136,
    travel: [0.17, 0.47],
    spring: [1.25, 1.3],
    damping: 0.5,
    bars: [60, 80],
    inertia: [11, 26],
    tyre: HARD,
    lock: 0.8,
    calm: 13,
    hands: [3.2, 1.9],
    brakes: [16000, 14500, 16000],
    hold: [1.5, 0.6],
    engine: {
      torque,
      idle: 600,
      most: 2400,
      inertia: 2.6,
      curve: [
        [0, 0.55],
        [0.3, 0.86],
        [0.5, 1],
        [0.75, 1],
        [1, 0.72],
      ],
    },
    gears: [3.36, 1.91, 1.42, 1, 0.72, 0.62],
    back: -4.24,
    final: 5.74,
    clutch: 90,
    change: 0.28,
    up: [1480, 620],
    down: [800, 240],
    drive: [[2, 3, 1]],
    drag: 3.4,
    press: 0,
    limit: 27.8,
    look: [7.5, 5.5, 0.8],
    astray: 4.5,
    bend: [1.7, 3],
    wild: false,
    axles: axles.map((y) => mid - y),
    camera: {
      behind: [7.4 + 2.2 * H, 11 + 2.2 * H, H + 1.7, H + 2.2], // far enough back to see the road beside it, and its wheels
      wide: [21, 25, 11, 12],
      top: 2.2,
      aim: [2.3, 2.8, 1],
      nose: [1.75, mid + 0.06, 0.9, 1.75, mid + 0.06, 0.6],
      seat: at(seat),
      down: 0.22,
    },
    lights: [0.72, mid - 0.1],
    steer: { at: at(steer.at), axis: [steer.axis[0], steer.axis[2], -steer.axis[1]], turns: 5.2 },
    needles: needles.map(([x, y, z]) => at([x, y, z])),
    dials: { up: [0, 0.788, 0.6157], out: [0, 0.6157, -0.788] }, // which way is up on their faces, and out of them
    sound: { rpm: 1.5, rate: 0.8, horn: 0.72 },
    revs: 2700,
  };
}
const axis = [0, 0.5299, 0.848],
  double = bus({
    name: 'Double-decker',
    file: 'bus2',
    L: 12,
    H: 4.39,
    front: 2.45,
    rear: 8.65, // the middle of the two rear axles: the physics has one there, and both are drawn
    axles: [2.45, 7.9, 9.4],
    mass: 16500,
    torque: 1700,
    low: 2.4,
    sink: [0, -0.85, 0],
    seat: [-0.64, 1.46, 1.805],
    steer: { at: [-0.64, 0.86, 1.245], axis },
    needles: [
      [-0.548, 0.5797, 1.0987],
      [-0.732, 0.5797, 1.0987],
    ],
  }),
  single = bus({
    name: 'City bus',
    file: 'bus',
    L: 11.95,
    H: 3.05,
    front: 2.65,
    rear: 8.5,
    axles: [2.65, 8.5],
    mass: 11800,
    torque: 1350,
    low: 1.9,
    sink: [0, -0.6, 0],
    seat: [-0.64, 1.44, 1.805],
    steer: { at: [-0.64, 0.84, 1.235], axis },
    needles: [
      [-0.548, 0.5597, 1.1137],
      [-0.732, 0.5597, 1.1137],
    ],
  });

export const VEHICLES = { car, bus2: double, bus: single };
/** the vehicle of that name, or the car */
export const vehicleOf = (k) => (Object.hasOwn(VEHICLES, k) ? VEHICLES[k] : VEHICLES.car);
