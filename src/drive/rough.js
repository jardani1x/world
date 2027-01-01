/* The ground off the road is not a table: grass and earth have humps and hollows of a few centimetres, far finer than the height
   map. FastNoise Lite (https://github.com/Auburn/FastNoiseLite) makes them up; physics.js presses them into the springs of the
   wheels. They are felt, and seen in how the car moves: the ground itself is still drawn smooth. */

/** metres: how far a wheel is lifted at the most, and from one hump to the next */
export const HUMP = 0.055,
  APART = 4.6;

/** Noise: the library's class · returns (x, z) → height in metres, about the smooth ground */
export function createRough(Noise, seed = 1) {
  const n = new Noise(seed);
  n.SetNoiseType(Noise.NoiseType.OpenSimplex2S);
  n.SetFrequency(1 / APART);
  n.SetFractalType(Noise.FractalType.FBm);
  n.SetFractalOctaves(2);
  n.SetFractalLacunarity(2.3); // the finer humps are 2 m apart: a tyre smooths out what is shorter than itself
  n.SetFractalGain(0.34);
  return (x, z) => n.GetNoise(x, z) * HUMP;
}
