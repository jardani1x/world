#!/usr/bin/env python3
"""Headless, fully offline test of the World 3D page: console errors, every control, screenshots.

Setup:  pip install playwright pillow && python -m playwright install chromium   (or CHROME=/path/to/chrome)
        sh tools/fetch_vendor.sh          # local MapLibre + three.js (CDN requests are intercepted)
        node tests/make_tiles.mjs         # synthetic vector-tile fixture (OpenFreeMap requests are intercepted)
Run:    python3 tests/run.py [map|fresh|theme|location|news|snap|speedo|photo|life|drive|follow|flights|mobile]   (no argument: all)
Screenshots land in tests/shots/ (git-ignored).
"""

import warnings

warnings.filterwarnings('ignore', category=DeprecationWarning)
import http.server, threading, functools, os, sys, json, time, math, re, io, tempfile
import numpy as np
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from photo_net import wire_photo

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
VENDOR = os.path.join(ROOT, 'vendor')
TILES = os.path.join(ROOT, 'tests', 'fixtures', 'tiles')
CHROME = os.environ.get('CHROME') or (
    '/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None
)
SHOTS = os.path.join(ROOT, 'tests', 'shots')
os.makedirs(SHOTS, exist_ok=True)
SNAPS = os.path.join(ROOT, 'tests', 'fixtures', 'news')
import subprocess

subprocess.run(
    [
        'node',
        os.path.join(ROOT, 'tools', 'build_news.mjs'),
        '--fixtures',
        os.path.join(ROOT, 'tests', 'rss'),
        '--only',
        'SG,US,MY',
        '--out',
        SNAPS,
    ],
    check=True,
    capture_output=True,
)
OFM = 'https://tiles.openfreemap.org'


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


Quiet.extensions_map = {
    **http.server.SimpleHTTPRequestHandler.extensions_map,
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.glb': 'model/gltf-binary',
}
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}'
URL = f'{BASE}/index.html?debug&look=map'  # the drawn map; the photo group opens ?look=photo

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (' — ' + str(detail) if detail != '' else ''), flush=True)


def route_cdn(route):
    m = re.match(r'https://cdn\.jsdelivr\.net/npm/((?:@[^/]+/)?[^/]+)/(.*)$', route.request.url)
    f = os.path.join(VENDOR, m[1], 'package', m[2]) if m else ''
    if os.path.isfile(f):
        ct = (
            'text/css'
            if f.endswith('.css')
            else 'application/wasm'
            if f.endswith('.wasm')
            else 'application/javascript'
        )
        route.fulfill(path=f, headers={'content-type': ct, 'access-control-allow-origin': '*'})
    else:
        route.abort()


TJ = {
    'tilejson': '3.0.0',
    'tiles': [f'{OFM}/fixture/{{z}}/{{x}}/{{y}}.pbf'],
    'minzoom': 0,
    'maxzoom': 14,
    'attribution': '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
}
SRC = {'openmaptiles': {'type': 'vector', 'url': f'{OFM}/planet'}}
# cut-down styles shaped like OpenFreeMap's: "liberty" has its own 3D building layer, "dark" has none
LIGHT = {
    'version': 8,
    'sources': SRC,
    'layers': [
        {'id': 'background', 'type': 'background', 'paint': {'background-color': '#F8F4F0'}},
        {
            'id': 'water',
            'type': 'fill',
            'source': 'openmaptiles',
            'source-layer': 'water',
            'paint': {'fill-color': '#A0C8F0'},
        },
        {
            'id': 'road',
            'type': 'line',
            'source': 'openmaptiles',
            'source-layer': 'transportation',
            'paint': {'line-color': '#FFFFFF', 'line-width': 3},
        },
        {
            'id': 'building',
            'type': 'fill',
            'source': 'openmaptiles',
            'source-layer': 'building',
            'minzoom': 13,
            'maxzoom': 14,
            'paint': {'fill-color': 'hsl(35,8%,85%)'},
        },
        {
            'id': 'building-3d',
            'type': 'fill-extrusion',
            'source': 'openmaptiles',
            'source-layer': 'building',
            'minzoom': 14,
            'filter': ['!', ['has', 'hide_3d']],
            'paint': {
                'fill-extrusion-base': ['get', 'render_min_height'],
                'fill-extrusion-color': 'hsl(35,8%,85%)',
                'fill-extrusion-height': ['get', 'render_height'],
                'fill-extrusion-opacity': 0.8,
            },
        },
        {
            'id': 'road_label',
            'type': 'symbol',
            'source': 'openmaptiles',
            'source-layer': 'transportation',
            'layout': {},
        },
    ],
}
DARK = {
    'version': 8,
    'sources': SRC,
    'layers': [
        {'id': 'background', 'type': 'background', 'paint': {'background-color': 'rgb(12,12,12)'}},
        {
            'id': 'water',
            'type': 'fill',
            'source': 'openmaptiles',
            'source-layer': 'water',
            'paint': {'fill-color': 'rgb(27,27,29)'},
        },
        {
            'id': 'road',
            'type': 'line',
            'source': 'openmaptiles',
            'source-layer': 'transportation',
            'paint': {'line-color': '#3A3A3C', 'line-width': 3},
        },
        {
            'id': 'building',
            'type': 'fill',
            'source': 'openmaptiles',
            'source-layer': 'building',
            'minzoom': 12,
            'paint': {'fill-color': 'rgb(10,10,10)'},
        },
        {
            'id': 'water_name',
            'type': 'symbol',
            'source': 'openmaptiles',
            'source-layer': 'water',
            'layout': {},
        },
    ],
}
GEO_HIT = [
    {
        'lat': '25.9970',
        'lon': '-97.1567',
        'name': 'Starbase',
        'display_name': 'Starbase, Cameron County, Texas, United States',
        'boundingbox': ['25.9900', '26.0040', '-97.1650', '-97.1480'],
    }
]


def new_net():
    return {
        'geo': [],
        'rev': [],
        'gdelt': [],
        'gdelt_mode': 'ok',
        'snap_mode': 'missing',
        'snaps': [],
        'blocked': [],
        'tiles': 0,
        'styles': [],
        'style_fail': False,
        'geo_fail': False,
        'glb_fail': False,
    }


from urllib.parse import urlparse, parse_qs
from datetime import datetime, timezone, timedelta


def reverse_for(lat, lon):
    if (
        1.445 < lat < 1.46 and 103.76 < lon < 103.785
    ):  # the shape that tripped the first version: a statistical region, no city
        return {
            'place_id': 4,
            'address': {
                'road': 'Woodlands Avenue 3',
                'suburb': 'Woodlands',
                'state': 'North Region',
                'postcode': '730000',
                'country': 'Singapore',
                'country_code': 'sg',
            },
        }
    if 1.23 < lat < 1.34 and 103.80 < lon < 103.92:
        return {
            'place_id': 1,
            'address': {
                'road': 'Bayfront Avenue',
                'suburb': 'Marina Bay',
                'city': 'Singapore',
                'postcode': '018956',
                'country': 'Singapore',
                'country_code': 'sg',
            },
        }
    if 25.9 < lat < 26.1 and -97.3 < lon < -97.0:
        return {
            'place_id': 2,
            'address': {
                'town': 'Starbase',
                'county': 'Cameron County',
                'state': 'Texas',
                'country': 'United States',
                'country_code': 'us',
            },
        }
    if -60 < lat < 60 and (-150 < lon < -110 or 160 < lon <= 180):
        return {'error': 'Unable to geocode'}
    return {'place_id': 3, 'address': {'city': 'Testville', 'country': 'Testland', 'country_code': 'tl'}}


def seen(minutes_ago):
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).strftime('%Y%m%dT%H%M%SZ')


def arts(tag, n, start=3, step=37, extra=()):
    out = [
        {
            'url': f'https://news.example/{tag.lower().replace(" ", "-")}/{i}',
            'url_mobile': '',
            'title': f'{tag} story {i}',
            'seendate': seen(start + i * step),
            'socialimage': f'https://news.example/img/{i}.jpg',
            'domain': 'news.example',
            'language': 'English',
            'sourcecountry': 'Singapore',
        }
        for i in range(n)
    ]
    return list(extra) + out


XSS = '<img src=x onerror="window.__xss=1">Marina Bay &amp; the park connector'


def gdelt_answer(q):
    if '"Marina Bay"' in q:  # two stories, one syndicated twice, one hostile title
        return {
            'articles': arts(
                'Marina Bay',
                1,
                extra=[
                    {
                        'url': 'https://news.example/bay/xss',
                        'title': XSS,
                        'seendate': seen(1),
                        'domain': 'news.example',
                        'sourcecountry': 'Singapore',
                        'language': 'English',
                        'socialimage': 'javascript:alert(1)',
                    },
                    {
                        'url': 'https://other.example/bay/syndicated',
                        'title': 'Marina Bay story 0',
                        'seendate': seen(2),
                        'domain': 'other.example',
                        'sourcecountry': 'Singapore',
                        'language': 'English',
                        'socialimage': '',
                    },
                    {
                        'url': 'javascript:alert(1)',
                        'title': 'bad link',
                        'seendate': seen(2),
                        'domain': 'x',
                        'sourcecountry': '',
                        'language': 'English',
                        'socialimage': '',
                    },
                ],
            )
        }
    if '"Singapore"' in q:
        return {'articles': arts('Singapore', 8)}
    if '"Starbase"' in q:
        return {'articles': arts('Starbase', 6)}
    if '"Testville"' in q:
        return {}
    return {'articles': arts('World', 3)}


def wire(page, net):
    def route_ofm(route):
        u = route.request.url
        for name, st in (('liberty', LIGHT), ('dark', DARK)):
            if u.startswith(f'{OFM}/styles/{name}'):
                net['styles'].append(name)
                return (
                    route.abort()
                    if net['style_fail']
                    else route.fulfill(
                        body=json.dumps(st),
                        headers={'content-type': 'application/json', 'access-control-allow-origin': '*'},
                    )
                )
        if u.startswith(f'{OFM}/planet'):
            return route.fulfill(
                body=json.dumps(TJ),
                headers={'content-type': 'application/json', 'access-control-allow-origin': '*'},
            )
        m = re.match(rf'{re.escape(OFM)}/fixture/(\d+)/(\d+)/(\d+)\.pbf', u)
        if m:
            net['tiles'] += 1
            f = os.path.join(TILES, m[1], m[2], m[3] + '.pbf')
            if net.get('real') and m[1] == '14':
                f = os.path.join(ROOT, 'tests', 'real-tiles', m[1], m[2], m[3] + '.pbf')
            return route.fulfill(
                body=open(f, 'rb').read() if os.path.isfile(f) else b'',
                headers={'content-type': 'application/x-protobuf', 'access-control-allow-origin': '*'},
            )
        net['blocked'].append(u)
        route.abort()

    def route_geo(route):
        u = route.request.url
        if '/reverse' in u:
            qs = parse_qs(urlparse(u).query)
            lat, lon = float(qs['lat'][0]), float(qs['lon'][0])
            net['rev'].append((time.time(), u, lat, lon))
            return route.fulfill(
                body=json.dumps(reverse_for(lat, lon)),
                headers={'content-type': 'application/json', 'access-control-allow-origin': '*'},
            )
        net['geo'].append((time.time(), route.request.url))
        if net['geo_fail']:
            return route.fulfill(status=503, body='busy', headers={'access-control-allow-origin': '*'})
        route.fulfill(
            body=json.dumps(GEO_HIT),
            headers={'content-type': 'application/json', 'access-control-allow-origin': '*'},
        )

    def route_glb(route):
        if net['glb_fail']:
            return route.fulfill(status=404, body='gone')
        route.continue_()

    page.route('https://cdn.jsdelivr.net/npm/**', route_cdn)
    wire_photo(page, net)
    page.route(f'{OFM}/**', route_ofm)
    page.route('https://nominatim.openstreetmap.org/**', route_geo)
    page.route('**/assets/starship-block3.glb', route_glb)

    def route_gdelt(route):
        q = parse_qs(urlparse(route.request.url).query)
        query = q.get('query', [''])[0]
        net['gdelt'].append((time.time(), query, q))
        h = {'access-control-allow-origin': '*'}
        mode = net['gdelt_mode']
        if mode == '429-once':
            net['gdelt_mode'] = 'ok'
            return route.fulfill(
                status=429,
                body='Please limit requests to one every 5 seconds or contact kalev.leetaru5@gmail.com for larger queries.',
                headers={**h, 'content-type': 'text/plain'},
            )
        if mode == 'fail':
            return route.fulfill(status=500, body='oops', headers={**h, 'content-type': 'text/plain'})
        if mode == 'cors':
            return route.abort('failed')  # what a browser sees for GDELT's 429 without a CORS header
        route.fulfill(body=json.dumps(gdelt_answer(query)), headers={**h, 'content-type': 'application/json'})

    page.route('https://api.gdeltproject.org/**', route_gdelt)

    def route_snap(route):
        name = route.request.url.split('/news/')[-1].split('?')[0]
        net['snaps'].append(name)
        f = os.path.join(SNAPS, name)
        if net['snap_mode'] == 'ok' and re.fullmatch(r'([a-z]{2}|index)\.json', name) and os.path.isfile(f):
            return route.fulfill(path=f, headers={'content-type': 'application/json'})
        if (
            net['snap_mode'] == 'missing' and name == 'index.json'
        ):  # deployed, but no headlines for these countries
            return route.fulfill(body='{"v":1,"countries":{}}', headers={'content-type': 'application/json'})
        route.fulfill(status=404, body='not found')  # 'absent': the Action has not published anything yet

    page.route(f'{BASE}/news/**', route_snap)
    PNG = bytes.fromhex(
        '89504e470d0a1a0a0000000d4948445200000001000000010806000000'
        + '1f15c4890000000d49444154789c6360f8cf000000030101005a4d6b7d0000000049454e44ae426082'
    )
    page.route(
        'https://news.example/**',
        lambda route: (
            route.fulfill(body=PNG, headers={'content-type': 'image/png'})
            if '/img/' in route.request.url
            else route.abort()
        ),
    )


