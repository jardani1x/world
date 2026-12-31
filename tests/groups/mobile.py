"""The page on a phone."""

from harness import HOME, check, idle, open_page, shot


def run(browser):
    mctx = browser.new_context(
        viewport={'width': 390, 'height': 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        color_scheme='dark',
        geolocation={'latitude': HOME[0], 'longitude': HOME[1], 'accuracy': 15},
        permissions=['geolocation'],
    )
    ctx, page, errs, net = open_page(browser, ctx=mctx)
    ev = page.evaluate
    idle(page)
    net['snap_mode'] = 'ok'
    lay = ev("""(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
          return { search: r('.search'), places: r('#btnPlaces'), proj: r('#btnProj'), seg: r('#themeSwitch'), w: innerWidth, overflow: document.getElementById('topbar').scrollWidth > innerWidth, z: __w.map.getZoom(), fit: __w.fitZoom() }; })()""")
    sc = ev(
        "(() => { const s = document.querySelector('.maplibregl-ctrl-scale').getBoundingClientRect(), a = document.querySelector('.maplibregl-ctrl-attrib').getBoundingClientRect(); return { overlap: !(s.bottom <= a.top || s.top >= a.bottom || s.right <= a.left || s.left >= a.right), s: [s.left, s.top, s.right, s.bottom] }; })()"
    )
    check('mobile: the scale bar is not covered by the open attribution', not sc['overlap'], sc)
    check(
        'mobile: top bar fits a 390 px phone (search, places, globe, theme) without overflow',
        not lay['overflow'] and lay['seg'][2] <= 390 and lay['search'][2] - lay['search'][0] > 80,
        lay,
    )
    check(
        'mobile: the globe is fitted to the narrow screen',
        abs(lay['z'] - lay['fit']) < 0.01 and lay['fit'] < 1.3,
        lay['fit'],
    )
    shot(page, '13_mobile_dark_globe')
    page.tap('.w-locate')
    page.wait_for_function("__w.loc.craft.state === 'ready'", timeout=60000)
    page.wait_for_timeout(1500)
    idle(page)
    check(
        'mobile: tap ◎ → following with the 3D Starship',
        ev("document.querySelector('.w-locate').dataset.state") == 'follow'
        and ev("!!__w.map.getLayer('me-craft3d')"),
    )
    shot(page, '14_mobile_dark_starship')
    page.tap('#btnPlaces')
    page.wait_for_timeout(200)
    pl = ev(
        "(() => { const b = document.getElementById('places').getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; })()"
    )
    page.tap('#placeList button[data-id="dubai"]')
    page.wait_for_timeout(300)
    check(
        'mobile: places panel spans the screen and closes after a pick',
        pl[0] <= 8 and pl[1] >= 382 and ev("document.getElementById('places').hidden"),
        pl,
    )
    idle(page)
    shot(page, '15_mobile_dark_dubai')
    ev("__w.news.limiter.gap = 250; __w.map.jumpTo({ center: [103.8607, 1.2834], zoom: 15, pitch: 0 })")
    idle(page)
    page.tap('#map', position={'x': 195, 'y': 300})
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    page.wait_for_timeout(300)
    sh = ev(
        "(() => { const b = document.getElementById('news').getBoundingClientRect(), z = document.querySelector('.maplibregl-ctrl-top-right').getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), bottom: Math.round(b.bottom), top: Math.round(b.top), h: innerHeight, ctrlRight: Math.round(z.right) }; })()"
    )
    check(
        'mobile: tapping the map opens news as a bottom sheet (full width, lower half), map controls stay put',
        sh['l'] == 0
        and sh['r'] == 390
        and sh['bottom'] == sh['h']
        and sh['top'] > sh['h'] * 0.4
        and sh['ctrlRight'] >= 380,
        sh,
    )
    ch = ev(
        "(() => { const c = document.querySelector('#newsTiers .chip').getBoundingClientRect(), bar = document.querySelector('#news .nbar').getBoundingClientRect(); return { chip: Math.round(c.height), bar: Math.round(bar.height), clipped: c.bottom > bar.bottom + 0.5, ph: document.getElementById('search').placeholder }; })()"
    )
    check(
        'mobile: the place chips are not squashed by the sheet; the search placeholder fits',
        not ch['clipped'] and ch['chip'] >= 28 and ch['ph'] == 'Search',
        ch,
    )
    sp = ev(
        "(() => { const r = (s) => { const e = document.querySelector(s); if (!e || e.hidden) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; return { speedo: r('#speedo'), chip: r('#locChip'), sheet: r('#news'), ctrl: r('.maplibregl-ctrl-top-right') }; })()"
    )
    ov = lambda a, b: a and b and not (a[2] <= b[0] or a[0] >= b[2] or a[3] <= b[1] or a[1] >= b[3])
    check(
        'mobile: the speedometer sits on the left, clear of the status chip, the map buttons and the news sheet',
        sp['speedo']
        and not ov(sp['speedo'], sp['chip'])
        and not ov(sp['speedo'], sp['sheet'])
        and not ov(sp['speedo'], sp['ctrl'])
        and sp['speedo'][0] >= 0
        and sp['speedo'][2] < 195,
        sp,
    )
    shot(page, '18_mobile_news_sheet_dark')
    check('mobile: no console errors', not errs, errs[:5])
    ctx.close()
