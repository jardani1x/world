"""Live flights: a stand-in relay first, then the real one with stand-in feeds."""

import json
import math
import os
import re
import subprocess
import time
from urllib.parse import parse_qs, urlparse

import numpy as np
from harness import (
    BASE,
    ROOT,
    changed,
    check,
    crop_around,
    idle,
    km,
    new_net,
    offset,
    shot,
    wire,
)


def run(browser):
    r = subprocess.run(
        ['node', os.path.join(ROOT, 'tests', 'flights_check.mjs')], capture_output=True, text=True
    )
    lines = r.stdout.splitlines()
    check('flights: all checks without a browser ran', len(lines) == 51, (len(lines), r.stderr[-300:]))
    for line in lines:
        check(*json.loads(line))
    RELAY = 'https://relay.example'
    CORS = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
    PORTS = {
        'SIN': {'name': 'Changi', 'iata': 'SIN', 'location': 'Singapore', 'lat': 1.3502, 'lon': 103.994},
        'LHR': {'name': 'Heathrow', 'iata': 'LHR', 'location': 'London', 'lat': 51.4706, 'lon': -0.4619},
    }
    XF = '<b onclick=alert(1)>X'

    def sky():  # hex, lat, lon, ft, kt, track, fpm, call, reg, type, category, squawk, flags
        return {
            't0': time.time(),
            'mode': 'ok',
            'asked': [],
            'list': [
                [
                    '76cd01',
                    1.35,
                    103.70,
                    24000,
                    430,
                    322,
                    1500,
                    'SIA321',
                    '9V-SMA',
                    'A359',
                    'A5',
                    '2000',
                    0,
                ],
                ['76cd02', -0.6, 105.60, 31000, 450, 140, 0, 'SIA322', '9V-SMB', 'A359', 'A5', '2001', 0],
                ['c0ffee', 1.20, 103.40, 900, 90, 10, 0, '9VHEL', '9V-HEL', 'EC35', 'A7', '7700', 4],
                ['ab0001', 1.60, 104.00, 9000, 250, 270, -1200, '', '', 'GLF6', 'A3', '', 8],
                ['ab0002', 1.00, 103.60, 12000, 300, 90, 0, '', XF, 'B738', 'A3', '1', 0],
            ],
        }

    def fly(s, page):
        def rows():
            out = []
            now = time.time()
            for h, la, lo, ft, kt, tr, up, call, reg, ty, cat, sq, fl in s['list']:
                a, b = offset(la, lo, kt * 0.514444 * (now - s['t0']), tr)
                out.append([h, round(a, 5), round(b, 5), ft, kt, tr, up, call, reg, ty, cat, sq, 0, fl])
            return out

        def answer(route):
            u = route.request.url
            s['asked'].append(u)
            if s['mode'] == 'down':
                return route.abort('failed')
            if 'lat=' not in u:
                return route.fulfill(body='{"v":1,"relay":"World 3D live flights"}', headers=CORS)
            route.fulfill(
                body=json.dumps(
                    {
                        'v': 1,
                        'now': 0,
                        'r': 1,
                        'src': [{'name': 'adsb.fi', 'url': 'https://adsb.fi'}],
                        'part': False,
                        'old': 0,
                        'ac': rows(),
                    }
                ),
                headers=CORS,
            )

        page.route(re.compile(r'^https://relay\.example'), answer)
        page.route(
            'https://vrs-standing-data.adsb.lol/**',
            lambda route: (
                route.fulfill(body=json.dumps({'_airports': [PORTS['SIN'], PORTS['LHR']]}), headers=CORS)
                if 'SIA32' in route.request.url
                else route.fulfill(status=404, body='{}', headers=CORS)
            ),
        )
        page.route(
            'https://api.adsbdb.com/**', lambda route: route.fulfill(status=404, body='{}', headers=CORS)
        )

    def flights_page(
        s,
        w=1100,
        h=760,
        mobile=False,
        look='map',
        view='8/1.3/103.75/0/0',
        on=True,
        scheme='light',
        real=False,
        site='',
        **more,
    ):
        ctx = browser.new_context(
            viewport={'width': w, 'height': h},
            device_scale_factor=2 if mobile else 1,
            is_mobile=mobile,
            has_touch=mobile,
            color_scheme=scheme,
        )
        net = new_net()
        net['real'] = real
        page = ctx.new_page()
        errs = []
        page.on(
            'console',
            lambda m: (
                errs.append(f'{m.type}: {m.text}')
                if m.type == 'error' and 'ERR_FAILED' not in m.text and '404' not in m.text
                else None
            ),
        )
        page.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
        wire(page, net)
        fly(s, page)
        cfg = open(os.path.join(ROOT, 'src', 'config.js')).read()
        page.route(
            '**/src/config.js*',
            lambda route: route.fulfill(
                body=re.sub(r"FLIGHTS = \{ relay: '[^']*' \}", f"FLIGHTS = {{ relay: '{site}' }}", cfg),
                headers={'content-type': 'text/javascript'},
            ),
        )  # the site's real relay is never asked from here
        page.add_init_script(
            f"try {{ if (!localStorage.getItem('world-3d')) localStorage.setItem('world-3d', {json.dumps(json.dumps({'flightsRelay': RELAY if on else '', 'flights': on, 'newsHintSeen': True, **more}))}); }} catch (e) {{}}"
        )
        page.goto(f'{BASE}/index.html?debug&look={look}#view={view}')
        page.wait_for_selector('body.ready', timeout=30000)
        page.wait_for_function('window.__w && __w.styleReady()', timeout=60000)
        return ctx, page, errs, net

    SHOWN = "(n) => __w.flights.layer.L.state === 'ready' && __w.flights.layer.L.shown.length >= n"
    AT = "(h) => { const s = __w.flights.layer.L.shown.find((q) => q.a.hex === h); return s ? { x: s.x, y: s.y + document.getElementById('map').getBoundingClientRect().top, px: s.px } : null; }"
    text = lambda sel: page.evaluate('(s) => document.querySelector(s).innerText', sel)

    # what a visitor sees: the site has a relay of its own, nothing to set up
    m = re.search(r"FLIGHTS = \{ relay: '([^']*)' \}", open(os.path.join(ROOT, 'src', 'config.js')).read())
    check(
        'flights: the relay set for every visitor is an https address with nothing secret in it',
        m and re.fullmatch(r'(https://[a-z0-9.-]+(/[A-Za-z0-9/_-]*)?)?', m[1]),
        m and m[1],
    )
    s = sky()
    ctx, page, errs, net = flights_page(s, on=False, site=RELAY)
    ev = page.evaluate
    page.wait_for_timeout(1500)
    quiet = not s['asked'] and ev("!__w.flights.X.on")
    page.click('.w-fly')
    page.wait_for_function(SHOWN, arg=4, timeout=90000)
    page.wait_for_timeout(1500)
    cr = ev("document.querySelector('.maplibregl-ctrl-attrib-inner').innerHTML")
    check(
        'flights: with a relay for the site, nothing is asked until the button is tapped, and then they simply appear',
        quiet
        and page.is_visible('.fl-list')
        and page.is_hidden('.fl-setup')
        and ev("JSON.parse(localStorage.getItem('world-3d')).flightsRelay") in (None, ''),
        (quiet, text('.fl-state')),
    )
    check(
        'flights: the feed is credited on the map itself, with a link',
        'Aircraft: <a href="https://adsb.fi"' in cr,
        cr[-200:],
    )
    ev("__w.setLook('photo')")
    page.wait_for_function(
        "__w.styleReady() && !!__w.map.getLayer('live-flights') && !!__w.map.getSource('live-flights-credit')",
        timeout=60000,
    )
    page.wait_for_timeout(1200)
    check(
        'flights: the credit survives a change of look, once',
        ev("document.querySelector('.maplibregl-ctrl-attrib-inner').innerHTML").count('Aircraft:') == 1,
    )
    page.click('.fl-gear')
    page.fill('.fl-addr', '')
    page.click('.fl-go')
    page.wait_for_timeout(500)
    check(
        'flights: emptying the address goes back to the site\'s own relay and they stay on',
        'own relay' in text('.fl-said')
        and page.input_value('.fl-addr') == RELAY
        and ev("__w.flights.X.on && __w.flights.X.relay") == RELAY,
        text('.fl-said'),
    )
    page.click('.fl-off')
    page.wait_for_timeout(700)
    check(
        'flights: switched off, the credit goes too; no console errors',
        'Aircraft:' not in ev("document.querySelector('.maplibregl-ctrl-attrib-inner').innerHTML")
        and not errs,
        errs[:4],
    )
    ctx.close()

    s = sky()
    ctx, page, errs, net = flights_page(s, on=False, look='photo', view='5/1.3/103.75/0/0')
    ev = page.evaluate
    page.wait_for_function("__w.photo.flights.Q.state === 'ready'", timeout=120000)
    check(
        'flights: without a relay they are off: nothing is asked, nothing is drawn, and the simulated airliners stay',
        not s['asked']
        and ev("!__w.flights.X.on && __w.flights.layer.L.state === 'idle' && __w.photo.flights.Q.on"),
        s['asked'],
    )
    page.keyboard.press('f')
    page.wait_for_timeout(200)
    check(
        'flights: the button opens a panel that says a relay is needed and where the guide is',
        page.is_visible('#flights .fl-setup')
        and not page.is_visible('.fl-main')
        and 'needs a relay' in text('.fl-state')
        and page.get_attribute('.fl-setup a', 'href').endswith('/relay/README.md'),
        text('.fl-state'),
    )
    page.fill('.fl-addr', 'http://pi.example.com')
    page.click('.fl-go')
    page.wait_for_timeout(150)
    bad = text('.fl-said')
    s['mode'] = 'down'
    page.fill('.fl-addr', 'relay.example')
    page.click('.fl-go')
    page.wait_for_function(
        "/Nothing answered/.test(document.querySelector('.fl-said').textContent)", timeout=15000
    )
    check(
        'flights: an address that cannot work is explained, and nothing is switched on',
        'https://' in bad
        and ev("!__w.flights.X.on && !JSON.parse(localStorage.getItem('world-3d')).flightsRelay"),
        bad,
    )
    s['mode'] = 'ok'
    page.click('.fl-go')
    page.wait_for_function(SHOWN, arg=4, timeout=90000)
    sv = ev("JSON.parse(localStorage.getItem('world-3d'))")
    check(
        'flights: a working address connects, is remembered, and the aircraft appear',
        sv['flightsRelay'] == RELAY
        and sv['flights']
        and page.is_visible('.fl-list')
        and 'live' in text('.fl-state')
        and '5 aircraft' in text('.fl-state'),
        text('.fl-state'),
    )
    check(
        'flights: the simulated airliners make way for the real ones',
        ev(
            "!__w.photo.flights.Q.on && !__w.photo.life.L.sky && !__w.map.getLayer('photo-flights') && !!__w.map.getLayer('live-flights')"
        ),
    )
    page.click('.fl-off')
    page.wait_for_timeout(400)
    check(
        'flights: "Turn off" removes them, closes the panel and brings the simulated ones back',
        ev(
            "!__w.flights.X.on && !__w.map.getLayer('live-flights') && __w.photo.flights.Q.on && document.getElementById('flights').hidden && document.getElementById('flightTags').hidden"
        ),
    )
    n0 = len(s['asked'])
    page.wait_for_timeout(7000)
    check('flights: switched off, the relay is left alone', len(s['asked']) == n0, len(s['asked']) - n0)
    check('flights: setup without console errors', not errs, errs[:4])
    ctx.close()

    s = sky()
    ctx, page, errs, net = flights_page(s)
    ev = page.evaluate
    page.wait_for_function(SHOWN, arg=4, timeout=90000)
    idle(page)
    page.wait_for_timeout(1500)
    a = shot(page, '50_flights_map')
    at = ev(AT, '76cd01')
    check(
        'flights: switched on last time, they come back by themselves',
        ev("__w.flights.X.on && document.getElementById('flights').hidden"),
    )
    q = parse_qs(urlparse(s['asked'][0]).query)
    check(
        'flights: the relay is asked for the middle of the map, rounded to about 1 km',
        q['lat'] == ['1.30'] and q['lon'] == ['103.75'] and 70 <= int(q['r'][0]) <= 780,
        q,
    )
    lon, lat = ev("(p) => __w.map.unproject(p).toArray()", [at['x'], at['y'] - 56])
    true = offset(1.35, 103.70, 430 * 0.514444 * (time.time() - s['t0']), 322)
    d = km([lon, lat], [true[1], true[0]])
    check(
        'flights: an aircraft is drawn where the feed says it is',
        d < 6,
        f'{d:.1f} km off, {time.time() - s["t0"]:.0f} s after its first position',
    )
    ink = np.asarray(crop_around(a, at['x'], at['y'], 12)).astype(int)
    check(
        'flights: and it is really there in the picture (blue on the light map)',
        (ink[..., 2] - ink[..., 0] > 60).mean() > 0.08,
        round(float((ink[..., 2] - ink[..., 0] > 60).mean()), 3),
    )
    page.mouse.click(at['x'], at['y'])
    page.wait_for_function(
        "document.querySelector('.fl-card') && /London/.test(document.querySelector('.fl-card').innerText)",
        timeout=20000,
    )
    card = text('.fl-card')
    page.wait_for_timeout(700)
    shot(page, '51_flights_card')
    check(
        'flights: tapping an aircraft opens its card and not the news',
        page.is_hidden('#news') and not net['rev'] and ev("__w.flights.X.sel") == '76cd01',
        card.replace('\n', ' ')[:200],
    )
    check(
        'flights: the card shows flight, airline, type, route, height, speed and climb',
        all(
            t in card
            for t in (
                'SIA321',
                'SQ321',
                'Singapore Airlines',
                'Airbus A350',
                'SIN',
                'LHR',
                'to go',
                '7,320 m',
                '24,000 ft',
                '796 km/h',
                '430 kt',
                'North-west',
                'Climbing',
                '9V-SMA',
            )
        ),
        card.replace('\n', ' ')[:300],
    )
    ev("__w.flights.select('76cd02')")
    page.wait_for_function(
        "/Not on the route/.test(document.querySelector('.fl-card').innerText)", timeout=15000
    )
    check(
        'flights: flying away from the listed route, no route is claimed',
        ev("__w.flights.layer.L.line === null") and 'LHR' not in text('.fl-card'),
    )
    ev("__w.flights.select('c0ffee')")
    page.wait_for_timeout(200)
    check(
        'flights: an emergency code is spelled out',
        '7700 (emergency)' in text('.fl-card'),
        text('.fl-warn'),
    )
    ev("__w.flights.select('ab0001')")
    page.wait_for_timeout(200)
    t = text('.fl-card')
    check(
        'flights: an owner who asked for privacy stays unnamed, with no route lookup',
        'Private flight' in t and 'not to be identified' in t and page.is_hidden('.fl-way'),
        t.replace('\n', ' ')[:120],
    )
    ev("__w.flights.select('ab0002')")
    page.wait_for_timeout(200)
    check(
        'flights: text from the feed is shown as text, never run',
        XF in text('.fl-card') and ev("!document.querySelector('#flights b b, #flightTags b')"),
    )
    page.keyboard.press('Escape')
    page.wait_for_timeout(150)
    check(
        'flights: Escape goes back to the list, nearest first',
        page.is_visible('.fl-list')
        and ev("__w.flights.X.sel") is None
        and ev(
            "(() => { const d = [...document.querySelectorAll('.fl-row .v:last-child')].map((e) => parseFloat(e.textContent.replace(',', ''))); return d.length === 5 && d.every((v, i) => !i || v >= d[i - 1]); })()"
        ),
        text('.fl-list').replace('\n', ' ')[:200],
    )
    got = []
    for f in ('sq32', '9v-hel', 'a350', 'zzz'):
        page.fill('.fl-find', f)
        page.wait_for_timeout(120)
        got.append(ev("document.querySelectorAll('.fl-row').length"))
    check(
        'flights: search by ticket number, registration or type; no match says so',
        got == [2, 1, 2, 0] and 'matches' in text('.fl-none'),
        got,
    )
    page.fill('.fl-find', '')
    page.keyboard.press('Escape')
    ev("document.activeElement.blur()")
    page.click('#btnNews')
    page.wait_for_timeout(200)
    one = page.is_hidden('#flights') and page.is_visible('#news')
    ev("__w.flights.setOpen(true)")
    page.wait_for_timeout(100)
    check(
        'flights: the news and flights panels take turns',
        one and page.is_hidden('#news') and page.is_visible('#flights'),
    )
    ev("__w.flights.select('76cd01')")
    page.click('.fl-acts [data-k=follow]')
    page.wait_for_timeout(9000)
    c0 = ev("__w.map.getCenter().toArray()")
    w0 = ev(AT, '76cd01')
    page.wait_for_timeout(6000)
    c1 = ev("__w.map.getCenter().toArray()")
    w1 = ev(AT, '76cd01')
    W, H = 1100 / 2, 56 + (760 - 56) / 2
    check(
        'flights: Follow keeps the aircraft in the middle of the free part of the map while the map moves under it',
        km(c0, c1) > 0.4 and all(math.hypot(q['x'] - W + 195, q['y'] - H) < 14 for q in (w0, w1)),
        {
            'moved km': round(km(c0, c1), 2),
            'off px': [round(math.hypot(q['x'] - W + 195, q['y'] - H), 1) for q in (w0, w1)],
        },
    )
    ev("document.getElementById('speedo').hidden = false")
    DIAL = "(() => { const p = document.querySelector('.pfd'), b = p && p.getBoundingClientRect(), S = __w.flights.pfd.S; return { on: !!p && b.width > 0 && b.height > 0, box: b && [b.left, b.top, b.right, b.bottom].map(Math.round), home: p && p.parentNode && (p.parentNode.id || p.parentNode.className), say: p && p.getAttribute('aria-label'), kmh: Math.round(S.v * 3.6), roll: S.roll, own: getComputedStyle(document.getElementById('speedo')).display, grid: getComputedStyle(document.querySelector('.fl-grid')).display }; })()"
    dl = ev(DIAL)
    check(
        'flights: Follow shows a cockpit display with the speed, height and heading of that aircraft',
        dl['on']
        and dl['home'] == 'pfd'
        and abs(dl['kmh'] - 796) <= 2
        and re.match(
            r'SIA321: ground speed 430 knots, 796 km/h, height 2[45],\d{3} feet, .* heading 322 degrees$',
            dl['say'],
        ),
        dl,
    )
    check(
        'flights: your own speedometer steps aside meanwhile, and the card is not covered',
        dl['own'] == 'none'
        and dl['box'][2] < ev("document.getElementById('flights').getBoundingClientRect().left"),
        dl['box'],
    )
    page.mouse.move(400, 500)
    page.mouse.down()
    page.mouse.move(300, 420, steps=5)
    page.mouse.up()
    page.wait_for_timeout(500)
    check('flights: dragging the map ends Follow', ev("__w.flights.X.mode") == '')
    h0 = ev("location.hash")
    page.click('.fl-acts [data-k=ride]')
    page.wait_for_timeout(5000)
    dl = ev(DIAL)
    check(
        'flights: in Ride along the cockpit display sits in the bar, in place of the figures',
        dl['on'] and 'fl-pfd' in dl['home'] and dl['grid'] == 'none' and abs(dl['kmh'] - 796) <= 2,
        dl,
    )
    st = ev(
        "({ p: __w.map.getPitch(), b: __w.map.getBearing(), drag: __w.map.dragPan.isEnabled(), top: getComputedStyle(document.querySelector('.maplibregl-ctrl-top-right')).display, hash: location.hash })"
    )
    w = ev(AT, '76cd01')
    shot(page, '52_flights_ride')
    check(
        'flights: Ride along puts the camera right behind it, looking its way',
        w
        and abs(w['x'] - W) < 60
        and abs(w['y'] - H) < 90
        and w['px'] > 90
        and abs(st['p'] - 75) < 1
        and abs((st['b'] - 322 + 540) % 360 - 180) < 6
        and not st['drag']
        and st['top'] == 'none',
        {**st, 'at': w},
    )
    check('flights: the address bar is left alone during the ride', st['hash'] == h0)
    page.mouse.move(500, 400)
    page.mouse.down()
    page.mouse.move(700, 400, steps=4)
    page.mouse.up()
    page.wait_for_timeout(2500)
    b2 = ev("__w.map.getBearing()")
    check(
        'flights: dragging looks around the aircraft',
        abs((b2 - st['b'] + 540) % 360 - 180) > 40 and ev("__w.flights.X.mode") == 'ride',
        round(b2),
    )
    page.keyboard.press('Escape')
    page.wait_for_timeout(2500)
    dl = ev(DIAL)
    check(
        'flights: afterwards the display is gone and your own speedometer is back',
        not dl['on'] and dl['own'] != 'none',
        dl,
    )
    check(
        'flights: leaving the ride gives the map back',
        ev(
            "__w.flights.X.mode === '' && __w.map.dragPan.isEnabled() && __w.map.scrollZoom.isEnabled() && __w.map.getPitch() <= 60 && !document.body.classList.contains('riding')"
        ),
    )
    ev("__w.setLook('photo')")
    page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('live-flights')", timeout=60000)
    ev("__w.theme.set ? __w.theme.set('dark') : document.querySelector('[data-theme-pref=dark]').click()")
    page.wait_for_timeout(300)
    page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('live-flights')", timeout=60000)
    check('flights: they survive a change of look and of theme', ev("__w.flights.layer.L.theme") == 'dark')
    ev("__w.map.jumpTo({ zoom: 2.5 })")
    page.wait_for_timeout(2500)
    check(
        'flights: from far out it says to zoom in, and stops asking',
        'off' not in page.get_attribute('#zoomHint', 'class')
        and 'live flights' in text('#zoomHint')
        and ev("__w.flights.feed.Q.state") == 'far',
        text('#zoomHint'),
    )
    ev("__w.map.jumpTo({ center: [103.75, 1.3], zoom: 8 })")
    page.wait_for_function("__w.flights.feed.Q.state === 'live'", timeout=20000)
    s['mode'] = 'down'
    page.wait_for_function("__w.flights.feed.Q.state === 'trouble'", timeout=30000)
    ev("__w.flights.setOpen(true); __w.flights.select(null)")
    page.wait_for_timeout(300)
    check(
        'flights: when the relay stops answering the panel says so and when it tries again',
        'not answering' in text('.fl-state') and 'Trying again' in text('.fl-state'),
        text('.fl-state'),
    )
    ev(
        "(() => { for (const a of __w.flights.traffic.S.all.values()) a.fix.t -= 80000; __w.map.triggerRepaint(); })()"
    )
    page.wait_for_timeout(1500)
    check('flights: old positions disappear; none are made up', ev("__w.flights.layer.L.shown.length") == 0)
    check('flights: no console errors', not errs, errs[:4])
    ctx.close()

    s = sky()
    ctx, page, errs, net = flights_page(s, 390, 844, True, look='photo', scheme='dark')
    ev = page.evaluate
    page.wait_for_function(SHOWN, arg=3, timeout=120000)
    page.tap('.w-fly')
    page.wait_for_timeout(500)
    bx = ev(
        "(() => { const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; }; return { sheet: r('#flights'), btn: r('.w-fly'), row: r('.fl-row'), x: r('.fl-x'), font: getComputedStyle(document.querySelector('.fl-find')).fontSize, wide: document.documentElement.scrollWidth }; })()"
    )
    shot(page, '53_flights_phone')
    check(
        'flights: on a phone the list is a bottom sheet below the map buttons, with rows and buttons big enough for a thumb',
        bx['sheet'][0] == 0
        and bx['sheet'][2] == 390
        and bx['sheet'][3] == 844
        and bx['sheet'][1] > bx['btn'][3]
        and bx['row'][3] - bx['row'][1] >= 44
        and bx['x'][3] - bx['x'][1] >= 40
        and bx['font'] == '16px'
        and bx['wide'] <= 390,
        bx,
    )
    page.tap('.fl-row >> nth=0')
    page.wait_for_timeout(3500)
    hx = ev("__w.flights.X.sel")
    w = ev(AT, hx)
    top = ev("document.getElementById('flights').getBoundingClientRect().top")
    check(
        'flights: choosing one from the list brings it into the free part of the screen',
        w and 56 < w['y'] < top - 10 and 10 < w['x'] < 380,
        {'at': w, 'sheet top': top},
    )
    page.tap('.fl-acts [data-k=ride]')
    page.wait_for_timeout(6000)
    shot(page, '54_flights_phone_ride')
    w = ev(AT, hx)
    rb = ev(
        "(() => { const b = document.getElementById('flights').getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; })()"
    )
    check(
        'flights: riding on a phone leaves only a small bar',
        w and rb[3] - rb[2] < 225 and rb[0] >= 0 and rb[1] <= 390 and w['y'] < rb[2] - 20,
        {'bar': rb, 'at': w},
    )
    dl = ev(DIAL)
    page.tap('.fl-acts [data-k=ride]')
    page.wait_for_timeout(300)
    page.tap('.fl-acts [data-k=follow]')
    page.wait_for_timeout(1500)
    d2 = ev(DIAL)
    check(
        'flights: on a phone the cockpit display is inside the sheet, for Follow as for Ride along',
        all(
            q['on']
            and 'fl-pfd' in q['home']
            and q['box'][0] >= 0
            and q['box'][2] <= 390
            and q['box'][3] <= ev('innerHeight')
            and q['grid'] == 'none'
            for q in (dl, d2)
        ),
        (dl, d2),
    )
    page.tap('.fl-acts [data-k=follow]')
    page.wait_for_timeout(300)
    check('flights: phone without console errors', not errs, errs[:4])
    ctx.close()

    # over the 3D streets: painted after the buildings, so not hidden by them
    s = sky()
    s['list'] = [['c0ffee', 52.0716, 5.1232, 420, 0, 200, 0, 'PHHEL', 'PH-HEL', 'EC35', 'A7', '1000', 0]]
    ctx, page, errs, net = flights_page(
        s, 900, 640, look='photo', view='16.6/52.0705/5.1225/-20/60', real=True
    )
    ev = page.evaluate
    page.wait_for_function(SHOWN, arg=1, timeout=200000)
    page.wait_for_function(
        "__w.photo.city.C.state === 'ready' && !__w.photo.city.busy && !!__w.map.getLayer('photo-life')",
        timeout=240000,
    )
    page.wait_for_timeout(5000)
    od = ev("__w.map.getLayersOrder().filter((l) => l.startsWith('photo-') || l === 'live-flights')")
    w = ev(AT, 'c0ffee')
    a = shot(page, '55_flights_streets')
    ev("__w.flights.layer.L.on = false; __w.map.triggerRepaint()")
    page.wait_for_timeout(3500)
    b = shot(page)
    n, _ = changed(a, b, (w['x'] - 30, w['y'] - 30, w['x'] + 30, w['y'] + 30))
    check(
        'flights: over the 3D streets a low helicopter is painted in front of the roofs',
        od[-1] == 'live-flights' and len(od) >= 3 and n > 120,
        {'order': od, 'pixels': n},
    )
    check('flights: streets without console errors', not errs, errs[:4])
    ctx.close()

    # the real relay in its own process, fed by tests/feed_stub.mjs, and the page reading it across origins
    for stub, name in (('ok', 'adsb.fi'), ('busy', 'adsb.lol')):
        port = 8790 + (stub == 'busy')
        proc = subprocess.Popen(
            [
                'node',
                '--import',
                os.path.join(ROOT, 'tests', 'feed_stub.mjs'),
                os.path.join(ROOT, 'relay', 'flights.mjs'),
            ],
            env={**os.environ, 'PORT': str(port), 'STUB': stub},
            stdout=subprocess.PIPE,
        )
        try:
            proc.stdout.readline()
            s = sky()
            ctx, page, errs, net = flights_page(s, flightsRelay=f'http://127.0.0.1:{port}')
            ev = page.evaluate
            page.wait_for_function(SHOWN, arg=3, timeout=90000)
            ev("__w.flights.setOpen(true)")
            page.wait_for_timeout(400)
            check(
                f'flights: page and relay work together across origins, source {name}'
                + (' after the first feed refused' if stub == 'busy' else ''),
                '3 aircraft' in text('.fl-state')
                and text('.fl-src') == name
                and 'Private flight' in text('.fl-list')
                and 'SECRET' not in text('#flights')
                and not errs,
                (text('.fl-state'), text('.fl-src'), errs[:3]),
            )
            ctx.close()
        finally:
            proc.terminate()
