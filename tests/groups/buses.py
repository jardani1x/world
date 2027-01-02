"""The buses: chosen instead of the car, driven, seen from the driver's seat, and sent to follow you."""

import json
import os

from groups.driving import DV, ROAD, begin, frames
from groups.facades import STREETS
from harness import ROOT, check, new_net, open_page, shot

NOW = "(() => { const d = __w.drive, c = d.car, D = d.D; return { state: D.state, vehicle: D.view.D.vehicle, name: D.ph.K.name, y: c.now.y, x: c.now.x, z: c.now.z, kmh: c.fwd * 3.6, touch: c.touch.join(''), road: c.surf.every((s) => s === 'road'), shown: [...document.querySelectorAll('[data-vehicle][aria-pressed=true]')].map((b) => b.dataset.vehicle).join(), err: D.error }; })()"
SAVED = "JSON.parse(localStorage.getItem('world-3d')).drive"
# where the camera is, in the vehicle's own axes: left of its middle, above the road, ahead of its middle
EYE = "(() => { const V = __w.photo.city.C.view, F = __w.drive.frame, c = __w.drive.car, n = c.now, f = c.f, l = Math.hypot(f[0], f[2]), x = (V.origin.x + V.eye[0] * V.s - F.ax) / F.s - n.x, z = (V.origin.y + V.eye[2] * V.s - F.ay) / F.s - n.z; return [(x * f[2] - z * f[0]) / l, V.eye[1] - n.y + __w.drive.D.ph.K.rest, (x * f[0] + z * f[2]) / l]; })()"


def pick(page, name):
    page.click('[data-act=pick]')
    page.click(f'[data-vehicle={name}]')
    page.wait_for_function(f"__w.drive.D.view.D.vehicle === '{name}'", timeout=60000)


def view(page, name):
    """press C until the line on the screen says so"""
    for _ in range(4):
        page.keyboard.press('c')
        if name in page.inner_text('.dv-note'):
            return True
    return False


def hills(browser):
    """the real streets, on made-up hills: a bus chosen on a slope once jumped up and fell on its side"""
    net = new_net()
    net['real'] = net['hilly'] = True
    ctx, page, errs, net = open_page(browser, 760, 480, url=f'{DV}#view={ROAD}', net=net)
    # driving waits only a moment for the heights, and those wait for the streets
    page.wait_for_function(STREETS, timeout=150000, polling=300)
    ev = page.evaluate
    begin(page)
    frames(page, 45, False)  # the ground rises little by little
    walls = ev(
        """(() => { const P = __w.drive.D.ph.P; let n = 0, off = 0, high = 0;
        for (const b of P.still.values()) if (b) { const p = b.GetPosition(), x = p.GetX(), y = p.GetY(), z = p.GetZ();
          n++; off = Math.max(off, Math.abs(y - __w.drive.heightAt(x, z))); high = Math.max(high, Math.abs(y)); }
        return { hills: __w.drive.D.hills, n, off, high }; })()"""
    )
    check(
        'drive: on hills the walls you can run into stand as high as the houses, from the start',
        walls['hills'] and walls['n'] > 5 and walls['off'] < 0.01 and walls['high'] > 0.5,
        walls,
    )
    # the steepest roads within reach, and how steep they are
    spots = ev(
        """(() => { const D = __w.drive.D, h = __w.drive.heightAt, out = [];
        for (let i = 0; i < 260; i++) { const a = i * 2.4, d = 14 * Math.sqrt(i), r = D.streets.spot(Math.cos(a) * d, Math.sin(a) * d, 40); if (!r) continue;
          const g = Math.hypot(h(r.x + 3, r.z) - h(r.x - 3, r.z), h(r.x, r.z + 3) - h(r.x, r.z - 3)) / 6;
          if (out.every((q) => Math.hypot(q.x - r.x, q.z - r.z) > 30)) out.push({ x: r.x, z: r.z, hx: r.hx, hz: r.hz, g }); }
        return out.sort((p, q) => q.g - p.g).slice(0, 4); })()"""
    )
    got = []
    for i, s in enumerate(spots):
        name = ('bus', 'bus2')[i % 2]
        ev('(s) => __w.drive.D.ph.place(s.x, s.z, s.hx, s.hz)', s)
        frames(page, 3, False)
        ev(
            """(() => { const D = __w.drive.D; D.worst = { up: 1, ms: 0 }; clearInterval(D.spy);
            D.spy = setInterval(() => { const q = __w.drive.car; if (q && q.upright !== undefined) { D.worst.up = Math.min(D.worst.up, q.upright); D.worst.ms = Math.max(D.worst.ms, q.speed); } }, 5); })()"""
        )
        ok = ev(f"__w.drive.setVehicle('{name}')")
        resets = ev('__w.drive.D.resets')
        frames(page, 90, False)
        a = ev(NOW)
        w = ev('(() => { clearInterval(__w.drive.D.spy); return __w.drive.D.worst; })()')
        got.append((name, round(s['g'], 3), ok, a['touch'], w, ev('__w.drive.D.resets') - resets))
        if i == 0:
            frames(page, 2)
            shot(page, '70_bus_hill')
    check(
        'buses: chosen on a slope, a bus stands on its wheels and stays there',
        len(got) == 4
        and got[0][1] > 0.04
        and all(
            ok and t == '1111' and w['up'] > 1 / (1 + g * g) ** 0.5 - 0.01 and w['ms'] < 1 and not r
            for _, g, ok, t, w, r in got
        )
        and not errs,
        (got, errs[:3]),
    )
    ctx.close()


