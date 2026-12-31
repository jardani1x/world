"""The real sun and the traced rays in the photo view, on real streets of Utrecht."""

from harness import BASE, check, idle, mean_lum, new_net, node_checks, open_page, shot

VIEW = '17.10/52.07120/5.12260/-28.0/55'
PAGE = f'{BASE}/index.html?debug&life=off&look=photo'
# fewer dots and rounds than a real screen gets: the test machine has no graphics chip
LIGHT = '(() => { const R = __w.photo.city.C.rt; R.fixed = true; R.scale = 0.4; R.enough = 44; })()'
DONE = '__w.photo.city.C.grow === 1 && __w.photo.city.C.tracing && __w.photo.city.C.rt.n >= __w.photo.city.C.rt.enough'
READY = "__w.photo.city.C.state === 'ready'"

# known points on the ground: is the sun hidden there according to rays.js, and according to the picture the graphics chip made?
COMPARE = """async () => {
  const [{ sharedRenderer, loadThree }, { buildGrid, hit }] = await Promise.all([import('./src/gl.js'), import('./src/sun/rays.js')]);
  const T = await loadThree(), m = __w.map, r = sharedRenderer(T, m, m.painter.context.gl), C = __w.photo.city.C, v = C.view, u = __w.photo.city.U();
  r.resetState(); const [W, H, px] = __w.photo.city.tracer().peek(r); r.resetState();
  const g = buildGrid([...C.tiles.values()].map((t) => ({ x: t.group.position.x, z: t.group.position.z, rays: t.rays })), v.cx, v.cz, 128, () => [1, 1, 1]);
  const sun = u.uSun.value.toArray(), e = v.eye, p = new T.Vector4(); let same = 0, other = 0, shade = 0, edge = 0, seed = 3;
  // inside a house? then the picture shows its roof there, not the ground
  const walls = [...C.tiles.values()].flatMap((t) => { const q = [], r = t.rays, X = t.group.position.x, Z = t.group.position.z; for (let i = 0; i < r.length; i += 8) if (r[i + 4] < 0) q.push([r[i] + X, r[i + 1] + Z, r[i + 2] + X, r[i + 3] + Z]); return q; });
  const inside = (x, z) => { let n = 0; for (const [a, b, c, d] of walls) if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a) n++; return n & 1; };
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 6000; i++) {
    const o = [v.cx + (rnd() - 0.5) * 420, 0.05, v.cz + (rnd() - 0.5) * 420], d = o.map((q, k) => q - e[k]), far = Math.hypot(...d);
    p.set(...o, 1).applyMatrix4(v.P); const x = Math.floor((p.x / p.w * 0.5 + 0.5) * W), y = Math.floor((p.y / p.w * 0.5 + 0.5) * H);
    if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue;
    if (hit(g, e, d.map((q) => q / far), far - 0.5, true)) continue; // behind a house
    if (inside(o[0], o[2])) continue;
    // only where the shadow is plain: the same all around this spot
    const around = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2]].map(([a, b]) => !!hit(g, [o[0] + a, o[1], o[2] + b], sun, 3000, true));
    if (around.some((q) => q !== around[0])) { edge++; continue; }
    let ok = false; // within one dot: at the rim of a house a point and the dot's middle can fall on either side
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) ok ||= px[((y + a) * W + x + b) * 4 + 3] < 0.5 === around[0];
    if (ok) same++; else other++; if (around[0]) shade++;
  }
  return { same, other, shade, edge }; }"""


