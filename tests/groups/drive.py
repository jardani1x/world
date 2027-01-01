"""The driving simulator."""

import re

from groups.driving import DV, ROAD, begin, frames
from harness import check, idle, mean_lum, new_net, node_checks, open_page, shot

# 16 m from a wall, straight at it
# towards a wall 16 m away, from a place with room around it, also for the camera behind
AT_WALL = "(() => { const d = __w.drive, st = d.D.streets, c = d.car.now, b = 16, near = st.cells(c.x, c.z, 90).map(st.solids).flatMap((s) => { const o = []; for (let i = 0; i < s.walls.length; i += 7) o.push(s.walls.slice(i, i + 7)); return o; }).filter((w) => Math.hypot(w[2] - w[0], w[3] - w[1]) > 7).map((w) => ({ x: (w[0] + w[2]) / 2, z: (w[1] + w[3]) / 2, nx: w[4], nz: w[5] })).filter((w) => d.D.ph.clear(w.x + w.nx * b, d.heightAt(w.x, w.z) + 1, w.z + w.nz * b, -w.nx * (b - 0.5), 0, -w.nz * (b - 0.5)) > 0.99 && st.room(w.x + w.nx * b, w.z + w.nz * b, -w.nx, -w.nz, 3.5, 2) && d.D.ph.clear(w.x + w.nx * b, d.heightAt(w.x, w.z) + 2, w.z + w.nz * b, w.nx * 8, 3, w.nz * 8) > 0.99); const w = near[0]; d.D.ph.place(w.x + w.nx * b, w.z + w.nz * b, -w.nx, -w.nz, 19); return near.length; })()"


