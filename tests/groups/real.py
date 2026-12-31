"""Real 3D: Google's scans in a view of their own, with a stand-in for Google's service (tests/make_google.mjs). The key here is invented."""

import os
import subprocess
import tempfile
from urllib.parse import parse_qs, urlparse

from harness import BASE, ROOT, check, idle, node_checks, open_page, shot

KEY = 'not-a-real-key-0123456789abcdef'
TOWN = f'{BASE}/index.html?debug&look=map#view=16.00/52.07140/5.12200/40.0/60'
DIR = tempfile.mkdtemp(prefix='google-')


def google(log, status):
    def serve(route):
        u = urlparse(route.request.url)
        q = parse_qs(u.query)
        name = u.path.rsplit('/', 1)[-1]
        log.append((name, q.get('key', [''])[0], q.get('session', [])))
        cors = {'access-control-allow-origin': '*'}
        if status[0] != 200:
            return route.fulfill(status=status[0], body='{}', headers=cors)
        if name != 'root.json' and q.get('session') != ['SESSION-1']:
            return route.fulfill(status=400, body='no session', headers=cors)
        kind = 'application/json' if name.endswith('.json') else 'model/gltf-binary'
        route.fulfill(path=os.path.join(DIR, name), headers={**cors, 'content-type': kind})

    return lambda page: page.route('https://tile.googleapis.com/**', serve)


def red(im, box):
    """the middle of the red tower in the picture, and how many of its pixels there are"""
    px = im.convert('RGB').crop(box).load()
    w, h = box[2] - box[0], box[3] - box[1]
    at = [(x, y) for x in range(0, w, 2) for y in range(0, h, 2) if px[x, y][0] > 200 and px[x, y][1] < 110]
    return (sum(x for x, _ in at) / len(at), sum(y for _, y in at) / len(at), len(at)) if at else (0, 0, 0)


