"""Buildings close by: walls built from modelled parts (src/photo/facades.js) in place of the flat ones, on real streets of Utrecht."""

from groups.driving import begin, frames
from harness import BASE, check, idle, mean_lum, new_net, node_checks, open_page, shot
from PIL import ImageChops, ImageStat

PAGE = f'{BASE}/index.html?debug&sun=off&life=off&look=photo'
CLOSE = '19.40/52.07115/5.12320/60.0/62'
FAR = '16.30/52.06938/5.12402/-28.0/62'
STREETS = "__w.photo.city.C.state === 'ready' && __w.photo.city.C.grow === 1"
# every file is in, the pictures too, and the last rebuild has been drawn
PARTS = """(() => { const c = __w.photo.city.C.close, F = c && c.F, f = c ? [...c.files.values()] : [];
  return c && F.parts > 0 && F.draws > 0 && f.length > 4 && f.every((q) => q.state !== 'loading'); })()"""
SEEN = """(() => { const C = __w.photo.city.C, F = C.close.F; return { on: F.on, walls: F.walls, parts: F.parts, props: F.props, draws: F.draws,
  ms: Math.round(F.ms), builds: F.builds, calls: C.info.calls, triangles: C.info.triangles, error: F.error }; })()"""
# is every flat wall either whole, or gone just as far up as parts stand in its place? And no wall gone that no parts were built for?
AGREE = """(() => { const C = __w.photo.city.C, r = { flat: 0, gone: 0, wrong: 0 };
  for (const t of C.tiles.values()) { const mine = (C.close.F.taken && C.close.F.taken.get(t)) || new Set(), s = t.slots;
    for (let o = 0; o < s.length; o += 23) { const a = t.wallT[s[o + 14]].array; let w = 0;
      for (let v = s[o + 15]; v < s[o + 15] + s[o + 16]; v++) w = Math.max(w, 255 - a[v * 4 + 3]);
      if (!w === mine.has(o) || w > s[o + 7]) r.wrong++; else if (w) r.gone++; else r.flat++; } }
  return r; })()"""


def run(browser):
    node_checks('facades')
    streets(browser)
    missing(browser)
    hills(browser)


def streets(browser):
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(browser, 1100, 720, url=f'{PAGE}#view={FAR}', net=net)
    got = []
    page.on('request', lambda q: got.append(q.url))
    ev = page.evaluate

    def settle(until=STREETS):
        page.wait_for_function(until, timeout=150000, polling=200)
        n = ev('__w.photo.city.C.frames')
        ev('__w.map.triggerRepaint()')
        page.wait_for_function(f'__w.photo.city.C.frames > {n}', timeout=60000)
        idle(page)

    def go(view, until=PARTS):
        z, lat, lng, b, p = map(float, view.split('/'))
        n = ev('__w.photo.city.C.close.F.builds')
        ev(f'__w.map.jumpTo({{ center: [{lng}, {lat}], zoom: {z}, pitch: {p}, bearing: {b} }})')
        page.wait_for_function(f'__w.photo.city.C.close.F.builds > {n}', timeout=60000)
        settle(until)

    settle()
    ev(
        '__w.photo.cinema.F.fixed = true'
    )  # a slow machine is given a simpler picture halfway, and here two pictures are compared
    s = ev(SEEN)
    check(
        'parts: from high above there are none, and nothing for them is fetched',
        s['parts'] == 0 and not [u for u in got if '/arch/' in u],
        s,
    )
    go(CLOSE)
    s, a = ev(SEEN), ev(AGREE)
    near = shot(page, '120_facades_day')
    check(
        'parts: close by, walls are built from parts, within the limits and without an error',
        s['walls'] > 20 and 100 < s['parts'] <= 5600 and s['calls'] < 400 and not s['error'],
        s,
    )
    check(
        'parts: exactly the flat walls behind them have made way, no higher than the parts reach',
        a['gone'] == s['walls'] and a['wrong'] == 0 and a['flat'] > 1000,
        a,
    )
    # the flat walls again: the same street in the same colours, but less in it
    ev('__w.photo.city.C.close.F.on = false; __w.map.triggerRepaint()')
    page.wait_for_function('!__w.photo.city.C.close.F.taken', timeout=60000)
    settle()
    flat, b = shot(page, '121_facades_flat'), ev(AGREE)
    ev('__w.photo.city.C.close.F.on = true; __w.map.triggerRepaint()')
    settle(PARTS)
    again = shot(page)
    area = (0, 90, 1100, 660)  # without the buttons
    mean = lambda im: [round(v, 1) for v in ImageStat.Stat(im.crop(area).convert('RGB')).mean]
    away = lambda p, q: sum(ImageStat.Stat(ImageChops.difference(p.crop(area).convert('RGB'), q.crop(area).convert('RGB'))).mean) / 3  # fmt: skip
    n, f = mean(near), mean(flat)
    check(
        'parts: switched off, all flat walls are back; switched on, the picture is the same as before',
        b['gone'] == 0 and b['wrong'] == 0 and away(near, again) < 0.6,
        (b, round(away(near, again), 2)),
    )
    check(
        'parts: near and far agree: the same street in the same colours, but the parts can be seen',
        max(abs(p - q) for p, q in zip(n, f)) < 9 and away(near, flat) > 2,
        (n, f, round(away(near, flat), 1)),
    )
    # walk on: walls left behind are flat again, and memory does not grow with every step
    one = ev('__w.photo.city.C.close.F.group.children.length')
    for i in range(6):
        ev(f'__w.map.panBy([{(-1) ** i * 260 + 60}, -160], {{ animate: false }})')
        settle(PARTS)
    s, a = ev(SEEN), ev(AGREE)
    many = ev('__w.photo.city.C.close.F.group.children.length')
    check(
        'parts: six steps on, the flat walls and the parts still agree, and a rebuild takes a moment only',
        a['wrong'] == 0 and a['gone'] == s['walls'] and s['ms'] < 120 and many < 1000,
        (a, s, one, many),
    )
    # the graphics chip is taken away and given back, as phones do with a page in the background
    go(CLOSE)
    ev("""(() => { const x = __w.map.painter.context.gl.getExtension('WEBGL_lose_context'), c = __w.map.getCanvas(); window.__reset = '';
      c.addEventListener('webglcontextlost', () => { __reset += 'lost '; setTimeout(() => x.restoreContext(), 300); }, { once: true });
      c.addEventListener('webglcontextrestored', () => { __reset += 'back'; }, { once: true }); x.loseContext(); })()""")
    page.wait_for_function("__reset === 'lost back'", timeout=20000)
    page.wait_for_function('__w.styleReady()', timeout=60000)
    settle(PARTS)
    back = shot(page)
    check('parts: they come back after the graphics chip was taken away', away(near, back) < 3, round(away(near, back), 2))  # fmt: skip
    # night
    ev("document.querySelector('[data-theme-pref=dark]').click()")
    page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('photo-city')", timeout=60000)
    n = ev('__w.photo.city.C.frames')
    page.wait_for_function(f'__w.photo.city.C.frames > {n} + 2', timeout=60000)
    settle(PARTS)
    dark = shot(page, '122_facades_night')
    warm = lambda im: sum(r > 130 and r > b * 1.25 for r, _, b in im.crop(area).convert('RGB').getdata())
    ev('__w.photo.city.C.close.F.on = false; __w.map.triggerRepaint()')
    page.wait_for_function('!__w.photo.city.C.close.F.taken', timeout=60000)
    settle()
    plain = shot(page)
    check(
        'parts: at night the rooms behind the windows are lit, about as many as on the flat walls',
        mean_lum(dark) < 0.6 * mean_lum(near)
        and warm(dark) > 300
        and 0.3 < warm(dark) / max(1, warm(plain)) < 3.3,
        (warm(dark), warm(plain), round(mean_lum(dark), 1)),
    )
    check('parts: no page errors', not errs, errs[:4])
    ctx.close()


