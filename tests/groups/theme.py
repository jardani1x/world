"""Dark, light and automatic mode."""

from harness import check, idle, km, mean_lum, open_page, shot


def run(browser):
    ctx, page, errs, net = open_page(browser, 1440, 900, scheme='dark')
    ev = page.evaluate
    idle(page)
    st = ev(
        "({ theme: document.documentElement.dataset.theme, url: __w.styleUrl(), pref: __w.theme.pref, checked: document.querySelector('#themeSwitch [aria-checked=true]').dataset.themePref, bg: getComputedStyle(document.getElementById('topbar')).backgroundColor, sky: __w.map.getSky()['sky-color'] })"
    )
    check(
        'theme: Auto follows a dark system setting (dark page, OpenFreeMap dark style)',
        st['theme'] == 'dark'
        and st['url'].endswith('/styles/dark')
        and st['pref'] == 'auto'
        and st['checked'] == 'auto'
        and net['styles'] == ['dark'],
        st,
    )
    ids = ev("__w.map.getStyle().layers.map((l) => l.id)")
    check(
        'theme: dark style (no 3D layer of its own) gets w-3d under its first label layer',
        'w-3d' in ids
        and ids.index('w-3d') == ids.index('water_name') - 1
        and ids.index('w-3d') > ids.index('building'),
        ids,
    )
    gd = shot(page, '05_globe_dark')
    page.fill('#search', 'to')
    page.wait_for_timeout(200)
    shot(page, '05b_search_dark')
    page.keyboard.press('Escape')
    ev("__w.map.jumpTo({ center: [103.8607, 1.2834], zoom: 16, pitch: 60, bearing: -20 })")
    idle(page)
    page.wait_for_timeout(300)
    bd = shot(page, '06_buildings_dark')
    cam0 = ev(
        "({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), b: __w.map.getBearing(), p: __w.map.getPitch() })"
    )
    col_dark = ev("JSON.stringify(__w.map.getPaintProperty('w-3d', 'fill-extrusion-color'))")
    # switch to Light with the segmented control
    page.click('#themeSwitch [data-theme-pref=light]')
    page.wait_for_function("__w.styleReady() && __w.styleUrl().endsWith('/styles/liberty')", timeout=30000)
    idle(page)
    page.wait_for_timeout(300)
    bl = shot(page, '07_buildings_light_after_switch')
    st = ev(
        "({ theme: document.documentElement.dataset.theme, cam: { c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), b: __w.map.getBearing(), p: __w.map.getPitch() }, col: JSON.stringify(__w.map.getPaintProperty('w-3d', 'fill-extrusion-color')), saved: JSON.parse(localStorage.getItem('world-3d')).theme, proj: __w.map.getProjection().type, tc: document.querySelector('meta[name=theme-color]').content })"
    )
    check(
        'theme: Light swaps the map style and page colours, keeps the camera and the globe projection',
        st['theme'] == 'light'
        and st['saved'] == 'light'
        and km(st['cam']['c'], cam0['c']) < 0.001
        and abs(st['cam']['z'] - cam0['z']) < 0.001
        and abs(st['cam']['p'] - cam0['p']) < 0.1
        and st['proj'] == 'globe'
        and st['col'] != col_dark
        and st['tc'] == '#F5F5F7',
        st,
    )
    check(
        'theme: the light map is much brighter than the dark one at the same view',
        mean_lum(bl) > mean_lum(bd) + 60,
        (round(mean_lum(bd)), round(mean_lum(bl))),
    )
    # keyboard on the radio group
    page.focus('#themeSwitch [data-theme-pref=light]')
    page.keyboard.press('ArrowRight')
    page.wait_for_function("__w.styleReady() && __w.styleUrl().endsWith('/styles/dark')", timeout=30000)
    check(
        'theme: arrow keys move through Auto / Light / Dark',
        ev("__w.theme.pref") == 'dark' and ev("document.activeElement.dataset.themePref") == 'dark',
    )
    # explicit choice survives reload and beats the system setting
    page.emulate_media(color_scheme='light')
    page.wait_for_timeout(300)
    check(
        'theme: an explicit Dark ignores the system switching to light',
        ev("document.documentElement.dataset.theme") == 'dark',
    )
    page.reload()
    page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
    check(
        'theme: the choice is remembered (no flash: <html> is dark before the app runs)',
        ev("document.documentElement.dataset.theme") == 'dark'
        and ev("__w.styleUrl()").endswith('/styles/dark'),
    )
    page.click('#themeSwitch [data-theme-pref=auto]')
    page.wait_for_function("__w.styleReady() && __w.styleUrl().endsWith('/styles/liberty')", timeout=30000)
    check(
        'theme: back to Auto follows the (now light) system',
        ev("document.documentElement.dataset.theme") == 'light',
    )
    page.emulate_media(color_scheme='dark')
    page.wait_for_function("__w.styleReady() && __w.styleUrl().endsWith('/styles/dark')", timeout=30000)
    check(
        'theme: in Auto, a live system change to dark switches the map',
        ev("document.documentElement.dataset.theme") == 'dark',
    )
    check('theme: no console errors', not errs, errs[:5])
    ctx.close()
