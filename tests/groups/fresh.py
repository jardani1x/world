"""Updates of the site show at once."""

import os
import re
import subprocess

from harness import BASE, ROOT, check, new_net, open_page, shot


def run(browser):
    st = subprocess.run(
        ['node', os.path.join(ROOT, 'tools', 'stamp.mjs'), '--check'], capture_output=True, text=True
    )
    V = re.search(r'site-version" content="(\w+)"', open(os.path.join(ROOT, 'index.html')).read())[1]
    check(
        'fresh: index.html carries the version of the files as they are now',
        st.returncode == 0,
        (st.stdout + st.stderr).strip(),
    )
    # a browser holding old copies of the scripts (from before this version) must still get the new ones
    net = new_net()
    net['real'] = True
    got = []
    ctx = browser.new_context(viewport={'width': 1000, 'height': 700})
    ctx.route(
        re.compile(re.escape(BASE) + r'/src/.*'),
        lambda r: (
            got.append(r.request.url),
            r.continue_()
            if f'?v={V}' in r.request.url or r.request.url.endswith('/lib/earcut.js')
            else r.fulfill(
                body='throw new Error("stale copy used")',
                headers={'content-type': 'application/javascript'},
            ),
        )[1],
    )
    ctx, page, errs, net = open_page(
        browser,
        ctx=ctx,
        url=f'{BASE}/index.html?debug&sun=off&look=photo&life=off#view=16.30/52.06938/5.12402/-28.0/62',
        net=net,
    )
    ev = page.evaluate
    page.wait_for_function(
        "__w.photo.city.C.state==='ready' && !__w.photo.city.busy && __w.photo.city.C.grow===1",
        timeout=200000,
    )
    names = {u.split('/src/')[1].split('?')[0] for u in got}
    check(
        'fresh: every script, the style sheet and the background worker are asked for by version, so old cached copies are never used',
        not errs
        and {'main.js', 'style.css', 'photo/city.js', 'photo/worker.js', 'photo/citygen.js', 'util.js'}
        <= names,
        (sorted(names), [e[-200:] for e in errs[:2]]),
    )
    ev('__w.fresh.check()')
    page.wait_for_timeout(300)
    check(
        'fresh: no notice while this is the latest version; the version is named under Places',
        ev("document.getElementById('newVersion').hidden")
        and V in ev("document.getElementById('siteVersion').textContent"),
    )
    page.route(
        re.compile(r'.*[?&]fresh=\d+.*'),
        lambda r: r.fulfill(
            body='<meta name="site-version" content="abcd1234">', headers={'content-type': 'text/html'}
        ),
    )
    ev('window.__old = true; __w.fresh.check()')
    page.wait_for_selector('#newVersion:not([hidden])', timeout=5000)
    shot(page, '30_new_version')
    page.click('#newVersion')
    page.wait_for_function('!window.__old && window.__w && __w.styleReady()', timeout=30000)
    check(
        'fresh: when a newer version is published a button offers it, and tapping reloads the page on the same view',
        '#view=16.30/52.06938/5.12402' in page.url,
        page.url,
    )
    ctx.close()
