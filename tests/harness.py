"""What every group of browser tests uses: the site on a local server, every outside service replaced by a stand-in,
and small measuring tools. Nothing here reaches the internet."""

import warnings

warnings.filterwarnings('ignore', category=DeprecationWarning)
import functools
import http.server
import io
import json
import math
import os
import re
import subprocess
import sys
import threading
import time

from PIL import Image, ImageChops, ImageStat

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


def node_checks(name, *args):
    """the checks that need no browser: tests/<name>_check.mjs prints one JSON line for each, and ends with 0 if it got to its end"""
    r = subprocess.run(
        ['node', os.path.join(ROOT, 'tests', f'{name}_check.mjs'), *args], capture_output=True, text=True
    )
    for line in r.stdout.splitlines():
        check(*json.loads(line))
    check(f'{name}: the checks without a browser ran to their end', r.returncode == 0, r.stderr[-300:])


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


from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse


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
            if net.get('lent') and m[1] == '14':  # a street plan of Utrecht, wherever the map looks
                f = os.path.join(ROOT, 'tests', 'real-tiles', '14', '8425', '5406.pbf')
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
    page.route('**/assets/starship*.glb', route_glb)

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
    setup=None,
    **ctx_opts,
):
    """setup(page): routes of the test's own, which go before the usual stand-ins"""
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
    if setup:
        setup(page)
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


HOME = (1.2834, 103.8607)  # lat, lon — the open square in the fixture's tower block
