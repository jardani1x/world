/* Tells you when a newer version of the site has been published than the one this page is running.
   GitHub Pages lets browsers reuse a page for 10 minutes, so right after an update a visit can still get the old one. */
import { $ } from './util.js';

const versionIn = (html) => (/<meta name="site-version" content="([^"]+)">/.exec(html) || [])[1] || '';
export function watchForUpdates({ everyMs = 10 * 60e3 } = {}) {
  const mine = ($('meta[name="site-version"]') || {}).content || '',
    bar = $('#newVersion'),
    note = $('#siteVersion');
  let last = -Infinity;
  if (note && mine) note.textContent = `Site version ${mine}.`;
  const page = () => location.href.split('#')[0];
  async function check() {
    if (!mine || document.hidden || performance.now() - last < everyMs) return;
    last = performance.now();
    try {
      const u = new URL(page());
      u.searchParams.set('fresh', Date.now());
      const r = await fetch(u, { cache: 'no-store' });
      if (!r.ok) return;
      const live = versionIn(await r.text());
      bar.hidden = !live || live === mine;
    } catch (e) {
      /* offline: ask again later */
    }
  }
  bar.addEventListener('click', async () => {
    bar.disabled = true;
    bar.textContent = 'Reloading…';
    try {
      await fetch(page(), { cache: 'reload' });
    } catch (e) {
      /* reload anyway */
    } // replaces the browser's stored copy of the page
    location.reload();
  });
  document.addEventListener('visibilitychange', check);
  setInterval(check, everyMs);
  check();
  return {
    check: () => {
      last = -Infinity;
      return check();
    },
    version: mine,
  };
}
