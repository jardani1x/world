"""What makes a street look real: the picture stage (src/photo/cinema.js), clouds, the mirror in water and puddles, dust and leaves, the
streets' own surfaces; and the railway (src/photo/rail.js) where there is one."""

from harness import BASE, check, idle, mean_lum, new_net, open_page, shot
from PIL import ImageChops, ImageStat

NOON = '&time=2026-06-12T13:00:00Z'
PAGE = f'{BASE}/index.html?debug&life=off&look=photo{NOON}'
CANAL = '19.2/52.0718/5.1189/-75/74'
RAILS = (
    '17.6/1.3114/103.8714/0/62'  # the railway is the real one; the streets around it are lent from Utrecht
)
STREETS = "__w.photo.city.C.state === 'ready' && __w.photo.city.C.grow === 1"


def run(browser):
    street(browser)
    railway(browser)
    missing(browser)


def diff(a, b):
    """how far two pictures are apart, per colour, of 255"""
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


def still(page):
    """one more picture, with everything that moves standing still"""
    n = page.evaluate('__w.photo.city.C.frames')
    page.evaluate('__w.map.triggerRepaint()')
    page.wait_for_function(f'__w.photo.city.C.frames > {n + 2}', timeout=60000)
    idle(page)


def street(browser):
    net = new_net()
    net['real'] = True
    got = []
    ctx, page, errs, net = open_page(browser, 900, 560, url=f'{PAGE}#view={CANAL}', net=net)
    page.on('request', lambda q: got.append(q.url))
    ev = page.evaluate
    page.wait_for_function(STREETS, timeout=150000, polling=200)
    ev('__w.photo.cinema.F.fixed = true')  # or a slow machine is given a simpler picture halfway
    still(page)
    s = ev(
        """(() => { const C = __w.photo.city.C, F = __w.photo.cinema.F, U = C.mats.ground.uniforms; return { film: F.state, level: F.level, frames: F.frames,
        error: F.error || C.error, street: !!(U.tStreet.value && U.tStreetN.value), mirror: U.uMirror.value.x, motes: C.motes.group.visible, much: C.motes.much,
        calls: C.info.calls, rail: C.rail.R.state }; })()"""
    )
    full = shot(page, '200_scene_canal')
    check(
        'scene: the picture stage, the streets\' surfaces, the mirror, dust and leaves all run, without an error',
        s['film'] == 'ready'
        and s['frames'] > 0
        and s['street']
        and s['mirror'] == 1
        and s['motes']
        and max(s['much']) > 0
        and not s['error'],
        s,
    )
    check(
        'scene: Utrecht has no railway, so none is fetched',
        s['rail'] == 'idle' and not [u for u in got if '/rail/' in u],
        s['rail'],
    )

    def without(js, back):
        ev(js)
        still(page)
        im = shot(page, '201_scene_without')
        ev(back)
        still(page)
        return im

    plain = without('__w.photo.cinema.setOn(false)', '__w.photo.cinema.setOn(true)')
    check(
        'scene: the picture stage changes the picture, but not how bright it is by much',
        1.0 < diff(full, plain) < 40 and abs(mean_lum(full) - mean_lum(plain)) < 30,
        (round(diff(full, plain), 1), round(mean_lum(full)), round(mean_lum(plain))),
    )
    ev('__w.photo.city.C.motes.on = false')  # dust and leaves drift
    full = without('1', '1')
    flat = without('__w.photo.city.C.mirror = false', '__w.photo.city.C.mirror = true')
    again = shot(page, '202_scene_again')
    check(
        'scene: the water mirrors the houses: without the mirror it looks different, with it again the same as before',
        diff(full, flat) > 0.15 and diff(full, again) < diff(full, flat),
        (round(diff(full, flat), 2), round(diff(full, again), 2)),
    )
    check('scene: nothing in the console', not errs, errs[:3])
    ctx.close()


def railway(browser):
    ctx, page, errs, net = open_page(
        browser,
        900,
        560,
        url=f'{PAGE.replace("life=off", "life=on").replace("T13", "T05")}#view={RAILS}',
        net=new_net() | {'lent': True},
    )
    ev = page.evaluate
    page.wait_for_function(
        "__w.photo.city.C.rail && __w.photo.city.C.rail.R.state === 'ready'", timeout=150000, polling=200
    )
    ev('__w.photo.cinema.F.fixed = true; __w.photo.city.C.rail.R.clock = 1000267')
    still(page)
    R = "(() => { const R = __w.photo.city.C.rail.R; return { state: R.state, pieces: R.pieces, draws: R.draws, cars: R.cars, error: R.error || __w.photo.city.C.error, calls: __w.photo.city.C.info.calls }; })()"
    s = ev(R)
    a = shot(page, '203_rail')
    check(
        'scene: at Kallang the viaduct, the station and trains stand where the map has the line, in few draws',
        s['pieces'] > 200 and 0 < s['draws'] < 60 and s['cars'] >= 6 and not s['error'],
        s,
    )
    ev('__w.photo.city.C.rail.R.clock = 1000300')
    still(page)
    b = shot(page, '204_rail_later')
    check('scene: half a minute later the trains are somewhere else', diff(a, b) > 0.05, round(diff(a, b), 3))
    ev('__w.photo.city.setTrains(false); __w.map.triggerRepaint()')
    still(page)
    check(
        'scene: without the simulated life there are no trains, but the line stays',
        ev(R)['cars'] == 0 and ev(R)['pieces'] > 200,
        ev(R),
    )
    check('scene: nothing in the console at the railway', not errs, errs[:3])
    ctx.close()


def missing(browser):
    """the railway's files cannot be had: the streets come all the same"""
    ctx, page, errs, net = open_page(
        browser,
        600,
        400,
        url=f'{PAGE}#view={RAILS}',
        net=new_net() | {'lent': True},
        setup=lambda p: p.route('**/assets/photo/rail/**', lambda r: r.abort()),
    )
    page.wait_for_function(
        f"window.__w && {STREETS} && __w.photo.city.C.rail.R.state === 'failed'", timeout=150000, polling=200
    )
    s = page.evaluate('[__w.photo.city.C.state, __w.photo.city.C.rail.R.error, __w.photo.city.C.error]')
    check(
        'scene: without the railway\'s files the streets come all the same',
        s[0] == 'ready' and s[1] and not s[2],
        s,
    )
    ctx.close()
