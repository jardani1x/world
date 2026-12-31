"""Live location and the Starship pin."""

import re

from harness import (
    BASE,
    HOME,
    changed,
    check,
    diff_frac,
    idle,
    km,
    new_net,
    offset,
    open_page,
    shot,
)


def run(browser):
    lctx = browser.new_context(
        viewport={'width': 1280, 'height': 800},
        geolocation={'latitude': HOME[0], 'longitude': HOME[1], 'accuracy': 25},
        permissions=['geolocation'],
        color_scheme='light',
    )
    ctx, page, errs, net = open_page(
        browser, ctx=lctx, url=f'{BASE}/index.html?debug&look=map#view=2.00/20.00000/100.00000/0.0/0'
    )
    ev = page.evaluate
    idle(page)
    hash0 = ev("location.hash")
    page.click('.w-locate')
    page.wait_for_selector('.me', timeout=15000)
    page.wait_for_function(
        "__w.loc.craft.state !== 'loading' && __w.loc.craft.state !== 'idle'", timeout=60000
    )
    page.wait_for_timeout(200)
    idle(page)
    s = ev("""(() => { const L = __w.loc.LOC, m = __w.map; return { state: document.querySelector('.w-locate').dataset.state, craft: __w.loc.craft.state, layer: !!m.getLayer('me-craft3d'),
          c: m.getCenter().toArray(), z: m.getZoom(), p: m.getPitch(), chip: document.getElementById('locChip').textContent, acc: m.getSource('me-acc').serialize().data.geometry?.type,
          svg: getComputedStyle(document.querySelector('.me-rocket')).display, hash: location.hash, attr: document.querySelector('.maplibregl-ctrl-attrib').textContent }; })()""")
    check(
        'location: ◎ finds you, flies from the globe down to you in 3D and follows',
        s['state'] == 'follow' and km(s['c'], [HOME[1], HOME[0]]) < 0.01 and s['z'] >= 16.5 and s['p'] >= 45,
        s,
    )
    check(
        'location: 3D Starship loaded as a custom layer; flat rocket hidden; credit shown',
        s['craft'] == 'ready'
        and s['layer']
        and s['svg'] == 'none'
        and 'Clarence365' in s['attr']
        and 'CC BY 4.0' in s['attr'],
        s,
    )
    check(
        'location: accuracy circle drawn; chip says where you are and the pin size',
        s['acc'] == 'Polygon' and '±25 m' in s['chip'] and 'Starship' in s['chip'],
        s['chip'],
    )
    check(
        'location: your position is kept out of the view link while following',
        s['hash'] == hash0,
        (s['hash'], hash0),
    )
    L = ev("__w.loc.craft.lengthM()")
    mpp = ev("2 * Math.PI * 6371008.8 * Math.cos(1.2834 * Math.PI / 180) / (512 * 2 ** __w.map.getZoom())")
    check(
        'location: Starship drawn at true size unless under 100 px (then enlarged)',
        abs(L - max(124, 100 * mpp)) < 0.01,
        (round(L, 2), round(100 * mpp, 2)),
    )
    model = "(() => { const c = __w.loc.craft.debug; let n = 0; c.unit.traverse((o) => { if (o.isMesh) n += o.geometry.index.count / 3; }); return [n, !!c.near]; })()"
    small = ev(model)
    # is it actually drawn? compare with the custom layer hidden
    on = shot(page, '08_starship_light')
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'none')")
    page.wait_for_timeout(300)
    idle(page)
    off = shot(page)
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'visible')")
    idle(page)
    dot = ev(
        "(() => { const p = __w.map.project([103.8607, 1.2834]), r = __w.map.getContainer().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; })()"
    )
    n, bb = changed(on, off, (dot[0] - 200, dot[1] - 260, dot[0] + 200, dot[1] + 10))
    check(
        'location: the Starship is drawn above the dot (side-on, centred over it)',
        n > 400 and bb and bb[3] < dot[1] and abs((bb[0] + bb[2]) / 2 - dot[0]) < 40 and bb[2] - bb[0] > 80,
        {'px': n, 'bbox': bb, 'dot': dot},
    )
    # walk 60 m north-east: heading from successive fixes, nose turns, engines fire
    p2 = offset(HOME[0], HOME[1], 60, 45)
    lctx.set_geolocation({'latitude': p2[0], 'longitude': p2[1], 'accuracy': 10})
    page.wait_for_function("__w.loc.LOC.heading != null", timeout=15000)
    page.wait_for_timeout(1800)
    idle(page)
    pose = ev(
        "({ h: __w.loc.LOC.heading, yaw: __w.loc.craft.yaw, flame: __w.loc.craft.debug.flame.visible, chip: document.getElementById('locChip').textContent, c: __w.map.getCenter().toArray() })"
    )
    check(
        'location: moving NE turns the nose to ~45° and fires the engines; the map follows',
        abs(pose['h'] - 45) < 2
        and abs(((pose['yaw'] - 45 + 540) % 360) - 180) < 3
        and pose['flame']
        and 'heading NE' in pose['chip']
        and km(pose['c'], [p2[1], p2[0]]) < 0.01,
        pose,
    )
    shot(page, '09_starship_moving')
    # drag pauses following; the pin keeps updating
    page.mouse.move(640, 500)
    page.mouse.down()
    page.mouse.move(520, 430, steps=8)
    page.mouse.up()
    page.wait_for_timeout(300)
    p3 = offset(p2[0], p2[1], 40, 90)
    lctx.set_geolocation({'latitude': p3[0], 'longitude': p3[1], 'accuracy': 10})
    page.wait_for_timeout(1500)
    fr = ev(
        "({ s: document.querySelector('.w-locate').dataset.state, c: __w.map.getCenter().toArray(), m: __w.loc.meMarker.getLngLat().toArray() })"
    )
    check(
        'location: a drag pauses following; the dot keeps moving',
        fr['s'] == 'free' and km(fr['m'], [p3[1], p3[0]]) < 0.002 and km(fr['c'], [p3[1], p3[0]]) > 0.02,
        fr,
    )
    page.wait_for_timeout(600)
    before = ev("({ s: localStorage.getItem('world-3d'), h: location.hash })")
    page.click('.w-locate')
    idle(page)
    check(
        'location: ◎ re-centres and follows again',
        ev("document.querySelector('.w-locate').dataset.state") == 'follow'
        and km(ev("__w.map.getCenter().toArray()"), [p3[1], p3[0]]) < 0.01,
    )
    p4 = offset(p3[0], p3[1], 50, 0)
    lctx.set_geolocation({'latitude': p4[0], 'longitude': p4[1], 'accuracy': 10})
    page.wait_for_timeout(1500)
    idle(page)
    page.wait_for_timeout(600)
    after = ev(
        "({ s: localStorage.getItem('world-3d'), h: location.hash, c: __w.map.getCenter().toArray() })"
    )
    check(
        'location: while following, neither the saved view nor the link changes (your position stays on the device)',
        after['s'] == before['s'] and after['h'] == before['h'] and km(after['c'], [p4[1], p4[0]]) < 0.01,
        {'before': before, 'after': after},
    )
    # theme switch while tracking: the pin survives the style swap
    page.click('#themeSwitch [data-theme-pref=dark]')
    page.wait_for_function("__w.styleReady() && __w.styleUrl().endsWith('/styles/dark')", timeout=30000)
    idle(page)
    page.wait_for_timeout(300)
    ds = ev(
        "({ layer: !!__w.map.getLayer('me-craft3d'), acc: __w.map.getSource('me-acc').serialize().data.geometry?.type, state: document.querySelector('.w-locate').dataset.state })"
    )
    don = shot(page, '10_starship_dark')
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'none')")
    page.wait_for_timeout(300)
    idle(page)
    doff = shot(page)
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'visible')")
    idle(page)
    dot = ev(
        "(() => { const f = __w.loc.LOC.fix.ll, p = __w.map.project(f), r = __w.map.getContainer().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; })()"
    )
    n, bb = changed(don, doff, (dot[0] - 200, dot[1] - 260, dot[0] + 200, dot[1] + 10))
    check(
        'location: switching to dark keeps tracking, the accuracy circle and the 3D Starship (re-added)',
        ds['layer'] and ds['acc'] == 'Polygon' and ds['state'] == 'follow' and n > 400 and bb[3] < dot[1],
        {**ds, 'px': n, 'bbox': bb},
    )
    ev("__w.map.jumpTo({ center: __w.loc.LOC.fix.ll, zoom: 17.6, pitch: 0 })")
    page.wait_for_function('__w.loc.craft.debug.near', timeout=30000)
    big = ev(model)
    check(
        'location: a rough Starship while it is small; the full one is fetched and takes its place close up',
        small[0] < 20000 and not small[1] and big[0] > 60000 and big[1],
        (small, big),
    )
    # zoom all the way out: the pin is enlarged and still drawn on the globe
    ev("__w.loc.stopFollowing(); __w.map.jumpTo({ center: [103.8, 5], zoom: 2.2, pitch: 0, bearing: 0 })")
    idle(page)
    page.wait_for_timeout(300)
    g = ev(
        "({ globe: !!__w.map.transform.isGlobeRendering, L: __w.loc.craft.lengthM(), chip: document.getElementById('locChip').textContent })"
    )
    gon = shot(page, '11_starship_on_globe')
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'none')")
    page.wait_for_timeout(300)
    idle(page)
    goff = shot(page)
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'visible')")
    idle(page)
    dot = ev(
        "(() => { const f = __w.loc.LOC.fix.ll, p = __w.map.project(f), r = __w.map.getContainer().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; })()"
    )
    n, bb = changed(gon, goff, (dot[0] - 200, dot[1] - 200, dot[0] + 200, dot[1] + 200))
    check(
        'location: on the globe the Starship is enlarged to ~100 px and drawn over you; chip gives the factor in plain digits',
        g['globe']
        and g['L'] > 1e6
        and re.search(r'×[\d,]+ size', g['chip'])
        and 'e+' not in g['chip']
        and n > 300
        and bb
        and 90 <= max(bb[2] - bb[0], bb[3] - bb[1]) <= 170,
        {**g, 'px': n, 'bbox': bb},
    )
    # far side of the globe: not drawn (no rocket through the Earth). The speedometer at the left counts down to 0 meanwhile: leave it out
    ev("__w.map.jumpTo({ center: [-76, -5], zoom: 2.2 })")
    idle(page)
    page.wait_for_timeout(300)
    fon = shot(page)
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'none')")
    page.wait_for_timeout(300)
    idle(page)
    foff = shot(page)
    ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'visible')")
    idle(page)
    check(
        'location: when you are on the far side of the globe the Starship is not drawn',
        changed(fon, foff, (100, 60, 1280, 800))[0] == 0
        and ev("__w.map.transform.isLocationOccluded(new maplibregl.LngLat(...__w.loc.LOC.fix.ll))"),
        f'{diff_frac(fon, foff):.2%}',
    )
    # through the globe → flat transition (z ~11–12), pitched and off-centre: the craft must not jump relative to the dot
    ev("__w.loc.LOC.heading = null")  # engines off: a steady silhouette to measure
    drift = []
    for z in (10.6, 11.2, 11.6, 12.2, 13):
        ev(
            f"(() => {{ __w.map.jumpTo({{ center: __w.loc.LOC.fix.ll, zoom: {z}, pitch: 50, bearing: 30 }}); __w.map.panBy([-300, -150], {{ animate: false }}); }})()"
        )
        idle(page)
        page.wait_for_timeout(250)
        a = shot(page)
        ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'none')")
        page.wait_for_timeout(250)
        idle(page)
        b = shot(page)
        ev("__w.map.setLayoutProperty('me-craft3d', 'visibility', 'visible')")
        idle(page)
        n, bb = changed(a, b)
        dot = ev(
            "(() => { const f = __w.loc.LOC.fix.ll, p = __w.map.project(f), r = __w.map.getContainer().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; })()"
        )
        drift.append(
            (
                z,
                round(ev("__w.map.style.projection.transitionState"), 2),
                bb and (round((bb[0] + bb[2]) / 2 - dot[0]), round((bb[1] + bb[3]) / 2 - dot[1])),
            )
        )
    offs = [d[2] for d in drift if d[2]]
    ok = (
        len(offs) == len(drift)
        and max(o[0] for o in offs) - min(o[0] for o in offs) <= 6
        and max(o[1] for o in offs) - min(o[1] for o in offs) <= 6
        and drift[0][1] == 1
        and drift[-1][1] == 0
    )
    check(
        'location: through the globe→flat transition the Starship stays put relative to your dot (≤6 px)',
        ok,
        drift,
    )
    # stop: first tap re-centres (state free → follow), second tap while following stops
    ev("__w.map.jumpTo({ center: __w.loc.LOC.fix.ll, zoom: 16 })")
    page.click('.w-locate')
    page.wait_for_function("document.querySelector('.w-locate').dataset.state === 'follow'", timeout=5000)
    page.click('.w-locate')
    page.wait_for_timeout(300)
    st = ev(
        "({ s: document.querySelector('.w-locate').dataset.state, me: !!document.querySelector('.me'), acc: __w.map.getSource('me-acc').serialize().data.type, chip: document.getElementById('locChip').hidden, saved: localStorage.getItem('world-3d') })"
    )
    check(
        'location: tapping while following stops it: dot, circle and chip gone',
        st['s'] == 'off' and not st['me'] and st['acc'] == 'FeatureCollection' and st['chip'],
        st,
    )
    page.keyboard.press('l')
    page.wait_for_timeout(1500)
    check(
        'location: the L key starts it',
        ev("document.querySelector('.w-locate').dataset.state") in ('follow', 'wait'),
    )
    check('location: no console errors', not errs, errs[:5])
    ctx.close()

    # model can't load → flat rocket stands in
    fctx = browser.new_context(
        viewport={'width': 1024, 'height': 700},
        geolocation={'latitude': HOME[0], 'longitude': HOME[1], 'accuracy': 25},
        permissions=['geolocation'],
    )
    net = new_net()
    net['glb_fail'] = True
    ctx, page, errs, net = open_page(browser, ctx=fctx, net=net)
    page.click('.w-locate')
    page.wait_for_selector('.me', timeout=15000)
    page.wait_for_function("__w.loc.craft.state === 'failed'", timeout=60000)
    page.wait_for_timeout(300)
    f = page.evaluate(
        "({ svg: getComputedStyle(document.querySelector('.me-rocket')).display, layer: !!__w.map.getLayer('me-craft3d'), chip: document.getElementById('locChip').textContent })"
    )
    check(
        'location: if the Starship model cannot load, the flat rocket stands in',
        f['svg'] != 'none' and not f['layer'] and 'You are here' in f['chip'],
        f,
    )
    shot(page, '12_flat_rocket_fallback')
    ctx.close()

    # permission refused
    dctx = browser.new_context(viewport={'width': 1024, 'height': 700})
    ctx, page, errs, net = open_page(browser, ctx=dctx)
    page.click('.w-locate')
    page.wait_for_function("document.querySelector('.w-locate').dataset.state === 'error'", timeout=15000)
    check(
        'location: a refused permission is explained',
        'blocked' in page.text_content('#locChip'),
        page.text_content('#locChip'),
    )
    ctx.close()