def missing(browser):
    """on a phone, and one file cannot be fetched: those walls stay flat, the others are built"""
    net, got = new_net(), []
    net['real'] = True
    ctx, page, errs, net = open_page(
        browser,
        390,
        760,
        mobile=True,
        url=f'{PAGE}#view={CLOSE}',
        net=net,
        setup=lambda p: (
            p.on('request', lambda q: got.append(q.url)),
            p.route('**/arch/brick.bin*', lambda r: r.fulfill(status=503, body='busy')),
        ),
    )
    page.wait_for_function(PARTS, timeout=240000, polling=300)
    s, a = page.evaluate(SEEN), page.evaluate(AGREE)
    bricks = page.evaluate(
        """[...__w.photo.city.C.close.F.taken].reduce((n, [t, q]) => n + [...q].filter((o) => t.slots[o + 6] && t.slots[o + 9] === 4).length, 0)"""
    )
    check(
        'parts: a file that cannot be fetched leaves its walls flat and the page whole',
        'brick' in s['error'] and bricks == 0 and s['parts'] > 20 and a['wrong'] == 0 and not errs,
        (s, a, bricks, errs[:3]),
    )
    check(
        'parts: a phone gets the small pictures and fewer parts',
        s['parts'] <= 2000
        and any('/arch/512/' in u for u in got)
        and not any('/arch/1024/' in u for u in got),
        s['parts'],
    )
    ctx.close()


def hills(browser):
    """driving over hills: each wall stands on the ground where the city puts its house, on a foundation that hides the slope"""
    net = new_net()
    net['real'] = net['hilly'] = True
    ctx, page, errs, net = open_page(
        browser, 760, 480, url=f'{PAGE}#view=17.2/52.07138/5.12204/-28.0/62', net=net
    )
    page.wait_for_function(
        STREETS, timeout=150000, polling=300
    )  # driving waits only a moment for the heights, and those wait for the streets
    on = begin(page)
    frames(page, 40, False)  # the ground rises little by little once its heights are in
    page.wait_for_function(PARTS, timeout=240000, polling=300)
    frames(page, 3, hold=True)
    s, a = page.evaluate(SEEN), page.evaluate(AGREE)
    under = page.evaluate(
        """(() => { const C = __w.photo.city.C, F = C.close.F, r = C.close.files.get('roof'); let n = 0;
        for (const m of F.group.children) if (m.visible && r.cells[10].lod.some((l) => l.at === m.geometry.drawRange.start) && m.geometry.index === r.list) n += m.geometry.instanceCount;
        const U = __w.photo.city.U(); // the ground's own mesh follows the car: it hides what lies under the street
        return { plinths: n, hills: U.uHgt.value.w > 0, ground: U.uClip.value.toArray().every(Number.isFinite) }; })()"""
    )
    shot(page, '123_facades_hills')
    check(
        'parts: while driving over hills the walls are parts too, on foundations',
        on == 'on'
        and s['parts'] > 50
        and a['wrong'] == 0
        and under['hills']
        and under['ground']
        and under['plinths'] > 5
        and not errs,
        (s, a, under, errs[:3]),
    )
    ctx.close()
