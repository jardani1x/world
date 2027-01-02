/* Clouds over the streets: a picture of computed clouds (tools/sky/clouds.c: cumulus and thin cirrus, generated, not the real weather)
   laid over the computed sky. It holds how much they cover and the light in them for five heights of the sun, so the real sun lights
   them: white at noon, orange before it sets. The picture is turned so that its sun stands where the real one does. */
export const PLANES = 7,
  HEIGHTS = [3, 12, 28, 50, 75], // degrees of the sun the picture knows
  SKY = 0.8, // what white stands for: tools/sky/pack.py
  SUN = 0.36;
const LW = 128,
  LH = 64; // both divide the size of the picture

/** which two of the pictures, and how much of the second, for a sun el degrees high → 0…4 */
export function planeFor(el) {
  if (el <= HEIGHTS[0]) return 0;
  for (let i = 1; i < HEIGHTS.length; i++)
    if (el < HEIGHTS[i]) return i - 1 + (el - HEIGHTS[i - 1]) / (HEIGHTS[i] - HEIGHTS[i - 1]);
  return HEIGHTS.length - 1;
}

export async function loadClouds({ T, image, base, phone }) {
  const im = await image(`${base}/sky/clouds${phone ? '_s' : ''}.webp${new URL(import.meta.url).search}`),
    w = im.width,
    all = im.height,
    h = all / PLANES,
    cv = document.createElement('canvas');
  cv.width = w;
  cv.height = all;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(im, 0, 0);
  im.close && im.close();
  const px = cx.getImageData(0, 0, w, all).data,
    grey = new Uint8Array(w * h * PLANES);
  for (let i = 0; i < grey.length; i++) grey[i] = px[i * 4];
  const t = new T.DataArrayTexture(grey, w, h, PLANES);
  t.format = T.RedFormat;
  t.type = T.UnsignedByteType;
  t.unpackAlignment = 1;
  t.wrapS = T.RepeatWrapping;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.magFilter = T.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  // and a small one for the reflections, which are worked out without the graphics chip
  const small = new Float32Array(LW * LH * PLANES),
    bw = w / LW,
    bh = h / LH;
  for (let p = 0; p < PLANES; p++)
    for (let y = 0; y < LH; y++)
      for (let x = 0; x < LW; x++) {
        let s = 0;
        for (let j = 0; j < bh; j += 2)
          for (let i = 0; i < bw; i += 2) s += grey[(p * h + y * bh + j) * w + x * bw + i];
        small[(p * LH + y) * LW + x] = (s * 4) / (bw * bh * 255);
      }
  return { t, small };
}

/** what the light makes of them. L: lightFor() of src/sun/sky.js, mean: the average colour of the picture of the clear sky */
export function cloudLight(L, mean) {
  const bright = Math.max(1e-4, 0.27 * L.sun[0] + 0.67 * L.sun[1] + 0.06 * L.sun[2]),
    grey = 0.27 * mean[0] + 0.67 * mean[1] + 0.06 * mean[2],
    // the sky's picture is darker than its light at dusk, and so are its clouds
    top = L.byMoon
      ? grey * 2.5
      : (grey * 15 * Math.min(1, bright / 1.2)) / Math.max(1, Math.pow(bright / 4.5, 0.4));
  return {
    sun: L.sun.map((v) => (v / bright) * top),
    sky: mean.map((v) => (v * 0.55 + grey * 0.45) * 1.25),
    plane: planeFor(L.byMoon ? L.el : Math.max(L.true, 0)),
  };
}

/** lays them over the small picture of the sky (RGBA floats, bottom row first, w × h, the upper half being sky), in place */
export function overcast(data, w, h, small, light, az) {
  const i0 = Math.min(3, Math.floor(light.plane)),
    f = light.plane - i0,
    at = (p, x, y) => small[(p * LH + y) * LW + x];
  for (let y = h / 2; y < h; y++) {
    const el = (y + 0.5 - h / 2) / (h / 2),
      row = Math.min(LH - 1, Math.floor(Math.pow(el, 2 / 3) * LH));
    for (let x = 0; x < w; x++) {
      const turn = (((x + 0.5) / w) * 360 - 180 - az) / 360 + 0.5,
        col = Math.floor((turn - Math.floor(turn)) * LW) % LW,
        a = at(0, col, row),
        sky = at(1, col, row) ** 2 * SKY,
        s0 = at(2 + i0, col, row) ** 2,
        s1 = at(3 + i0, col, row) ** 2,
        sun = (s0 + (s1 - s0) * f) * SUN,
        o = (y * w + x) * 4;
      for (let k = 0; k < 3; k++)
        data[o + k] = data[o + k] * (1 - a) + sky * light.sky[k] + sun * light.sun[k];
    }
  }
}

export const CLOUDS = /* glsl */ `
  uniform highp sampler2DArray tCloud; uniform vec4 uCloud; uniform vec3 uCloudSun, uCloudSky; // uCloud: where the sun stands, which picture, strength
  vec4 clouds(vec3 d){ if(uCloud.z<=0.||d.y<=0.) return vec4(0.); float a=atan(d.x,-d.z)*.15915494+.5-uCloud.x, v=pow(asin(clamp(d.y,0.,1.))*.63661977,.6666667);
    vec2 uv=vec2(a,v), gx=dFdx(uv), gy=dFdy(uv); gx.x-=floor(gx.x+.5); gy.x-=floor(gy.x+.5); // no seam where the angle starts again
    float i=min(3.,floor(uCloud.y)), c=textureGrad(tCloud,vec3(uv,0.),gx,gy).r, s=textureGrad(tCloud,vec3(uv,1.),gx,gy).r, p=textureGrad(tCloud,vec3(uv,2.+i),gx,gy).r, q=textureGrad(tCloud,vec3(uv,3.+i),gx,gy).r;
    return vec4(s*s*${SKY.toFixed(2)}*uCloudSky+mix(p*p,q*q,uCloud.y-i)*${SUN.toFixed(2)}*uCloudSun,c)*uCloud.z; }
`;
