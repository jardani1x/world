"""The photo view: satellite globe, terrain and Blender-made streets."""

import os
import tempfile

import numpy as np
from harness import BASE, ROOT, check, idle, mean_lum, new_net, node_checks, open_page, shot
from PIL import Image


def run(browser):
    node_checks('models')
    node_checks('citygen')
    # a surface repeats across a street: its left edge must follow its right one, and its top its bottom, like any two rows inside it
    # (4 of 255 levels is what compression alone does; paving and tiles have a joint right on the edge)
    worst = []
    for n in (*range(12, 24),):
        for px in (1024, 512):
            for k in 'ab' if n != 22 else 'b':  # water has waves, but no picture
                im = np.asarray(
                    Image.open(f'{ROOT}/assets/photo/kit/{px}/{k}_{n:02d}.webp').convert('RGB'), np.float32
                )
                for ax in (0, 1):
                    step = np.abs(im - np.roll(im, 1, ax)).mean((1 - ax, 2))
                    worst.append(
                        (
                            round(float(step[0] / max(4, step[1:].max())), 2),
                            f'{k}_{n} {px} {ax}',
                        )
                    )
    worst.sort(reverse=True)
    check('photo: roofs and grounds repeat without a seam', worst[0][0] < 1.8, worst[:4])
    with tempfile.TemporaryDirectory() as raw:  # the stand-in satellite pictures, as plain bytes for Node
        for x, y in ((8425, 5406), (8426, 5406)):
            open(os.path.join(raw, f'{x}_{y}.raw'), 'wb').write(
                Image.open(os.path.join(ROOT, 'tests', 'real-tiles', '14', str(x), f'{y}.jpg'))
                .convert('RGB')
                .tobytes()
            )
        node_checks('ground', raw)
    PH = f'{BASE}/index.html?debug&sun=off&life=off'
    STREET = '16.30/52.06938/5.12402/-28.0/62'
    streets = "__w.photo.city.C.state==='ready' && !__w.photo.city.busy && __w.photo.city.C.grow===1 && __w.photo.city.C.frames>2"
    box = lambda im, b: [
        sum(px[i] for px in im.crop(b).getdata()) / ((b[2] - b[0]) * (b[3] - b[1])) for i in range(3)
    ]
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(browser, 1280, 800, url=PH, net=net)
    ev = page.evaluate
    page.wait_for_function("__w.photo.globe.E.state==='ready' && __w.photo.globe.E.frames>2", timeout=90000)
    idle(page)
    st = ev(
        "(() => { const s = __w.map.getStyle(); return { look: __w.look(), globe: !!__w.map.getLayer('photo-globe'), ids: s.layers.map((l) => l.id), src: Object.keys(s.sources), pressed: document.getElementById('btnLook').getAttribute('aria-pressed'), city: __w.photo.city.C.state }; })()"
    )
    check(
        'photo: a first visit opens in the photo view: satellite globe under white labels, 3D terrain, streets not loaded yet',
        st['look'] == 'photo'
        and st['pressed'] == 'true'
        and st['globe']
        and 'road_label' in st['ids']
        and {'marble', 'satellite', 'terrain'} <= set(st['src'])
        and st['city'] == 'idle'
        and net['photo']['marble'] > 0,
        st,
    )
    g = shot(page, '20_photo_globe_day')
    c = g.crop((440, 230, 840, 620))
    px = list(c.resize((80, 78)).getdata())
    blue = sum(b > r + 18 for r, _, b in px)
    bright = sum(min(q) > 150 for q in px)
    land = sum(r > b + 12 for r, _, b in px)
    check(
        'photo: the globe shows sea, land and clouds, in black space',
        blue > 900 and bright > 300 and land > 400 and mean_lum(g, (5, 90, 120, 700)) < 12,
        (blue, bright, land, mean_lum(g, (5, 90, 120, 700))),
    )
    page.keyboard.press('p')
    page.wait_for_function('__w.styleReady()', timeout=30000)
    idle(page)
    m = ev(
        "({ look: __w.look(), g: !!__w.map.getLayer('photo-globe'), w: !!__w.map.getLayer('w-3d'), t: !!__w.map.terrain, saved: JSON.parse(localStorage.getItem('world3d') || localStorage.getItem(Object.keys(localStorage)[0])).look })"
    )
    check(
        'photo: P (or the Photo button) switches to the drawn map and is remembered',
        m['look'] == 'map' and not m['g'] and m['w'] and not m['t'] and m['saved'] == 'map',
        m,
    )
    page.click('#btnLook')
    page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('photo-globe')", timeout=30000)
    ev("__w.map.jumpTo({ center: [5.12402, 52.06938], zoom: 16.3, pitch: 62, bearing: -28 })")
    page.wait_for_function(
        "document.getElementById('zoomHint').textContent.startsWith('Building the streets') && !document.getElementById('zoomHint').classList.contains('off')",
        timeout=30000,
    )
    check('photo: arriving in a city says "Building the streets…" while textures load', True)
    page.wait_for_function(streets, timeout=200000)
    idle(page)
    s1 = ev(
        "(() => { const C = __w.photo.city.C, m = __w.map; return { b: C.buildings, tri: C.info.triangles, calls: C.info.calls, ex: m.terrain.exaggeration, layer: !!m.getLayer('photo-city'), hint: document.getElementById('zoomHint').className, tiles: C.tiles.size, stand: m.getLayoutProperty('w-3d', 'visibility') }; })()"
    )
    check(
        'photo: a real town (Utrecht) rises from map data: over 2,000 textured buildings, terrain eased flat, hint gone',
        s1['b'] > 2000
        and s1['tri'] > 150000
        and s1['calls'] < 160
        and s1['ex'] == 0
        and s1['layer']
        and s1['hint'] == 'off'
        and s1['stand'] == 'none',
        s1,
    )
    d = shot(page, '21_photo_streets_day')
    ev("document.querySelector('[data-theme-pref=dark]').click()")
    page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('photo-city')", timeout=30000)
    f0 = ev('__w.photo.city.C.frames')
    page.wait_for_function(f'__w.photo.city.C.frames > {f0} + 2', timeout=60000)
    idle(page)
    n = shot(page, '22_photo_streets_night')
    lit = sum(r > 150 and r > b + 25 for r, _, b in n.crop((0, 60, 1240, 760)).getdata())
    L = (mean_lum(d, (100, 120, 1100, 740)), mean_lum(n, (100, 120, 1100, 740)))
    [
        (
            ev(f"document.querySelector('[data-theme-pref={t}]').click()"),
            page.wait_for_timeout(60 + 90 * i),
        )
        for i, t in enumerate(('light', 'dark', 'light', 'dark'))
    ]
    page.wait_for_function(
        "__w.styleReady() && !!__w.map.getLayer('photo-city')", timeout=30000
    )  # quick switching must not trip the terrain
    check(
        'photo: dark mode is night: far darker, with warm lit windows and street lights',
        L[1] < L[0] * 0.55 and lit > 1500,
        (L, lit),
    )
    ev("document.querySelector('[data-theme-pref=light]').click()")
    page.wait_for_function('__w.styleReady()', timeout=30000)
    idle(page)
    net['requests'] = 0
    page.mouse.click(400, 600)
    page.wait_for_function("!document.getElementById('news').hidden", timeout=10000)
    check('photo: tapping a street still opens the news', True)
    page.keyboard.press('Escape')
    ev("__w.map.jumpTo({ center: [8.0, 45.75], zoom: 10.5, pitch: 70, bearing: 10 })")
    idle(page)
    page.wait_for_function('__w.photo.city.C.grow === 0 && __w.map.terrain.exaggeration === 1', timeout=30000)
    h = ev('__w.map.queryTerrainElevation([8, 46])')
    idle(page)
    a = shot(page, '23_photo_mountains')
    check(
        'photo: away from town the ground is 3D terrain again, with sky above it',
        h > 900
        and ev("document.getElementById('photoSky').style.opacity") == '1'
        and box(a, (300, 62, 500, 80))[2] > 120,
        (h, box(a, (300, 62, 500, 80))),
    )
    ev('__w.map.jumpTo({ center: [103.8, 12], zoom: 3, pitch: 0, bearing: 0 })')
    idle(page)
    page.wait_for_timeout(400)
    check('photo: zooming out frees the city tiles', ev('__w.photo.city.C.tiles.size') == 0)
    check('photo: no console errors through all of that', not errs, [e[-300:] for e in errs[:3]])
    ctx.close()

    # impatient tapping: 30 random switches of theme and look, with the terrain on
    net = new_net()
    ctx, page, errs, net = open_page(
        browser, 900, 600, url=f'{PH}#view=13.00/46.00000/8.00000/0.0/60', net=net
    )
    ev = page.evaluate
    idle(page)
    import random

    r = random.Random(5)
    T = lambda t: f"document.querySelector('[data-theme-pref={t}]').click();"
    for _ in range(30):
        ev(
            r.choice(
                [
                    T('light'),
                    T('dark'),
                    "document.getElementById('btnLook').click()",
                    T('dark') + T('light'),
                ]
            )
        )
        page.wait_for_timeout(r.choice([0, 20, 60, 150, 400]))
    page.wait_for_function('__w.styleReady()', timeout=30000)
    idle(page)
    q = ev(
        "({ look: __w.look(), theme: document.documentElement.dataset.theme, url: __w.styleUrl(), globe: !!__w.map.getLayer('photo-globe'), terrain: !!__w.map.terrain })"
    )
    check(
        'photo: 30 quick taps on the theme and Photo buttons end in the right state, with no errors',
        q['url'].endswith('dark' if q['theme'] == 'dark' else 'liberty')
        and q['globe'] == q['terrain'] == (q['look'] == 'photo')
        and not errs,
        (q, [e[-160:] for e in errs[:2]]),
    )
    ctx.close()

    # the Starship pin stands on the terrain
    lctx = browser.new_context(
        viewport={'width': 1000, 'height': 700},
        geolocation={'latitude': 46.0, 'longitude': 8.0, 'accuracy': 10},
        permissions=['geolocation'],
    )
    net = new_net()
    ctx, page, errs, net = open_page(
        browser, ctx=lctx, url=f'{PH}#view=12.50/46.00000/8.00000/0.0/60', net=net
    )
    ev = page.evaluate
    idle(page)
    page.click('.w-locate')
    page.wait_for_function("__w.loc.craft.state === 'ready'", timeout=60000)
    page.wait_for_timeout(3000)
    idle(page)
    z = ev("({ e: __w.map.queryTerrainElevation([8, 46]), layer: !!__w.map.getLayer('me-craft3d') })")
    shot(page, '24_photo_pin_on_terrain')
    check(
        'photo: live location and the Starship work on 3D terrain, with no errors',
        z['layer'] and z['e'] > 900 and not errs,
        (z, errs[:2]),
    )
    ctx.close()

    # sharp ground: the satellite's 10 m dots become forest, lawn and earth with real borders
    G_ = '15.60/52.07262/5.14819/20.0/45'
    edge = lambda im: (lambda a: float(np.abs(a[1:, 1:] * 2 - a[1:, :-1] - a[:-1, 1:]).mean()))(
        np.asarray(im.convert('L'), dtype=np.float32)
    )
    for ok in (True, False):
        net = new_net()
        net['real'] = True
        ctx = browser.new_context(viewport={'width': 900, 'height': 700})
        if not ok:
            net['photo_fail'] = {'satellite'}
        ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{PH}#view={G_}', net=net)
        ev = page.evaluate
        page.wait_for_function(streets, timeout=200000)
        idle(page)
        if ok:
            q = ev(
                "(() => { const c = __w.photo.city, C = c.C, e = C.view.eye, d = Math.hypot(e[0] - C.view.cx, e[1], e[2] - C.view.cz), k = c.U().uHazeK.value; return { tiles: C.tiles.size, land: [...C.tiles.values()].filter((t) => t.land).length, haze: 1 - Math.exp(-d * d * k * k), d: Math.round(d) }; })()"
            )
            shot(page, '26_photo_sharp_ground')
            check(
                'ground: every tile draws the sorted ground',
                q['tiles'] >= 2 and q['land'] == q['tiles'],
                q,
            )
            check(
                'ground: haze stays under 6 % at the middle of the view, so parks are not greyed out',
                q['haze'] < 0.06,
                q,
            )
            al = ev(
                "new Promise((ok) => { const m = __w.map, gl = m.getCanvas().getContext('webgl2'); m.once('render', () => { const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) n++; ok(n); }); m.triggerRepaint(); })"
            )
            check('ground: tree edges leave no see-through dots (they showed as pale outlines)', al == 0, al)
            # the bare ground alone, then the plain satellite picture under it, as it was before
            bare = "(b) => { for (const t of __w.photo.city.C.tiles.values()) t.group.children.forEach((m, i) => { m.visible = !i && b; }); __w.map.triggerRepaint(); }"
            page.evaluate(bare, True)
            page.wait_for_timeout(1500)
            fine = shot(page, '27_photo_bare_ground')
            page.evaluate(bare, False)
            page.wait_for_timeout(1500)
            plain = shot(page, '28_photo_plain_satellite')
            f = (300, 330, 860, 620)
            e1, e0 = edge(fine.crop(f)), edge(plain.crop(f))
            check(
                'ground: open land has at least twice the fine detail of the plain satellite picture',
                e1 > e0 * 2,
                (round(e1, 2), round(e0, 2)),
            )
            check(
                'ground: and keeps the colours of the satellite',
                max(
                    abs(p - q)
                    for p, q in zip(box(fine, (170, 200, 330, 280)), box(plain, (170, 200, 330, 280)))
                )
                < 14,
                (box(fine, (170, 200, 330, 280)), box(plain, (170, 200, 330, 280))),
            )  # a lawn with no building or tree shadows on it
        check(
            f'ground: no console errors {"with" if ok else "without"} the satellite picture',
            not [e for e in errs if ok or 'satellite' not in e.lower() and '503' not in e],
            errs[:2],
        )
        if not ok:
            check(
                'ground: if the satellite picture fails, the streets still rise on the simple ground',
                ev("[...__w.photo.city.C.tiles.values()].every((t) => !t.land)")
                and ev('__w.photo.city.C.buildings') > 200,
                ev("[...__w.photo.city.C.tiles.values()].map((t) => !!t.land)"),
            )
        ctx.close()

    # failures: each part gives way on its own
    net = new_net()
    net['real'] = True
    ctx = browser.new_context(viewport={'width': 1000, 'height': 700})
    ctx.route('**/assets/photo/kit/**', lambda r: r.fulfill(status=404, body='gone'))
    ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{PH}#view={STREET}', net=net)
    ev = page.evaluate
    page.wait_for_function(
        "__w.photo.city.C.state === 'failed' && __w.map.getLayoutProperty('w-3d', 'visibility') === 'visible'",
        timeout=60000,
    )
    page.keyboard.press('g')
    idle(page)
    check(
        'photo: if the textures cannot load, plain 3D buildings stand in on the satellite picture',
        ev("__w.map.queryRenderedFeatures({ layers: ['w-3d'] }).length") > 50,
    )
    ctx.close()
    net = new_net()
    net['photo_fail'] = {'satellite', 'marble', 'terrain'}
    ctx, page, errs, net = open_page(
        browser, 1000, 700, url=f'{PH}#view=6.50/20.00000/80.00000/0.0/0', net=net
    )
    ev = page.evaluate
    page.wait_for_function(
        "/Satellite pictures are not loading/.test(document.getElementById('status').textContent)",
        timeout=60000,
    )
    page.click('#btnLook')
    page.wait_for_function('__w.styleReady()', timeout=30000)
    check(
        'photo: if satellite pictures fail, a note points to the drawn map, and switching clears it',
        ev("document.getElementById('status').hidden") and ev('__w.look()') == 'map',
    )
    ctx.close()

    # phone
    pctx = browser.new_context(
        viewport={'width': 390, 'height': 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        color_scheme='light',
    )
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(
        browser, ctx=pctx, url=f'{PH}#view=16.60/52.07113/5.12227/30.0/60', net=net
    )
    ev = page.evaluate
    got = []
    page.on('request', lambda r: got.append(r.url))
    page.wait_for_function(streets, timeout=200000)
    idle(page)
    ph = ev(
        "(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left, b.right, b.height]; }; return { phone: __w.photo.phone, tiles: __w.photo.city.C.tiles.size, tri: __w.photo.city.C.info.triangles, search: r('.search'), seg: r('#themeSwitch'), look: r('#btnLook'), over: document.getElementById('topbar').scrollWidth > innerWidth }; })()"
    )
    shot(page, '25_photo_phone_streets')
    check(
        'photo: a phone gets the light version (small textures, at most 5 tiles) and the top bar still fits',
        ph['phone']
        and ph['tiles'] <= 5
        and not ph['over']
        and ph['seg'][1] <= 390
        and ph['search'][1] - ph['search'][0] > 80
        and not any('/kit/1024/' in u for u in got)
        and not errs,
        (ph, errs[:2]),
    )
    ctx.close()
