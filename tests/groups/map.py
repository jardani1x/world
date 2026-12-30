"""The drawn map: the start view, search, places, links and keys."""

from harness import (
    BASE,
    URL,
    check,
    diff_frac,
    idle,
    km,
    mean_lum,
    new_net,
    open_page,
    shot,
    wire,
)


def run(browser):
    ctx, page, errs, net = open_page(browser, 1440, 900)
    ev = page.evaluate
    ok = idle(page)
    st = ev("""(() => { const m = __w.map, s = m.getStyle(); return { ids: s.layers.map((l) => l.id), proj: s.projection, sky: m.getSky(), light: m.getLight(),
          view: { c: m.getCenter().toArray(), z: m.getZoom(), p: m.getPitch() }, fit: __w.fitZoom(), hash: location.hash, theme: document.documentElement.dataset.theme,
          url: __w.styleUrl(), globe: !!m.transform.isGlobeRendering }; })()""")
    ids = st['ids']
    check(
        'map: loads offline, style + tiles ready, no console errors',
        ok and not errs and net['tiles'] > 0 and not net['blocked'],
        {'errors': errs[:4], 'tiles': net['tiles'], 'blocked': net['blocked'][:3]},
    )
    check(
        'map: first visit opens on the whole globe (globe projection, fitted zoom, near Singapore\'s longitude)',
        st['proj'] == {'type': 'globe'}
        and st['globe']
        and abs(st['view']['z'] - st['fit']) < 0.01
        and abs(st['view']['c'][0] - 103.8) < 0.01
        and st['view']['p'] == 0,
        st['view'],
    )
    check(
        'map: light theme by default (system light) uses OpenFreeMap liberty',
        st['theme'] == 'light' and st['url'].endswith('/styles/liberty') and net['styles'] == ['liberty'],
        (st['theme'], st['url']),
    )
    check(
        'map: style\'s own 3D layer replaced by w-3d, under the labels, over the 2D map',
        'building-3d' not in ids
        and 'w-3d' in ids
        and ids.index('w-3d') < ids.index('road_label')
        and ids.index('w-3d') > ids.index('building'),
        ids,
    )
    check(
        'map: accuracy circle layers sit under the 3D buildings',
        ids.index('me-acc-fill') < ids.index('w-3d') and ids.index('me-acc-line') < ids.index('w-3d'),
        ids,
    )
    check(
        'map: atmosphere on the globe fades out when close in',
        isinstance(st['sky'].get('atmosphere-blend'), list) and st['sky'].get('sky-color'),
        st['sky'],
    )
    check('map: view written to the address bar', st['hash'].startswith('#view='), st['hash'])
    g0 = shot(page, '01_globe_light')
    # the globe is drawn in the middle (not blank): centre differs from the corner space background
    cx, cy = 720, 56 + (900 - 56) // 2
    check(
        'map: globe rendered (centre differs from the space background)',
        abs(mean_lum(g0, (cx - 40, cy - 40, cx + 40, cy + 40)) - mean_lum(g0, (5, 70, 85, 150))) > 4,
        (
            round(mean_lum(g0, (cx - 40, cy - 40, cx + 40, cy + 40)), 1),
            round(mean_lum(g0, (5, 70, 85, 150)), 1),
        ),
    )

    # 3D buildings at the fixture's tower block
    ev("__w.map.jumpTo({ center: [103.8607, 1.2834], zoom: 16, pitch: 60, bearing: -20 })")
    idle(page)
    page.wait_for_timeout(300)
    b1 = shot(page, '02_buildings_light')
    globe_close = ev("!!__w.map.transform.isGlobeRendering")
    # MapLibre 5.24.1 does not return 3D features from queryRenderedFeatures under the globe projection, so query on the flat map
    ev("__w.map.setProjection({ type: 'mercator' })")
    idle(page)
    page.wait_for_timeout(200)
    q = ev(
        "(() => { const f = __w.map.queryRenderedFeatures({ layers: ['w-3d'] }); return { n: f.length, hidden: f.filter((x) => x.properties.hide_3d).length, tall: Math.max(0, ...f.map((x) => x.properties.render_height || 0)) }; })()"
    )
    ev("__w.map.setProjection({ type: 'globe' })")
    idle(page)
    page.wait_for_timeout(200)
    check(
        'map: OSM buildings extruded in view at z16; hide_3d parts skipped; the globe renders flat this close in',
        q['n'] > 50 and q['hidden'] == 0 and q['tall'] > 100 and not globe_close,
        {**q, 'globe rendering': globe_close},
    )
    ev("__w.map.setLayoutProperty('w-3d', 'visibility', 'none')")
    idle(page)
    page.wait_for_timeout(200)
    b0 = shot(page)
    ev("__w.map.setLayoutProperty('w-3d', 'visibility', 'visible')")
    idle(page)
    check(
        'map: 3D buildings visibly change the picture',
        diff_frac(b0, b1) > 0.05,
        f'{diff_frac(b0, b1):.1%}',
    )
    check('map: zoom hint hidden at building zoom', 'off' in page.get_attribute('#zoomHint', 'class'))
    ev("__w.map.jumpTo({ zoom: 11 })")
    page.wait_for_timeout(400)
    check('map: zoom hint shown between z9 and z13', 'off' not in page.get_attribute('#zoomHint', 'class'))
    ev("__w.map.jumpTo({ zoom: 3 })")
    page.wait_for_timeout(400)
    check('map: no zoom hint on the globe overview', 'off' in page.get_attribute('#zoomHint', 'class'))

    # globe / flat switch, remembered
    page.click('#btnProj')
    idle(page)
    pr = ev(
        "({ p: __w.map.getProjection(), pressed: document.getElementById('btnProj').getAttribute('aria-pressed'), label: document.getElementById('btnProj').textContent.trim(), saved: JSON.parse(localStorage.getItem('world-3d')).projection, globe: !!__w.map.transform.isGlobeRendering })"
    )
    check(
        'map: Globe button switches to the flat map and is remembered',
        pr['p'] == {'type': 'mercator'}
        and pr['pressed'] == 'false'
        and pr['label'] == 'Globe'
        and pr['saved'] == 'mercator'
        and not pr['globe'],
        pr,
    )
    shot(page, '03_flat_light')
    page.keyboard.press('g')
    idle(page)
    check(
        'map: G key switches back to the globe',
        ev("__w.map.getProjection().type") == 'globe'
        and ev("document.getElementById('btnProj').getAttribute('aria-pressed')") == 'true',
    )

    # places + search
    page.click('#btnPlaces')
    page.wait_for_selector('#places:not([hidden])')
    n_places = ev("document.querySelectorAll('#placeList button').length")
    page.click('#placeList button[data-id="starbase"]')
    idle(page)
    v = ev("({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), p: __w.map.getPitch() })")
    check(
        'places: list has every place; picking Starbase flies there in 3D',
        n_places == len(ev('__w.PLACES'))
        and km(v['c'], [-97.1567, 25.9970]) < 0.05
        and abs(v['z'] - 15.6) < 0.05
        and v['p'] > 50,
        {**v, 'n': n_places},
    )
    shot(page, '04_starbase_light')
    page.click('#placesClose')
    page.fill('#search', 'eiff')
    page.wait_for_timeout(150)
    r1 = ev("[...document.querySelectorAll('#results button')].map((b) => b.dataset.id)")
    check(
        'search: typing filters the built-in places (no network yet)',
        r1[:1] == ['paris'] and not net['geo'],
        r1,
    )
    page.fill('#search', 'spacex')
    page.wait_for_timeout(150)
    r2 = ev("[...document.querySelectorAll('#results button')].map((b) => b.dataset.id)")
    check(
        'search: aliases match ("spacex" → Starbase and LC-39A, then the OSM row)',
        set(r2[:2]) == {'starbase', 'lc39a'} and r2[-1] == 'osm',
        r2,
    )
    page.fill('#search', 'starbase texas')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('ArrowDown')
    sel = ev("document.querySelector('#results [aria-selected=true]')?.dataset.id")
    page.keyboard.press('Enter')
    page.wait_for_function(
        "document.querySelectorAll('#results button[data-id^=osm-]').length > 0", timeout=10000
    )
    url0 = net['geo'][-1][1] if net['geo'] else ''
    check(
        'search: Enter on "Search OpenStreetMap" asks Nominatim worldwide (no country limit)',
        sel == 'osm'
        and 'q=starbase%20texas' in url0
        and 'countrycodes' not in url0
        and 'viewbox' not in url0,
        url0,
    )
    page.keyboard.press('Enter')
    idle(page)
    v = ev("({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom() })")
    check(
        'search: picking a Nominatim result frames its bounding box',
        km(v['c'], [-97.1565, 25.9970]) < 0.3 and 14 < v['z'] < 17.6,
        v,
    )
    t0 = len(net['geo'])
    page.fill('#search', 'starbase texas')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    page.wait_for_timeout(600)
    check(
        'search: repeated query answered from cache (no second request)',
        len(net['geo']) == t0,
        len(net['geo']),
    )
    page.keyboard.press('Escape')
    page.fill('#search', 'mars base')
    net['geo_fail'] = True
    page.click('#res-osm')
    page.wait_for_function(
        "document.getElementById('results').textContent.includes('unavailable')", timeout=10000
    )
    check(
        'search: Nominatim failure is reported, built-in places still work',
        'unavailable' in ev("document.getElementById('results').textContent"),
    )
    net['geo_fail'] = False
    page.keyboard.press('Escape')

    # view link round trip
    page.goto(f'{BASE}/index.html?debug&look=map#view=15.50/48.85840/2.29450/30.0/55')
    page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
    idle(page)
    v = ev(
        "({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), b: __w.map.getBearing(), p: __w.map.getPitch() })"
    )
    check(
        'view link: #view=zoom/lat/lon/bearing/pitch opens that view',
        km(v['c'], [2.2945, 48.8584]) < 0.01
        and abs(v['z'] - 15.5) < 0.01
        and abs(v['b'] - 30) < 0.1
        and abs(v['p'] - 55) < 0.5,
        v,
    )
    page.goto(URL)
    page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
    idle(page)
    v = ev("({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom() })")
    check(
        'view link: the last view is remembered on the next visit',
        km(v['c'], [2.2945, 48.8584]) < 0.05 and abs(v['z'] - 15.5) < 0.05,
        v,
    )
    page.goto(f'{BASE}/index.html?debug&look=map#view=99/999/999/0/0')
    page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
    check(
        'view link: a broken link is ignored',
        km(ev("__w.map.getCenter().toArray()"), [2.2945, 48.8584]) < 0.05,
    )
    check('map: no console errors across the run', not errs, errs[:5])
    ctx.close()

    # style can't load
    ctx, page, errs, net = None, None, None, new_net()
    net['style_fail'] = True
    ctx = browser.new_context(viewport={'width': 1024, 'height': 700})
    page = ctx.new_page()
    wire(page, net)
    page.goto(URL)
    page.wait_for_function("!document.getElementById('status').hidden", timeout=20000)
    check(
        'map: a style that cannot load is reported in plain words',
        'Could not load the map style' in page.text_content('#status'),
        page.text_content('#status'),
    )
    ctx.close()
