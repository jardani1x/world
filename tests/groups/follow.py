"""Follow me: the car goes where you go."""

import json
import os
import re
import subprocess

from groups.driving import DV, ROAD, begin, frames
from harness import ROOT, check, km, new_net, open_page, shot


def run(browser):
    r = subprocess.run(
        ['node', os.path.join(ROOT, 'tests', 'follow_check.mjs')], capture_output=True, text=True
    )
    lines = r.stdout.splitlines()
    check('follow: all checks without a browser ran', len(lines) == 14, (len(lines), r.stderr[-300:]))
    [check(*json.loads(l)) for l in lines]
    GPS = open(os.path.join(ROOT, 'tests', 'play_gps.js')).read()
    LOOK = '__trip.look()'
    CHIP = "document.querySelector('.dv-me').textContent"
    net = new_net()
    net['real'] = True
    ctx = browser.new_context(viewport={'width': 760, 'height': 480})
    ctx.add_init_script(GPS)
    ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{DV}#view={ROAD}', net=net)
    ev = page.evaluate
    begin(page)
    h0 = ev('location.hash')
    L = ev('__trip.go(120, 60, 520, 420)')
    far = ev(LOOK)['apart']
    quiet0 = ev('__listeners()')
    page.click('.dv-f')
    page.wait_for_timeout(400)
    note = page.inner_text('.dv-note')
    frames(page, 4)
    a = ev(LOOK)
    check(
        'follow: nothing asks for your position until you tap Follow me, and then the car stands where you are',
        quiet0 == 0
        and far > 40
        and a['on']
        and a['apart'] < 14
        and a['road'] < 4
        and ev('__listeners()') == 1,
        (quiet0, far, a),
    )
    check(
        'follow: it says who this is for each time you start it',
        'passengers' in note and 'Never use this while you are driving' in note,
        note,
    )
    check(
        'follow: the button says it is on, and the map itself does not run off to your position',
        page.get_attribute('.dv-f', 'aria-pressed') == 'true'
        and page.inner_text('.dv-f') == 'Following'
        and not ev('__w.loc.isFollowing()'),
    )
    frames(page, 330, False)
    b = ev(LOOK)
    frames(page, 3)
    green = ev(
        "(() => { const c = document.querySelector('.dv-map canvas'), q = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < q.length; i += 4) if (Math.abs(q[i] - 48) < 14 && Math.abs(q[i + 1] - 176) < 14 && Math.abs(q[i + 2] - 80) < 14) n++; return n; })()"
    )
    shot(page, '63_follow_me')
    check(
        'follow: it drives along your road, a little behind you, at your speed',
        b['state'] == 'ride'
        and 8 < b['apart'] < 45
        and abs(b['kmh'] - b['you']) < 9
        and b['road'] < 4
        and b['hops'] == a['hops']
        and re.fullmatch(r'You: \d+\skm/h · ±\d+\sm', b['chip']),
        b,
    )
    check('follow: you are the green dot on the small map', green > 12, green)
    check(
        'follow: the pin and its marker stay out of the picture',
        ev(
            "(() => { const m = document.querySelector('.me'); return !m || getComputedStyle(m).display === 'none'; })()"
        ),
    )
    ev('__trip.speed = 0')
    frames(page, 330, False)
    c = ev(LOOK)
    check(
        'follow: when you stop, it stops next to you',
        c['apart'] < 9 and abs(c['kmh']) < 1 and 'standing still' in c['chip'],
        c,
    )
    frames(page, 200, False)
    lying = ev(CHIP)
    ev('__trip.speed = 9')
    frames(page, 150, False)
    ev('__trip.mute = true')
    frames(page, 900, False)
    c = ev(LOOK)
    check(
        'follow: without GPS on the way it says so and stops, as in a tunnel',
        'still' in lying
        and re.match(r'No GPS for \d+\ss', c['chip'])
        and abs(c['kmh']) < 2
        and c['road'] < 4,
        (lying, c),
    )
    ev('__trip.mute = false; __trip.speed = 9')
    page.keyboard.down('ArrowUp')
    frames(page, 6)
    page.keyboard.up('ArrowUp')
    c = ev(LOOK)
    check(
        'follow: touch the controls and you have the wheel',
        not c['on']
        and page.is_hidden('.dv-me')
        and page.inner_text('.dv-f') == 'Follow me'
        and 'You have the wheel' in page.inner_text('.dv-note'),
        c,
    )
    page.keyboard.press('f')
    frames(page, 40, False)
    c = ev(LOOK)
    on = c['on'] and c['apart'] < 45
    page.click('.dv-left [data-act=exit]')
    page.wait_for_timeout(700)
    o = ev("({ d: __w.drive.D.state, f: __w.loc.isFollowing(), h: location.hash })")
    check(
        'follow: F starts it again; leaving the car keeps the map on you and your position out of the link',
        on and o['d'] == 'off' and o['f'] and o['h'] == h0 and not errs,
        (c, o, h0, errs[:3]),
    )
    ctx.close()

    # on a phone, somewhere else, and with location refused
    pctx = browser.new_context(
        viewport={'width': 390, 'height': 664}, device_scale_factor=2, is_mobile=True, has_touch=True
    )
    pctx.add_init_script(GPS)
    net = new_net()
    net['real'] = True
    ctx, page, errs, net = open_page(browser, ctx=pctx, url=f'{DV}#view={ROAD}', net=net)
    ev = page.evaluate
    begin(page)
    there = [5.15710, 52.07112]
    ev(f'setInterval(() => __push({there[0]}, {there[1]}, {{ acc: 9 }}), 700)')
    page.tap('.dv-f')
    page.wait_for_function(
        "__w.drive.D.state === 'on' && __w.drive.D.me.on && __w.drive.D.guide && __w.drive.D.guide.F.hops > 0",
        timeout=240000,
    )
    frames(page, 5)
    q = ev(
        "(() => { const d = __w.drive, F = d.frame, c = d.car.now; return [(F.ax + c.x * F.s) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (F.ay + c.z * F.s)))) * 180 / Math.PI]; })()"
    )
    s = ev(
        "({ pad: getComputedStyle(document.querySelector('.dv-pad')).display, ped: getComputedStyle(document.querySelector('.dv-pedals')).display, r: ['.dv-me', '.dv-gauge', '.dv-f', '.dv-right'].map((k) => { const b = document.querySelector(k).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }) })"
    )
    shot(page, '64_follow_phone')
    check(
        'follow: when you are somewhere else in the world, the drive moves to where you are',
        km(q, there) < 0.03,
        (q, km(q, there)),
    )
    me, ga, bt, rt = s['r']
    check(
        'follow: on a phone the steering pad and pedals make room, and nothing overlaps',
        s['pad'] == s['ped'] == 'none' and me[2] <= ga[0] and bt[2] < rt[0] and me[3] <= 664 and ga[3] <= 664,
        s,
    )
    ev("window.__deny = true")
    page.tap('.dv-f')
    page.wait_for_timeout(200)
    off = not ev('__w.drive.D.me.on')
    ev("__w.loc.isOn() && __w.loc.toggle(); __w.loc.isOn() && __w.loc.toggle()")
    page.wait_for_timeout(100)
    page.tap('.dv-f')
    page.wait_for_timeout(500)
    t = page.inner_text('.dv-note')
    check(
        'follow: with location refused it says what to do, and the car stays yours',
        off
        and not ev('__w.drive.D.me.on')
        and 'Allow it for this site' in t
        and s['pad'] == 'none'
        and ev("getComputedStyle(document.querySelector('.dv-pad')).display") == 'block'
        and not errs,
        (off, t, errs[:3]),
    )
    ctx.close()
