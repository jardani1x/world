/* Background thread: fetch one OpenStreetMap vector tile, decode it and build its city geometry. */
/* import maps do not reach workers, so the page's version tag (?v=…) is passed on by hand */
const parts = Promise.all([import(`./vt.js${self.location.search}`), import(`./citygen.js${self.location.search}`), import(`./lifenet.js${self.location.search}`), import(`./groundmap.js${self.location.search}`)]); parts.catch(() => {}); // a failure is reported per tile below

const jobs = new Map();
/** the satellite picture of the tile as RGBA bytes, or null where it cannot be had: the streets never wait long for it */
async function picture(url, signal) {
  if (!url || !self.OffscreenCanvas || !self.createImageBitmap) return null;
  try {
    const r = await fetch(url, { signal }); if (!r.ok) return null; const im = await createImageBitmap(await r.blob()), n = 256, cx = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true }); if (!cx) return null;
    cx.drawImage(im, 0, 0, n, n); im.close(); return { n, data: cx.getImageData(0, 0, n, n).data };
  } catch (e) { return null; }
}
self.onmessage = async ({ data }) => {
  if (data.cancel) { const c = jobs.get(data.cancel); if (c) c.abort(); return; }
  const { key, n, url, sat, id, opt } = data, ctl = new AbortController(); jobs.set(n, ctl);
  try {
    const [{ decodeTile }, { buildCity, buffersOf, TILE_LAYERS }, life, { groundMap }] = await parts, pic = picture(sat, ctl.signal);
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok && res.status !== 204 && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const buf = res.ok && res.status !== 204 ? await res.arrayBuffer() : new ArrayBuffer(0), image = await Promise.race([pic, new Promise((ok) => setTimeout(ok, 6000, null))]), t0 = performance.now();
    const city = buildCity(buf.byteLength ? decodeTile(buf, TILE_LAYERS) : {}, id, { ...opt, life, image, groundMap }); city.ms = performance.now() - t0;
    self.postMessage({ key, n, city }, buffersOf(city));
  } catch (e) { self.postMessage({ key, n, error: e.name === 'AbortError' ? 'cancelled' : String(e.message || e) }); } finally { jobs.delete(n); }
};
