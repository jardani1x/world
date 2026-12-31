"""What the two driving groups share."""

from harness import BASE

DV = f'{BASE}/index.html?debug&sun=off&look=photo&life=on'
ROAD = '16.60/52.07138/5.12204/-28.0/62'
quiet = 'if (!window.__tk) { window.__tk = document.createElement("i"); __tk.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;z-index:99;background:#000"; document.body.append(__tk); }'


def begin(page):
    page.evaluate("__w.photo.life.L.fixed = true; __w.drive.D.manualDt = 1 / 30; void __w.drive.start()")
    page.wait_for_function(
        "__w.drive.D.state === 'on' || (__w.drive.D.state === 'off' && __w.drive.D.error)",
        timeout=240000,
    )
    return page.evaluate("__w.drive.D.state")


def frames(
    page, n, drawn=True, hold=False
):  # n frames of driving, and with hold=True not one more until the next call; with drawn=False the picture is skipped (this machine has no graphics chip) while traffic and people carry on
    if not drawn:
        page.evaluate(
            f"(() => {{ {quiet} const m = __w.map; m.__o = m.__o || m.redraw.bind(m); m.redraw = () => {{ __tk.style.opacity = Math.random(); const L = __w.photo.life, C = __w.photo.city.C, V = C.view, y = C.drive && C.drive.player; if (y && V) {{ L.sim.S.player = {{ ...y, x: (y.mx - V.origin.x) / V.s, z: (y.my - V.origin.y) / V.s }}; L.sim.S.cx = L.sim.S.player.x; L.sim.S.cz = L.sim.S.player.z; }} L.sim.step(1 / 30); if (m._frameRequest) {{ m._frameRequest.abort(); m._frameRequest = null; }} }}; }})()"
        )
    f = page.evaluate(
        '(n) => { const D = __w.drive.D, f = D.frames; D.until = n ? f + n : undefined; return f; }',
        n if hold else 0,
    )
    page.wait_for_function(
        f"__w.drive.D.frames >= {f + n} || __w.drive.D.state !== 'on'", timeout=240000, polling=60
    )
    if not drawn:
        page.evaluate('(() => { __w.map.redraw = __w.map.__o; __tk.style.opacity = 0; })()')
