/* Background thread: fetch one OpenStreetMap vector tile, decode it and build its city geometry. */
import { decodeTile } from './vt.js';
import { buildCity, buffersOf, TILE_LAYERS } from './citygen.js';

const jobs = new Map();
self.onmessage = async ({ data }) => {
  if (data.cancel) { const c = jobs.get(data.cancel); if (c) c.abort(); return; }
  const { key, n, url, id, opt } = data, ctl = new AbortController(); jobs.set(n, ctl);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok && res.status !== 204 && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const buf = res.ok && res.status !== 204 ? await res.arrayBuffer() : new ArrayBuffer(0), t0 = performance.now();
    const city = buildCity(buf.byteLength ? decodeTile(buf, TILE_LAYERS) : {}, id, opt); city.ms = performance.now() - t0;
    self.postMessage({ key, n, city }, buffersOf(city));
  } catch (e) { self.postMessage({ key, n, error: e.name === 'AbortError' ? 'cancelled' : String(e.message || e) }); } finally { jobs.delete(n); }
};