def run(browser):
    hills(browser)
    GPS = open(os.path.join(ROOT, 'tests', 'play_gps.js')).read()
    got = []
    net = new_net()
    net['real'] = True
    ctx = browser.new_context(viewport={'width': 760, 'height': 480})
    ctx.add_init_script(GPS)
    ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{DV}#view={ROAD}', net=net)
    page.on('request', lambda q: got.append(q.url))
    ev = page.evaluate
    begin(page)
    frames(page, 45, False)
    early = [u for u in got if '/drive/bus' in u]
    page.click('[data-act=pick]')
    menu = ev("[...document.querySelectorAll('.dv-pick [data-vehicle]')].map((b) => b.textContent)")
    paints = page.is_visible('.dv-pick [data-paint]')
    page.click('.dv-pick [data-paint=blue]')
    blue = ev('__w.drive.D.view.D.paint') == 'blue' and ev(SAVED)['paint'] == 'blue'
    page.keyboard.press('Escape')
    shut = page.is_hidden('.dv-pick') and ev('__w.drive.D.state') == 'on'
    check(
        'buses: one button opens the choice between the car, its colours and two buses; Escape shuts it again',
        menu == ['Car', 'Double-decker', 'City bus'] and paints and blue and shut and not early,
        (menu, paints, blue, shut, early),
    )
    a = ev(NOW)
    pick(page, 'bus2')
    frames(page, 50, False)
    b = ev(NOW)
    check(
        'buses: the double-decker takes the place of the car, on its wheels, on the road',
        b['vehicle'] == 'bus2'
        and b['name'] == 'Double-decker'
        and b['touch'] == '1111'
        and b['road']
        and abs(b['y'] - 1) < 0.15
        and ((a['x'] - b['x']) ** 2 + (a['z'] - b['z']) ** 2) ** 0.5 < 40
        and b['shown'] == 'bus2'
        and ev(SAVED)['vehicle'] == 'bus2'
        and len([u for u in got if 'bus2.glb' in u]) == 1,
        (a, b),
    )
    while ev(SAVED)['cam'] != 0:
        page.keyboard.press('c')
    frames(page, 30, False)
    frames(page, 2)
    im = shot(page, '64_bus_double')
    px = [im.getpixel((x, y)) for x in range(300, 460, 6) for y in range(150, 420, 6)]
    green = sum(p[1] > 110 and p[1] > 1.06 * p[0] and p[1] > 1.6 * p[2] for p in px)
    check('buses: it is drawn: a green bus in the middle of the picture', green > 250, (green, len(px)))
    page.click('[data-act=pick]')
    hidden = page.is_hidden('.dv-pick [data-paint]')
    page.click('[data-act=pick]')
    page.keyboard.press('v')
    said = page.inner_text('.dv-note')
    check('buses: a bus keeps its livery', hidden and 'Only the car' in said, (hidden, said))

    ok = view(page, 'Driver’s seat')
    frames(page, 4, False)
    frames(page, 2)
    eye = ev(EYE)
    still = ev("__w.drive.D.view.D.rig.needles.speed.quaternion.toArray()")
    page.keyboard.down('w')
    frames(page, 130, False)
    page.keyboard.down('d')
    frames(page, 14, False)
    frames(page, 2)
    c = ev(NOW)
    eye2 = ev(EYE)
    turned = ev(
        "(() => { const R = __w.drive.D.view.D.rig, a = R.wheel.quaternion.angleTo(R.hub), n = R.needles.speed.quaternion; return { wheel: a, needle: n.toArray(), steer: __w.drive.car.steer }; })()"
    )
    shot(page, '65_bus_seat')
    page.keyboard.up('d')
    page.keyboard.up('w')
    dot = abs(sum(p * q for p, q in zip(still, turned['needle'])))
    check(
        'buses: from the driver’s seat you look out of the windscreen, at the wheel and the dials; both move as you drive',
        ok
        and all(
            abs(e[0] + 0.64) < 0.1 and abs(e[1] - 1.8) < 0.15 and abs(e[2] - 4.1) < far
            for e, far in ((eye, 0.1), (eye2, 0.5))  # as it drives, the picture is one step behind
        )
        and c['kmh'] > 15
        and turned['wheel'] > 0.3
        and turned['steer'] > 0.05
        and dot < 0.97,
        (ok, eye, eye2, c['kmh'], turned, dot),
    )

    page.keyboard.press('r')
    ev('__trip.go(120, 60, 520, 420)')
    page.click('.dv-f')
    frames(page, 330, False)
    frames(page, 2)
    f = ev('__trip.look()')
    eye = ev(EYE)
    shot(page, '66_bus_follow_seat')
    check(
        'buses: Follow me works with a bus, and from its driver’s seat',
        f['on'] and f['state'] == 'ride' and f['apart'] < 60 and f['road'] < 4 and abs(eye[0] + 0.64) < 0.1,
        (f, eye),
    )
    pick(page, 'bus')
    frames(page, 120, False)
    g = ev('__trip.look()')
    b = ev(NOW)
    eye = ev(EYE)
    check(
        'buses: you can change to the city bus on the way, and it goes on following you',
        g['on']
        and b['vehicle'] == 'bus'
        and g['apart'] < 60
        and g['road'] < 4
        and ev(SAVED) == {**ev(SAVED), 'vehicle': 'bus', 'cam': 3},
        (g, b, eye),
    )
    page.click('.dv-f')
    page.keyboard.press('b')
    page.wait_for_function("__w.drive.D.view.D.vehicle === 'car'", timeout=60000)
    frames(page, 10, False)
    frames(page, 1)
    eye = ev(EYE)
    shot(page, '67_car_seat')
    page.keyboard.down('a')
    frames(page, 20, False)
    frames(page, 1)
    wheel = ev('(() => { const R = __w.drive.D.view.D.rig; return R.wheel.quaternion.angleTo(R.hub); })()')
    page.keyboard.up('a')
    check(
        'buses: B goes round to the next one: the car again, whose driver sits low, on the left, at a wheel that turns too',
        ev(NOW)['name'] == 'Car' and abs(eye[0] - 0.36) < 0.1 and abs(eye[1] - 1.13) < 0.15 and wheel > 0.3,
        (eye, wheel),
    )
    # towards a place on the map: another vehicle takes over the way
    ev('__w.drive.goTo(520, 420)')
    line = ev('!!__w.drive.D.pilot.P.line')
    page.keyboard.press('b')
    page.wait_for_function("__w.drive.D.view.D.vehicle === 'bus2'", timeout=60000)
    frames(page, 60, False)
    d = ev('({ goal: !!__w.drive.D.goal, line: !!__w.drive.D.pilot.P.line, auto: __w.drive.D.auto })')
    check(
        'buses: on the way to a place, the next vehicle drives on to it', line and d['goal'] and d['line'], d
    )
    ev('__w.drive.stop()')
    check('buses: no console errors', not errs, [x[-300:] for x in errs[:3]])
    ctx.close()

    # a phone, where the bus you chose last time cannot be fetched
    pctx = browser.new_context(
        viewport={'width': 390, 'height': 664}, device_scale_factor=2, is_mobile=True, has_touch=True
    )
    pctx.add_init_script(
        f"if (!localStorage.getItem('world-3d')) localStorage.setItem('world-3d', {json.dumps(json.dumps({'drive': {'vehicle': 'bus2', 'cam': 0}}))})"
    )
    net = new_net()
    net['real'] = True
    net['photo_fail'] = {'terrain'}  # and no heights either
    pctx, page, errs, net = open_page(browser, ctx=pctx, url=f'{DV}#view={ROAD}', net=net)
    page.route('**/drive/bus2.glb*', lambda q: q.abort())
    ev = page.evaluate
    ev('__w.map.setPixelRatio(1)')
    st = begin(page)
    page.wait_for_timeout(900)
    said = page.inner_text('.dv-note')
    a = ev(NOW)
    page.unroute('**/drive/bus2.glb*')
    check(
        'buses: when the bus cannot be fetched you get the car, and are told so',
        st == 'on' and a['name'] == 'Car' and a['vehicle'] == 'car' and 'could not be fetched' in said,
        (st, a, said),
    )
    page.tap('[data-act=pick]')
    frames(page, 2)
    shot(page, '68_bus_menu_phone')
    lay = ev(
        "(() => { const box = (n) => { const b = n.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }, all = [...document.querySelectorAll('.dv-pick button')].map(box), p = box(document.querySelector('.dv-pick')), others = [...document.querySelectorAll('.dv-right .dv-b, .dv-pad, .dv-p')].map(box); return { n: all.length, out: all.filter((b) => b[0] < 0 || b[1] < 0 || b[2] > innerWidth || b[3] > innerHeight).length, small: all.filter((b) => b[2] - b[0] < 44 || b[3] - b[1] < 44).length, over: others.filter((b) => b[0] < p[2] && p[0] < b[2] && b[1] < p[3] && p[1] < b[3]).length }; })()"
    )
    page.tap('[data-vehicle=bus2]')
    page.wait_for_function("__w.drive.D.view.D.vehicle === 'bus2'", timeout=60000)
    frames(page, 40, False)
    frames(page, 2)
    shot(page, '69_bus_phone')
    check(
        'buses: on a phone the choice fits the screen and your thumb, and later the bus does come',
        lay == {'n': 10, 'out': 0, 'small': 0, 'over': 0}
        and ev(NOW)['touch'] == '1111'
        and page.is_hidden('.dv-pick'),
        (lay, ev(NOW)),
    )
    page.set_viewport_size({'width': 740, 'height': 360})
    page.wait_for_timeout(300)
    page.tap('[data-act=pick]')
    lay = ev(
        "(() => { const all = [...document.querySelectorAll('.dv-pick button')].map((n) => n.getBoundingClientRect()); return all.filter((b) => b.width && (b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight)).length; })()"
    )
    check('buses: and with the phone on its side', lay == 0, lay)
    page.keyboard.press('Escape')
    n = len(errs)  # the bus that was kept away above left its own
    ground = "({ hills: __w.drive.D.hills, there: !!__w.map.terrain })"
    frames(page, 2)
    on = ev(ground)
    page.emulate_media(color_scheme='dark')  # a new style brings the ground with it
    page.wait_for_function(
        "document.documentElement.dataset.theme === 'dark' && __w.map.isStyleLoaded()", timeout=60000
    )
    page.wait_for_timeout(1500)
    frames(page, 3)
    dark = ev(ground)
    ev('__w.drive.stop()')
    page.wait_for_timeout(300)
    off = ev(ground)
    check(
        "drive: where the heights do not come, the map's own ground is taken away while driving (a pale strip across the houses) and put back afterwards",
        on == dark == {'hills': False, 'there': False}
        and off['there']
        and ev('__w.map.terrain.options.source') == 'terrain'
        and not errs[n:],
        (on, dark, off, errs[n:][:3]),
    )

    # a bus that is still on its way when you stop must not take the place of what you drive next
    held = []
    page.route('**/drive/bus.glb*', lambda q: held.append(q))
    begin(page)
    frames(page, 2)
    ev("void __w.drive.setVehicle('bus')")
    page.wait_for_timeout(600)
    ev('__w.drive.stop()')
    begin(page)
    frames(page, 2)
    free = ev("__w.drive.setVehicle('car')")
    for q in held:
        q.continue_()
    page.wait_for_timeout(5000)
    frames(page, 2)
    a = ev(NOW)
    page.unroute('**/drive/bus.glb*')
    b = ev("__w.drive.setVehicle('bus')")
    frames(page, 2)
    check(
        'buses: one that arrives after you stopped does not push itself into the next drive, and can be chosen there',
        len(held) == 1
        and free
        and (a['vehicle'], a['name'], ev(SAVED)['vehicle']) == ('car', 'Car', 'bus')
        and b
        and ev(NOW)['name'] == 'City bus',
        (len(held), free, a, b, ev(NOW)),
    )
    pctx.close()
