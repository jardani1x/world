"""The speedometer."""

from harness import HOME, check, idle, offset, open_page, shot


def run(browser):
    u = None
    sctx = browser.new_context(
        viewport={'width': 1280, 'height': 800},
        color_scheme='dark',
        geolocation={'latitude': HOME[0], 'longitude': HOME[1], 'accuracy': 5},
        permissions=['geolocation'],
    )
    ctx, page, errs, net = open_page(browser, ctx=sctx)
    ev = page.evaluate
    idle(page)
    u = ev('''(async () => { const m = await import('/src/speedo.js');
          const f = (dlat, t, acc = 5) => ({ ll: [103.8607, 1.2834 + dlat], acc, t });
          return { walk: m.windowSpeed([f(0, 0), f(10 / 111195, 8000)]), jitter: m.windowSpeed([f(0, 0, 10), f(6 / 111195, 4000, 10)]), short: m.windowSpeed([f(0, 0), f(0.001, 300)]), one: m.windowSpeed([f(0, 0)]),
            ranges: [m.rangeFor(0), m.rangeFor(15), m.rangeFor(19.5), m.rangeFor(36), m.rangeFor(90), m.rangeFor(900), m.rangeFor(5000)] }; })()''')
    check(
        'speedo unit: 10 m in 8 s = 1.25 m/s; 6 m of jitter at ±10 m accuracy = standing still; too short or one fix = unknown',
        abs(u['walk'] - 1.25) < 0.01 and u['jitter'] == 0 and u['short'] is None and u['one'] is None,
        u,
    )
    check(
        'speedo unit: dial range is the smallest of 20/60/120/200/400/1000 km/h that fits the peak',
        u['ranges'] == [20, 20, 60, 60, 120, 1000, 1000],
        u['ranges'],
    )
    check('speedo: hidden until location is on', ev("document.getElementById('speedo').hidden"))
    page.click('.w-locate')
    page.wait_for_function("!document.getElementById('speedo').hidden", timeout=15000)
    check(
        'speedo: shown with "–" until there is movement to measure',
        ev("document.querySelector('#speedo b').textContent") == '–',
    )
    # drive north at 10 m/s (36 km/h): a fix every 1.5 s, 15 m apart
    lat, lon = HOME
    for k in range(7):
        lat, lon = offset(lat, lon, 15, 0)
        sctx.set_geolocation({'latitude': lat, 'longitude': lon, 'accuracy': 5})
        page.wait_for_timeout(1500)
    page.wait_for_timeout(1500)
    sp = ev(
        "({ n: +document.querySelector('#speedo b').textContent, hi: document.getElementById('speedo').dataset.range, src: __w.speedo.S.source, label: document.getElementById('speedo').getAttribute('aria-label') })"
    )
    check(
        'speedo: moving 15 m every 1.5 s reads about 36 km/h on a 0–60 dial (from positions: emulated GPS has no speed)',
        30 <= sp['n'] <= 42 and sp['hi'] == '60' and sp['src'] == 'positions' and 'km/h' in sp['label'],
        sp,
    )
    shot(page, '21_speedo_dark_driving')
    # stop: the same spot, repeatedly
    for k in range(7):
        sctx.set_geolocation({'latitude': lat, 'longitude': lon + (1e-6 if k % 2 else 0), 'accuracy': 5})
        page.wait_for_timeout(1500)
    page.wait_for_timeout(1500)
    check(
        'speedo: standing still reads 0',
        ev("+document.querySelector('#speedo b').textContent") == 0,
        ev("document.querySelector('#speedo b').textContent"),
    )
    # the device's own GPS speed wins when it reports one
    ev("__w.speedo.feed({ ll: [103.8607, 1.2835], acc: 5, speed: 2.5, t: Date.now() })")
    page.wait_for_timeout(4000)
    sp = ev(
        "({ n: +document.querySelector('#speedo b').textContent, src: __w.speedo.S.source, hi: document.getElementById('speedo').dataset.range })"
    )
    check(
        'speedo: a device-reported GPS speed (2.5 m/s) is used directly: 9 km/h',
        sp['n'] == 9 and sp['src'] == 'device',
        sp,
    )
    # no fix for 8 s: falls to 0 and dims
    ev("__w.speedo.S.lastFixAt = Date.now() - 9000")
    page.wait_for_timeout(5000)
    check(
        'speedo: with no fix for 8 s it falls to 0 and dims',
        ev("+document.querySelector('#speedo b').textContent") == 0
        and ev("document.getElementById('speedo').classList.contains('stale')"),
    )
    page.click('.w-locate')
    page.wait_for_timeout(300)
    if ev("document.querySelector('.w-locate').dataset.state") == 'follow':
        page.click('.w-locate')
        page.wait_for_timeout(300)
    check(
        'speedo: hidden again when location is switched off',
        ev("document.getElementById('speedo').hidden"),
    )
    check('speedo: no console errors', not errs, errs[:5])
    ctx.close()
