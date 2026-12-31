"""Real landmarks, modelled in Blender, in the photo view: on the outlines the map shows, by day and by night. The outlines are made up
(tests/landmark_shapes.mjs); the real map is not reached from here."""

from harness import BASE, check, idle, new_net, node_checks, open_page, shot

PAGE = f'{BASE}/index.html?debug&sun=off&life=off&look=photo'
STREETS = "__w.photo.city.C.state === 'ready' && __w.photo.city.C.grow === 1"
STANDS = """(id) => [...__w.photo.city.C.tiles.values()].some((t) => t.group.children.some((o) => o.name === 'landmark:' + id))"""
# where each one is seen from: zoom, pitch, bearing
VIEWS = {
    'eiffel': ([2.2945, 48.8590], 15.7, 72, 20),
    'petronas': ([101.7117, 3.1586], 15.4, 74, 330),
    'khalifa': ([55.2744, 25.1990], 14.9, 74, 30),
    'opera': ([151.2153, -33.8566], 16.4, 66, 215),
    'shard': ([-0.0865, 51.5052], 15.6, 74, 40),
    'empire': ([-73.9857, 40.7492], 15.4, 74, 60),
}


def run(browser):
    node_checks('landmarks')
    net = new_net()
    ctx, page, errs, net = open_page(browser, 1100, 800, url=PAGE, net=net)
    ev = page.evaluate

    def go(k):
        c, z, p, b = VIEWS[k]
        ev(f'__w.map.jumpTo({{ center: {c}, zoom: {z}, pitch: {p}, bearing: {b} }})')
        page.wait_for_function(STREETS, timeout=240000)
        page.wait_for_function(STANDS, arg=k, timeout=120000)
        n = ev('__w.photo.city.C.frames')
        ev('__w.map.triggerRepaint()')
        page.wait_for_function(f'__w.photo.city.C.frames > {n}', timeout=60000)
        idle(page)

    off = []
    for i, k in enumerate(VIEWS):
        go(k)
        got = ev(
            """(id) => { const C = __w.photo.city.C, r = []; for (const t of C.tiles.values()) for (const m of t.marks) if (m.id === id) r.push(m.by);
            let n = 0; for (const t of C.tiles.values()) for (const o of t.group.children) if (o.name === 'landmark:' + id) n++; return { by: r, parts: n, calls: C.info.calls }; }""",
            k,
        )
        if got['by'] != (['list'] if k == 'eiffel' else ['map']) or not got['parts'] or got['calls'] > 200:
            off.append((k, got))
        shot(page, f'{95 + i}_landmark_{k}')
    check('landmarks: six stand on the map\'s outlines in the photo view, once each', not off, off)

    go('eiffel')
    day = shot(page)
    # the tower is lattice: the sky shows through it, and nothing solid stands in its place
    ev("document.querySelector('[data-theme-pref=dark]').click()")
    page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('photo-city')", timeout=60000)
    n = ev('__w.photo.city.C.frames')
    page.wait_for_function(f'__w.photo.city.C.frames > {n} + 2', timeout=60000)
    idle(page)
    night = shot(page, '101_landmark_eiffel_night')
    gold = lambda im: sum(r > 120 and r > b * 1.6 for r, _, b in im.crop((300, 40, 800, 700)).getdata())
    check(
        'landmarks: the Eiffel Tower is lit gold at night',
        gold(night) > 4 * gold(day),
        (gold(day), gold(night)),
    )
    check('landmarks: no page errors', not errs, errs[:4])
    ctx.close()

    # a model that cannot be fetched: the plain building of the map stands there, and the page says so once
    ctx, page, errs, net = open_page(
        browser,
        900,
        700,
        url=PAGE,
        setup=lambda p: p.route('**/landmarks/shard.glb*', lambda r: r.fulfill(status=503, body='busy')),
    )
    ev = page.evaluate
    c, z, p, b = VIEWS['shard']
    ev(f'__w.map.jumpTo({{ center: {c}, zoom: {z}, pitch: {p}, bearing: {b} }})')
    page.wait_for_function(
        "__w.photo.city.C.grow === 1 && [...__w.photo.city.C.tiles.values()].some((t) => t.stats.tallest > 300)",
        timeout=240000,
    )
    check(
        'landmarks: without its model, the plain building is back',
        not ev(STANDS, 'shard') and not errs,
        errs[:4],
    )
    ctx.close()