def run(browser):
    node_checks('drive')
    CAR = "(() => { const d = __w.drive, c = d.car; return { state: d.D.state, x: c.now.x, y: c.now.y, z: c.now.z, kmh: c.fwd * 3.6, touch: c.touch.join(''), f: c.f, shown: +document.querySelector('.dv-gauge b').textContent, err: d.D.error }; })()"

    got = []
    net = new_net()
    net['real'] = True
    net['hilly'] = True
    ctx = browser.new_context(viewport={'width': 760, 'height': 480})
    ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{DV}#view={ROAD}', net=net)
    page.on('request', lambda q: got.append(q.url))
    ev = page.evaluate
    early = [u for u in got if 'jolt' in u or 'recast' in u or '/drive/' in u and '/src/' not in u]
    check(
        'drive: the button is there in the photo view, and nothing for driving is fetched before you use it',
        page.is_visible('.w-drive')
        and not early
        and ev("document.querySelector('.w-drive').getAttribute('aria-label')").startswith('Drive'),
        early[:3],
    )
    ev("__w.map.jumpTo({ zoom: 6, pitch: 0 })")
    page.keyboard.press('d')
    page.wait_for_timeout(300)
    check(
        'drive: far out it asks you to zoom in first',
        ev("__w.drive.D.state") == 'off' and 'Zoom in' in page.inner_text('#status'),
    )
    before = ev(
        "(() => { const m = __w.map; m.jumpTo({ center: [5.12204, 52.07138], zoom: 16.6, pitch: 62, bearing: -28 }); return [m.getMaxZoom(), m.getMaxPitch(), m.getVerticalFieldOfView(), m.getPixelRatio()]; })()"
    )
    st = begin(page)
    frames(page, 45, False)
    frames(page, 3)
    c = ev(CAR)
    o = ev(
        "({ bar: getComputedStyle(document.getElementById('topbar')).display, order: ['photo-city', 'photo-life', 'drive-car'].map((i) => __w.map.style._order.indexOf(i)), calls: __w.drive.D.view.D.info.calls, frames: __w.drive.D.view.D.frames, hills: __w.drive.D.hills, labels: __w.map.getStyle().layers.filter((l) => l.type === 'symbol' && (l.layout || {}).visibility !== 'none').length, credit: document.querySelector('.dv-credit').textContent })"
    )
    check(
        'drive: it starts on a real street: car on its four wheels, over the streets and the traffic, map controls out of the way',
        st == 'on'
        and c['touch'] == '1111'
        and ev("__w.drive.car.surf.every((s) => s === 'road')")
        and o['bar'] == 'none'
        and 0 < o['order'][0] < o['order'][1] < o['order'][2]
        and o['frames'] > 2
        and o['labels'] == 0
        and not errs,
        (st, c, o, errs[:3]),
    )
    check(
        'drive: the map makers are still credited while driving',
        all(k in o['credit'] for k in ('OpenStreetMap', 'Sentinel-2', 'Tilezen')),
        o['credit'],
    )
    im = shot(page, '50_drive_day')
    px = [im.getpixel((x, y)) for x in range(320, 440, 6) for y in range(250, 420, 6)]
    red = sum(p[0] > 90 and p[0] > 2.2 * p[1] and p[0] > 2.2 * p[2] for p in px)
    aim = ev(
        "(() => { const v = __w.photo.city.C.view, c = __w.drive.car.now, F = __w.drive.frame, T = v.P.elements, x = (F.ax + c.x * F.s - v.origin.x) / v.s, z = (F.ay + c.z * F.s - v.origin.y) / v.s, y = c.y, w = T[3] * x + T[7] * y + T[11] * z + T[15]; return [(T[0] * x + T[4] * y + T[8] * z + T[12]) / w, (T[1] * x + T[5] * y + T[9] * z + T[13]) / w]; })()"
    )
    check(
        'drive: the car is drawn where the physics says it is, in the middle of the picture',
        red > 90 and abs(aim[0]) < 0.12 and -0.6 < aim[1] < 0.05,
        (red, aim),
    )
    same = ev(
        "(() => { const v = __w.photo.city.C.view, F = __w.drive.frame, c = __w.drive.car.now; let worst = 0, big = 0; for (let i = 0; i < 60; i++) { const x = c.x + Math.cos(i) * i * 12, z = c.z + Math.sin(i) * i * 12, a = __w.drive.heightAt(x, z), b = __w.photo.city.C.heightAt((F.ax + x * F.s - v.origin.x) / v.s, (F.ay + z * F.s - v.origin.y) / v.s); worst = Math.max(worst, Math.abs(a - b)); big = Math.max(big, Math.abs(a)); } return [worst, big]; })()"
    )
    check(
        'drive: hills are real height, and the wheels and the picture agree on them',
        o['hills'] and same[0] < 0.05 and same[1] > 8,
        same,
    )
    page.keyboard.down('w')
    frames(page, 75, False)
    a = ev(CAR)
    page.keyboard.down('a')
    frames(page, 25, False)
    b = ev(CAR)
    page.keyboard.up('a')
    page.keyboard.up('w')
    turn = a['f'][0] * b['f'][2] - a['f'][2] * b['f'][0]
    frames(page, 1)
    g = ev(CAR)
    check(
        'drive: W drives, A steers left, and the gauge shows the real speed',
        a['kmh'] > 30 and turn < -0.05 and abs(g['shown'] - g['kmh']) < 3 and not a['err'],
        (round(a['kmh']), round(turn, 2), g['shown'], round(g['kmh'])),
    )
    # that turn can end against a house or a passing van: back on the road, with the others out of the way
    ev("__w.drive.act('reset')")
    ev('__w.photo.life.sim.S.cars.forEach((c) => { c.off_ = true; })')
    page.keyboard.down('w')
    frames(page, 45, False)
    page.keyboard.up('w')
    fast = ev(CAR)
    page.keyboard.down(' ')
    frames(page, 120, False, True)
    page.keyboard.up(' ')
    s0 = ev(CAR)
    page.keyboard.down('ArrowDown')
    frames(page, 40, False, True)
    r = ev(CAR)
    page.keyboard.up('ArrowDown')
    check(
        'drive: the handbrake stops it and the brake then reverses',
        fast['kmh'] > 15 and abs(s0['kmh']) < 6 and r['kmh'] < -5,
        (round(fast['kmh']), round(s0['kmh']), round(r['kmh'])),
    )
    snd = ev(
        "(() => { const s = __w.drive.D.sound.S; return { ready: s.ready, err: s.error, levels: s.levels }; })()"
    )
    page.keyboard.down('w')
    frames(page, 110, False)
    loud = ev(
        "Object.entries(__w.drive.D.sound.S.levels).filter(([k, v]) => /^engine/.test(k) && v > 0.05).length"
    )
    page.keyboard.up('w')
    page.keyboard.press('m')
    check(
        'drive: the engine is heard, and M mutes it and is remembered',
        snd['ready']
        and loud >= 1
        and ev(
            "__w.drive.D.sound.S.muted && JSON.parse(localStorage.getItem('world-3d')).drive.sound === false && document.querySelector('[data-act=sound]').getAttribute('aria-pressed') === 'false'"
        ),
        (snd, loud),
    )
    page.keyboard.press('m')
    page.keyboard.press('r')
    frames(page, 5, False)
    h0 = ev('location.hash')
    goal = ev(
        "(() => { const d = __w.drive, ok = d.goTo(d.car.now.x + 260, d.car.now.z - 420); return [ok, d.D.pilot.P.line && d.D.pilot.P.line[d.D.pilot.P.line.length - 1].s]; })()"
    )
    frames(page, 2)
    nx = page.inner_text('.dv-turn') if page.is_visible('.dv-turn') else ''
    shot(page, '51_drive_route')
    page.keyboard.press('t')
    m0 = ev('__w.drive.D.odo')
    frames(page, 600, False)
    red = ev('__w.drive.D.odo') - m0 < 60 and [frames(page, 450, False) for _ in range(2)]
    q = ev(
        "({ auto: __w.drive.D.auto, odo: __w.drive.D.odo, off: __w.drive.D.pilot.P.off, hits: __w.drive.D.hits, mesh: __w.drive.D.mesh.Q.tiles.size, err: __w.drive.D.error, ms: __w.drive.D.ms })"
    )
    check(
        'drive: it finds a way through the streets and drives itself there, on its line',
        goal[0]
        and goal[1] > 200
        and re.search(r'\d+ (m|km)', nx)
        and q['auto']
        and q['odo'] - m0 > 40
        and q['off'] < 4
        and q['mesh'] > 15
        and not q['err'],
        (goal, nx, q),
    )
    check(
        'drive: the address bar and the news stay still while you drive',
        ev('location.hash') == h0 and not page.is_visible('#news'),
    )
    check('drive: the simulation itself takes little of each frame', q['ms'] < 8, f"{q['ms']:.1f} ms")
    page.keyboard.down('a')
    frames(page, 4, False)
    page.keyboard.up('a')
    check('drive: touching the wheel gives it back to you', not ev('__w.drive.D.auto'))
    cams = []
    for _ in range(4):
        page.keyboard.press('c')
        frames(page, 2)
        cams.append(ev("__w.photo.city.C.drive.cam.y - __w.drive.car.now.y"))
    check(
        'drive: C goes through four views: high, bonnet, driver’s seat, behind',
        cams[0] > 3 and cams[1] < 1.2 and 0.4 < cams[2] < 0.7 and 0.8 < cams[3] < 3.2,
        [round(v, 2) for v in cams],
    )
    walls = []
    for k in range(6):  # backed up against buildings: the camera may climb, but never goes through a wall
        ok = ev(
            f"(() => {{ const d = __w.drive, st = d.D.streets, c = d.car.now, near = st.cells(c.x, c.z, 90).map(st.solids).flatMap((s) => {{ const o = []; for (let i = 0; i < s.walls.length; i += 7) o.push(s.walls.slice(i, i + 7)); return o; }}).filter((w) => Math.hypot(w[2] - w[0], w[3] - w[1]) > 5); if (!near.length) return false; const w = near[Math.floor(near.length * {k / 6})]; d.D.ph.place((w[0] + w[2]) / 2 + w[4] * 3.2, (w[1] + w[3]) / 2 + w[5] * 3.2, w[4], w[5]); return true; }})()"
        )
        frames(page, 50, False)
        walls.append(
            ev(
                "(() => { const d = __w.drive, F = d.frame, q = __w.photo.city.C.drive.cam, c = d.car.now, x = (q.mx - F.ax) / F.s, z = (q.my - F.ay) / F.s; return [d.D.ph.clear(c.x, c.y + 0.75, c.z, x - c.x, q.y - c.y - 0.75, z - c.z), Math.hypot(x - c.x, q.y - c.y, z - c.z)]; })()"
            )
            if ok
            else [1, 3]
        )
    check(
        'drive: with a wall right behind, the camera stays on this side of it',
        all(w[0] > 0.999 and w[1] > 1.2 for w in walls),
        [[round(x, 2) for x in w] for w in walls],
    )
    # against a wall at 19 m/s, as seen from high up: sparks, glass and dust
    page.keyboard.press('c')
    ev('__w.photo.life.sim.S.cars.forEach((c) => { c.off_ = true; })')
    fx0 = ev("({ ...__w.drive.D.fx.F, asked: !!window.gl })")
    ev(AT_WALL)
    for _ in range(50):
        h0 = ev('__w.drive.D.hits')
        frames(page, 1, False, True)
        if ev('__w.drive.D.hits') > h0:
            break
    ev(
        "(() => { const fx = __w.drive.D.fx, d = fx.draw; window.__px = []; fx.draw = (gl, ...a) => { const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, n = W * H * 4, p = new Uint8Array(n), q = new Uint8Array(n); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, p); const r = d(gl, ...a); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, q); let warm = 0, any = 0, lo = 255; for (let i = 0; i < n; i += 4) { if (q[i] - p[i] > 35 && q[i] > q[i + 2] + 30) warm++; if (Math.abs(q[i] - p[i]) > 6) any++; lo = Math.min(lo, q[i + 3]); } if (r) __px.push([warm, any, lo, gl.getError()]); return r; }; })()"
    )
    frames(page, 3)
    shot(page, '55_drive_crash')
    fx1 = ev('({ ...__w.drive.D.fx.F, px: __px, left: __w.drive.D.fx.left() })')
    check(
        'drive: off the road the ground is uneven (FastNoise Lite), and the car’s springs feel it',
        ev(
            '(() => { const P = __w.drive.D.ph.P, h = Array.from({ length: 50 }, (_, i) => P.rough(i, 3)); return Math.max(...h) > 0.01 && Math.min(...h) < -0.01; })()'
        ),
    )
    check(
        'drive: a crash throws sparks, glass and dust (Effekseer), on the map’s own canvas and without leaving a hole or an error in it',
        fx0['state'] == 'ready'
        and not fx0['asked']
        and fx1['played'] >= fx0['played'] + 2
        and fx1['alive'] >= 2
        and fx1['px']
        and max(q[0] for q in fx1['px']) > 8
        and max(q[1] for q in fx1['px']) > 400
        and all(q[2] == 255 and q[3] == 0 for q in fx1['px']),
        (fx0, fx1),
    )
    for _ in range(3):  # round to the view from behind
        page.keyboard.press('c')
    page.keyboard.press('r')
    ev('__w.drive.D.manualDt = 0.25')
    frames(page, 14)
    ev('__w.drive.D.manualDt = 1 / 30')
    check(
        'drive: what flew about is gone again after a few seconds',
        ev('__w.drive.D.fx.F.alive') == 0,
        ev('__w.drive.D.fx.F'),
    )
    ev("document.querySelector('[data-theme-pref=dark]').click()")
    page.wait_for_function(
        "__w.styleReady() && __w.photo.city.C.look === 'night' && !!__w.map.getLayer('drive-car')",
        timeout=90000,
    )
    frames(page, 3)
    n = shot(page, '52_drive_night')
    check(
        'drive: after dark the headlights come on by themselves',
        ev("__w.photo.city.U().uHeadP.value.w") > 2
        and ev("document.querySelector('[data-act=lights]').getAttribute('aria-pressed')") == 'true'
        and mean_lum(n) < mean_lum(im) * 0.6,
        (mean_lum(n), mean_lum(im)),
    )
    page.keyboard.press('Escape')
    page.wait_for_timeout(600)
    idle(page)
    e = ev(
        "(() => { const m = __w.map; return { state: __w.drive.D.state, now: [m.getMaxZoom(), m.getMaxPitch(), m.getVerticalFieldOfView(), m.getPixelRatio()], layer: !!m.getLayer('drive-car'), labels: m.getStyle().layers.filter((l) => l.type === 'symbol' && (l.layout || {}).visibility === 'none').length, bar: getComputedStyle(document.getElementById('topbar')).display, hud: document.getElementById('drive').hidden, scale: document.querySelectorAll('.maplibregl-ctrl-scale').length, hills: !!__w.photo.city.C.hills, ph: __w.drive.D.ph, d: Math.hypot(m.getCenter().lng - 5.12204, m.getCenter().lat - 52.07138) }; })()"
    )
    check(
        'drive: Esc stops, puts the map back as it was, and stays where you parked',
        e['state'] == 'off'
        and all(abs(x - y) < 0.01 for x, y in zip(e['now'], before))
        and not e['layer']
        and not e['labels']
        and e['bar'] != 'none'
        and e['hud']
        and e['scale'] == 1
        and not e['hills']
        and e['ph'] is None
        and 0.0001 < e['d'] < 0.02
        and ev('location.hash') != h0,
        e,
    )
    check(
        'drive: a second drive starts without fetching anything again',
        begin(page) == 'on'
        and len([u for u in got if 'jolt-physics.wasm.wasm' in u]) == 1
        and len([u for u in got if 'recast-navigation.wasm.wasm' in u]) == 1,
        [u for u in got if '.wasm.wasm' in u],
    )
    ev('__w.drive.stop()')
    check('drive: no console errors', not errs, [x[-300:] for x in errs[:3]])
    ctx.close()

    bctx = browser.new_context(viewport={'width': 500, 'height': 400})
    net = new_net()
    net['real'] = True
    bctx, page, errs, net = open_page(browser, ctx=bctx, url=f'{DV}#view={ROAD}', net=net)
    page.route('**/jolt-physics@**', lambda q: q.abort())
    page.route('**/effekseer.wasm*', lambda q: q.abort())
    st = begin(page)
    m1 = page.inner_text('#status')
    page.unroute('**/jolt-physics@**')
    check(
        'drive: if the physics cannot be fetched it says so and gives the map back',
        st == 'off'
        and 'physics' in m1
        and page.evaluate(
            "!document.body.classList.contains('driving') && document.getElementById('drive').hidden"
        ),
        m1,
    )
    st = begin(page)
    frames(page, 30, False)
    ev = page.evaluate
    page.wait_for_function("__w.drive.D.fx.F.state !== 'loading'", timeout=60000)
    ev(AT_WALL)
    frames(page, 50, False)
    plain = ev(
        '({ ...__w.drive.D.fx.F, hits: __w.drive.D.hits, err: __w.drive.D.error, on: __w.drive.D.state })'
    )
    check(
        'drive: without the effects library the drive goes on, with simpler puffs',
        st == 'on'
        and plain['state'] == 'failed'
        and plain['hits']
        and plain['on'] == 'on'
        and not plain['err'],
        plain,
    )
    bctx.close()

    pctx = browser.new_context(
        viewport={'width': 390, 'height': 664},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        color_scheme='light',
    )
    net = new_net()
    net['real'] = True
    pctx, page, errs, net = open_page(browser, ctx=pctx, url=f'{DV}#view={ROAD}', net=net)
    ev = page.evaluate
    ev('__w.map.setPixelRatio(1)')
    st = begin(page)
    frames(page, 45, False)
    lay = ev(
        "(() => { const v = [...document.querySelectorAll('.dv-b, .dv-s, .dv-p, .dv-pad, .dv-gauge, .dv-map')].map((n) => { const b = n.getBoundingClientRect(); return { k: n.dataset.act || n.dataset.hold || n.className, l: b.left, t: b.top, r: b.right, b: b.bottom }; }); const hit = []; v.forEach((p, i) => v.slice(i + 1).forEach((q) => { if (p.l < q.r - 1 && q.l < p.r - 1 && p.t < q.b - 1 && q.t < p.b - 1) hit.push([p.k, q.k]); })); return { n: v.length, hit, out: v.filter((p) => p.l < 0 || p.t < 0 || p.r > innerWidth || p.b > innerHeight).map((p) => p.k), small: v.filter((p) => p.r - p.l < 44 || p.b - p.t < 44).map((p) => p.k) }; })()"
    )
    check(
        'drive: on a phone every control is on screen, big enough for a thumb and clear of the others',
        st == 'on' and lay['n'] == 14 and not lay['hit'] and not lay['out'] and not lay['small'],
        lay,
    )
    press = "(k, t, x) => { const n = document.querySelector(k), b = n.getBoundingClientRect(); n.dispatchEvent(new PointerEvent(t, { pointerId: k.length, bubbles: true, cancelable: true, clientX: b.left + b.width * x, clientY: b.top + b.height / 2 })); }"
    ev(f"({press})('.dv-p.gas', 'pointerdown', .5)")
    frames(page, 60, False)
    a = ev(CAR)
    ev(f"({press})('.dv-pad', 'pointerdown', .5)")
    ev(f"({press})('.dv-pad', 'pointermove', .95)")
    frames(page, 22, False)
    b = ev(CAR)
    half = ev('__w.drive.D.hud.H.steer')
    frames(page, 1)
    shot(page, '53_drive_phone')
    ev(f"({press})('.dv-pad', 'pointerup', .95)")
    ev(f"({press})('.dv-p.gas', 'pointerup', .5)")
    check(
        'drive: thumbs work together: right pedal goes, the pad steers right and springs back',
        a['kmh'] > 25
        and a['f'][0] * b['f'][2] - a['f'][2] * b['f'][0] > 0.05
        and half > 0.9
        and ev('__w.drive.D.hud.H.steer === 0 && __w.drive.D.hud.H.gas === 0'),
        (round(a['kmh']), half),
    )
    ev("__w.drive.act('reset')")
    page.tap('.dv-map')
    page.wait_for_timeout(400)
    frames(page, 1)
    shot(page, '54_drive_map')
    box = ev(
        "(() => { const b = document.querySelector('.dv-map canvas').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()"
    )
    page.touchscreen.tap(box[0] + box[2] * 0.72, box[1] + box[3] * 0.25)
    page.wait_for_timeout(300)
    gl = ev(
        "({ goal: __w.drive.D.goal, big: __w.drive.D.hud.H.big, line: !!__w.drive.D.pilot.P.line, d: __w.drive.D.goal && Math.hypot(__w.drive.D.goal.x - __w.drive.car.now.x, __w.drive.D.goal.z - __w.drive.car.now.z) })"
    )
    check(
        'drive: tap the small map, tap a street, and the way is drawn',
        gl['goal']
        and not gl['big']
        and gl['line']
        and gl['goal']['x'] > ev('__w.drive.car.now.x')
        and gl['goal']['z'] < ev('__w.drive.car.now.z')
        and 100 < gl['d'] < 700,
        gl,
    )
    check('drive: no console errors on a phone', not errs, [x[-300:] for x in errs[:3]])
    pctx.close()
