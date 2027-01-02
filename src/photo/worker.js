/* Background thread: fetch one OpenStreetMap vector tile, decode it and build its city geometry. */
/* import maps do not reach workers, so the page's version tag (?v=…) is passed on by hand */
const parts = Promise.all([
  import(`./vt.js${self.location.search}`),
  import(`./citygen.js${self.location.search}`),
  import(`./lifenet.js${self.location.search}`),
  import(`./groundmap.js${self.location.search}`),
  import(`./landmarks.js${self.location.search}`),
  import(`./streets.js${self.location.search}`),
]);
parts.catch((e) => self.postMessage({ broken: String((e && e.message) || e) })); // the page starts another one (city.js)

const jobs = new Map();
/** the satellite picture of the tile as RGBA bytes, or null where it cannot be had: the streets never wait long for it */
async function picture(url, signal) {
  if (!url || !self.OffscreenCanvas || !self.createImageBitmap) return null;
  try {
    const r = await fetch(url, { signal });
    if (!r.ok) return null;
    const im = await createImageBitmap(await r.blob()),
      n = 256,
      cx = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true });
    if (!cx) return null;
    cx.drawImage(im, 0, 0, n, n);
    im.close();
    return { n, data: cx.getImageData(0, 0, n, n).data };
  } catch {
    return null;
  }
}
/** ground heights around a point, for driving: see src/drive/relief.js */
async function heights({ n, mx, my, url, zoom }) {
  try {
    const { plan, relief } = await import(`../drive/relief.js${self.location.search}`),
      p = plan(mx, my, zoom),
      got = new Map();
    await Promise.all(
      p.tiles.map(async (t) => {
        const im = await picture(url.replace('{z}', zoom).replace('{x}', t.x).replace('{y}', t.y));
        if (im) got.set(`${t.x}/${t.y}`, im.data);
      }),
    );
    const r = relief(p, got);
    self.postMessage({ relief: r, n }, r ? [r.data.buffer] : []);
  } catch {
    self.postMessage({ relief: null, n });
  }
}
self.onmessage = async ({ data }) => {
  if (data.heights) {
    heights(data.heights);
    return;
  }
  if (data.cancel) {
    const c = jobs.get(data.cancel);
    if (c) c.abort();
    return;
  }
  const { key, n, url, sat, id, opt } = data,
    ctl = new AbortController();
  jobs.set(n, ctl);
  try {
    const [{ decodeTile }, { buildCity, buffersOf, TILE_LAYERS }, life, { groundMap }, landmarks, streets] =
        await parts,
      pic = picture(sat, ctl.signal);
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok && res.status !== 204 && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const buf = res.ok && res.status !== 204 ? await res.arrayBuffer() : new ArrayBuffer(0),
      image = await Promise.race([pic, new Promise((ok) => setTimeout(ok, 6000, null))]),
      t0 = performance.now();
    const city = buildCity(buf.byteLength ? decodeTile(buf, TILE_LAYERS) : {}, id, {
      ...opt,
      life,
      image,
      groundMap,
      landmarks,
      streets,
    });
    city.ms = performance.now() - t0;
    self.postMessage({ key, n, city }, buffersOf(city));
  } catch (e) {
    self.postMessage({ key, n, error: e.name === 'AbortError' ? 'cancelled' : String(e.message || e) });
  } finally {
    jobs.delete(n);
  }
};
