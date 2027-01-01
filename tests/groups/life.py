"""Street life: traffic, people, animals, birds and planes."""

from harness import BASE, check, idle, mean_lum, new_net, node_checks, open_page, shot


def run(browser):
    node_checks('life')
    LF = f'{BASE}/index.html?debug&sun=off&look=photo'
    CROSS = '18.60/52.07138/5.12204/300.0/58'
    READY = "__w.photo.life.L.state==='ready' && __w.photo.city.C.grow===1 && !__w.photo.city.busy && __w.photo.life.sim.S.cars.length>20 && __w.photo.life.L.frames>6"
    SEEN = "(() => { const L = __w.photo.life, d = L.L.drawn, n = (...k) => k.reduce((a, b) => a + (d[b] || 0), 0); return { state: L.L.state, error: L.L.error, cars: n('sedan', 'hatch', 'suv', 'van', 'truck', 'bus', 'bus2', 'motorbike'), people: n('man', 'woman', 'lady', 'student', 'runner'), birds: n('bird'), planes: n('airliner'), tris: L.L.info && L.L.info.triangles, calls: L.L.info && L.L.info.calls, frames: L.L.frames }; })()"
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(browser, 1280, 800, url=f'{LF}#view={CROSS}', net=net)
    ev = page.evaluate
    page.wait_for_function(READY, timeout=240000)
    ev('__w.photo.life.L.fixed = true')
    s = ev(SEEN)
    check(
        'life: a street in Utrecht has traffic and people on it, on by default',
        s['state'] == 'ready' and s['cars'] > 15 and s['people'] > 15 and s['calls'] < 60,
        s,
    )
    check(
        'life: what is far away is drawn with rougher copies, not with every triangle',
        # in full, a car has about 700 triangles and a person 2,200, and each is drawn twice: itself and its shadow
        s['tris'] < 0.3 * 2 * (700 * s['cars'] + 2200 * s['people']),
        (s['tris'], s['cars'], s['people']),
    )
    check(
        'life: people and trees stand in the light although no rays are traced',
        ev(
            '(() => { const u = __w.photo.city.U(); return [u.uSpot.value.w, u.uRt.value.z, u.uRtOn.value]; })()'
        )
        == [0, 0, 0],
    )
    a = shot(page, '40_life_street_day')
    where = "__w.photo.life.sim.S.cars.map((c) => [c.id, c.T.id, c.e, Math.round(c.d * 10)])"
    p0 = {c[0]: c[1:] for c in ev(where)}
    page.wait_for_timeout(2500)
    p1 = {c[0]: c[1:] for c in ev(where)}
    both = [k for k in p0 if k in p1]
    moved = sum(p0[k] != p1[k] for k in both)
    check('life: they move', moved > len(both) * 0.5 and len(both) > 10, (moved, len(both)))
    page.keyboard.press('m')
    page.wait_for_timeout(300)
    f0 = ev('__w.photo.life.L.frames')
    idle(page)
    o = ev(
        "({ layer: !!__w.map.getLayer('photo-life'), pressed: document.querySelector('.w-life').getAttribute('aria-pressed'), saved: JSON.parse(localStorage.getItem('world-3d')).life, frames: __w.photo.life.L.frames })"
    )
    check(
        'life: M or the button clears the streets, stops the constant redrawing, and is remembered',
        not o['layer'] and o['pressed'] == 'false' and o['saved'] is False and o['frames'] == f0,
        o,
    )
    page.click('.w-life')
    page.wait_for_function(
        '__w.photo.life.L.frames > %d && __w.photo.life.sim.S.cars.length > 15' % (f0 + 3), timeout=60000
    )
    check(
        'life: the button brings them back',
        ev("document.querySelector('.w-life').getAttribute('aria-pressed')") == 'true',
    )
    for t in ('dark', 'light', 'dark'):
        ev(f"document.querySelector('[data-theme-pref={t}]').click()")
        page.wait_for_timeout(120)
    f0 = ev('__w.photo.life.L.frames')
    page.wait_for_function(
        f"__w.styleReady() && !!__w.map.getLayer('photo-life') && __w.photo.life.L.frames > {f0} + 6",
        timeout=90000,
    )
    n = shot(page, '41_life_street_night')
    st = ev(
        "({ order: ['photo-city', 'photo-life'].map((i) => __w.map.style._order.indexOf(i)), night: __w.photo.life.sim.S.night, birds: __w.photo.life.sim.S.flocks.length })"
    )
    check(
        'life: at night the streets are quieter and darker, and the movers are drawn over the streets',
        st['night'] == 1
        and 0 < st['order'][0] < st['order'][1]
        and mean_lum(n, (100, 120, 1100, 740)) < mean_lum(a, (100, 120, 1100, 740)) * 0.6,
        st,
    )
    ev("__w.setLook('map')")
    page.wait_for_function('__w.styleReady()', timeout=30000)
    idle(page)
    check(
        'life: the drawn map has no movers and hides the button',
        not ev("!!__w.map.getLayer('photo-life') || !!__w.map.getLayer('photo-flights')")
        and not page.is_visible('.w-life'),
    )
    check('life: no console errors on the street', not errs, [e[-300:] for e in errs[:3]])
    ctx.close()

    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(browser, 1280, 800, url=LF, net=net)
    ev = page.evaluate
    page.wait_for_function(
        "__w.photo.flights.Q.state==='ready' && __w.photo.flights.Q.frames>4", timeout=90000
    )
    g = ev(
        "({ seen: __w.photo.flights.Q.seen, all: __w.photo.flights.list.length, u: __w.photo.flights.list.map((f) => f.u), order: ['photo-globe', 'photo-flights'].map((i) => __w.map.style._order.indexOf(i)) })"
    )
    shot(page, '42_life_globe')
    page.wait_for_timeout(1500)
    u = ev('__w.photo.flights.list.map((f) => f.u)')
    check(
        'life: airliners fly over the globe, hidden on the far side, and move',
        20 < g['seen'] < g['all']
        and 0 <= g['order'][0] < g['order'][1]
        and sum(x != y for x, y in zip(g['u'], u)) > 80,
        {k: g[k] for k in ('seen', 'all', 'order')},
    )
    ev("__w.setProjection('mercator')")
    page.wait_for_timeout(1500)
    f0 = ev('__w.photo.flights.Q.frames')
    page.wait_for_function(f'__w.photo.flights.Q.frames > {f0} + 2', timeout=30000)
    shot(page, '43_life_flat')
    check('life: they fly over the flat map too', ev('__w.photo.flights.Q.seen') > 60)
    ev("__w.setProjection('globe')")
    ev('__w.map.jumpTo({ center: [103.85, 1.40], zoom: 11.6, pitch: 55 })')
    page.wait_for_function(
        "__w.photo.life.L.state==='ready' && __w.photo.life.sim.S.planes.length >= 4", timeout=90000
    )
    page.wait_for_function('__w.photo.life.L.drawn.airliner > 0', timeout=90000)
    f0 = ev('__w.photo.flights.Q.frames')
    page.wait_for_timeout(900)
    shot(page, '44_life_planes')
    check(
        'life: closer in, single airliners cross the sky instead',
        ev('__w.photo.flights.Q.frames') == f0 and ev('__w.photo.life.sim.S.cars.length') == 0,
    )
    check(
        'life: no console errors on the globe',
        not [e for e in errs if 'calculateFogMatrix' not in e],
        errs[:3],
    )
    ctx.close()

    rctx = browser.new_context(viewport={'width': 900, 'height': 600}, reduced_motion='reduce')
    net = new_net()
    ctx, page, errs, net = open_page(browser, ctx=rctx, url=LF, net=net)
    page.wait_for_timeout(500)
    check(
        'life: it starts switched off when your device asks for less motion',
        page.evaluate(
            "document.querySelector('.w-life').getAttribute('aria-pressed') === 'false' && !__w.map.getLayer('photo-flights')"
        ),
    )
    ctx.close()
    fctx = browser.new_context(viewport={'width': 900, 'height': 600})
    fctx.route('**/life/life.bin*', lambda r: r.fulfill(status=404, body='gone'))
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(
        browser, ctx=fctx, url=f'{LF}#view=16.30/52.06938/5.12402/-28.0/62', net=net
    )
    page.wait_for_function(
        "__w.photo.life.L.state === 'failed' && __w.photo.city.C.grow === 1 && __w.photo.city.C.frames > 2",
        timeout=200000,
    )
    check(
        'life: if the models cannot load, the streets still work without them',
        not [e for e in errs if 'pageerror' in e],
        errs[:2],
    )
    ctx.close()

    pctx = browser.new_context(
        viewport={'width': 390, 'height': 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        geolocation={'latitude': 52.07138, 'longitude': 5.12204, 'accuracy': 12},
        permissions=['geolocation'],
    )
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(browser, ctx=pctx, url=f'{LF}#view={CROSS}', net=net)
    ev = page.evaluate
    page.wait_for_function(READY.replace('>20', '>5'), timeout=240000)
    s = ev(SEEN)
    page.tap('.w-locate')
    page.wait_for_selector('#speedo:not([hidden])', timeout=60000)
    page.wait_for_timeout(1500)
    r = ev(
        "(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }; return { life: r('.w-life'), speedo: r('#speedo'), locate: r('.w-locate'), cap: [__w.photo.life.sim.S.caps.cars, __w.photo.life.sim.S.caps.people], ms: __w.photo.life.L.minMs }; })()"
    )
    shot(page, '45_life_phone')
    check(
        'life: a phone draws fewer movers at about 30 frames a second, and the button clears the speedometer',
        r['cap'][0] <= 110
        and r['cap'][1] <= 110
        and r['ms'] == 33
        and r['speedo'][2] < r['life'][0]
        and r['life'][2] - r['life'][0] >= 28
        and not errs,
        (r, s, errs[:2]),
    )
    ctx.close()