def open_page(
    browser,
    w=1280,
    h=800,
    mobile=False,
    scheme='light',
    url=URL,
    ctx=None,
    net=None,
    storage=None,
    **ctx_opts,
):
    ctx = ctx or browser.new_context(
        viewport={'width': w, 'height': h},
        device_scale_factor=2 if mobile else 1,
        is_mobile=mobile,
        has_touch=mobile,
        color_scheme=scheme,
        **ctx_opts,
    )
    page = ctx.new_page()
    errs = []
    net = net or new_net()
    # the browser itself logs the 503 / 429 / 500 answers the tests provoke on purpose; any other error counts
    page.on(
        'console',
        lambda m: (
            errs.append(f'{m.type}: {m.text}')
            if m.type == 'error' and not re.search(r'status of (503|429|500) ', m.text)
            else None
        ),
    )
    page.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
    wire(page, net)
    if storage is not None:
        page.add_init_script(
            f"try {{ localStorage.setItem('world-3d', {json.dumps(json.dumps(storage))}); }} catch (e) {{}}"
        )
    page.goto(url)
    page.wait_for_selector('body.ready', timeout=30000)
    page.wait_for_function('window.__w && __w.styleReady()', timeout=60000)
    return ctx, page, errs, net


IDLE = "() => new Promise((r) => { const m = __w.map; const done = () => r(true); if (m.loaded() && !m.isMoving()) done(); else m.once('idle', done); setTimeout(() => r(false), 30000); })"


def idle(page):
    return page.evaluate(IDLE)


def shot(page, name=None):
    b = page.screenshot(path=f'{SHOTS}/{name}.png' if name else None)
    return Image.open(io.BytesIO(b)).convert('RGB')


def diff_frac(a, b, thr=24):
    d = ImageChops.difference(a, b).convert('L').point(lambda v: 255 if v > thr else 0)
    return ImageStat.Stat(d).mean[0] / 255


def mean_lum(im, box=None):
    im = im.crop(box) if box else im
    return sum(ImageStat.Stat(im.convert('L')).mean)


def crop_around(im, x, y, r):
    return im.crop(
        (max(0, int(x - r)), max(0, int(y - r)), min(im.width, int(x + r)), min(im.height, int(y + r)))
    )


def changed(a, b, box=None, thr=30):
    """(number of changed pixels, their bbox in page coordinates) between two screenshots, optionally inside box"""
    if box:
        box = tuple(
            int(v) for v in (max(0, box[0]), max(0, box[1]), min(a.width, box[2]), min(a.height, box[3]))
        )
        a, b = a.crop(box), b.crop(box)
    d = ImageChops.difference(a, b).convert('L').point(lambda v: 255 if v > thr else 0)
    n = d.histogram()[255]
    bb = d.getbbox()
    if bb and box:
        bb = (bb[0] + box[0], bb[1] + box[1], bb[2] + box[0], bb[3] + box[1])
    return n, bb


def km(a, b):  # [lon, lat] haversine, independent of the app's maths
    R = 6371.0088
    p1, p2 = math.radians(a[1]), math.radians(b[1])
    dp = p2 - p1
    dl = math.radians(b[0] - a[0])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def offset(lat, lon, metres, bearing):  # destination point on a sphere
    R = 6371008.8
    d = metres / R
    b = math.radians(bearing)
    p1 = math.radians(lat)
    l1 = math.radians(lon)
    p2 = math.asin(math.sin(p1) * math.cos(d) + math.cos(p1) * math.sin(d) * math.cos(b))
    l2 = l1 + math.atan2(math.sin(b) * math.sin(d) * math.cos(p1), math.cos(d) - math.sin(p1) * math.sin(p2))
    return math.degrees(p2), math.degrees(l2)


