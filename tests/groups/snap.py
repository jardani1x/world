"""Headlines published with the site (news/<cc>.json)."""

import time

from harness import BASE, check, idle, open_page, shot


def run(browser):
    ctx, page, errs, net = open_page(
        browser, 1280, 800, url=f'{BASE}/index.html?debug&look=map#view=15.06/1.45214/103.77132/130.8/45'
    )
    ev = page.evaluate
    idle(page)
    net['snap_mode'] = 'ok'
    u = ev('''(async () => { const m = await import('/src/news.js');
          const wl = { suburb: 'Woodlands', state: 'North Region', country: 'Singapore', country_code: 'sg' };
          const t = m.placeTiers(wl); const snap = await (await fetch('/tests/fixtures/news/sg.json')).json();
          const arts = m.snapshotArticles(snap);
          return { tiers: t.map((x) => x.kind + ':' + x.name), q: m.gdeltQuery(t, 0, true), n: arts.length, first: arts[0].title, order: arts.every((a, i) => !i || arts[i - 1].when >= a.when),
            src: arts[0].domain, wood: m.mentioning(arts, ['Woodlands']).map((a) => a.title), none: m.mentioning([{ title: 'Woodlandsville fair opens' }], ['Woodlands']).length, entity: arts.some((a) => a.title === "Singapore's core inflation eases to 1.2% in November"),
            stripped: arts.every((a) => !/ - (CNA|The Straits Times|TODAY)$/.test(a.title)), http: arts.some((a) => a.url.startsWith('http:')) }; })()''')
    check(
        'snap unit: Woodlands (region, no city) is pinned to Singapore, not to "North Region" — the bug behind "no news"',
        u['tiers'] == ['local:Woodlands', 'region:North Region', 'country:Singapore']
        and u['q'] == '"Woodlands" "Singapore" sourcelang:english',
        u,
    )
    check(
        'snap unit: a snapshot built by tools/build_news.mjs from Google News RSS: entities decoded, " - Publisher" stripped, http and repeats dropped, newest first',
        u['n'] == 6
        and u['order']
        and u['entity']
        and u['stripped']
        and not u['http']
        and u['src'] == 'The Straits Times',
        u,
    )
    check(
        'snap unit: headlines naming the area are found as whole words',
        sorted(u['wood'])
        == sorted(
            [
                'New hawker centre to open in Woodlands next month',
                'Causeway jam: Woodlands Checkpoint expects heavy traffic over school holidays',
            ]
        )
        and u['none'] == 0,
        u['wood'],
    )
    try:
        page.wait_for_function("!document.getElementById('newsHint').hidden", timeout=5000)
        hint = True
    except Exception:
        hint = False
    check(
        'snap: a first visit shows the "tap the map for local news" hint',
        hint
        and ev("document.getElementById('newsHint').textContent") == 'Tap anywhere on the map for local news',
    )
    # your view, with GDELT failing the way it does from busy networks (no CORS header on its 429)
    net['gdelt_mode'] = 'cors'
    t0 = time.time()
    cx, cy = ev(
        "(() => { const r = __w.map.getContainer().getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()"
    )
    page.mouse.click(cx, cy)
    page.wait_for_function("__w.news.N.sections.length >= 2", timeout=15000)
    t_first = time.time() - t0
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    st = ev("""(() => ({ sections: __w.news.N.sections.map((s) => [s.kind, s.title, s.articles.length]), status: document.getElementById('newsStatus').textContent, cls: document.getElementById('newsStatus').className,
          live: document.getElementById('newsLive').hidden ? '' : document.getElementById('newsLive').textContent, where: document.getElementById('newsWhere').textContent, hint: document.getElementById('newsHint').hidden,
          chips: [...document.querySelectorAll('#newsTiers .chip')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]) }))()""")
    check(
        'snap: at your Woodlands view, headlines appear at once from the site (no GDELT needed)',
        t_first < 4 and net['snaps'][-1] == 'sg.json',
        round(t_first, 2),
    )
    check(
        'snap: no chip for the statistical "North Region"; chips wrap instead of clipping',
        [c[0] for c in st['chips']] == ['Woodlands', 'Singapore']
        and ev(
            "(() => { const n = document.querySelector('#news .nbar'), p = document.getElementById('news').getBoundingClientRect(); return [...n.querySelectorAll('.chip')].every((c) => c.getBoundingClientRect().right <= p.right - 4); })()"
        ),
        st['chips'],
    )
    check(
        'snap: Woodlands headlines on top, then Singapore top stories; no error',
        st['sections'] == [['named', 'In the headlines: Woodlands', 2], ['top', 'Top stories · Singapore', 4]]
        and st['cls'] == ''
        and st['where'] == 'Woodlands, Singapore',
        st,
    )
    check(
        'snap: GDELT failing is explained as a note, not an error; tried once only',
        'GDELT did not answer' in st['live']
        and len(net['gdelt']) == 1
        and net['gdelt'][0][1] == '"Woodlands" "Singapore" sourcelang:english',
        {'live': st['live'], 'gdelt': [g[1] for g in net['gdelt']]},
    )
    check('snap: the hint goes away once news is open', st['hint'])
    shot(page, '19_news_snapshot_gdelt_down')
    # within 10 minutes GDELT is left alone; ↻ tries it again
    seq0 = ev("__w.news.N.seq")
    page.mouse.click(cx + 60, cy + 40)
    page.wait_for_function(
        f"__w.news.N.seq > {seq0} && /stories/.test(document.getElementById('newsStatus').textContent)",
        timeout=15000,
    )
    page.wait_for_timeout(300)
    check(
        'snap: after a GDELT failure the next taps do not hit it for 10 minutes (headlines still show)',
        len(net['gdelt']) == 1 and 'paused' in ev("document.getElementById('newsLive').textContent"),
        [g[1] for g in net['gdelt']],
    )
    net['gdelt_mode'] = 'ok'
    ev("__w.news.limiter.gap = 250")
    page.click('#newsRefresh')
    page.wait_for_function("__w.news.N.sections[0] && __w.news.N.sections[0].kind === 'live'", timeout=30000)
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    st = ev(
        "({ sections: __w.news.N.sections.map((s) => [s.kind, s.title, s.articles.length]), live: document.getElementById('newsLive').hidden })"
    )
    check(
        'snap: when GDELT answers, its live local stories go on top of the headlines, with no widening requests',
        st['sections'][0][0] == 'live'
        and st['sections'][0][1] == 'Woodlands · live search'
        and [x[0] for x in st['sections'][1:]] == ['named', 'top']
        and st['live']
        and len(net['gdelt']) == 2,
        st,
    )
    shot(page, '20_news_snapshot_live')
    # a globe tap: the country's headlines only, no live search
    ev("__w.news.showAt([103.8607, 1.2834], 'point', 3)")
    page.wait_for_function(
        "/stories/.test(document.getElementById('newsStatus').textContent) && __w.news.N.zoom === 3",
        timeout=15000,
    )
    check(
        'snap: a tap on the globe shows the country\'s top stories without asking GDELT',
        ev("__w.news.N.sections.map((s) => s.kind)") == ['top'] and len(net['gdelt']) == 2,
        ev("__w.news.N.sections.map((s) => [s.kind, s.title])"),
    )
    # no snapshot for the country and GDELT down: a plain error with Try again
    net['gdelt_mode'] = 'cors'
    ev("__w.news.N.gdeltDownUntil = 0; __w.news.showAt([10, 50], 'point', 15)")  # Testland: no snapshot
    page.wait_for_function("document.querySelector('#newsStatus button')", timeout=30000)
    msg = ev("document.getElementById('newsStatus').textContent")
    check(
        'snap: with no published headlines for the country and GDELT down, the panel says both and offers Try again',
        'GDELT did not answer' in msg and 'No headlines are published for this country yet' in msg,
        msg,
    )
    net['snap_mode'] = 'absent'
    net['gdelt_mode'] = 'ok'
    page.reload()
    page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
    page.wait_for_timeout(2200)
    check('snap: the hint is shown only once', ev("document.getElementById('newsHint').hidden"))
    n404 = len([e for e in errs if '404' in e])
    ev("__w.news.limiter.gap = 250; __w.news.showAt([103.7713, 1.4521], 'point', 15)")
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    ev("__w.news.showAt([103.7715, 1.4523], 'point', 15)")
    page.wait_for_function(
        "/stories/.test(document.getElementById('newsStatus').textContent) && __w.news.N.ll[1] > 1.4522",
        timeout=30000,
    )
    new404 = [e for e in errs if '404' in e][n404:]
    check(
        'snap: before the Action has published anything, news still works from GDELT alone (one 404 for the index, not one per tap)',
        ev("__w.news.N.sections.map((s) => s.kind)")[:1] == ['live']
        and len(new404) == 1
        and net['snaps'][-1] == 'index.json',
        (ev("__w.news.N.sections.map((s) => [s.kind, s.title])"), new404),
    )
    errs[:] = [e for e in errs if '404' not in e]
    errs[:] = [
        e for e in errs if 'net::ERR_FAILED' not in e
    ]  # the GDELT failures this group provokes on purpose
    check(
        'snap: no console errors (and no 404 for countries without headlines: the index is checked first)',
        not errs and 'tl.json' not in net['snaps'],
        (errs[:5], net['snaps']),
    )
    ctx.close()
