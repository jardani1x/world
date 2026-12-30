"""News near you and wherever you tap."""

import re
import time

from harness import BASE, HOME, check, idle, offset, open_page, shot


def run(browser):
    ctx, page, errs, net = open_page(
        browser, 1280, 800, url=f'{BASE}/index.html?debug&look=map#view=15.00/1.28340/103.86070/0.0/0'
    )
    ev = page.evaluate
    idle(page)
    # the pure parts, against address shapes from Nominatim's docs and forum posts (not live calls)
    u = ev('''(async () => { const m = await import('/src/news.js');
          const T = (a) => m.placeTiers(a).map((t) => t.kind + ':' + t.name);
          const bham = { village: 'Wylde Green', town: 'Sutton Coldfield', city: 'City of Birmingham', county: 'West Midlands (county)', postcode: 'B72', country: 'United Kingdom' };
          const bk = { house_number: '1301', road: '37th Street', neighbourhood: 'Parkville', suburb: 'Brooklyn', county: 'Kings County', city: 'New York City', state: 'New York', country: 'United States' };
          const dc = { suburb: 'Mount Vernon Square', hamlet: 'Washington City', state: 'District of Columbia', country: 'United States' };
          const sg = { suburb: 'Marina Bay', city: 'Singapore', country: 'Singapore' };
          const jp = { quarter: '西新宿', city: 'Shinjuku', province: 'Tokyo', country: 'Japan' };
          const tb = (a, z) => { const t = m.placeTiers(a); return m.gdeltQuery(t, m.startTier(t, z), true); };
          return { bham: T(bham), bk: T(bk), dc: T(dc), sg: T(sg), jp: T(jp), qbk: tb(bk, 15), qbk8: tb(bk, 8), qbham: tb(bham, 15), qdc: tb(dc, 15), qjp: tb(jp, 15), qsg2: tb(sg, 2),
            seen: m.parseSeen('20261210T013000Z').toISOString(), bad: m.parseSeen('nope'), ago: [m.ago(new Date(Date.now() - 30e3)), m.ago(new Date(Date.now() - 5 * 60e3)), m.ago(new Date(Date.now() - 3 * 3600e3)), m.ago(new Date(Date.now() - 26 * 3600e3))],
            p429: m.parseGdelt('Please limit requests to one every 5 seconds'), pempty: m.parseGdelt('{}'), pctl: m.parseGdelt('{"articles":[{"url":"https://a.b/c","title":"x\\u0001y"}]}').articles.length, perr: m.parseGdelt('Invalid query').error,
            clean: m.cleanArticles([{ url: 'https://a.b/1', title: 'A&amp;B', seendate: '20261201T000000Z' }, { url: 'https://a.b/2', title: 'A&amp;B', seendate: '20261202T000000Z' }, { url: 'ftp://x', title: 'no' }, { url: 'https://a.b/3', title: '' }]).map((a) => a.title + '@' + a.url) }; })()''')
    check(
        'news unit: place ladders from real Nominatim address shapes ("City of …" tidied, village before town, no non-Latin names)',
        u['bham'] == ['local:Wylde Green', 'city:Birmingham', 'country:United Kingdom']
        and u['bk'] == ['local:Brooklyn', 'city:New York City', 'country:United States']
        and u['dc'] == ['local:Mount Vernon Square', 'region:District of Columbia', 'country:United States']
        and u['sg'] == ['local:Marina Bay', 'city:Singapore']
        and u['jp'] == ['city:Shinjuku', 'country:Japan'],
        {k: u[k] for k in ('bham', 'bk', 'dc', 'sg', 'jp')},
    )
    check(
        'news unit: queries pin a neighbourhood to the broad name of its area ("Brooklyn" + "New York"), cities stand alone, the globe gets the country',
        u['qbk'] == '"Brooklyn" "New York" sourcelang:english'
        and u['qbk8'] == '"New York City" sourcelang:english'
        and u['qbham'] == '"Wylde Green" "Birmingham" sourcelang:english'
        and u['qdc'] == '"Mount Vernon Square" "District of Columbia" sourcelang:english'
        and u['qjp'] == '"Shinjuku" sourcelang:english'
        and u['qsg2'] == '"Singapore" sourcelang:english',
        {k: u[k] for k in ('qbk', 'qbk8', 'qbham', 'qdc', 'qjp', 'qsg2')},
    )
    check(
        'news unit: GDELT dates, "time ago", plain-text rate limits, empty results, stray control characters, errors',
        u['seen'] == '2026-12-10T01:30:00.000Z'
        and u['bad'] is None
        and u['ago'] == ['just now', '5 min ago', '3 h ago', '1 day ago']
        and u['p429'] == {'rateLimited': True}
        and u['pempty'] == {'articles': []}
        and u['pctl'] == 1
        and u['perr'] == 'Invalid query',
        u,
    )
    check(
        'news unit: articles keep http(s) links with titles, decode entities, drop a syndicated repeat, newest first',
        u['clean'] == ['A&B@https://a.b/2'],
        u['clean'],
    )

    def centre():
        return ev(
            "(() => { const r = __w.map.getContainer().getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()"
        )

    cx, cy = centre()
    page.mouse.click(cx + 40, cy - 30)
    page.wait_for_selector('#news:not([hidden])', timeout=5000)
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    st = ev("""(() => { const N = __w.news.N; return { mode: N.mode, sections: N.sections.map((s) => [__w.news.N.tiers[s.tier].name, s.articles.length]), chips: [...document.querySelectorAll('#newsTiers .chip')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]),
          where: document.getElementById('newsWhere').textContent, status: document.getElementById('newsStatus').textContent, pin: !!document.querySelector('.news-pin'), open: document.body.classList.contains('news-open'),
          ctrlRight: getComputedStyle(document.querySelector('.maplibregl-ctrl-top-right')).right, privacy: document.getElementById('newsPrivacy').hidden }; })()""")
    r0 = net['rev'][0] if net['rev'] else None
    check(
        'news: tapping the map opens the panel with a pin there and names the place (Nominatim reverse, 3 decimals)',
        st['open']
        and st['pin']
        and r0
        and abs(r0[2] - 1.283) < 0.01
        and abs(r0[3] - 103.861) < 0.01
        and re.search(r'lat=\d+\.\d{1,3}&lon=\d+\.\d{1,3}&', r0[1])
        and 'zoom=14' in r0[1]
        and st['ctrlRight'] == '384px'
        and st['privacy'],
        {**st, 'rev': r0 and r0[1]},
    )
    qs = [g[1] for g in net['gdelt']]
    check(
        'news: zoomed in, it starts with the neighbourhood (pinned to its city) and asks GDELT newest-first, last 7 days, English',
        qs
        and qs[0] == '"Marina Bay" "Singapore" sourcelang:english'
        and net['gdelt'][0][2].get('sort') == ['DateDesc']
        and net['gdelt'][0][2].get('timespan') == ['7d']
        and net['gdelt'][0][2].get('mode') == ['ArtList']
        and net['gdelt'][0][2].get('format') == ['json'],
        qs,
    )
    check(
        'news: too few stories for Marina Bay, so it widens to Singapore and lists both sections',
        st['sections'] == [['Marina Bay', 2], ['Singapore', 8]]
        and len(qs) == 2
        and qs[1] == '"Singapore" sourcelang:english'
        and st['chips'] == [['Marina Bay', 'true'], ['Singapore', 'true']],
        st,
    )
    gap = net['gdelt'][1][0] - net['gdelt'][0][0] if len(net['gdelt']) > 1 else 0
    check('news: GDELT requests are spaced at least 5 s apart (its rate limit)', gap >= 5.3, round(gap, 2))
    li = ev("""(() => { const as = [...document.querySelectorAll('#newsList a')]; return { n: as.length, first: as[0] && { title: as[0].querySelector('.ti').textContent, meta: as[0].querySelector('.meta').textContent, target: as[0].target, rel: as[0].rel, href: as[0].href },
          xss: window.__xss || 0, badImg: document.querySelectorAll('#newsList img[src="x"], #newsList img[src^="javascript"]').length, jsLinks: as.filter((a) => !/^https?:/.test(a.href)).length, imgs: document.querySelectorAll('#newsList img').length }; })()""")
    check(
        'news: headlines are safe text (hostile markup shown as text, never run), duplicates and non-http links dropped, newest first',
        li['xss'] == 0
        and li['badImg'] == 0
        and li['jsLinks'] == 0
        and li['first']['title'] == 'Marina Bay & the park connector'
        and li['n'] == 10,
        li,
    )
    check(
        'news: each headline opens the publisher in a new tab (noopener), with source, country and age',
        li['first']['target'] == '_blank'
        and 'noopener' in li['first']['rel']
        and re.search(r'news\.example · Singapore · (just now|\d+ min ago)', li['first']['meta']),
        li['first'],
    )
    shot(page, '16_news_light')
    ev("__w.news.limiter.gap = 250")  # the 5 s spacing is proven above; keep the rest of the run quick
    # pick one rung only
    n0 = len(net['gdelt'])
    page.click('#newsTiers .chip:nth-child(1)')
    page.wait_for_function(
        "/stor/.test(document.getElementById('newsStatus').textContent) && __w.news.N.sections.length === 1",
        timeout=15000,
    )
    check(
        'news: tapping a place chip shows that area only (no widening)',
        ev("__w.news.N.sections.map((s) => __w.news.N.tiers[s.tier].name)") == ['Marina Bay']
        and len(net['gdelt']) == n0,
        (
            ev("__w.news.N.sections.map((s) => __w.news.N.tiers[s.tier].name)"),
            len(net['gdelt']) - n0,
            'served from the 5-minute cache',
        ),
    )
    # English toggle
    page.click('#newsEnglish')
    page.wait_for_function(
        "__w.news.N.sections.length >= 1 && /stor/.test(document.getElementById('newsStatus').textContent)",
        timeout=15000,
    )
    check(
        'news: unticking English-only searches all languages, and is remembered',
        'sourcelang' not in net['gdelt'][-1][1]
        and ev("JSON.parse(localStorage.getItem('world-3d')).newsEnglish") is False,
        net['gdelt'][-1][1],
    )
    page.click('#newsEnglish')
    page.wait_for_timeout(800)
    # double-click zoom is not a news lookup
    nrev = len(net['rev'])
    z0 = ev("__w.map.getZoom()")
    page.mouse.dblclick(cx - 200, cy + 100)
    page.wait_for_timeout(1200)
    check(
        'news: a double-click zooms the map without a news lookup',
        len(net['rev']) == nrev and ev("__w.map.getZoom()") > z0 + 0.5,
        (len(net['rev']) - nrev, round(ev("__w.map.getZoom()") - z0, 2)),
    )
    # latest wins: a tap that is still waiting for the service is replaced by a newer tap
    ev("__w.news.limiter.gap = 4000; __w.news.run({ fresh: true })")
    page.wait_for_timeout(400)  # the service is now busy for ~4 s
    t0 = time.time()
    ev("__w.news.showAt([-97.1567, 25.9970], 'point', 15)")
    page.wait_for_timeout(1500)
    ev("__w.news.showAt([10, 50], 'point', 15)")
    page.wait_for_function(
        "/stor/.test(document.getElementById('newsStatus').textContent) && __w.news.N.ll[0] === 10",
        timeout=30000,
    )
    after = [g[1] for g in net['gdelt'] if g[0] >= t0]
    check(
        'news: tapping again while the service is busy replaces the waiting request (only the latest is sent)',
        after and all('Starbase' not in q for q in after) and after[0] == '"Testville" sourcelang:english',
        after,
    )
    check(
        'news: nothing for a city → widens to its country',
        ev("__w.news.N.sections.map((s) => [__w.news.N.tiers[s.tier].name, s.articles.length])")
        == [['Testville', 0], ['Testland', 3]],
        ev("__w.news.N.sections.map((s) => [__w.news.N.tiers[s.tier].name, s.articles.length])"),
    )
    ev("__w.news.limiter.gap = 250; __w.news.showAt([103.8607, 1.2834], 'point', 3)")
    page.wait_for_function(
        "/stor/.test(document.getElementById('newsStatus').textContent) && __w.news.N.ll[0] > 100",
        timeout=30000,
    )
    check(
        "news: on the globe (zoom 3) a tap gets the country's news, not the neighbourhood's",
        ev("__w.news.N.sections.map((s) => __w.news.N.tiers[s.tier].name)") == ['Singapore']
        and ev("document.getElementById('newsWhere').textContent") == 'Singapore',
        ev("__w.news.N.sections.map((s) => __w.news.N.tiers[s.tier].name)"),
    )
    # sea + space
    ev("__w.map.jumpTo({ center: [-130, 0], zoom: 2, pitch: 0, bearing: 0 })")
    idle(page)
    ng = len(net['gdelt'])
    cx, cy = centre()
    page.mouse.click(cx, cy)
    page.wait_for_function(
        "/no named place/.test(document.getElementById('newsStatus').textContent)", timeout=15000
    )
    check(
        'news: a tap on open sea says so, without asking GDELT',
        len(net['gdelt']) == ng and ev("__w.news.N.tiers.length") == 0,
    )
    nrev = len(net['rev'])
    page.mouse.click(cx - 600, cy - 330)
    page.wait_for_timeout(900)
    check('news: a tap on space around the globe does nothing', len(net['rev']) == nrev)
    # 429 once → retried; then a hard failure with "Try again"
    ev("__w.news.showAt([-97.1567, 25.9970], 'point', 15)")
    page.wait_for_function(
        "/stories/.test(document.getElementById('newsStatus').textContent) && __w.news.N.ll[0] < 0",
        timeout=30000,
    )
    net['gdelt_mode'] = '429-once'
    ng = len(net['gdelt'])
    ev("__w.news.run({ fresh: true })")
    page.wait_for_timeout(300)
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    check(
        'news: a "too many requests" answer is retried once after the gap',
        len(net['gdelt']) - ng == 2
        and ev("__w.news.N.tiers[__w.news.N.sections[0].tier].name") == 'Starbase',
        [g[1] for g in net['gdelt'][ng:]],
    )
    check(
        'news: a place with no city uses its county; Starbase is pinned to it',
        net['gdelt'][-1][1] == '"Starbase" "Cameron County" sourcelang:english',
        net['gdelt'][-1][1],
    )
    net['gdelt_mode'] = 'fail'
    page.click('#newsRefresh')
    page.wait_for_function("document.querySelector('#newsStatus button')", timeout=30000)
    check(
        'news: when the service fails, the panel says so and offers Try again',
        'did not answer' in ev("document.getElementById('newsStatus').textContent")
        or 'HTTP 500' in ev("document.getElementById('newsStatus').textContent"),
        ev("document.getElementById('newsStatus').textContent"),
    )
    net['gdelt_mode'] = 'ok'
    page.click('#newsStatus button')
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    check('news: Try again recovers', ev("__w.news.N.sections[0].articles.length") == 6)
    # live: an old result is re-checked by the timer, bypassing the cache
    ng = len(net['gdelt'])
    ev("__w.news.N.loadedAt = Date.now() - 11 * 60e3; __w.news.tick()")
    page.wait_for_function("__w.news.N.loadedAt > Date.now() - 60e3", timeout=30000)
    check(
        'news: live — after 10 minutes the open panel fetches again (not from cache)',
        len(net['gdelt']) > ng,
    )
    # Escape closes; pin and layout restored
    page.keyboard.press('Escape')
    page.wait_for_timeout(200)
    cl = ev(
        "({ hidden: document.getElementById('news').hidden, pin: !!document.querySelector('.news-pin'), open: document.body.classList.contains('news-open'), pressed: document.getElementById('btnNews').getAttribute('aria-pressed') })"
    )
    check(
        'news: Escape closes it; the pin goes and the map controls move back',
        cl == {'hidden': True, 'pin': False, 'open': False, 'pressed': 'false'},
        cl,
    )
    check('news: no console errors', not errs, errs[:5])
    ctx.close()

    # near me: News button with location off → prompt → Near me → rounded position, privacy note; dark theme
    nctx = browser.new_context(
        viewport={'width': 1280, 'height': 800},
        color_scheme='dark',
        geolocation={'latitude': HOME[0], 'longitude': HOME[1], 'accuracy': 20},
        permissions=['geolocation'],
    )
    ctx, page, errs, net = open_page(browser, ctx=nctx)
    ev = page.evaluate
    idle(page)
    page.keyboard.press('n')
    page.wait_for_selector('#news:not([hidden])')
    check(
        'news: N opens the panel; with location off it invites a tap or Near me (nothing sent yet)',
        'Tap anywhere' in ev("document.getElementById('newsStatus').textContent")
        and not net['rev']
        and not net['gdelt'],
    )
    ev("__w.news.limiter.gap = 250")
    page.click('#newsNear')
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=60000)
    r = net['rev'][-1]
    nm = ev(
        "({ loc: document.querySelector('.w-locate').dataset.state, where: document.getElementById('newsWhere').textContent, privacy: !document.getElementById('newsPrivacy').hidden, pin: !!document.querySelector('.news-pin') })"
    )
    check(
        'news: Near me turns location on, sends your position rounded to 2 decimals (~1 km), and says so',
        re.search(r'lat=1\.28&lon=103\.86&', r[1])
        and nm['loc'] in ('follow', 'free')
        and nm['privacy']
        and nm['where'].startswith('Near you')
        and not nm['pin'],
        {**nm, 'rev': r[1]},
    )
    idle(page)
    page.wait_for_timeout(400)
    shot(page, '17_news_near_me_dark')
    # move 1.5 km: re-checks once the minimum interval has passed
    ev("__w.news.N.loadedAt = Date.now() - 3 * 60e3")
    nr = len(net['rev'])
    far = offset(HOME[0], HOME[1], 1500, 0)
    nctx.set_geolocation({'latitude': far[0], 'longitude': far[1], 'accuracy': 15})
    page.wait_for_function("__w.news.N.loadedAt > Date.now() - 30e3", timeout=30000)
    check('news: near you, moving 1.5 km re-checks the news for the new spot', len(net['rev']) > nr)
    page.click('#btnNews')
    page.wait_for_timeout(200)
    page.click('#btnNews')
    page.wait_for_function("/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000)
    check(
        'news: with location on, the News button goes straight to news near you',
        ev("__w.news.N.mode") == 'near',
    )
    check('news: no console errors (near me, dark)', not errs, errs[:5])
    ctx.close()
