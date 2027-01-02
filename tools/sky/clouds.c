/* Clouds for the photo view's sky: fair-weather cumulus and thin cirrus, as real volumes of droplets that light travels through.
     gcc -O3 -march=native -ffast-math -fopenmp tools/sky/clouds.c -lm -o OUT/clouds && OUT/clouds 2048 512 OUT/clouds.raw
     python3 tools/sky/pack.py OUT/clouds.raw 2048 512 assets/photo/sky
   Generated, not a photograph. The picture goes once around the horizon (left to right) and from it to the zenith (row 0 = horizon; the
   height is 90° · (row ÷ rows)^1.5, so most of it is where clouds are seen). The sun stands in the middle column. Seven planes of
   floats: how much of the sky is covered, light from the sky, and light from the sun when it stands at 3°, 12°, 28°, 50° and 75°. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define PI 3.14159265f
typedef struct { float x, y, z; } V;
static const float SUN[5] = {3, 12, 28, 50, 75};
static const float R = 6371000, LOW = 1150, HIGH = 3000, FAR = 90000;
static inline V v(float x, float y, float z) { return (V){x, y, z}; }
static inline float cl(float x, float a, float b) { return x < a ? a : x > b ? b : x; }
static inline float mixf(float a, float b, float t) { return a + (b - a) * t; }
static inline float st(float a, float b, float x) { x = cl((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }
static inline unsigned hs(int x, int y, int z) {
  unsigned h = (unsigned)x * 374761393u + (unsigned)y * 668265263u + (unsigned)z * 2147483647u + 1274126177u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return h ^ (h >> 16);
}
static inline float rnd(int x, int y, int z) { return (hs(x, y, z) & 0xffffff) / 16777216.f; }
static float value(float x, float y, float z) { /* smooth noise of random values at the corners, 0…1 */
  int i = (int)floorf(x), j = (int)floorf(y), k = (int)floorf(z);
  float a = x - i, b = y - j, c = z - k;
  a = a * a * a * (a * (a * 6 - 15) + 10), b = b * b * b * (b * (b * 6 - 15) + 10), c = c * c * c * (c * (c * 6 - 15) + 10);
#define C(p, q, r) rnd(i + p, j + q, k + r)
  return mixf(mixf(mixf(C(0, 0, 0), C(1, 0, 0), a), mixf(C(0, 1, 0), C(1, 1, 0), a), b),
              mixf(mixf(C(0, 0, 1), C(1, 0, 1), a), mixf(C(0, 1, 1), C(1, 1, 1), a), b), c);