only = sys.argv[1:]
want = lambda k: not only or k in only
HOME = (1.2834, 103.8607)  # lat, lon — the open square in the fixture's tower block

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROME,
        args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    )
    ev = None

    # ------------------------------------------------------------------ map
    if want('map'):
        ctx, page, errs, net = open_page(browser, 1440, 900)
        ev = page.evaluate
        ok = idle(page)
        st = ev("""(() => { const m = __w.map, s = m.getStyle(); return { ids: s.layers.map((l) => l.id), proj: s.projection, sky: m.getSky(), light: m.getLight(),
          view: { c: m.getCenter().toArray(), z: m.getZoom(), p: m.getPitch() }, fit: __w.fitZoom(), hash: location.hash, theme: document.documentElement.dataset.theme,
          url: __w.styleUrl(), globe: !!m.transform.isGlobeRendering }; })()""")
        ids = st['ids']
        check(
            'map: loads offline, style + tiles ready, no console errors',
            ok and not errs and net['tiles'] > 0 and not net['blocked'],
            {'errors': errs[:4], 'tiles': net['tiles'], 'blocked': net['blocked'][:3]},
        )
        check(
            'map: first visit opens on the whole globe (globe projection, fitted zoom, near Singapore\'s longitude)',
            st['proj'] == {'type': 'globe'}
            and st['globe']
            and abs(st['view']['z'] - st['fit']) < 0.01
            and abs(st['view']['c'][0] - 103.8) < 0.01
            and st['view']['p'] == 0,
            st['view'],
        )
        check(
            'map: light theme by default (system light) uses OpenFreeMap liberty',
            st['theme'] == 'light' and st['url'].endswith('/styles/liberty') and net['styles'] == ['liberty'],
            (st['theme'], st['url']),
        )
        check(
            'map: style\'s own 3D layer replaced by w-3d, under the labels, over the 2D map',
            'building-3d' not in ids
            and 'w-3d' in ids
            and ids.index('w-3d') < ids.index('road_label')
            and ids.index('w-3d') > ids.index('building'),
            ids,
        )
        check(
            'map: accuracy circle layers sit under the 3D buildings',
            ids.index('me-acc-fill') < ids.index('w-3d') and ids.index('me-acc-line') < ids.index('w-3d'),
            ids,
        )
        check(
            'map: atmosphere on the globe fades out when close in',
            isinstance(st['sky'].get('atmosphere-blend'), list) and st['sky'].get('sky-color'),
            st['sky'],
        )
        check('map: view written to the address bar', st['hash'].startswith('#view='), st['hash'])
        g0 = shot(page, '01_globe_light')
        # the globe is drawn in the middle (not blank): centre differs from the corner space background
        cx, cy = 720, 56 + (900 - 56) // 2
        check(
            'map: globe rendered (centre differs from the space background)',
            abs(mean_lum(g0, (cx - 40, cy - 40, cx + 40, cy + 40)) - mean_lum(g0, (5, 70, 85, 150))) > 4,
            (
                round(mean_lum(g0, (cx - 40, cy - 40, cx + 40, cy + 40)), 1),
                round(mean_lum(g0, (5, 70, 85, 150)), 1),
            ),
        )

        # 3D buildings at the fixture's tower block
        ev("__w.map.jumpTo({ center: [103.8607, 1.2834], zoom: 16, pitch: 60, bearing: -20 })")
        idle(page)
        page.wait_for_timeout(300)
        b1 = shot(page, '02_buildings_light')
        globe_close = ev("!!__w.map.transform.isGlobeRendering")
        # MapLibre 5.24.1 does not return 3D features from queryRenderedFeatures under the globe projection, so query on the flat map
        ev("__w.map.setProjection({ type: 'mercator' })")
        idle(page)
        page.wait_for_timeout(200)
        q = ev(
            "(() => { const f = __w.map.queryRenderedFeatures({ layers: ['w-3d'] }); return { n: f.length, hidden: f.filter((x) => x.properties.hide_3d).length, tall: Math.max(0, ...f.map((x) => x.properties.render_height || 0)) }; })()"
        )
        ev("__w.map.setProjection({ type: 'globe' })")
        idle(page)
        page.wait_for_timeout(200)
        check(
            'map: OSM buildings extruded in view at z16; hide_3d parts skipped; the globe renders flat this close in',
            q['n'] > 50 and q['hidden'] == 0 and q['tall'] > 100 and not globe_close,
            {**q, 'globe rendering': globe_close},
        )
        ev("__w.map.setLayoutProperty('w-3d', 'visibility', 'none')")
        idle(page)
        page.wait_for_timeout(200)
        b0 = shot(page)
        ev("__w.map.setLayoutProperty('w-3d', 'visibility', 'visible')")
        idle(page)
        check(
            'map: 3D buildings visibly change the picture',
            diff_frac(b0, b1) > 0.05,
            f'{diff_frac(b0, b1):.1%}',
        )
        check('map: zoom hint hidden at building zoom', 'off' in page.get_attribute('#zoomHint', 'class'))
        ev("__w.map.jumpTo({ zoom: 11 })")
        page.wait_for_timeout(400)
        check(
            'map: zoom hint shown between z9 and z13', 'off' not in page.get_attribute('#zoomHint', 'class')
        )
        ev("__w.map.jumpTo({ zoom: 3 })")
        page.wait_for_timeout(400)
        check('map: no zoom hint on the globe overview', 'off' in page.get_attribute('#zoomHint', 'class'))

        # globe / flat switch, remembered
        page.click('#btnProj')
        idle(page)
        pr = ev(
            "({ p: __w.map.getProjection(), pressed: document.getElementById('btnProj').getAttribute('aria-pressed'), label: document.getElementById('btnProj').textContent.trim(), saved: JSON.parse(localStorage.getItem('world-3d')).projection, globe: !!__w.map.transform.isGlobeRendering })"
        )
        check(
            'map: Globe button switches to the flat map and is remembered',
            pr['p'] == {'type': 'mercator'}
            and pr['pressed'] == 'false'
            and pr['label'] == 'Globe'
            and pr['saved'] == 'mercator'
            and not pr['globe'],
            pr,
        )
        shot(page, '03_flat_light')
        page.keyboard.press('g')
        idle(page)
        check(
            'map: G key switches back to the globe',
            ev("__w.map.getProjection().type") == 'globe'
            and ev("document.getElementById('btnProj').getAttribute('aria-pressed')") == 'true',
        )

        # places + search
        page.click('#btnPlaces')
        page.wait_for_selector('#places:not([hidden])')
        n_places = ev("document.querySelectorAll('#placeList button').length")
        page.click('#placeList button[data-id="starbase"]')
        idle(page)
        v = ev("({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), p: __w.map.getPitch() })")
        check(
            'places: list has every place; picking Starbase flies there in 3D',
            n_places == len(ev('__w.PLACES'))
            and km(v['c'], [-97.1567, 25.9970]) < 0.05
            and abs(v['z'] - 15.6) < 0.05
            and v['p'] > 50,
            {**v, 'n': n_places},
        )
        shot(page, '04_starbase_light')
        page.click('#placesClose')
        page.fill('#search', 'eiff')
        page.wait_for_timeout(150)
        r1 = ev("[...document.querySelectorAll('#results button')].map((b) => b.dataset.id)")
        check(
            'search: typing filters the built-in places (no network yet)',
            r1[:1] == ['paris'] and not net['geo'],
            r1,
        )
        page.fill('#search', 'spacex')
        page.wait_for_timeout(150)
        r2 = ev("[...document.querySelectorAll('#results button')].map((b) => b.dataset.id)")
        check(
            'search: aliases match ("spacex" → Starbase and LC-39A, then the OSM row)',
            set(r2[:2]) == {'starbase', 'lc39a'} and r2[-1] == 'osm',
            r2,
        )
        page.fill('#search', 'starbase texas')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('ArrowDown')
        sel = ev("document.querySelector('#results [aria-selected=true]')?.dataset.id")
        page.keyboard.press('Enter')
        page.wait_for_function(
            "document.querySelectorAll('#results button[data-id^=osm-]').length > 0", timeout=10000
        )
        url0 = net['geo'][-1][1] if net['geo'] else ''
        check(
            'search: Enter on "Search OpenStreetMap" asks Nominatim worldwide (no country limit)',
            sel == 'osm'
            and 'q=starbase%20texas' in url0
            and 'countrycodes' not in url0
            and 'viewbox' not in url0,
            url0,
        )
        page.keyboard.press('Enter')
        idle(page)
        v = ev("({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom() })")
        check(
            'search: picking a Nominatim result frames its bounding box',
            km(v['c'], [-97.1565, 25.9970]) < 0.3 and 14 < v['z'] < 17.6,
            v,
        )
        t0 = len(net['geo'])
        page.fill('#search', 'starbase texas')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter')
        page.wait_for_timeout(600)
        check(
            'search: repeated query answered from cache (no second request)',
            len(net['geo']) == t0,
            len(net['geo']),
        )
        page.keyboard.press('Escape')
        page.fill('#search', 'mars base')
        net['geo_fail'] = True
        page.click('#res-osm')
        page.wait_for_function(
            "document.getElementById('results').textContent.includes('unavailable')", timeout=10000
        )
        check(
            'search: Nominatim failure is reported, built-in places still work',
            'unavailable' in ev("document.getElementById('results').textContent"),
        )
        net['geo_fail'] = False
        page.keyboard.press('Escape')

        # view link round trip
        page.goto(f'{BASE}/index.html?debug&look=map#view=15.50/48.85840/2.29450/30.0/55')
        page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
        idle(page)
        v = ev(
            "({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), b: __w.map.getBearing(), p: __w.map.getPitch() })"
        )
        check(
            'view link: #view=zoom/lat/lon/bearing/pitch opens that view',
            km(v['c'], [2.2945, 48.8584]) < 0.01
            and abs(v['z'] - 15.5) < 0.01
            and abs(v['b'] - 30) < 0.1
            and abs(v['p'] - 55) < 0.5,
            v,
        )
        page.goto(URL)
        page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
        idle(page)
        v = ev("({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom() })")
        check(
            'view link: the last view is remembered on the next visit',
            km(v['c'], [2.2945, 48.8584]) < 0.05 and abs(v['z'] - 15.5) < 0.05,
            v,
        )
        page.goto(f'{BASE}/index.html?debug&look=map#view=99/999/999/0/0')
        page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
        check(
            'view link: a broken link is ignored',
            km(ev("__w.map.getCenter().toArray()"), [2.2945, 48.8584]) < 0.05,
        )
        check('map: no console errors across the run', not errs, errs[:5])
        ctx.close()

        # style can't load
        ctx, page, errs, net = None, None, None, new_net()
        net['style_fail'] = True
        ctx = browser.new_context(viewport={'width': 1024, 'height': 700})
        page = ctx.new_page()
        wire(page, net)
        page.goto(URL)
        page.wait_for_function("!document.getElementById('status').hidden", timeout=20000)
        check(
            'map: a style that cannot load is reported in plain words',
            'Could not load the map style' in page.text_content('#status'),
            page.text_content('#status'),
        )
        ctx.close()

    # ------------------------------------------------------------------ fresh: updates show at once
    if want('fresh'):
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
            url=f'{BASE}/index.html?debug&look=photo&life=off#view=16.30/52.06938/5.12402/-28.0/62',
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

    # ------------------------------------------------------------------ theme
    if want('theme'):
        ctx, page, errs, net = open_page(browser, 1440, 900, scheme='dark')
        ev = page.evaluate
        idle(page)
        st = ev(
            "({ theme: document.documentElement.dataset.theme, url: __w.styleUrl(), pref: __w.theme.pref, checked: document.querySelector('#themeSwitch [aria-checked=true]').dataset.themePref, bg: getComputedStyle(document.getElementById('topbar')).backgroundColor, sky: __w.map.getSky()['sky-color'] })"
        )
        check(
            'theme: Auto follows a dark system setting (dark page, OpenFreeMap dark style)',
            st['theme'] == 'dark'
            and st['url'].endswith('/styles/dark')
            and st['pref'] == 'auto'
            and st['checked'] == 'auto'
            and net['styles'] == ['dark'],
            st,
        )
        ids = ev("__w.map.getStyle().layers.map((l) => l.id)")
        check(
            'theme: dark style (no 3D layer of its own) gets w-3d under its first label layer',
            'w-3d' in ids
            and ids.index('w-3d') == ids.index('water_name') - 1
            and ids.index('w-3d') > ids.index('building'),
            ids,
        )
        gd = shot(page, '05_globe_dark')
        page.fill('#search', 'to')
        page.wait_for_timeout(200)
        shot(page, '05b_search_dark')
        page.keyboard.press('Escape')
        ev("__w.map.jumpTo({ center: [103.8607, 1.2834], zoom: 16, pitch: 60, bearing: -20 })")
        idle(page)
        page.wait_for_timeout(300)
        bd = shot(page, '06_buildings_dark')
        cam0 = ev(
            "({ c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), b: __w.map.getBearing(), p: __w.map.getPitch() })"
        )
        col_dark = ev("JSON.stringify(__w.map.getPaintProperty('w-3d', 'fill-extrusion-color'))")
        # switch to Light with the segmented control
        page.click('#themeSwitch [data-theme-pref=light]')
        page.wait_for_function(
            "__w.styleReady() && __w.styleUrl().endsWith('/styles/liberty')", timeout=30000
        )
        idle(page)
        page.wait_for_timeout(300)
        bl = shot(page, '07_buildings_light_after_switch')
        st = ev(
            "({ theme: document.documentElement.dataset.theme, cam: { c: __w.map.getCenter().toArray(), z: __w.map.getZoom(), b: __w.map.getBearing(), p: __w.map.getPitch() }, col: JSON.stringify(__w.map.getPaintProperty('w-3d', 'fill-extrusion-color')), saved: JSON.parse(localStorage.getItem('world-3d')).theme, proj: __w.map.getProjection().type, tc: document.querySelector('meta[name=theme-color]').content })"
        )
        check(
            'theme: Light swaps the map style and page colours, keeps the camera and the globe projection',
            st['theme'] == 'light'
            and st['saved'] == 'light'
            and km(st['cam']['c'], cam0['c']) < 0.001
            and abs(st['cam']['z'] - cam0['z']) < 0.001
            and abs(st['cam']['p'] - cam0['p']) < 0.1
            and st['proj'] == 'globe'
            and st['col'] != col_dark
            and st['tc'] == '#F5F5F7',
            st,
        )
        check(
            'theme: the light map is much brighter than the dark one at the same view',
            mean_lum(bl) > mean_lum(bd) + 60,
            (round(mean_lum(bd)), round(mean_lum(bl))),
        )
        # keyboard on the radio group
        page.focus('#themeSwitch [data-theme-pref=light]')
        page.keyboard.press('ArrowRight')
        page.wait_for_function("__w.styleReady() && __w.styleUrl().endsWith('/styles/dark')", timeout=30000)
        check(
            'theme: arrow keys move through Auto / Light / Dark',
            ev("__w.theme.pref") == 'dark' and ev("document.activeElement.dataset.themePref") == 'dark',
        )
        # explicit choice survives reload and beats the system setting
        page.emulate_media(color_scheme='light')
        page.wait_for_timeout(300)
        check(
            'theme: an explicit Dark ignores the system switching to light',
            ev("document.documentElement.dataset.theme") == 'dark',
        )
        page.reload()
        page.wait_for_function('window.__w && __w.styleReady()', timeout=30000)
        check(
            'theme: the choice is remembered (no flash: <html> is dark before the app runs)',
            ev("document.documentElement.dataset.theme") == 'dark'
            and ev("__w.styleUrl()").endswith('/styles/dark'),
        )
        page.click('#themeSwitch [data-theme-pref=auto]')
        page.wait_for_function(
            "__w.styleReady() && __w.styleUrl().endsWith('/styles/liberty')", timeout=30000
        )
        check(
            'theme: back to Auto follows the (now light) system',
            ev("document.documentElement.dataset.theme") == 'light',
        )
        page.emulate_media(color_scheme='dark')
        page.wait_for_function("__w.styleReady() && __w.styleUrl().endsWith('/styles/dark')", timeout=30000)
        check(
            'theme: in Auto, a live system change to dark switches the map',
            ev("document.documentElement.dataset.theme") == 'dark',
        )
        check('theme: no console errors', not errs, errs[:5])
        ctx.close()

    # ------------------------------------------------------------------ location + Starship
    if want('location'):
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
            s['state'] == 'follow'
            and km(s['c'], [HOME[1], HOME[0]]) < 0.01
            and s['z'] >= 16.5
            and s['p'] >= 45,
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
        mpp = ev(
            "2 * Math.PI * 6371008.8 * Math.cos(1.2834 * Math.PI / 180) / (512 * 2 ** __w.map.getZoom())"
        )
        check(
            'location: Starship drawn at true size unless under 100 px (then enlarged)',
            abs(L - max(124, 100 * mpp)) < 0.01,
            (round(L, 2), round(100 * mpp, 2)),
        )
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
            n > 400
            and bb
            and bb[3] < dot[1]
            and abs((bb[0] + bb[2]) / 2 - dot[0]) < 40
            and bb[2] - bb[0] > 80,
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

    # ------------------------------------------------------------------ news
    if want('news'):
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
            and u['dc']
            == ['local:Mount Vernon Square', 'region:District of Columbia', 'country:United States']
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
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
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
        check(
            'news: GDELT requests are spaced at least 5 s apart (its rate limit)', gap >= 5.3, round(gap, 2)
        )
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
            after
            and all('Starbase' not in q for q in after)
            and after[0] == '"Testville" sourcelang:english',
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
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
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
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
        check('news: Try again recovers', ev("__w.news.N.sections[0].articles.length") == 6)
        # live: an old result is re-checked by the timer, bypassing the cache
        ng = len(net['gdelt'])
        ev("__w.news.N.loadedAt = Date.now() - 11 * 60e3; __w.news.tick()")
        page.wait_for_function(f"__w.news.N.loadedAt > Date.now() - 60e3", timeout=30000)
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
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=60000
        )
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
        page.wait_for_function(f"__w.news.N.loadedAt > Date.now() - 30e3", timeout=30000)
        check('news: near you, moving 1.5 km re-checks the news for the new spot', len(net['rev']) > nr)
        page.click('#btnNews')
        page.wait_for_timeout(200)
        page.click('#btnNews')
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
        check(
            'news: with location on, the News button goes straight to news near you',
            ev("__w.news.N.mode") == 'near',
        )
        check('news: no console errors (near me, dark)', not errs, errs[:5])
        ctx.close()

    # ------------------------------------------------------------------ news snapshots (headlines published with the site)
    if want('snap'):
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
            and ev("document.getElementById('newsHint').textContent")
            == 'Tap anywhere on the map for local news',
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
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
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
            st['sections']
            == [['named', 'In the headlines: Woodlands', 2], ['top', 'Top stories · Singapore', 4]]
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
        page.wait_for_function(
            "__w.news.N.sections[0] && __w.news.N.sections[0].kind === 'live'", timeout=30000
        )
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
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
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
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

    # ------------------------------------------------------------------ speedometer
    if want('speedo'):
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

    # ------------------------------------------------------------------ photo: satellite globe, terrain, Blender-made streets
    if want('photo'):
        for line in subprocess.run(
            ['node', os.path.join(ROOT, 'tests', 'citygen_check.mjs')], capture_output=True, text=True
        ).stdout.splitlines():
            check(*json.loads(line))
        with tempfile.TemporaryDirectory() as raw:  # the stand-in satellite pictures, as plain bytes for Node
            for x, y in ((8425, 5406), (8426, 5406)):
                open(os.path.join(raw, f'{x}_{y}.raw'), 'wb').write(
                    Image.open(os.path.join(ROOT, 'tests', 'real-tiles', '14', str(x), f'{y}.jpg'))
                    .convert('RGB')
                    .tobytes()
                )
            r = subprocess.run(
                ['node', os.path.join(ROOT, 'tests', 'ground_check.mjs'), raw], capture_output=True, text=True
            )
            lines = r.stdout.splitlines()
            check('ground: all checks ran', len(lines) == 8, (len(lines), r.stderr[-300:]))
            [check(*json.loads(l)) for l in lines]
        PH = f'{BASE}/index.html?debug&life=off'
        STREET = '16.30/52.06938/5.12402/-28.0/62'
        streets = "__w.photo.city.C.state==='ready' && !__w.photo.city.busy && __w.photo.city.C.grow===1 && __w.photo.city.C.frames>2"
        box = lambda im, b: [
            sum(px[i] for px in im.crop(b).getdata()) / ((b[2] - b[0]) * (b[3] - b[1])) for i in range(3)
        ]
        net = new_net()
        net['real'] = True
        ctx, page, errs, net = open_page(browser, 1280, 800, url=PH, net=net)
        ev = page.evaluate
        page.wait_for_function(
            "__w.photo.globe.E.state==='ready' && __w.photo.globe.E.frames>2", timeout=90000
        )
        idle(page)
        st = ev(
            "(() => { const s = __w.map.getStyle(); return { look: __w.look(), globe: !!__w.map.getLayer('photo-globe'), ids: s.layers.map((l) => l.id), src: Object.keys(s.sources), pressed: document.getElementById('btnLook').getAttribute('aria-pressed'), city: __w.photo.city.C.state }; })()"
        )
        check(
            'photo: a first visit opens in the photo view: satellite globe under white labels, 3D terrain, streets not loaded yet',
            st['look'] == 'photo'
            and st['pressed'] == 'true'
            and st['globe']
            and 'road_label' in st['ids']
            and {'marble', 'satellite', 'terrain'} <= set(st['src'])
            and st['city'] == 'idle'
            and net['photo']['marble'] > 0,
            st,
        )
        g = shot(page, '20_photo_globe_day')
        c = g.crop((440, 230, 840, 620))
        px = list(c.resize((80, 78)).getdata())
        blue = sum(b > r + 18 for r, _, b in px)
        bright = sum(min(q) > 150 for q in px)
        land = sum(r > b + 12 for r, _, b in px)
        check(
            'photo: the globe shows sea, land and clouds, in black space',
            blue > 900 and bright > 300 and land > 400 and mean_lum(g, (5, 90, 120, 700)) < 12,
            (blue, bright, land, mean_lum(g, (5, 90, 120, 700))),
        )
        page.keyboard.press('p')
        page.wait_for_function('__w.styleReady()', timeout=30000)
        idle(page)
        m = ev(
            "({ look: __w.look(), g: !!__w.map.getLayer('photo-globe'), w: !!__w.map.getLayer('w-3d'), t: !!__w.map.terrain, saved: JSON.parse(localStorage.getItem('world3d') || localStorage.getItem(Object.keys(localStorage)[0])).look })"
        )
        check(
            'photo: P (or the Photo button) switches to the drawn map and is remembered',
            m['look'] == 'map' and not m['g'] and m['w'] and not m['t'] and m['saved'] == 'map',
            m,
        )
        page.click('#btnLook')
        page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('photo-globe')", timeout=30000)
        ev("__w.map.jumpTo({ center: [5.12402, 52.06938], zoom: 16.3, pitch: 62, bearing: -28 })")
        page.wait_for_function(
            "document.getElementById('zoomHint').textContent.startsWith('Building the streets') && !document.getElementById('zoomHint').classList.contains('off')",
            timeout=30000,
        )
        check('photo: arriving in a city says "Building the streets…" while textures load', True)
        page.wait_for_function(streets, timeout=200000)
        idle(page)
        s1 = ev(
            "(() => { const C = __w.photo.city.C, m = __w.map; return { b: C.buildings, tri: C.info.triangles, calls: C.info.calls, ex: m.terrain.exaggeration, layer: !!m.getLayer('photo-city'), hint: document.getElementById('zoomHint').className, tiles: C.tiles.size, stand: m.getLayoutProperty('w-3d', 'visibility') }; })()"
        )
        check(
            'photo: a real town (Utrecht) rises from map data: over 2,000 textured buildings, terrain eased flat, hint gone',
            s1['b'] > 2000
            and s1['tri'] > 150000
            and s1['calls'] < 160
            and s1['ex'] == 0
            and s1['layer']
            and s1['hint'] == 'off'
            and s1['stand'] == 'none',
            s1,
        )
        d = shot(page, '21_photo_streets_day')
        ev("document.querySelector('[data-theme-pref=dark]').click()")
        page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('photo-city')", timeout=30000)
        f0 = ev('__w.photo.city.C.frames')
        page.wait_for_function(f'__w.photo.city.C.frames > {f0} + 2', timeout=60000)
        idle(page)
        n = shot(page, '22_photo_streets_night')
        lit = sum(r > 150 and r > b + 25 for r, _, b in n.crop((0, 60, 1240, 760)).getdata())
        L = (mean_lum(d, (100, 120, 1100, 740)), mean_lum(n, (100, 120, 1100, 740)))
        [
            (
                ev(f"document.querySelector('[data-theme-pref={t}]').click()"),
                page.wait_for_timeout(60 + 90 * i),
            )
            for i, t in enumerate(('light', 'dark', 'light', 'dark'))
        ]
        page.wait_for_function(
            "__w.styleReady() && !!__w.map.getLayer('photo-city')", timeout=30000
        )  # quick switching must not trip the terrain
        check(
            'photo: dark mode is night: far darker, with warm lit windows and street lights',
            L[1] < L[0] * 0.55 and lit > 1500,
            (L, lit),
        )
        ev("document.querySelector('[data-theme-pref=light]').click()")
        page.wait_for_function('__w.styleReady()', timeout=30000)
        idle(page)
        net['requests'] = 0
        page.mouse.click(400, 600)
        page.wait_for_function("!document.getElementById('news').hidden", timeout=10000)
        check('photo: tapping a street still opens the news', True)
        page.keyboard.press('Escape')
        ev("__w.map.jumpTo({ center: [8.0, 45.75], zoom: 10.5, pitch: 70, bearing: 10 })")
        idle(page)
        page.wait_for_function(
            '__w.photo.city.C.grow === 0 && __w.map.terrain.exaggeration === 1', timeout=30000
        )
        h = ev('__w.map.queryTerrainElevation([8, 46])')
        idle(page)
        a = shot(page, '23_photo_mountains')
        check(
            'photo: away from town the ground is 3D terrain again, with sky above it',
            h > 900
            and ev("document.getElementById('photoSky').style.opacity") == '1'
            and box(a, (300, 62, 500, 80))[2] > 120,
            (h, box(a, (300, 62, 500, 80))),
        )
        ev('__w.map.jumpTo({ center: [103.8, 12], zoom: 3, pitch: 0, bearing: 0 })')
        idle(page)
        page.wait_for_timeout(400)
        check('photo: zooming out frees the city tiles', ev('__w.photo.city.C.tiles.size') == 0)
        check('photo: no console errors through all of that', not errs, [e[-300:] for e in errs[:3]])
        ctx.close()

        # impatient tapping: 30 random switches of theme and look, with the terrain on
        net = new_net()
        ctx, page, errs, net = open_page(
            browser, 900, 600, url=f'{PH}#view=13.00/46.00000/8.00000/0.0/60', net=net
        )
        ev = page.evaluate
        idle(page)
        import random

        r = random.Random(5)
        T = lambda t: f"document.querySelector('[data-theme-pref={t}]').click();"
        for _ in range(30):
            ev(
                r.choice(
                    [
                        T('light'),
                        T('dark'),
                        "document.getElementById('btnLook').click()",
                        T('dark') + T('light'),
                    ]
                )
            )
            page.wait_for_timeout(r.choice([0, 20, 60, 150, 400]))
        page.wait_for_function('__w.styleReady()', timeout=30000)
        idle(page)
        q = ev(
            "({ look: __w.look(), theme: document.documentElement.dataset.theme, url: __w.styleUrl(), globe: !!__w.map.getLayer('photo-globe'), terrain: !!__w.map.terrain })"
        )
        check(
            'photo: 30 quick taps on the theme and Photo buttons end in the right state, with no errors',
            q['url'].endswith('dark' if q['theme'] == 'dark' else 'liberty')
            and q['globe'] == q['terrain'] == (q['look'] == 'photo')
            and not errs,
            (q, [e[-160:] for e in errs[:2]]),
        )
        ctx.close()

        # the Starship pin stands on the terrain
        lctx = browser.new_context(
            viewport={'width': 1000, 'height': 700},
            geolocation={'latitude': 46.0, 'longitude': 8.0, 'accuracy': 10},
            permissions=['geolocation'],
        )
        net = new_net()
        ctx, page, errs, net = open_page(
            browser, ctx=lctx, url=f'{PH}#view=12.50/46.00000/8.00000/0.0/60', net=net
        )
        ev = page.evaluate
        idle(page)
        page.click('.w-locate')
        page.wait_for_function("__w.loc.craft.state === 'ready'", timeout=60000)
        page.wait_for_timeout(3000)
        idle(page)
        z = ev("({ e: __w.map.queryTerrainElevation([8, 46]), layer: !!__w.map.getLayer('me-craft3d') })")
        im = shot(page, '24_photo_pin_on_terrain')
        check(
            'photo: live location and the Starship work on 3D terrain, with no errors',
            z['layer'] and z['e'] > 900 and not errs,
            (z, errs[:2]),
        )
        ctx.close()

        # sharp ground: the satellite's 10 m dots become forest, lawn and earth with real borders
        G_ = '15.60/52.07262/5.14819/20.0/45'
        edge = lambda im: (lambda a: float(np.abs(a[1:, 1:] * 2 - a[1:, :-1] - a[:-1, 1:]).mean()))(
            np.asarray(im.convert('L'), dtype=np.float32)
        )
        for ok in (True, False):
            net = new_net()
            net['real'] = True
            ctx = browser.new_context(viewport={'width': 900, 'height': 700})
            if not ok:
                net['photo_fail'] = {'satellite'}
            ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{PH}#view={G_}', net=net)
            ev = page.evaluate
            page.wait_for_function(streets, timeout=200000)
            idle(page)
            if ok:
                q = ev(
                    "(() => { const c = __w.photo.city, C = c.C, e = C.view.eye, d = Math.hypot(e[0] - C.view.cx, e[1], e[2] - C.view.cz), k = c.U().uHazeK.value; return { tiles: C.tiles.size, land: [...C.tiles.values()].filter((t) => t.land).length, haze: 1 - Math.exp(-d * d * k * k), d: Math.round(d) }; })()"
                )
                shot(page, '26_photo_sharp_ground')
                check(
                    'ground: every tile draws the sorted ground',
                    q['tiles'] >= 2 and q['land'] == q['tiles'],
                    q,
                )
                check(
                    'ground: haze stays under 6 % at the middle of the view, so parks are not greyed out',
                    q['haze'] < 0.06,
                    q,
                )
                al = ev(
                    "new Promise((ok) => { const m = __w.map, gl = m.getCanvas().getContext('webgl2'); m.once('render', () => { const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) n++; ok(n); }); m.triggerRepaint(); })"
                )
                check(
                    'ground: tree edges leave no see-through dots (they showed as pale outlines)', al == 0, al
                )
                # the bare ground alone, then the plain satellite picture under it, as it was before
                bare = "(b) => { for (const t of __w.photo.city.C.tiles.values()) t.group.children.forEach((m, i) => { m.visible = !i && b; }); __w.map.triggerRepaint(); }"
                page.evaluate(bare, True)
                page.wait_for_timeout(1500)
                fine = shot(page, '27_photo_bare_ground')
                page.evaluate(bare, False)
                page.wait_for_timeout(1500)
                plain = shot(page, '28_photo_plain_satellite')
                f = (300, 330, 860, 620)
                e1, e0 = edge(fine.crop(f)), edge(plain.crop(f))
                check(
                    'ground: open land has at least twice the fine detail of the plain satellite picture',
                    e1 > e0 * 2,
                    (round(e1, 2), round(e0, 2)),
                )
                check(
                    'ground: and keeps the colours of the satellite',
                    max(
                        abs(p - q)
                        for p, q in zip(box(fine, (170, 200, 330, 280)), box(plain, (170, 200, 330, 280)))
                    )
                    < 14,
                    (box(fine, (170, 200, 330, 280)), box(plain, (170, 200, 330, 280))),
                )  # a lawn with no building or tree shadows on it
            check(
                f'ground: no console errors {"with" if ok else "without"} the satellite picture',
                not [e for e in errs if ok or 'satellite' not in e.lower() and '503' not in e],
                errs[:2],
            )
            if not ok:
                check(
                    'ground: if the satellite picture fails, the streets still rise on the simple ground',
                    ev("[...__w.photo.city.C.tiles.values()].every((t) => !t.land)")
                    and ev('__w.photo.city.C.buildings') > 200,
                    ev("[...__w.photo.city.C.tiles.values()].map((t) => !!t.land)"),
                )
            ctx.close()

        # failures: each part gives way on its own
        net = new_net()
        net['real'] = True
        ctx = browser.new_context(viewport={'width': 1000, 'height': 700})
        ctx.route('**/assets/photo/kit/**', lambda r: r.fulfill(status=404, body='gone'))
        ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{PH}#view={STREET}', net=net)
        ev = page.evaluate
        page.wait_for_function(
            "__w.photo.city.C.state === 'failed' && __w.map.getLayoutProperty('w-3d', 'visibility') === 'visible'",
            timeout=60000,
        )
        page.keyboard.press('g')
        idle(page)
        check(
            'photo: if the textures cannot load, plain 3D buildings stand in on the satellite picture',
            ev("__w.map.queryRenderedFeatures({ layers: ['w-3d'] }).length") > 50,
        )
        ctx.close()
        net = new_net()
        net['photo_fail'] = {'satellite', 'marble', 'terrain'}
        ctx, page, errs, net = open_page(
            browser, 1000, 700, url=f'{PH}#view=6.50/20.00000/80.00000/0.0/0', net=net
        )
        ev = page.evaluate
        page.wait_for_function(
            "/Satellite pictures are not loading/.test(document.getElementById('status').textContent)",
            timeout=60000,
        )
        page.click('#btnLook')
        page.wait_for_function('__w.styleReady()', timeout=30000)
        check(
            'photo: if satellite pictures fail, a note points to the drawn map, and switching clears it',
            ev("document.getElementById('status').hidden") and ev('__w.look()') == 'map',
        )
        ctx.close()

        # phone
        pctx = browser.new_context(
            viewport={'width': 390, 'height': 844},
            device_scale_factor=2,
            is_mobile=True,
            has_touch=True,
            color_scheme='light',
        )
        net = new_net()
        net['real'] = True
        ctx, page, errs, net = open_page(
            browser, ctx=pctx, url=f'{PH}#view=16.60/52.07113/5.12227/30.0/60', net=net
        )
        ev = page.evaluate
        got = []
        page.on('request', lambda r: got.append(r.url))
        page.wait_for_function(streets, timeout=200000)
        idle(page)
        ph = ev(
            "(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left, b.right, b.height]; }; return { phone: __w.photo.phone, tiles: __w.photo.city.C.tiles.size, tri: __w.photo.city.C.info.triangles, search: r('.search'), seg: r('#themeSwitch'), look: r('#btnLook'), over: document.getElementById('topbar').scrollWidth > innerWidth }; })()"
        )
        shot(page, '25_photo_phone_streets')
        check(
            'photo: a phone gets the light version (small textures, at most 5 tiles) and the top bar still fits',
            ph['phone']
            and ph['tiles'] <= 5
            and not ph['over']
            and ph['seg'][1] <= 390
            and ph['search'][1] - ph['search'][0] > 80
            and not any('/kit/1024/' in u for u in got)
            and not errs,
            (ph, errs[:2]),
        )
        ctx.close()

    # ------------------------------------------------------------------ life: traffic, people, animals, birds, planes
    if want('life'):
        for line in subprocess.run(
            ['node', os.path.join(ROOT, 'tests', 'life_check.mjs')], capture_output=True, text=True
        ).stdout.splitlines():
            check(*json.loads(line))
        LF = f'{BASE}/index.html?debug&look=photo'
        CROSS = '18.60/52.07138/5.12204/300.0/58'
        READY = "__w.photo.life.L.state==='ready' && __w.photo.city.C.grow===1 && !__w.photo.city.busy && __w.photo.life.sim.S.cars.length>20 && __w.photo.life.L.frames>6"
        SEEN = "(() => { const L = __w.photo.life, d = L.L.drawn, n = (...k) => k.reduce((a, b) => a + (d[b] || 0), 0); return { state: L.L.state, error: L.L.error, cars: n('sedan', 'hatch', 'suv', 'van', 'truck', 'bus', 'bus2', 'motorbike'), people: n('man', 'woman', 'student'), birds: n('bird'), planes: n('airliner'), tris: L.L.info && L.L.info.triangles, calls: L.L.info && L.L.info.calls, frames: L.L.frames }; })()"
        net = new_net()
        net['real'] = True
        ctx, page, errs, net = open_page(browser, 1280, 800, url=f'{LF}#view={CROSS}', net=net)
        ev = page.evaluate
        page.wait_for_function(READY, timeout=240000)
        ev('__w.photo.life.L.fixed = true')
        s = ev(SEEN)
        check(
            'life: a street in Utrecht has traffic and people on it, on by default',
            s['state'] == 'ready' and s['cars'] > 15 and s['people'] > 15 and s['calls'] < 60,
            s,
        )
        a = shot(page, '40_life_street_day')
        where = "__w.photo.life.sim.S.cars.map((c) => [c.id, c.T.id, c.e, Math.round(c.d * 10)])"
        p0 = {c[0]: c[1:] for c in ev(where)}
        page.wait_for_timeout(2500)
        p1 = {c[0]: c[1:] for c in ev(where)}
        both = [k for k in p0 if k in p1]
        moved = sum(p0[k] != p1[k] for k in both)
        check('life: they move', moved > len(both) * 0.5 and len(both) > 10, (moved, len(both)))
        page.keyboard.press('m')
        page.wait_for_timeout(300)
        f0 = ev('__w.photo.life.L.frames')
        idle(page)
        o = ev(
            "({ layer: !!__w.map.getLayer('photo-life'), pressed: document.querySelector('.w-life').getAttribute('aria-pressed'), saved: JSON.parse(localStorage.getItem('world-3d')).life, frames: __w.photo.life.L.frames })"
        )
        check(
            'life: M or the button clears the streets, stops the constant redrawing, and is remembered',
            not o['layer'] and o['pressed'] == 'false' and o['saved'] is False and o['frames'] == f0,
            o,
        )
        page.click('.w-life')
        page.wait_for_function(
            '__w.photo.life.L.frames > %d && __w.photo.life.sim.S.cars.length > 15' % (f0 + 3), timeout=60000
        )
        check(
            'life: the button brings them back',
            ev("document.querySelector('.w-life').getAttribute('aria-pressed')") == 'true',
        )
        for t in ('dark', 'light', 'dark'):
            ev(f"document.querySelector('[data-theme-pref={t}]').click()")
            page.wait_for_timeout(120)
        f0 = ev('__w.photo.life.L.frames')
        page.wait_for_function(
            f"__w.styleReady() && !!__w.map.getLayer('photo-life') && __w.photo.life.L.frames > {f0} + 6",
            timeout=90000,
        )
        n = shot(page, '41_life_street_night')
        st = ev(
            "({ order: ['photo-city', 'photo-life'].map((i) => __w.map.style._order.indexOf(i)), night: __w.photo.life.sim.S.night, birds: __w.photo.life.sim.S.flocks.length })"
        )
        check(
            'life: at night the streets are quieter and darker, and the movers are drawn over the streets',
            st['night'] == 1
            and 0 < st['order'][0] < st['order'][1]
            and mean_lum(n, (100, 120, 1100, 740)) < mean_lum(a, (100, 120, 1100, 740)) * 0.6,
            st,
        )
        ev("__w.setLook('map')")
        page.wait_for_function('__w.styleReady()', timeout=30000)
        idle(page)
        check(
            'life: the drawn map has no movers and hides the button',
            not ev("!!__w.map.getLayer('photo-life') || !!__w.map.getLayer('photo-flights')")
            and not page.is_visible('.w-life'),
        )
        check('life: no console errors on the street', not errs, [e[-300:] for e in errs[:3]])
        ctx.close()

        net = new_net()
        net['real'] = True
        ctx, page, errs, net = open_page(browser, 1280, 800, url=LF, net=net)
        ev = page.evaluate
        page.wait_for_function(
            "__w.photo.flights.Q.state==='ready' && __w.photo.flights.Q.frames>4", timeout=90000
        )
        g = ev(
            "({ seen: __w.photo.flights.Q.seen, all: __w.photo.flights.list.length, u: __w.photo.flights.list.map((f) => f.u), order: ['photo-globe', 'photo-flights'].map((i) => __w.map.style._order.indexOf(i)) })"
        )
        shot(page, '42_life_globe')
        page.wait_for_timeout(1500)
        u = ev('__w.photo.flights.list.map((f) => f.u)')
        check(
            'life: airliners fly over the globe, hidden on the far side, and move',
            20 < g['seen'] < g['all']
            and 0 <= g['order'][0] < g['order'][1]
            and sum(x != y for x, y in zip(g['u'], u)) > 80,
            {k: g[k] for k in ('seen', 'all', 'order')},
        )
        ev("__w.setProjection('mercator')")
        page.wait_for_timeout(1500)
        f0 = ev('__w.photo.flights.Q.frames')
        page.wait_for_function(f'__w.photo.flights.Q.frames > {f0} + 2', timeout=30000)
        shot(page, '43_life_flat')
        check('life: they fly over the flat map too', ev('__w.photo.flights.Q.seen') > 60)
        ev("__w.setProjection('globe')")
        ev('__w.map.jumpTo({ center: [103.85, 1.40], zoom: 11.6, pitch: 55 })')
        page.wait_for_function(
            "__w.photo.life.L.state==='ready' && __w.photo.life.sim.S.planes.length >= 4", timeout=90000
        )
        page.wait_for_function('__w.photo.life.L.drawn.airliner > 0', timeout=90000)
        f0 = ev('__w.photo.flights.Q.frames')
        page.wait_for_timeout(900)
        shot(page, '44_life_planes')
        check(
            'life: closer in, single airliners cross the sky instead',
            ev('__w.photo.flights.Q.frames') == f0 and ev('__w.photo.life.sim.S.cars.length') == 0,
        )
        check(
            'life: no console errors on the globe',
            not [e for e in errs if 'calculateFogMatrix' not in e],
            errs[:3],
        )
        ctx.close()

        rctx = browser.new_context(viewport={'width': 900, 'height': 600}, reduced_motion='reduce')
        net = new_net()
        ctx, page, errs, net = open_page(browser, ctx=rctx, url=LF, net=net)
        page.wait_for_timeout(500)
        check(
            'life: it starts switched off when your device asks for less motion',
            page.evaluate(
                "document.querySelector('.w-life').getAttribute('aria-pressed') === 'false' && !__w.map.getLayer('photo-flights')"
            ),
        )
        ctx.close()
        fctx = browser.new_context(viewport={'width': 900, 'height': 600})
        fctx.route('**/life/life.bin*', lambda r: r.fulfill(status=404, body='gone'))
        net = new_net()
        net['real'] = True
        ctx, page, errs, net = open_page(
            browser, ctx=fctx, url=f'{LF}#view=16.30/52.06938/5.12402/-28.0/62', net=net
        )
        page.wait_for_function(
            "__w.photo.life.L.state === 'failed' && __w.photo.city.C.grow === 1 && __w.photo.city.C.frames > 2",
            timeout=200000,
        )
        check(
            'life: if the models cannot load, the streets still work without them',
            not [e for e in errs if 'pageerror' in e],
            errs[:2],
        )
        ctx.close()

        pctx = browser.new_context(
            viewport={'width': 390, 'height': 844},
            device_scale_factor=2,
            is_mobile=True,
            has_touch=True,
            geolocation={'latitude': 52.07138, 'longitude': 5.12204, 'accuracy': 12},
            permissions=['geolocation'],
        )
        net = new_net()
        net['real'] = True
        ctx, page, errs, net = open_page(browser, ctx=pctx, url=f'{LF}#view={CROSS}', net=net)
        ev = page.evaluate
        page.wait_for_function(READY.replace('>20', '>5'), timeout=240000)
        s = ev(SEEN)
        page.tap('.w-locate')
        page.wait_for_selector('#speedo:not([hidden])', timeout=60000)
        page.wait_for_timeout(1500)
        r = ev(
            "(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }; return { life: r('.w-life'), speedo: r('#speedo'), locate: r('.w-locate'), cap: [__w.photo.life.sim.S.caps.cars, __w.photo.life.sim.S.caps.people], ms: __w.photo.life.L.minMs }; })()"
        )
        shot(page, '45_life_phone')
        check(
            'life: a phone draws fewer movers at about 30 frames a second, and the button clears the speedometer',
            r['cap'][0] <= 110
            and r['cap'][1] <= 110
            and r['ms'] == 33
            and r['speedo'][2] < r['life'][0]
            and r['life'][2] - r['life'][0] >= 28
            and not errs,
            (r, s, errs[:2]),
        )
        ctx.close()

    # ------------------------------------------------------------------ drive: the driving simulator
    if want('drive') or want('follow'):
        DV = f'{BASE}/index.html?debug&look=photo&life=on'
        ROAD = '16.60/52.07138/5.12204/-28.0/62'
        quiet = 'if (!window.__tk) { window.__tk = document.createElement("i"); __tk.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;z-index:99;background:#000"; document.body.append(__tk); }'

        def begin(page):
            page.evaluate(
                "__w.photo.life.L.fixed = true; __w.drive.D.manualDt = 1 / 30; void __w.drive.start()"
            )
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

    if want('drive'):
        r = subprocess.run(
            ['node', os.path.join(ROOT, 'tests', 'drive_check.mjs')], capture_output=True, text=True
        )
        lines = r.stdout.splitlines()
        check('drive: all checks without a browser ran', len(lines) == 34, (len(lines), r.stderr[-300:]))
        [check(*json.loads(l)) for l in lines]
        CAR = "(() => { const d = __w.drive, c = d.car; return { state: d.D.state, x: c.now.x, y: c.now.y, z: c.now.z, kmh: c.fwd * 3.6, touch: c.touch.join(''), f: c.f, shown: +document.querySelector('.dv-gauge b').textContent, err: d.D.error }; })()"

        got = []
        net = new_net()
        net['real'] = True
        net['hilly'] = True
        ctx = browser.new_context(viewport={'width': 760, 'height': 480})
        ctx, page, errs, net = open_page(browser, ctx=ctx, url=f'{DV}#view={ROAD}', net=net)
        page.on('request', lambda q: got.append(q.url))
        ev = page.evaluate
        early = [u for u in got if 'jolt' in u or 'recast' in u or '/drive/' in u and '/src/' not in u]
        check(
            'drive: the button is there in the photo view, and nothing for driving is fetched before you use it',
            page.is_visible('.w-drive')
            and not early
            and ev("document.querySelector('.w-drive').getAttribute('aria-label')").startswith('Drive'),
            early[:3],
        )
        ev("__w.map.jumpTo({ zoom: 6, pitch: 0 })")
        page.keyboard.press('d')
        page.wait_for_timeout(300)
        check(
            'drive: far out it asks you to zoom in first',
            ev("__w.drive.D.state") == 'off' and 'Zoom in' in page.inner_text('#status'),
        )
        before = ev(
            "(() => { const m = __w.map; m.jumpTo({ center: [5.12204, 52.07138], zoom: 16.6, pitch: 62, bearing: -28 }); return [m.getMaxZoom(), m.getMaxPitch(), m.getVerticalFieldOfView(), m.getPixelRatio()]; })()"
        )
        st = begin(page)
        frames(page, 45, False)
        frames(page, 3)
        c = ev(CAR)
        o = ev(
            "({ bar: getComputedStyle(document.getElementById('topbar')).display, order: ['photo-city', 'photo-life', 'drive-car'].map((i) => __w.map.style._order.indexOf(i)), calls: __w.drive.D.view.D.info.calls, frames: __w.drive.D.view.D.frames, hills: __w.drive.D.hills, labels: __w.map.getStyle().layers.filter((l) => l.type === 'symbol' && (l.layout || {}).visibility !== 'none').length, credit: document.querySelector('.dv-credit').textContent })"
        )
        check(
            'drive: it starts on a real street: car on its four wheels, over the streets and the traffic, map controls out of the way',
            st == 'on'
            and c['touch'] == '1111'
            and ev("__w.drive.car.surf.every((s) => s === 'road')")
            and o['bar'] == 'none'
            and 0 < o['order'][0] < o['order'][1] < o['order'][2]
            and o['frames'] > 2
            and o['labels'] == 0
            and not errs,
            (st, c, o, errs[:3]),
        )
        check(
            'drive: the map makers are still credited while driving',
            all(k in o['credit'] for k in ('OpenStreetMap', 'Sentinel-2', 'Tilezen')),
            o['credit'],
        )
        im = shot(page, '50_drive_day')
        px = [im.getpixel((x, y)) for x in range(320, 440, 6) for y in range(250, 420, 6)]
        red = sum(p[0] > 90 and p[0] > 2.2 * p[1] and p[0] > 2.2 * p[2] for p in px)
        aim = ev(
            "(() => { const v = __w.photo.city.C.view, c = __w.drive.car.now, F = __w.drive.frame, T = v.P.elements, x = (F.ax + c.x * F.s - v.origin.x) / v.s, z = (F.ay + c.z * F.s - v.origin.y) / v.s, y = c.y, w = T[3] * x + T[7] * y + T[11] * z + T[15]; return [(T[0] * x + T[4] * y + T[8] * z + T[12]) / w, (T[1] * x + T[5] * y + T[9] * z + T[13]) / w]; })()"
        )
        check(
            'drive: the car is drawn where the physics says it is, in the middle of the picture',
            red > 90 and abs(aim[0]) < 0.12 and -0.6 < aim[1] < 0.05,
            (red, aim),
        )
        same = ev(
            "(() => { const v = __w.photo.city.C.view, F = __w.drive.frame, c = __w.drive.car.now; let worst = 0, big = 0; for (let i = 0; i < 60; i++) { const x = c.x + Math.cos(i) * i * 12, z = c.z + Math.sin(i) * i * 12, a = __w.drive.heightAt(x, z), b = __w.photo.city.C.heightAt((F.ax + x * F.s - v.origin.x) / v.s, (F.ay + z * F.s - v.origin.y) / v.s); worst = Math.max(worst, Math.abs(a - b)); big = Math.max(big, Math.abs(a)); } return [worst, big]; })()"
        )
        check(
            'drive: hills are real height, and the wheels and the picture agree on them',
            o['hills'] and same[0] < 0.05 and same[1] > 8,
            same,
        )
        page.keyboard.down('w')
        frames(page, 75, False)
        a = ev(CAR)
        page.keyboard.down('a')
        frames(page, 25, False)
        b = ev(CAR)
        page.keyboard.up('a')
        page.keyboard.up('w')
        turn = a['f'][0] * b['f'][2] - a['f'][2] * b['f'][0]
        frames(page, 1)
        g = ev(CAR)
        check(
            'drive: W drives, A steers left, and the gauge shows the real speed',
            a['kmh'] > 30 and turn < -0.05 and abs(g['shown'] - g['kmh']) < 3 and not a['err'],
            (round(a['kmh']), round(turn, 2), g['shown'], round(g['kmh'])),
        )
        page.keyboard.down(' ')
        frames(page, 170, False, True)
        page.keyboard.up(' ')
        s0 = ev(CAR)
        page.keyboard.down('ArrowDown')
        frames(page, 80, False, True)
        r = ev(CAR)
        page.keyboard.up('ArrowDown')
        check(
            'drive: the handbrake stops it and the brake then reverses',
            abs(s0['kmh']) < 6 and r['kmh'] < -5,
            (round(s0['kmh']), round(r['kmh'])),
        )
        snd = ev(
            "(() => { const s = __w.drive.D.sound.S; return { ready: s.ready, err: s.error, levels: s.levels }; })()"
        )
        page.keyboard.down('w')
        frames(page, 110, False)
        loud = ev(
            "Object.entries(__w.drive.D.sound.S.levels).filter(([k, v]) => /^engine/.test(k) && v > 0.05).length"
        )
        page.keyboard.up('w')
        page.keyboard.press('m')
        check(
            'drive: the engine is heard, and M mutes it and is remembered',
            snd['ready']
            and loud >= 1
            and ev(
                "__w.drive.D.sound.S.muted && JSON.parse(localStorage.getItem('world-3d')).drive.sound === false && document.querySelector('[data-act=sound]').getAttribute('aria-pressed') === 'false'"
            ),
            (snd, loud),
        )
        page.keyboard.press('m')
        page.keyboard.press('r')
        frames(page, 5, False)
        h0 = ev('location.hash')
        goal = ev(
            "(() => { const d = __w.drive, ok = d.goTo(d.car.now.x + 260, d.car.now.z - 420); return [ok, d.D.pilot.P.line && d.D.pilot.P.line[d.D.pilot.P.line.length - 1].s]; })()"
        )
        frames(page, 2)
        nx = page.inner_text('.dv-turn') if page.is_visible('.dv-turn') else ''
        shot(page, '51_drive_route')
        page.keyboard.press('t')
        m0 = ev('__w.drive.D.odo')
        frames(page, 600, False)
        red = ev('__w.drive.D.odo') - m0 < 60 and [frames(page, 450, False) for _ in range(2)]
        q = ev(
            "({ auto: __w.drive.D.auto, odo: __w.drive.D.odo, off: __w.drive.D.pilot.P.off, hits: __w.drive.D.hits, mesh: __w.drive.D.mesh.Q.tiles.size, err: __w.drive.D.error, ms: __w.drive.D.ms })"
        )
        hits0 = q['hits']
        check(
            'drive: it finds a way through the streets and drives itself there, on its line',
            goal[0]
            and goal[1] > 200
            and re.search(r'\d+ (m|km)', nx)
            and q['auto']
            and q['odo'] - m0 > 40
            and q['off'] < 4
            and q['mesh'] > 15
            and not q['err'],
            (goal, nx, q),
        )
        check(
            'drive: the address bar and the news stay still while you drive',
            ev('location.hash') == h0 and not page.is_visible('#news'),
        )
        check('drive: the simulation itself takes little of each frame', q['ms'] < 8, f"{q['ms']:.1f} ms")
        page.keyboard.down('a')
        frames(page, 4, False)
        page.keyboard.up('a')
        check('drive: touching the wheel gives it back to you', not ev('__w.drive.D.auto'))
        cams = []
        for _ in range(3):
            page.keyboard.press('c')
            frames(page, 2)
            cams.append(ev("__w.photo.city.C.drive.cam.y - __w.drive.car.now.y"))
        check(
            'drive: C goes through three views: high, bonnet, behind',
            cams[0] > 3 and cams[1] < 1.2 and 0.8 < cams[2] < 3.2,
            [round(v, 2) for v in cams],
        )
        walls = []
        for k in range(6):  # backed up against buildings: the camera may climb, but never goes through a wall
            ok = ev(
                f"(() => {{ const d = __w.drive, st = d.D.streets, c = d.car.now, near = st.cells(c.x, c.z, 90).map(st.solids).flatMap((s) => {{ const o = []; for (let i = 0; i < s.walls.length; i += 7) o.push(s.walls.slice(i, i + 7)); return o; }}).filter((w) => Math.hypot(w[2] - w[0], w[3] - w[1]) > 5); if (!near.length) return false; const w = near[Math.floor(near.length * {k / 6})]; d.D.ph.place((w[0] + w[2]) / 2 + w[4] * 3.2, (w[1] + w[3]) / 2 + w[5] * 3.2, w[4], w[5]); return true; }})()"
            )
            frames(page, 50, False)
            walls.append(
                ev(
                    "(() => { const d = __w.drive, F = d.frame, q = __w.photo.city.C.drive.cam, c = d.car.now, x = (q.mx - F.ax) / F.s, z = (q.my - F.ay) / F.s; return [d.D.ph.clear(c.x, c.y + 0.75, c.z, x - c.x, q.y - c.y - 0.75, z - c.z), Math.hypot(x - c.x, q.y - c.y, z - c.z)]; })()"
                )
                if ok
                else [1, 3]
            )
        check(
            'drive: with a wall right behind, the camera stays on this side of it',
            all(w[0] > 0.999 and w[1] > 1.2 for w in walls),
            [[round(x, 2) for x in w] for w in walls],
        )
        page.keyboard.press('r')
        frames(page, 5, False)
        ev("document.querySelector('[data-theme-pref=dark]').click()")
        page.wait_for_function(
            "__w.styleReady() && __w.photo.city.C.look === 'night' && !!__w.map.getLayer('drive-car')",
            timeout=90000,
        )
        frames(page, 3)
        n = shot(page, '52_drive_night')
        check(
            'drive: after dark the headlights come on by themselves',
            ev("__w.photo.city.U().uHeadP.value.w") > 2
            and ev("document.querySelector('[data-act=lights]').getAttribute('aria-pressed')") == 'true'
            and mean_lum(n) < mean_lum(im) * 0.6,
            (mean_lum(n), mean_lum(im)),
        )
        page.keyboard.press('Escape')
        page.wait_for_timeout(600)
        idle(page)
        e = ev(
            "(() => { const m = __w.map; return { state: __w.drive.D.state, now: [m.getMaxZoom(), m.getMaxPitch(), m.getVerticalFieldOfView(), m.getPixelRatio()], layer: !!m.getLayer('drive-car'), labels: m.getStyle().layers.filter((l) => l.type === 'symbol' && (l.layout || {}).visibility === 'none').length, bar: getComputedStyle(document.getElementById('topbar')).display, hud: document.getElementById('drive').hidden, scale: document.querySelectorAll('.maplibregl-ctrl-scale').length, hills: !!__w.photo.city.C.hills, ph: __w.drive.D.ph, d: Math.hypot(m.getCenter().lng - 5.12204, m.getCenter().lat - 52.07138) }; })()"
        )
        check(
            'drive: Esc stops, puts the map back as it was, and stays where you parked',
            e['state'] == 'off'
            and all(abs(x - y) < 0.01 for x, y in zip(e['now'], before))
            and not e['layer']
            and not e['labels']
            and e['bar'] != 'none'
            and e['hud']
            and e['scale'] == 1
            and not e['hills']
            and e['ph'] is None
            and 0.0001 < e['d'] < 0.02
            and ev('location.hash') != h0,
            e,
        )
        check(
            'drive: a second drive starts without fetching anything again',
            begin(page) == 'on'
            and len([u for u in got if 'jolt-physics.wasm.wasm' in u]) == 1
            and len([u for u in got if 'recast-navigation.wasm.wasm' in u]) == 1,
            [u for u in got if '.wasm.wasm' in u],
        )
        ev('__w.drive.stop()')
        check('drive: no console errors', not errs, [x[-300:] for x in errs[:3]])
        ctx.close()

        bctx = browser.new_context(viewport={'width': 500, 'height': 400})
        net = new_net()
        net['real'] = True
        bctx, page, errs, net = open_page(browser, ctx=bctx, url=f'{DV}#view={ROAD}', net=net)
        page.route('**/jolt-physics@**', lambda q: q.abort())
        st = begin(page)
        m1 = page.inner_text('#status')
        page.unroute('**/jolt-physics@**')
        check(
            'drive: if the physics cannot be fetched it says so and gives the map back',
            st == 'off'
            and 'physics' in m1
            and page.evaluate(
                "!document.body.classList.contains('driving') && document.getElementById('drive').hidden"
            ),
            m1,
        )
        bctx.close()

        pctx = browser.new_context(
            viewport={'width': 390, 'height': 664},
            device_scale_factor=2,
            is_mobile=True,
            has_touch=True,
            color_scheme='light',
        )
        net = new_net()
        net['real'] = True
        pctx, page, errs, net = open_page(browser, ctx=pctx, url=f'{DV}#view={ROAD}', net=net)
        ev = page.evaluate
        ev('__w.map.setPixelRatio(1)')
        st = begin(page)
        frames(page, 45, False)
        lay = ev(
            "(() => { const v = [...document.querySelectorAll('.dv-b, .dv-s, .dv-p, .dv-pad, .dv-gauge, .dv-map')].map((n) => { const b = n.getBoundingClientRect(); return { k: n.dataset.act || n.dataset.hold || n.className, l: b.left, t: b.top, r: b.right, b: b.bottom }; }); const hit = []; v.forEach((p, i) => v.slice(i + 1).forEach((q) => { if (p.l < q.r - 1 && q.l < p.r - 1 && p.t < q.b - 1 && q.t < p.b - 1) hit.push([p.k, q.k]); })); return { n: v.length, hit, out: v.filter((p) => p.l < 0 || p.t < 0 || p.r > innerWidth || p.b > innerHeight).map((p) => p.k), small: v.filter((p) => p.r - p.l < 44 || p.b - p.t < 44).map((p) => p.k) }; })()"
        )
        check(
            'drive: on a phone every control is on screen, big enough for a thumb and clear of the others',
            st == 'on' and lay['n'] == 14 and not lay['hit'] and not lay['out'] and not lay['small'],
            lay,
        )
        press = "(k, t, x) => { const n = document.querySelector(k), b = n.getBoundingClientRect(); n.dispatchEvent(new PointerEvent(t, { pointerId: k.length, bubbles: true, cancelable: true, clientX: b.left + b.width * x, clientY: b.top + b.height / 2 })); }"
        ev(f"({press})('.dv-p.gas', 'pointerdown', .5)")
        frames(page, 60, False)
        a = ev(CAR)
        ev(f"({press})('.dv-pad', 'pointerdown', .5)")
        ev(f"({press})('.dv-pad', 'pointermove', .95)")
        frames(page, 22, False)
        b = ev(CAR)
        half = ev('__w.drive.D.hud.H.steer')
        frames(page, 1)
        shot(page, '53_drive_phone')
        ev(f"({press})('.dv-pad', 'pointerup', .95)")
        ev(f"({press})('.dv-p.gas', 'pointerup', .5)")
        check(
            'drive: thumbs work together: right pedal goes, the pad steers right and springs back',
            a['kmh'] > 25
            and a['f'][0] * b['f'][2] - a['f'][2] * b['f'][0] > 0.05
            and half > 0.9
            and ev('__w.drive.D.hud.H.steer === 0 && __w.drive.D.hud.H.gas === 0'),
            (round(a['kmh']), half),
        )
        ev("__w.drive.act('reset')")
        page.tap('.dv-map')
        page.wait_for_timeout(400)
        frames(page, 1)
        shot(page, '54_drive_map')
        box = ev(
            "(() => { const b = document.querySelector('.dv-map canvas').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()"
        )
        page.touchscreen.tap(box[0] + box[2] * 0.72, box[1] + box[3] * 0.25)
        page.wait_for_timeout(300)
        gl = ev(
            "({ goal: __w.drive.D.goal, big: __w.drive.D.hud.H.big, line: !!__w.drive.D.pilot.P.line, d: __w.drive.D.goal && Math.hypot(__w.drive.D.goal.x - __w.drive.car.now.x, __w.drive.D.goal.z - __w.drive.car.now.z) })"
        )
        check(
            'drive: tap the small map, tap a street, and the way is drawn',
            gl['goal']
            and not gl['big']
            and gl['line']
            and gl['goal']['x'] > ev('__w.drive.car.now.x')
            and gl['goal']['z'] < ev('__w.drive.car.now.z')
            and 100 < gl['d'] < 700,
            gl,
        )
        check('drive: no console errors on a phone', not errs, [x[-300:] for x in errs[:3]])
        pctx.close()

    # ------------------------------------------------------------------ live flights: a stand-in relay, then the real one with stand-in feeds
    # ------------------------------------------------------------------ follow: the car goes where you go
    if want('follow'):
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
            s['pad'] == s['ped'] == 'none'
            and me[2] <= ga[0]
            and bt[2] < rt[0]
            and me[3] <= 664
            and ga[3] <= 664,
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

    if want('flights'):
        r = subprocess.run(
            ['node', os.path.join(ROOT, 'tests', 'flights_check.mjs')], capture_output=True, text=True
        )
        lines = r.stdout.splitlines()
        check('flights: all checks without a browser ran', len(lines) == 51, (len(lines), r.stderr[-300:]))
        for line in lines:
            check(*json.loads(line))
        RELAY = 'https://relay.example'
        CORS = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
        PORTS = {
            'SIN': {'name': 'Changi', 'iata': 'SIN', 'location': 'Singapore', 'lat': 1.3502, 'lon': 103.994},
            'LHR': {'name': 'Heathrow', 'iata': 'LHR', 'location': 'London', 'lat': 51.4706, 'lon': -0.4619},
        }
        XF = '<b onclick=alert(1)>X'

        def sky():  # hex, lat, lon, ft, kt, track, fpm, call, reg, type, category, squawk, flags
            return {
                't0': time.time(),
                'mode': 'ok',
                'asked': [],
                'list': [
                    [
                        '76cd01',
                        1.35,
                        103.70,
                        24000,
                        430,
                        322,
                        1500,
                        'SIA321',
                        '9V-SMA',
                        'A359',
                        'A5',
                        '2000',
                        0,
                    ],
                    ['76cd02', -0.6, 105.60, 31000, 450, 140, 0, 'SIA322', '9V-SMB', 'A359', 'A5', '2001', 0],
                    ['c0ffee', 1.20, 103.40, 900, 90, 10, 0, '9VHEL', '9V-HEL', 'EC35', 'A7', '7700', 4],
                    ['ab0001', 1.60, 104.00, 9000, 250, 270, -1200, '', '', 'GLF6', 'A3', '', 8],
                    ['ab0002', 1.00, 103.60, 12000, 300, 90, 0, '', XF, 'B738', 'A3', '1', 0],
                ],
            }

        def fly(s, page):
            def rows():
                out = []
                now = time.time()
                for h, la, lo, ft, kt, tr, up, call, reg, ty, cat, sq, fl in s['list']:
                    a, b = offset(la, lo, kt * 0.514444 * (now - s['t0']), tr)
                    out.append([h, round(a, 5), round(b, 5), ft, kt, tr, up, call, reg, ty, cat, sq, 0, fl])
                return out

            def answer(route):
                u = route.request.url
                s['asked'].append(u)
                if s['mode'] == 'down':
                    return route.abort('failed')
                if 'lat=' not in u:
                    return route.fulfill(body='{"v":1,"relay":"World 3D live flights"}', headers=CORS)
                route.fulfill(
                    body=json.dumps(
                        {
                            'v': 1,
                            'now': 0,
                            'r': 1,
                            'src': [{'name': 'adsb.fi', 'url': 'https://adsb.fi'}],
                            'part': False,
                            'old': 0,
                            'ac': rows(),
                        }
                    ),
                    headers=CORS,
                )

            page.route(re.compile(r'^https://relay\.example'), answer)
            page.route(
                'https://vrs-standing-data.adsb.lol/**',
                lambda route: (
                    route.fulfill(body=json.dumps({'_airports': [PORTS['SIN'], PORTS['LHR']]}), headers=CORS)
                    if 'SIA32' in route.request.url
                    else route.fulfill(status=404, body='{}', headers=CORS)
                ),
            )
            page.route(
                'https://api.adsbdb.com/**', lambda route: route.fulfill(status=404, body='{}', headers=CORS)
            )

        def flights_page(
            s,
            w=1100,
            h=760,
            mobile=False,
            look='map',
            view='8/1.3/103.75/0/0',
            on=True,
            scheme='light',
            real=False,
            site='',
            **more,
        ):
            ctx = browser.new_context(
                viewport={'width': w, 'height': h},
                device_scale_factor=2 if mobile else 1,
                is_mobile=mobile,
                has_touch=mobile,
                color_scheme=scheme,
            )
            net = new_net()
            net['real'] = real
            page = ctx.new_page()
            errs = []
            page.on(
                'console',
                lambda m: (
                    errs.append(f'{m.type}: {m.text}')
                    if m.type == 'error' and 'ERR_FAILED' not in m.text and '404' not in m.text
                    else None
                ),
            )
            page.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
            wire(page, net)
            fly(s, page)
            cfg = open(os.path.join(ROOT, 'src', 'config.js')).read()
            page.route(
                '**/src/config.js*',
                lambda route: route.fulfill(
                    body=re.sub(r"FLIGHTS = \{ relay: '[^']*' \}", f"FLIGHTS = {{ relay: '{site}' }}", cfg),
                    headers={'content-type': 'text/javascript'},
                ),
            )  # the site's real relay is never asked from here
            page.add_init_script(
                f"try {{ if (!localStorage.getItem('world-3d')) localStorage.setItem('world-3d', {json.dumps(json.dumps({'flightsRelay': RELAY if on else '', 'flights': on, 'newsHintSeen': True, **more}))}); }} catch (e) {{}}"
            )
            page.goto(f'{BASE}/index.html?debug&look={look}#view={view}')
            page.wait_for_selector('body.ready', timeout=30000)
            page.wait_for_function('window.__w && __w.styleReady()', timeout=60000)
            return ctx, page, errs, net

        SHOWN = "(n) => __w.flights.layer.L.state === 'ready' && __w.flights.layer.L.shown.length >= n"
        AT = "(h) => { const s = __w.flights.layer.L.shown.find((q) => q.a.hex === h); return s ? { x: s.x, y: s.y + document.getElementById('map').getBoundingClientRect().top, px: s.px } : null; }"
        text = lambda sel: page.evaluate('(s) => document.querySelector(s).innerText', sel)

        # what a visitor sees: the site has a relay of its own, nothing to set up
        m = re.search(
            r"FLIGHTS = \{ relay: '([^']*)' \}", open(os.path.join(ROOT, 'src', 'config.js')).read()
        )
        check(
            'flights: the relay set for every visitor is an https address with nothing secret in it',
            m and re.fullmatch(r'(https://[a-z0-9.-]+(/[A-Za-z0-9/_-]*)?)?', m[1]),
            m and m[1],
        )
        s = sky()
        ctx, page, errs, net = flights_page(s, on=False, site=RELAY)
        ev = page.evaluate
        page.wait_for_timeout(1500)
        quiet = not s['asked'] and ev("!__w.flights.X.on")
        page.click('.w-fly')
        page.wait_for_function(SHOWN, arg=4, timeout=90000)
        page.wait_for_timeout(1500)
        cr = ev("document.querySelector('.maplibregl-ctrl-attrib-inner').innerHTML")
        check(
            'flights: with a relay for the site, nothing is asked until the button is tapped, and then they simply appear',
            quiet
            and page.is_visible('.fl-list')
            and page.is_hidden('.fl-setup')
            and ev("JSON.parse(localStorage.getItem('world-3d')).flightsRelay") in (None, ''),
            (quiet, text('.fl-state')),
        )
        check(
            'flights: the feed is credited on the map itself, with a link',
            'Aircraft: <a href="https://adsb.fi"' in cr,
            cr[-200:],
        )
        ev("__w.setLook('photo')")
        page.wait_for_function(
            "__w.styleReady() && !!__w.map.getLayer('live-flights') && !!__w.map.getSource('live-flights-credit')",
            timeout=60000,
        )
        page.wait_for_timeout(1200)
        check(
            'flights: the credit survives a change of look, once',
            ev("document.querySelector('.maplibregl-ctrl-attrib-inner').innerHTML").count('Aircraft:') == 1,
        )
        page.click('.fl-gear')
        page.fill('.fl-addr', '')
        page.click('.fl-go')
        page.wait_for_timeout(500)
        check(
            'flights: emptying the address goes back to the site\'s own relay and they stay on',
            'own relay' in text('.fl-said')
            and page.input_value('.fl-addr') == RELAY
            and ev("__w.flights.X.on && __w.flights.X.relay") == RELAY,
            text('.fl-said'),
        )
        page.click('.fl-off')
        page.wait_for_timeout(700)
        check(
            'flights: switched off, the credit goes too; no console errors',
            'Aircraft:' not in ev("document.querySelector('.maplibregl-ctrl-attrib-inner').innerHTML")
            and not errs,
            errs[:4],
        )
        ctx.close()

        s = sky()
        ctx, page, errs, net = flights_page(s, on=False, look='photo', view='5/1.3/103.75/0/0')
        ev = page.evaluate
        page.wait_for_function("__w.photo.flights.Q.state === 'ready'", timeout=120000)
        check(
            'flights: without a relay they are off: nothing is asked, nothing is drawn, and the simulated airliners stay',
            not s['asked']
            and ev("!__w.flights.X.on && __w.flights.layer.L.state === 'idle' && __w.photo.flights.Q.on"),
            s['asked'],
        )
        page.keyboard.press('f')
        page.wait_for_timeout(200)
        check(
            'flights: the button opens a panel that says a relay is needed and where the guide is',
            page.is_visible('#flights .fl-setup')
            and not page.is_visible('.fl-main')
            and 'needs a relay' in text('.fl-state')
            and page.get_attribute('.fl-setup a', 'href').endswith('/relay/README.md'),
            text('.fl-state'),
        )
        page.fill('.fl-addr', 'http://pi.example.com')
        page.click('.fl-go')
        page.wait_for_timeout(150)
        bad = text('.fl-said')
        s['mode'] = 'down'
        page.fill('.fl-addr', 'relay.example')
        page.click('.fl-go')
        page.wait_for_function(
            "/Nothing answered/.test(document.querySelector('.fl-said').textContent)", timeout=15000
        )
        check(
            'flights: an address that cannot work is explained, and nothing is switched on',
            'https://' in bad
            and ev("!__w.flights.X.on && !JSON.parse(localStorage.getItem('world-3d')).flightsRelay"),
            bad,
        )
        s['mode'] = 'ok'
        page.click('.fl-go')
        page.wait_for_function(SHOWN, arg=4, timeout=90000)
        sv = ev("JSON.parse(localStorage.getItem('world-3d'))")
        check(
            'flights: a working address connects, is remembered, and the aircraft appear',
            sv['flightsRelay'] == RELAY
            and sv['flights']
            and page.is_visible('.fl-list')
            and 'live' in text('.fl-state')
            and '5 aircraft' in text('.fl-state'),
            text('.fl-state'),
        )
        check(
            'flights: the simulated airliners make way for the real ones',
            ev(
                "!__w.photo.flights.Q.on && !__w.photo.life.L.sky && !__w.map.getLayer('photo-flights') && !!__w.map.getLayer('live-flights')"
            ),
        )
        page.click('.fl-off')
        page.wait_for_timeout(400)
        check(
            'flights: "Turn off" removes them, closes the panel and brings the simulated ones back',
            ev(
                "!__w.flights.X.on && !__w.map.getLayer('live-flights') && __w.photo.flights.Q.on && document.getElementById('flights').hidden && document.getElementById('flightTags').hidden"
            ),
        )
        n0 = len(s['asked'])
        page.wait_for_timeout(7000)
        check('flights: switched off, the relay is left alone', len(s['asked']) == n0, len(s['asked']) - n0)
        check('flights: setup without console errors', not errs, errs[:4])
        ctx.close()

        s = sky()
        ctx, page, errs, net = flights_page(s)
        ev = page.evaluate
        page.wait_for_function(SHOWN, arg=4, timeout=90000)
        idle(page)
        page.wait_for_timeout(1500)
        a = shot(page, '50_flights_map')
        at = ev(AT, '76cd01')
        check(
            'flights: switched on last time, they come back by themselves',
            ev("__w.flights.X.on && document.getElementById('flights').hidden"),
        )
        q = parse_qs(urlparse(s['asked'][0]).query)
        check(
            'flights: the relay is asked for the middle of the map, rounded to about 1 km',
            q['lat'] == ['1.30'] and q['lon'] == ['103.75'] and 70 <= int(q['r'][0]) <= 780,
            q,
        )
        lon, lat = ev("(p) => __w.map.unproject(p).toArray()", [at['x'], at['y'] - 56])
        true = offset(1.35, 103.70, 430 * 0.514444 * (time.time() - s['t0']), 322)
        d = km([lon, lat], [true[1], true[0]])
        check(
            'flights: an aircraft is drawn where the feed says it is',
            d < 6,
            f'{d:.1f} km off, {time.time() - s["t0"]:.0f} s after its first position',
        )
        ink = np.asarray(crop_around(a, at['x'], at['y'], 12)).astype(int)
        check(
            'flights: and it is really there in the picture (blue on the light map)',
            (ink[..., 2] - ink[..., 0] > 60).mean() > 0.08,
            round(float((ink[..., 2] - ink[..., 0] > 60).mean()), 3),
        )
        page.mouse.click(at['x'], at['y'])
        page.wait_for_function(
            "document.querySelector('.fl-card') && /London/.test(document.querySelector('.fl-card').innerText)",
            timeout=20000,
        )
        card = text('.fl-card')
        page.wait_for_timeout(700)
        shot(page, '51_flights_card')
        check(
            'flights: tapping an aircraft opens its card and not the news',
            page.is_hidden('#news') and not net['rev'] and ev("__w.flights.X.sel") == '76cd01',
            card.replace('\n', ' ')[:200],
        )
        check(
            'flights: the card shows flight, airline, type, route, height, speed and climb',
            all(
                t in card
                for t in (
                    'SIA321',
                    'SQ321',
                    'Singapore Airlines',
                    'Airbus A350',
                    'SIN',
                    'LHR',
                    'to go',
                    '7,320 m',
                    '24,000 ft',
                    '796 km/h',
                    '430 kt',
                    'North-west',
                    'Climbing',
                    '9V-SMA',
                )
            ),
            card.replace('\n', ' ')[:300],
        )
        ev("__w.flights.select('76cd02')")
        page.wait_for_function(
            "/Not on the route/.test(document.querySelector('.fl-card').innerText)", timeout=15000
        )
        check(
            'flights: flying away from the listed route, no route is claimed',
            ev("__w.flights.layer.L.line === null") and 'LHR' not in text('.fl-card'),
        )
        ev("__w.flights.select('c0ffee')")
        page.wait_for_timeout(200)
        check(
            'flights: an emergency code is spelled out',
            '7700 (emergency)' in text('.fl-card'),
            text('.fl-warn'),
        )
        ev("__w.flights.select('ab0001')")
        page.wait_for_timeout(200)
        t = text('.fl-card')
        check(
            'flights: an owner who asked for privacy stays unnamed, with no route lookup',
            'Private flight' in t and 'not to be identified' in t and page.is_hidden('.fl-way'),
            t.replace('\n', ' ')[:120],
        )
        ev("__w.flights.select('ab0002')")
        page.wait_for_timeout(200)
        check(
            'flights: text from the feed is shown as text, never run',
            XF in text('.fl-card') and ev("!document.querySelector('#flights b b, #flightTags b')"),
        )
        page.keyboard.press('Escape')
        page.wait_for_timeout(150)
        check(
            'flights: Escape goes back to the list, nearest first',
            page.is_visible('.fl-list')
            and ev("__w.flights.X.sel") is None
            and ev(
                "(() => { const d = [...document.querySelectorAll('.fl-row .v:last-child')].map((e) => parseFloat(e.textContent.replace(',', ''))); return d.length === 5 && d.every((v, i) => !i || v >= d[i - 1]); })()"
            ),
            text('.fl-list').replace('\n', ' ')[:200],
        )
        got = []
        for f in ('sq32', '9v-hel', 'a350', 'zzz'):
            page.fill('.fl-find', f)
            page.wait_for_timeout(120)
            got.append(ev("document.querySelectorAll('.fl-row').length"))
        check(
            'flights: search by ticket number, registration or type; no match says so',
            got == [2, 1, 2, 0] and 'matches' in text('.fl-none'),
            got,
        )
        page.fill('.fl-find', '')
        page.keyboard.press('Escape')
        ev("document.activeElement.blur()")
        page.click('#btnNews')
        page.wait_for_timeout(200)
        one = page.is_hidden('#flights') and page.is_visible('#news')
        ev("__w.flights.setOpen(true)")
        page.wait_for_timeout(100)
        check(
            'flights: the news and flights panels take turns',
            one and page.is_hidden('#news') and page.is_visible('#flights'),
        )
        ev("__w.flights.select('76cd01')")
        page.click('.fl-acts [data-k=follow]')
        page.wait_for_timeout(9000)
        c0 = ev("__w.map.getCenter().toArray()")
        w0 = ev(AT, '76cd01')
        page.wait_for_timeout(6000)
        c1 = ev("__w.map.getCenter().toArray()")
        w1 = ev(AT, '76cd01')
        W, H = 1100 / 2, 56 + (760 - 56) / 2
        check(
            'flights: Follow keeps the aircraft in the middle of the free part of the map while the map moves under it',
            km(c0, c1) > 0.4 and all(math.hypot(q['x'] - W + 195, q['y'] - H) < 14 for q in (w0, w1)),
            {
                'moved km': round(km(c0, c1), 2),
                'off px': [round(math.hypot(q['x'] - W + 195, q['y'] - H), 1) for q in (w0, w1)],
            },
        )
        ev("document.getElementById('speedo').hidden = false")
        DIAL = "(() => { const p = document.querySelector('.pfd'), b = p && p.getBoundingClientRect(), S = __w.flights.pfd.S; return { on: !!p && b.width > 0 && b.height > 0, box: b && [b.left, b.top, b.right, b.bottom].map(Math.round), home: p && p.parentNode && (p.parentNode.id || p.parentNode.className), say: p && p.getAttribute('aria-label'), kmh: Math.round(S.v * 3.6), roll: S.roll, own: getComputedStyle(document.getElementById('speedo')).display, grid: getComputedStyle(document.querySelector('.fl-grid')).display }; })()"
        dl = ev(DIAL)
        check(
            'flights: Follow shows a cockpit display with the speed, height and heading of that aircraft',
            dl['on']
            and dl['home'] == 'pfd'
            and abs(dl['kmh'] - 796) <= 2
            and re.match(
                r'SIA321: ground speed 430 knots, 796 km/h, height 2[45],\d{3} feet, .* heading 322 degrees$',
                dl['say'],
            ),
            dl,
        )
        check(
            'flights: your own speedometer steps aside meanwhile, and the card is not covered',
            dl['own'] == 'none'
            and dl['box'][2] < ev("document.getElementById('flights').getBoundingClientRect().left"),
            dl['box'],
        )
        page.mouse.move(400, 500)
        page.mouse.down()
        page.mouse.move(300, 420, steps=5)
        page.mouse.up()
        page.wait_for_timeout(500)
        check('flights: dragging the map ends Follow', ev("__w.flights.X.mode") == '')
        h0 = ev("location.hash")
        page.click('.fl-acts [data-k=ride]')
        page.wait_for_timeout(5000)
        dl = ev(DIAL)
        check(
            'flights: in Ride along the cockpit display sits in the bar, in place of the figures',
            dl['on'] and 'fl-pfd' in dl['home'] and dl['grid'] == 'none' and abs(dl['kmh'] - 796) <= 2,
            dl,
        )
        st = ev(
            "({ p: __w.map.getPitch(), b: __w.map.getBearing(), drag: __w.map.dragPan.isEnabled(), top: getComputedStyle(document.querySelector('.maplibregl-ctrl-top-right')).display, hash: location.hash })"
        )
        w = ev(AT, '76cd01')
        shot(page, '52_flights_ride')
        check(
            'flights: Ride along puts the camera right behind it, looking its way',
            w
            and abs(w['x'] - W) < 60
            and abs(w['y'] - H) < 90
            and w['px'] > 90
            and abs(st['p'] - 75) < 1
            and abs((st['b'] - 322 + 540) % 360 - 180) < 6
            and not st['drag']
            and st['top'] == 'none',
            {**st, 'at': w},
        )
        check('flights: the address bar is left alone during the ride', st['hash'] == h0)
        page.mouse.move(500, 400)
        page.mouse.down()
        page.mouse.move(700, 400, steps=4)
        page.mouse.up()
        page.wait_for_timeout(2500)
        b2 = ev("__w.map.getBearing()")
        check(
            'flights: dragging looks around the aircraft',
            abs((b2 - st['b'] + 540) % 360 - 180) > 40 and ev("__w.flights.X.mode") == 'ride',
            round(b2),
        )
        page.keyboard.press('Escape')
        page.wait_for_timeout(2500)
        dl = ev(DIAL)
        check(
            'flights: afterwards the display is gone and your own speedometer is back',
            not dl['on'] and dl['own'] != 'none',
            dl,
        )
        check(
            'flights: leaving the ride gives the map back',
            ev(
                "__w.flights.X.mode === '' && __w.map.dragPan.isEnabled() && __w.map.scrollZoom.isEnabled() && __w.map.getPitch() <= 60 && !document.body.classList.contains('riding')"
            ),
        )
        ev("__w.setLook('photo')")
        page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('live-flights')", timeout=60000)
        ev("__w.theme.set ? __w.theme.set('dark') : document.querySelector('[data-theme-pref=dark]').click()")
        page.wait_for_timeout(300)
        page.wait_for_function("__w.styleReady() && !!__w.map.getLayer('live-flights')", timeout=60000)
        check(
            'flights: they survive a change of look and of theme', ev("__w.flights.layer.L.theme") == 'dark'
        )
        ev("__w.map.jumpTo({ zoom: 2.5 })")
        page.wait_for_timeout(2500)
        check(
            'flights: from far out it says to zoom in, and stops asking',
            'off' not in page.get_attribute('#zoomHint', 'class')
            and 'live flights' in text('#zoomHint')
            and ev("__w.flights.feed.Q.state") == 'far',
            text('#zoomHint'),
        )
        ev("__w.map.jumpTo({ center: [103.75, 1.3], zoom: 8 })")
        page.wait_for_function("__w.flights.feed.Q.state === 'live'", timeout=20000)
        s['mode'] = 'down'
        page.wait_for_function("__w.flights.feed.Q.state === 'trouble'", timeout=30000)
        ev("__w.flights.setOpen(true); __w.flights.select(null)")
        page.wait_for_timeout(300)
        check(
            'flights: when the relay stops answering the panel says so and when it tries again',
            'not answering' in text('.fl-state') and 'Trying again' in text('.fl-state'),
            text('.fl-state'),
        )
        ev(
            "(() => { for (const a of __w.flights.traffic.S.all.values()) a.fix.t -= 80000; __w.map.triggerRepaint(); })()"
        )
        page.wait_for_timeout(1500)
        check(
            'flights: old positions disappear; none are made up', ev("__w.flights.layer.L.shown.length") == 0
        )
        check('flights: no console errors', not errs, errs[:4])
        ctx.close()

        s = sky()
        ctx, page, errs, net = flights_page(s, 390, 844, True, look='photo', scheme='dark')
        ev = page.evaluate
        page.wait_for_function(SHOWN, arg=3, timeout=120000)
        page.tap('.w-fly')
        page.wait_for_timeout(500)
        bx = ev(
            "(() => { const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; }; return { sheet: r('#flights'), btn: r('.w-fly'), row: r('.fl-row'), x: r('.fl-x'), font: getComputedStyle(document.querySelector('.fl-find')).fontSize, wide: document.documentElement.scrollWidth }; })()"
        )
        shot(page, '53_flights_phone')
        check(
            'flights: on a phone the list is a bottom sheet below the map buttons, with rows and buttons big enough for a thumb',
            bx['sheet'][0] == 0
            and bx['sheet'][2] == 390
            and bx['sheet'][3] == 844
            and bx['sheet'][1] > bx['btn'][3]
            and bx['row'][3] - bx['row'][1] >= 44
            and bx['x'][3] - bx['x'][1] >= 40
            and bx['font'] == '16px'
            and bx['wide'] <= 390,
            bx,
        )
        page.tap('.fl-row >> nth=0')
        page.wait_for_timeout(3500)
        hx = ev("__w.flights.X.sel")
        w = ev(AT, hx)
        top = ev("document.getElementById('flights').getBoundingClientRect().top")
        check(
            'flights: choosing one from the list brings it into the free part of the screen',
            w and 56 < w['y'] < top - 10 and 10 < w['x'] < 380,
            {'at': w, 'sheet top': top},
        )
        page.tap('.fl-acts [data-k=ride]')
        page.wait_for_timeout(6000)
        shot(page, '54_flights_phone_ride')
        w = ev(AT, hx)
        rb = ev(
            "(() => { const b = document.getElementById('flights').getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; })()"
        )
        check(
            'flights: riding on a phone leaves only a small bar',
            w and rb[3] - rb[2] < 225 and rb[0] >= 0 and rb[1] <= 390 and w['y'] < rb[2] - 20,
            {'bar': rb, 'at': w},
        )
        dl = ev(DIAL)
        page.tap('.fl-acts [data-k=ride]')
        page.wait_for_timeout(300)
        page.tap('.fl-acts [data-k=follow]')
        page.wait_for_timeout(1500)
        d2 = ev(DIAL)
        check(
            'flights: on a phone the cockpit display is inside the sheet, for Follow as for Ride along',
            all(
                q['on']
                and 'fl-pfd' in q['home']
                and q['box'][0] >= 0
                and q['box'][2] <= 390
                and q['box'][3] <= ev('innerHeight')
                and q['grid'] == 'none'
                for q in (dl, d2)
            ),
            (dl, d2),
        )
        page.tap('.fl-acts [data-k=follow]')
        page.wait_for_timeout(300)
        check('flights: phone without console errors', not errs, errs[:4])
        ctx.close()

        # over the 3D streets: painted after the buildings, so not hidden by them
        s = sky()
        s['list'] = [['c0ffee', 52.0716, 5.1232, 420, 0, 200, 0, 'PHHEL', 'PH-HEL', 'EC35', 'A7', '1000', 0]]
        ctx, page, errs, net = flights_page(
            s, 900, 640, look='photo', view='16.6/52.0705/5.1225/-20/60', real=True
        )
        ev = page.evaluate
        page.wait_for_function(SHOWN, arg=1, timeout=200000)
        page.wait_for_function(
            "__w.photo.city.C.state === 'ready' && !__w.photo.city.busy && !!__w.map.getLayer('photo-life')",
            timeout=240000,
        )
        page.wait_for_timeout(5000)
        od = ev("__w.map.getLayersOrder().filter((l) => l.startsWith('photo-') || l === 'live-flights')")
        w = ev(AT, 'c0ffee')
        a = shot(page, '55_flights_streets')
        ev("__w.flights.layer.L.on = false; __w.map.triggerRepaint()")
        page.wait_for_timeout(3500)
        b = shot(page)
        n, _ = changed(a, b, (w['x'] - 30, w['y'] - 30, w['x'] + 30, w['y'] + 30))
        check(
            'flights: over the 3D streets a low helicopter is painted in front of the roofs',
            od[-1] == 'live-flights' and len(od) >= 3 and n > 120,
            {'order': od, 'pixels': n},
        )
        check('flights: streets without console errors', not errs, errs[:4])
        ctx.close()

        # the real relay in its own process, fed by tests/feed_stub.mjs, and the page reading it across origins
        for stub, name in (('ok', 'adsb.fi'), ('busy', 'adsb.lol')):
            port = 8790 + (stub == 'busy')
            proc = subprocess.Popen(
                [
                    'node',
                    '--import',
                    os.path.join(ROOT, 'tests', 'feed_stub.mjs'),
                    os.path.join(ROOT, 'relay', 'flights.mjs'),
                ],
                env={**os.environ, 'PORT': str(port), 'STUB': stub},
                stdout=subprocess.PIPE,
            )
            try:
                proc.stdout.readline()
                s = sky()
                ctx, page, errs, net = flights_page(s, flightsRelay=f'http://127.0.0.1:{port}')
                ev = page.evaluate
                page.wait_for_function(SHOWN, arg=3, timeout=90000)
                ev("__w.flights.setOpen(true)")
                page.wait_for_timeout(400)
                check(
                    f'flights: page and relay work together across origins, source {name}'
                    + (' after the first feed refused' if stub == 'busy' else ''),
                    '3 aircraft' in text('.fl-state')
                    and text('.fl-src') == name
                    and 'Private flight' in text('.fl-list')
                    and 'SECRET' not in text('#flights')
                    and not errs,
                    (text('.fl-state'), text('.fl-src'), errs[:3]),
                )
                ctx.close()
            finally:
                proc.terminate()

    # ------------------------------------------------------------------ mobile
    if want('mobile'):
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
        page.wait_for_function(
            "/stories/.test(document.getElementById('newsStatus').textContent)", timeout=30000
        )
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

    browser.close()

fails = [r for r in results if not r[1]]
print(
    f'\n{len(results) - len(fails)}/{len(results)} passed'
    + (f'; FAILED: {[f[0] for f in fails]}' if fails else '')
)
sys.exit(1 if fails else 0)
