"""When things go wrong outside the site: a connection that drops, a service that hangs, a phone that takes the graphics away."""

import json

from harness import BASE, URL, check, diff_frac, idle, new_net, node_checks, open_page, shot

STREET = f'{BASE}/index.html?debug&sun=off&look=photo&life=on#view=16.60/52.07138/5.12204/-28.0/62'
STATE = """(() => { const P = __w.photo, C = P.city.C; return { city: C.state, error: C.error, globe: P.globe.E.state, life: P.life.L.state,
    tiles: C.tiles.size, grow: C.grow, plain: __w.map.getLayoutProperty('w-3d', 'visibility') !== 'none' }; })()"""
BUILT = '__w.photo.city.C.grow === 1 && !__w.photo.city.busy'
DROPPED = 'three@0.160.0/build/three.module.js'


def street(browser, url=STREET, **k):
    net = new_net()
    net['real'] = True
    return open_page(browser, 760, 500, url=url, net=net, **k)


def run(browser):
    node_checks('core')

    # the connection drops while the 3D library is on its way, and comes back
    down = [True]

    def cut(page):
        page.route(f'**/{DROPPED}', lambda r: r.abort() if down[0] else r.fallback())

    ctx, page, errs, net = street(browser, setup=cut)
    ev = page.evaluate
    page.wait_for_function("__w.photo.city.C.state === 'failed'", timeout=60000)
    page.wait_for_timeout(500)
    off = ev(STATE)
    down[0] = False
    ev("dispatchEvent(new Event('online'))")
    page.wait_for_function(BUILT, timeout=120000)
    page.wait_for_function("__w.photo.life.L.state === 'ready'", timeout=60000)
    on = ev(STATE)
    check(
        'faults: with the connection gone the plain buildings stand in; when it is back the streets, the globe and the life come by themselves',
        off['city'] == 'failed'
        and off['plain']
        and on['city'] == on['globe'] == on['life'] == 'ready'
        and not on['plain']
        and on['tiles'] > 0,
        (off, on),
    )

    # the browser takes the graphics away (a phone short of memory, a laptop waking up) and gives them back
    page.wait_for_timeout(800)
    before = shot(page, '80_before_graphics_reset')
    ev(
        "(() => { window.__lost = __w.map.painter.context.gl.getExtension('WEBGL_lose_context'); __lost.loseContext(); })()"
    )
    page.wait_for_timeout(1200)
    ev('__lost.restoreContext()')
    page.wait_for_timeout(500)
    page.wait_for_function(BUILT, timeout=120000)
    page.wait_for_timeout(6000)
    after = shot(page, '81_after_graphics_reset')
    box = (0, 90, 700, 440)
    d = diff_frac(before.crop(box), after.crop(box))
    st = ev(STATE)
    check(
        'faults: after a graphics reset the streets look the same as before, light in the shade included',
        d < 0.05 and st['city'] == st['life'] == 'ready' and st['tiles'] > 0,
        (d, st),
    )
    ctx.close()

    # the streets are built in the background, by a file of its own: that one can fail to arrive as well
    down[0] = True

    def lame(page):
        page.route('**/src/photo/worker.js*', lambda r: r.abort() if down[0] else r.fallback())

    ctx, page, errs, net = street(browser, setup=lame)
    ev = page.evaluate
    page.wait_for_function(
        "__w.photo.city.C.state === 'ready' && __w.photo.city.C.error !== ''", timeout=60000
    )
    page.wait_for_timeout(1500)
    off = ev(STATE)
    hint = ev("({ text: zoomHint.textContent, shown: !zoomHint.classList.contains('off') })")
    down[0] = False
    page.wait_for_function(BUILT + ' && __w.photo.city.C.tiles.size > 0', timeout=120000)
    check(
        'faults: a builder that did not arrive is replaced without touching the map, and nothing claims to be building meanwhile',
        off['tiles'] == 0 and not hint['shown'] and ev(STATE)['tiles'] > 0,
        (off, hint),
    )
    ctx.close()

    # driving: the first tap on the car fails for want of a connection, the second one works
    down[0] = True

    def nophysics(page):
        page.route('**/jolt-physics*/**', lambda r: r.abort() if down[0] else r.fallback())

    ctx, page, errs, net = street(browser, setup=nophysics)
    ev = page.evaluate
    page.wait_for_function(BUILT, timeout=120000)
    GO = '__w.drive.start().then((ok) => ({ ok, state: __w.drive.D.state, said: document.getElementById("status").textContent }))'
    first = ev(GO)
    down[0] = False
    second = ev(GO)
    check(
        'faults: a drive that cannot fetch its parts says so and gives the map back; the next tap on the car works',
        not first['ok'] and first['state'] == 'off' and 'connection' in first['said'] and second['ok'],
        (first, second),
    )
    ctx.close()

    # services that hang, and a location that is refused
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
    held = []
    mode = ['hang']

    def hang(page):
        page.route(
            '**/nominatim.openstreetmap.org/search*',
            lambda r: held.append(r) if mode[0] == 'hang' else r.fallback(),
        )

    ctx, page, errs, net = open_page(browser, ctx=ctx, url=URL, setup=hang)
    ev = page.evaluate
    idle(page)
    page.fill('#search', 'Starbase Texas')
    page.wait_for_selector('#res-osm')
    page.click('#res-osm')
    page.wait_for_timeout(1500)
    page.fill('#search', 'Paris')
    page.wait_for_timeout(300)
    listed = ev("[...document.querySelectorAll('#results button')].map((b) => b.dataset.id)")
    held.pop().fulfill(
        body=json.dumps([{'lat': '1', 'lon': '1', 'name': 'Late', 'display_name': 'Late answer'}]),
        headers={'content-type': 'application/json', 'access-control-allow-origin': '*'},
    )
    page.wait_for_timeout(500)
    now = ev("[...document.querySelectorAll('#results button')].map((b) => b.dataset.id)")
    check(
        'faults: a late search answer does not replace what you are typing now',
        listed == now and 'osm' in now,
        (listed, now),
    )
    page.fill('#search', 'Atlantis Street')
    page.click('#res-osm')
    page.wait_for_function("/unavailable/.test(results.textContent)", timeout=20000)
    said = page.inner_text('#results')
    mode[0] = 'ok'
    page.fill('#search', 'Starbase Cameron County')
    page.click('#res-osm')
    page.wait_for_selector('#res-0', timeout=8000)
    check(
        'faults: a search that never answers is given up after 15 s, and the next one goes through',
        'timeout' in said and 'Starbase' in page.inner_text('#res-0'),
        said,
    )
    page.keyboard.press('Escape')
    page.click('#btnNews')
    page.click('#newsNear')
    page.wait_for_function("/off or blocked/.test(document.getElementById('news').textContent)", timeout=8000)
    ctx.close()
    check('faults: with your location refused, Near me says what to do instead of looking for ever', True)

    # a phone: one sheet at a time
    ctx = browser.new_context(
        viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True
    )
    ctx, page, errs, net = open_page(browser, ctx=ctx, url=URL)
    ev = page.evaluate
    idle(page)
    OPEN = "['places', 'news', 'flights'].filter((id) => !document.getElementById(id).hidden)"
    steps = []
    for b in ('#btnPlaces', '#btnNews', '#btnPlaces', '.w-fly', '#btnPlaces', '#btnNews'):
        ev(f"document.querySelector('{b}').click()")  # a sheet may lie over the map's own buttons
        page.wait_for_timeout(350)
        steps.append(ev(OPEN))
    pressed = ev("[btnPlaces, btnNews].map((b) => b.getAttribute('aria-pressed'))")
    check(
        'faults: on a phone one panel is open at a time, and the buttons show which',
        steps == [['places'], ['news'], ['places'], ['flights'], ['places'], ['news']]
        and pressed == ['false', 'true'],
        (steps, pressed),
    )
    check('faults: no errors on the page', not errs, errs)
    ctx.close()