#undef C
}
static float cells(float x, float y, float z) { /* 1 in the middle of a cell, 0 between cells: cauliflower */
  int i = (int)floorf(x), j = (int)floorf(y), k = (int)floorf(z);
  float best = 9;
  for (int c = -1; c < 2; c++) for (int b = -1; b < 2; b++) for (int a = -1; a < 2; a++) {
    unsigned h = hs(i + a, j + b, k + c);
    float dx = i + a + (h & 1023) / 1023.f - x, dy = j + b + ((h >> 10) & 1023) / 1023.f - y, dz = k + c + ((h >> 20) & 1023) / 1023.f - z,
          d = dx * dx + dy * dy + dz * dz;
    if (d < best) best = d;
  }
  return 1 - cl(sqrtf(best), 0, 1);
}
static float fbm(float x, float y, float z, int n) {
  float s = 0, a = .5f, w = 0;
  for (int i = 0; i < n; i++, a *= .5f) { s += a * value(x, y, z); w += a; x = x * 2.03f + 17.1f; y = y * 2.03f + 5.3f; z = z * 2.03f + 9.7f; }
  return s / w;
}
/* where clouds grow, seen from above, and how tall. clear: fewer near the sun, which shines on the streets after all */
static float cover(float x, float z, float *tall) {
  float big = fbm(x / 9000 + 3.1f, 0, z / 9000 + 7.7f, 3), c = cells(x / 2300 + 40, .5f, z / 2300 + 11), m = fbm(x / 1100, 4, z / 1100, 4);
  float k = c * .70f + big * .60f + (m - .5f) * .62f - .26f * expf(-(x * x + z * z) / (2600.f * 2600.f)), /* none right overhead */ az = atan2f(x, -z), near = expf(-az * az / .10f) * st(0, 4000, 30000 - hypotf(x, z));
  k -= .16f * near * (z < 0);
  *tall = cl((k - .645f) * 2.3f + .07f, .04f, 1);
  return st(.645f, .92f, k);
}
static inline float height(V p) { return sqrtf(p.x * p.x + (p.y + R) * (p.y + R) + p.z * p.z) - R; }
static float density(V p, int fine) {
  float h = height(p);
  if (h < LOW || h > HIGH) return 0;
  float tall, c = cover(p.x, p.z, &tall);
  if (c <= 0) return 0;
  float t = (h - LOW) / ((HIGH - LOW) * (.22f + .78f * tall));
  if (t > 1) return 0;
  /* pushed about by the wind */
  float wx = (value(p.x / 430, h / 430, p.z / 430) - .5f) * 260, wz = (value(p.x / 430 + 31, h / 430 + 7, p.z / 430) - .5f) * 260; p.x += wx; p.z += wz;
  /* flat below, round above */
  float shape = st(0, .07f, t) * (1 - st(.35f, 1, t) * .9f), d = c * shape;
  float w = cells(p.x / 620, h / 560, p.z / 620) * .62f + cells(p.x / 270 + 5, h / 250, p.z / 270) * .38f;
  d = d - (1 - w) * .66f * (.42f + .58f * t) - .05f;
  if (d <= 0) return 0;
  if (fine) {
    float e = cells(p.x / 105, h / 95, p.z / 105 + 3) * .6f + cells(p.x / 46 + 9, h / 42, p.z / 46) * .4f;
    d -= (1 - e) * .26f * (1 - st(.15f, .6f, d));
    if (d <= 0) return 0;
  }
  return st(0, .34f, d) * .045f; /* share of light lost per metre */
}
static float wisps(float x, float z) { /* cirrus, 8.5 km up: combed by the wind */
  float a = .6f, u = x * cosf(a) + z * sinf(a), w = -x * sinf(a) + z * cosf(a), s = fbm(u / 9000, 2, w / 9000, 3);
  float q = fbm(u / 14000 + s * 1.6f, 1, w / 2600 + s * 2.2f, 6), m = fbm(u / 26000 + 4, 3, w / 21000, 3);
  return st(.50f, .78f, q * .62f + m * .42f) * .34f;
}
static float hg(float c, float g) { return (1 - g * g) / powf(1 + g * g - 2 * g * c, 1.5f) / (4 * PI); }
int main(int n, char **a) {
  int W = atoi(a[1]), H = atoi(a[2]);
  float *out = calloc((size_t)W * H * 7, 4);
#pragma omp parallel for schedule(dynamic, 1)
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
    float el = PI / 2 * powf((y + .5f) / H, 1.5f), az = ((x + .5f) / W - .5f) * 2 * PI;
    V d = v(sinf(az) * cosf(el), sinf(el), -cosf(az) * cosf(el));
    V L[5]; float ph[5][4];
    for (int i = 0; i < 5; i++) {
      float e = SUN[i] * PI / 180; L[i] = v(0, sinf(e), -cosf(e));
      float c = d.x * L[i].x + d.y * L[i].y + d.z * L[i].z, k = 1;
      for (int o = 0; o < 4; o++, k *= .5f) ph[i][o] = mixf(hg(c, .80f * k), hg(c, -.28f * k), .42f);
    }
    /* in and out of the layer */
    float b = R * d.y, t0 = -b + sqrtf(b * b + LOW * (2 * R + LOW)), t1 = -b + sqrtf(b * b + HIGH * (2 * R + HIGH));
    float T = 1, sun[5] = {0}, sky = 0, W_ = 0, far = 0;
    float s = t0 + rnd(x, y, 77) * 60;
    while (s < t1 && s < FAR && T > .006f) {
      V p = v(d.x * s, d.y * s, d.z * s);
      float q = density(p, 0), step = cl(s * .006f, 45, 420);
      if (q <= 0) { s += step * 2.2f; continue; }
      s += step * .5f; q = density(p, 1);
      step *= .5f;
      if (q <= 0) continue;
      float gone = expf(-q * step), dT = T * (1 - gone), h = (height(p) - LOW) / (HIGH - LOW);
      for (int i = 0; i < 5; i++) {
        float od = 0, r = 26;
        for (int k = 0; k < 7; k++) { V w = v(p.x + L[i].x * r, p.y + L[i].y * r, p.z + L[i].z * r); od += density(w, k < 2) * r * .62f; r *= 1.72f; }
        /* light that was scattered more than once: each round dimmer, going deeper and less aimed (Wrenninge) */
        float e = 0, A = 1, B = 1; for (int o = 0; o < 4; o++, A *= .56f, B *= .42f) e += A * expf(-od * B) * ph[i][o];
        sun[i] += dT * e * (1 - .55f * expf(-q * 420)); /* and the dark edge of thin powder */
      }
      float up = 0, r = 60; for (int k = 0; k < 4; k++) { up += density(v(p.x, p.y + r, p.z), 0) * r * .7f; r *= 1.8f; }
      sky += dT * (.46f + .54f * expf(-up * .16f)) * (.78f + .22f * h);
      far += dT * s; W_ += dT; T *= gone;
    }
    float al = 1 - T; far = W_ > 0 ? far / W_ : 0;
    /* thin ice far above */
    float c1 = -b + sqrtf(b * b + 8500.f * (2 * R + 8500)), ci = c1 < 240000 ? wisps(d.x * c1, d.z * c1) * st(240000, 90000, c1) : 0;
    float *o = out + ((size_t)y * W + x) * 7;
    o[0] = al + (1 - al) * ci; o[1] = sky + (1 - al) * ci * .9f;
    for (int i = 0; i < 5; i++) o[2 + i] = sun[i] + (1 - al) * ci * (ph[i][1] * 1.1f + .05f);
    /* the air in front of distant clouds: it takes them away towards the horizon */
    float air = expf(-far / 42000) * st(.0f, .035f, el); for (int i = 0; i < 7; i++) o[i] *= mixf(1, air, W_ > 0 ? al / (al + 1e-3f) : 0);
  }
  FILE *f = fopen(a[3], "wb"); fwrite(out, 28, (size_t)W * H, f); fclose(f);
  return 0;
}
