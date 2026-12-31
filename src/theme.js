/* Dark / light mode. The choice is Auto (follow the system), Light or Dark, and it is remembered.
   This module owns the page's colours (<html data-theme>, theme-color) and the segmented control;
   it tells the map when the resolved theme changes so the map can swap its style. */
import { THEMES } from './config.js';

const PREFS = ['auto', 'light', 'dark'];

export function createTheme({ store, control, onChange, onPick = () => {} }) {
  const mq = window.matchMedia
    ? matchMedia('(prefers-color-scheme: dark)')
    : { matches: false, addEventListener() {} };
  let pref = PREFS.includes(store.get().theme) ? store.get().theme : 'auto';
  let resolved = null;
  const buttons = [...control.querySelectorAll('[data-theme-pref]')];

  const resolve = () => (pref === 'auto' ? (mq.matches ? 'dark' : 'light') : pref);

  function apply(notify) {
    const next = resolve();
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    for (const m of document.querySelectorAll('meta[name="theme-color"]'))
      m.setAttribute('content', THEMES[next].themeColor);
    for (const b of buttons) {
      const on = b.dataset.themePref === pref;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1; // roving tabindex: one tab stop for the group
    }
    control.title = `Appearance: ${pref === 'auto' ? `Auto (${next})` : next[0].toUpperCase() + next.slice(1)}`;
    const changed = next !== resolved;
    resolved = next;
    if (changed && notify) onChange(next);
  }

  function set(p) {
    if (!PREFS.includes(p)) return;
    pref = p;
    store.set({ theme: p });
    onPick(p); // someone chose, as opposed to the system changing
    apply(true);
  }

  for (const b of buttons) b.addEventListener('click', () => set(b.dataset.themePref));
  control.addEventListener('keydown', (e) => {
    // radio-group arrow keys
    const i = PREFS.indexOf(pref),
      d =
        e.key === 'ArrowRight' || e.key === 'ArrowDown'
          ? 1
          : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
            ? -1
            : 0;
    if (!d) return;
    e.preventDefault();
    set(PREFS[(i + d + PREFS.length) % PREFS.length]);
    buttons.find((b) => b.dataset.themePref === pref).focus();
  });
  const onSystem = () => {
    if (pref === 'auto') apply(true);
  };
  if (mq.addEventListener) mq.addEventListener('change', onSystem);
  else if (mq.addListener) mq.addListener(onSystem);

  apply(false);
  return {
    get resolved() {
      return resolved;
    },
    get pref() {
      return pref;
    },
    set,
  };
}