def run(browser):
    node_checks('sun')
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(
        browser, 1000, 700, url=f'{PAGE}&time=2026-06-21T18:00Z#view={VIEW}', net=net
    )
    page.set_default_timeout(90000)  # a frame with rays takes a second or two without a graphics chip
    ev = page.evaluate
    page.wait_for_function(READY, timeout=120000)
    ev(LIGHT)
    page.wait_for_function(DONE, timeout=240000)
    c = ev(COMPARE)
    ev('__w.photo.city.C.rt.enough = 16; __w.photo.city.C.rt.scale = 0.3')
    check(
        'sun: the shadows on the graphics chip lie where the plain calculation puts them',
        c['same'] > 60 * max(1, c['other']) and c['shade'] > 150 and c['same'] - c['shade'] > 150,
        c,
    )
    s = ev(
        '(() => { const C = __w.photo.city.C, w = [...C.tiles.values()][0].group.children; return { grid: C.rt.grid, cast: w.filter((m) => m.castShadow).length, el: C.light.el, sat: __w.map.getPaintProperty("photo-satellite", "raster-brightness-max") }; })()'
    )
    check(
        'sun: the evening sun stands 15 degrees high over Utrecht',
        14 < s['el'] < 17 and s['grid']['walls'] > 10000,
        s,
    )
    evening = shot(page, '110_sun_evening')

    # settled: no more rounds, so a phone can rest
    n = ev('__w.photo.city.C.rt.frames')
    page.wait_for_timeout(1500)
    check('sun: the rays rest once the picture has settled', ev('__w.photo.city.C.rt.frames') - n <= 1)

    ev('__w.sun.setTime(Date.parse("2026-06-21T23:40Z"))')
    page.wait_for_function(DONE, timeout=240000)
    idle(page)
    night = shot(page, '111_sun_night')
    st = ev(
        '({ n: __w.photo.city.C.light.night, moon: __w.sun.S.moon.el, lights: __w.map.getLayoutProperty("photo-lights", "visibility"), sat: __w.map.getPaintProperty("photo-satellite", "raster-brightness-max"), theme: document.documentElement.dataset.theme })'
    )
    check(
        'sun: at night the streets are dark although the page is in light mode',
        mean_lum(night) < mean_lum(evening) * 0.72
        and st['n'] == 1
        and st['lights'] == 'visible'
        and st['sat'] < 0.3
        and st['theme'] == 'light',
        (mean_lum(evening), mean_lum(night), st),
    )

    # the panel
    page.click('.w-sun')
    t = ev(
        "(() => { const q = (s) => document.querySelector('#sunPanel ' + s); return { time: q('.su-time').textContent, day: q('.su-day').textContent, info: q('.su-info').textContent, date: q('input[type=date]').value }; })()"
    )
    check(
        'sun: the panel shows the time at the place on the map, not on this device',
        t['time'] == '01:40'
        and 'Mon, 22 Jun 2026' in t['day']
        and 'Amsterdam time, UTC+2' in t['day']
        and 'below the horizon' in t['info']
        and 'Sunrise 05:1' in t['info']
        and 'sunset 22:0' in t['info'],
        t,
    )
    ev(
        "(() => { const s = document.querySelector('#sunPanel input[type=range]'); s.value = 780; s.dispatchEvent(new Event('input', { bubbles: true })); })()"
    )
    noon = ev(
        '({ el: __w.sun.S.sun.el, time: document.querySelector(".su-time").textContent, ms: __w.sun.S.fixed })'
    )
    page.fill('#sunPanel input[type=date]', '2026-12-21')
    winter = ev('({ el: __w.sun.S.sun.el, time: document.querySelector(".su-time").textContent })')
    check(
        'sun: slider and date move the sun, and the clock keeps its time through winter time',
        noon['time'] == '13:00'
        and 60 < noon['el'] < 62
        and winter['time'] == '13:00'
        and 14 < winter['el'] < 15.5,
        (noon, winter),
    )
    a = ev('__w.sun.S.fixed')
    page.click('.su-play')
    page.wait_for_function(f'__w.sun.S.fixed > {a} + 1.2e6', timeout=60000)
    page.click('.su-play')
    b = ev('__w.sun.S.fixed')
    page.wait_for_timeout(700)
    check('sun: "Play the day" runs the clock, and stops', ev('__w.sun.S.fixed') == b)
    page.click('.su-now')
    off = ev('Math.abs(__w.sun.S.sun.el - 0) >= 0 && __w.sun.S.fixed === null')
    check('sun: "Now" goes back to the present', off)

    # flying to the other side of the world: the same moment, another sun
    ev('__w.sun.setTime(Date.parse("2026-12-31T07:06Z"))')
    ev('__w.map.jumpTo({ center: [103.8607, 1.2834], zoom: 9 })')
    page.wait_for_function("document.querySelector('.su-time').textContent === '15:06'", timeout=20000)
    q = ev('({ el: __w.sun.S.sun.el, day: document.querySelector(".su-day").textContent })')
    check(
        'sun: over Singapore it is 15:06 at the same moment, with the sun 52 degrees high',
        52 < q['el'] < 53 and 'Singapore time, UTC+8' in q['day'],
        q,
    )
    ev('__w.map.jumpTo({ center: [5.1226, 52.0712], zoom: 17.1 })')

    # light and dark mode still ask for day and night
    page.click('[data-theme-pref=dark]')
    page.wait_for_function(
        '__w.styleReady() && !__w.sun.on && __w.photo.city.C.light.night === 1 && !__w.photo.city.C.light.dome',
        timeout=60000,
    )
    page.click('[data-theme-pref=light]')
    page.wait_for_function(
        '__w.styleReady() && !__w.sun.on && __w.photo.city.C.light.night === 0', timeout=60000
    )
    page.click('[data-theme-pref=auto]')
    page.wait_for_function('__w.styleReady() && __w.sun.on && !!__w.photo.city.C.light.dome', timeout=60000)
    check('sun: Dark and Light still give night and day, Auto brings the real sun back', True)

    # without rays: the ordinary shadow map takes over, walls included
    page.wait_for_function('__w.photo.city.C.tracing', timeout=120000)
    page.click('.su-rays')
    page.wait_for_function('!__w.photo.city.C.tracing', timeout=60000)
    w = ev(
        "[...__w.photo.city.C.tiles.values()].every((t) => t.group.children.every((m) => !m.userData.r || m.castShadow)) && JSON.parse(localStorage.getItem('world-3d')).rays === false"
    )
    check(
        'sun: without rays nothing waits for what they would say, so trees, people and cars stay lit',
        ev(
            '(() => { const u = __w.photo.city.U(); return [u.uSpot.value.w, u.uRt.value.z, u.uRtOn.value]; })()'
        )
        == [0, 0, 0],
    )
    page.click('.su-rays')
    page.wait_for_function('__w.photo.city.C.tracing', timeout=60000)
    check('sun: rays can be switched off; the shadow map takes over', w)
    page.keyboard.press('Escape')
    check('sun: Esc closes the panel', ev("document.getElementById('sunPanel').hidden"))
    check('sun: no page errors', not errs, errs[:4])
    ctx.close()

    # a phone, and the globe under the real sun
    ctx, page, errs, net = open_page(
        browser,
        390,
        780,
        mobile=True,
        url=f'{PAGE}&time=2026-12-31T07:06Z#view=1.60/10.00000/160.00000/0.0/0',
    )
    ev = page.evaluate
    page.wait_for_function('__w.photo.globe.E.frames > 2', timeout=90000)
    idle(page)
    im = shot(page, '112_sun_globe')
    left, right = im.crop((250, 700, 380, 860)), im.crop((520, 700, 650, 860))
    check(
        'sun: on the globe it is day over Asia and night over the Pacific',
        mean_lum(left) > 2 * mean_lum(right),
        (mean_lum(left), mean_lum(right)),
    )
    page.click('.w-sun')
    box = ev(
        "(() => { const r = document.getElementById('sunPanel').getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom, innerWidth, innerHeight, document.documentElement.scrollWidth]; })()"
    )
    shot(page, '113_sun_phone')
    check(
        'sun: the panel fits a phone',
        box[0] >= 0 and box[1] <= box[4] and box[2] > 200 and box[3] <= box[5] and box[6] <= box[4],
        box,
    )
    check('sun: no page errors on a phone', not errs, errs[:4])
    ctx.close()