def run(browser):
    node_checks('real')
    subprocess.run(
        ['node', os.path.join(ROOT, 'tests', 'make_google.mjs'), DIR], check=True, stdout=subprocess.DEVNULL
    )
    log, status = [], [403]
    ctx, page, errs, net = open_page(browser, 900, 640, url=TOWN, setup=google(log, status))
    ev = page.evaluate
    idle(page)
    page.click('.w-real')
    page.wait_for_selector('.re-setup')
    check(
        'real: without a key it explains how to get one, and asks Google nothing',
        not log
        and 'Map Tiles API' in page.inner_text('.re-setup')
        and page.inner_text('.re-site') == f'{BASE}/*',
        log,
    )
    page.fill('.re-setup input', 'abc')
    page.click('.re-ok')
    short = page.inner_text('.re-said')
    page.fill('.re-setup input', KEY)
    page.click('.re-ok')
    page.wait_for_function("/refused/.test(document.querySelector('.re-said').textContent)", timeout=30000)
    page.wait_for_timeout(1500)
    roots = [x for x in log if x[0] == 'root.json']
    check(
        'real: a key that Google refuses is asked about once, with the reason and what to check',
        'does not look like' in short and len(roots) == 1 and 'billing' in page.inner_text('.re-said'),
        (short, log),
    )

    status[0] = 200
    log.clear()
    page.fill('.re-setup input', KEY)
    page.click('.re-ok')
    page.wait_for_function('__w.real.view && __w.real.view.tiles.visibleTiles.size > 1', timeout=60000)
    page.wait_for_function('Math.abs(__w.real.view.ground - 45) < 2', timeout=30000)
    page.wait_for_timeout(1500)
    w = ev('__w.real.view.where()')
    im = shot(page, '90_real_town')
    x, y, n = red(im, (0, 60, 900, 600))
    check(
        'real: it opens on the same place and from the same side as the map, on the ground as it lies there',
        abs(w['lat'] - 52.0714) < 2e-5
        and abs(w['lon'] - 5.122) < 3e-5
        and abs(w['zoom'] - 16) < 0.05
        and abs(w['bearing'] - 40) < 0.5
        and abs(w['pitch'] - 60) < 0.5,
        w,
    )
    # the tower stands 300 m to the east; looking north-east (40°) it must be on the right, and in full colour
    check('real: and what stands in the east is drawn in the east', n > 100 and x > 560, (x, y, n))
    credit = page.inner_text('.re-foot')
    hidden = ev(
        "['map', 'topbar', 'speedo', 'zoomHint'].map((id) => getComputedStyle(document.getElementById(id)).visibility)"
    )
    check(
        'real: Google Maps, the credits of the tiles on the screen and its terms are shown; the other map and its labels are not',
        'Google Maps' in credit
        and 'Google; Stand-in Ocean; Stand-in Town' in credit
        and 'Terms' in credit
        and set(hidden) == {'hidden'},
        (credit, hidden),
    )
    check(
        'real: one root for the session, and every tile carries the key and the session',
        len([x for x in log if x[0] == 'root.json']) == 1
        and {x[0] for x in log} == {'root.json', 'first.json', 'globe.glb', 'town.glb'}
        and all(x[1] == KEY for x in log)
        and all(x[2] == ['SESSION-1'] for x in log if x[0] != 'root.json'),
        log,
    )

    page.mouse.move(450, 330)
    page.mouse.down()
    page.mouse.move(330, 380, steps=6)
    page.mouse.up()
    page.wait_for_timeout(1200)
    moved = ev('__w.real.view.where()')
    for _ in range(5):
        page.mouse.wheel(0, -300)
        page.wait_for_timeout(120)
    page.wait_for_timeout(1500)
    near = ev('__w.real.view.where()')
    page.click('.re-n')
    page.wait_for_timeout(500)
    north = ev('__w.real.view.where()')
    check(
        'real: dragging moves it, the wheel comes closer, N turns north up',
        abs(moved['lon'] - w['lon']) + abs(moved['lat'] - w['lat']) > 1e-4
        and near['zoom'] > moved['zoom'] + 0.1
        and abs(north['bearing']) < 0.5,
        (moved, near, north),
    )
    page.keyboard.press('Escape')
    page.wait_for_timeout(600)
    back = ev(
        "({ lat: __w.map.getCenter().lat, zoom: __w.map.getZoom(), shown: getComputedStyle(map).visibility })"
    )
    page.keyboard.press('r')
    page.wait_for_timeout(1500)
    again = len([x for x in log if x[0] == 'root.json'])
    check(
        'real: closing it leaves the map where you were; opening it again costs no new session',
        abs(back['lat'] - north['lat']) < 1e-4
        and abs(back['zoom'] - north['zoom']) < 0.1
        and back['shown'] == 'visible'
        and again == 1
        and ev('__w.real.state') == 'on',
        (back, north, again),
    )
    page.select_option('.re-go', label='Eiffel Tower')
    page.wait_for_timeout(1500)
    far = ev('__w.real.view.where()')
    check('real: the list of places takes you there', abs(far['lon'] - 2.2945) < 0.05, far)
    page.click('.re-key')
    page.click('.re-forget')
    page.wait_for_timeout(300)
    check(
        'real: your key can be taken out of the browser again',
        KEY not in ev('JSON.stringify(localStorage)') and not ev('!!__w.real.view'),
    )
    bad = [e for e in errs if 'TilesRenderer' not in e and '403' not in e]
    check('real: no errors on the page', not bad, bad)
    ctx.close()

    ctx = browser.new_context(
        viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True
    )
    log2 = []
    ctx, page, errs, net = open_page(
        browser, ctx=ctx, url=TOWN, setup=google(log2, [200]), storage={'googleKey': KEY}
    )
    idle(page)
    page.tap('.w-real')
    page.wait_for_function('__w.real.view && Math.abs(__w.real.view.ground - 45) < 2', timeout=60000)
    page.wait_for_timeout(1000)
    shot(page, '91_real_phone')
    wide = page.evaluate(
        "document.documentElement.scrollWidth <= innerWidth && document.querySelector('.re-key').getBoundingClientRect().right <= innerWidth"
    )
    check('real: it works and fits on a phone', wide and not errs, errs)
    ctx.close()
