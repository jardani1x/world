/* Real 3D: Google's scans of real places, in a view of their own. Google's terms do not allow their content next to another map,
   so while this is open the OpenStreetMap map, its labels and its panels are hidden, and nothing made up is mixed in.
   It needs a Google key: REAL.key in config.js for every visitor, or one typed into the panel, kept in that browser only. */
import { PLACES, REAL } from '../config.js';
import { whyNot } from './google.js';

const HTML = `
  <canvas aria-label="Real 3D view. Drag to move, right-drag or two fingers to rotate and tilt, scroll or pinch to zoom."></canvas>
  <div class="re-bar">
    <button type="button" class="re-x">‹ Map</button>
    <select class="re-go" aria-label="Go to a place"></select>
    <button type="button" class="re-n" title="Turn north up" aria-label="Turn north up">N</button>
    <button type="button" class="re-key" title="Google key" aria-label="Google key">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/></svg></button>
  </div>
  <div class="re-busy" role="status"></div>
  <div class="re-foot"><b translate="no">Google Maps</b><span class="re-credit"></span>
    <span class="re-terms"><a href="https://maps.google.com/help/terms_maps/" target="_blank" rel="noopener">Terms</a> · <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Privacy</a></span></div>
  <form class="re-setup" hidden>
    <b>Real buildings, from Google</b>
    <p>Google has scanned whole cities in 3D: real walls, roofs, roads and trees. To show them, this site needs a key from your own Google account.</p>
    <ol>
      <li>In the <a href="https://console.cloud.google.com/google/maps-apis" target="_blank" rel="noopener">Google Cloud console</a>, make a project, switch on billing and enable <b>Map Tiles API</b>.</li>
      <li>Create an API key. Restrict it to that API and to the website <code class="re-site"></code>.</li>
      <li>Under Quotas, lower “3D Tiles root requests” per day, so that it cannot cost more than you want.</li>
    </ol>
    <label>API key <input type="password" name="k" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></label>
    <p class="re-said" role="alert"></p>
    <div class="re-row"><button type="submit" class="re-ok">Show real 3D</button><button type="button" class="re-no">Cancel</button><button type="button" class="re-forget" hidden>Forget my key</button></div>
    <p class="note">The key stays in this browser and is sent only to Google. Google bills each opening of this view (one session, good for about three hours) beyond its free monthly amount: <a href="https://developers.google.com/maps/billing-and-pricing/pricing" target="_blank" rel="noopener">prices</a>. Use is subject to Google’s <a href="https://maps.google.com/help/terms_maps/" target="_blank" rel="noopener">terms</a> and <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">privacy policy</a>.</p>
  </form>`;

export function createReal({ map, store, theme, before = () => {}, after = () => {} }) {
  const R = { open: false, state: 'off', error: '', view: null };
  let box = null,
    usedKey = '',
    ticket = 0;
  const q = (s) => box.querySelector(s),
    ownKey = () => String(store.get().googleKey || ''),
    key = () => ownKey() || REAL.key;

  function build() {
    box = document.createElement('section');
    box.id = 'real';
    box.setAttribute('aria-label', 'Real 3D');
    box.innerHTML = HTML;
    box.hidden = true;
    document.body.appendChild(box);
    q('.re-site').textContent = `${location.origin}/*`;
    const go = q('.re-go');
    go.add(new Option('Go to…', ''));
    PLACES.filter((p) => p.z !== 'fit').forEach((p) => go.add(new Option(p.name, p.id)));
    go.addEventListener('change', () => {
      const p = PLACES.find((x) => x.id === go.value);
      go.value = '';
      if (p && R.view)
        R.view.go({ lat: p.ll[1], lon: p.ll[0], zoom: p.z, bearing: 30, pitch: p.pitch ?? 60 });
    });
    q('.re-x').addEventListener('click', close);
    q('.re-n').addEventListener('click', () => R.view && R.view.north());
    q('.re-key').addEventListener('click', () => ask(''));
    q('.re-no').addEventListener('click', () =>
      R.state === 'on' ? (q('.re-setup').hidden = true) : close(),
    );
    q('.re-forget').addEventListener('click', () => {
      store.set({ googleKey: '' });
      drop();
      ask('Your key was removed from this browser.');
    });
    q('.re-setup').addEventListener('submit', (e) => {
      e.preventDefault();
      const k = e.target.elements.k.value.trim();
      if (!/^[\w-]{20,}$/.test(k)) return ask('That does not look like a Google API key.');
      e.target.elements.k.value = '';
      store.set({ googleKey: k });
      show();
    });
  }
  function ask(said) {
    q('.re-said').textContent = said;
    q('.re-forget').hidden = !ownKey();
    q('.re-setup').hidden = false;
  }
  function drop() {
    ticket++;
    if (R.view) R.view.destroy();
    R.view = null;
    R.state = 'off';
    usedKey = '';
    // a canvas gives its graphics context once: the next key gets a new one
    const c = q('canvas'),
      fresh = c.cloneNode(false);
    c.replaceWith(fresh);
  }
  const mapView = () => {
    const c = map.getCenter();
    return { lat: c.lat, lon: c.lng, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  };
  async function show() {
    if (!key()) return ask('');
    q('.re-setup').hidden = true;
    if (R.view && usedKey === key()) {
      R.view.start();
      R.view.go(mapView());
      R.state = 'on';
      return;
    }
    drop();
    const mine = ++ticket;
    usedKey = key();
    R.state = 'loading';
    R.error = '';
    busy('Loading real 3D…');
    const failed = (status) => {
      if (mine !== ticket) return;
      R.error = whyNot(status);
      drop();
      busy('');
      ask(R.error);
    };
    try {
      const { createView } = await import('./view.js');
      const v = await createView({
        canvas: q('canvas'),
        key: usedKey,
        phone: matchMedia('(pointer: coarse)').matches,
        failed,
        onCredits: (t) => {
          if (q('.re-credit').textContent !== t) q('.re-credit').textContent = t;
        },
        onBusy: (loading, seen) => busy(seen ? '' : loading ? 'Loading real 3D…' : ''),
      });
      if (mine !== ticket) return v.destroy();
      R.view = v;
      R.state = 'on';
      v.setTheme(theme());
      if (!R.open) return;
      v.start();
      v.go(mapView());
    } catch (e) {
      console.warn('[world] real 3D failed:', e);
      failed(0);
    }
  }
  const busy = (t) => {
    if (q('.re-busy').textContent !== t) q('.re-busy').textContent = t;
  };
  function open() {
    if (R.open) return;
    if (!box) build();
    before();
    R.open = true;
    box.hidden = false;
    document.body.classList.add('real');
    show();
  }
  function close() {
    if (!R.open) return;
    R.open = false;
    let w = null;
    if (R.state === 'on' && R.view && R.view.tiles.visibleTiles.size) w = R.view.where();
    if (R.view) R.view.stop();
    else ticket++;
    box.hidden = true;
    q('.re-setup').hidden = true;
    document.body.classList.remove('real');
    map.resize();
    if (w && Number.isFinite(w.zoom))
      map.jumpTo({
        center: [w.lon, w.lat],
        zoom: w.zoom,
        bearing: w.bearing,
        pitch: Math.min(w.pitch, map.getMaxPitch()),
      });
    after();
  }
  return Object.assign(R, {
    show: open,
    close,
    toggle: () => (R.open ? close() : open()),
    setTheme: (t) => R.view && R.view.setTheme(t),
  });
}
