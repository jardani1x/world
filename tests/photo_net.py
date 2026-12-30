"""Offline stand-ins for the photo view's tile services: satellite and night-light pictures cut from the site's own NASA
Earth textures, elevation from the relief, and real OpenStreetMap tiles of Utrecht (tests/real-tiles)."""

import io
import math
import os
import re

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
_c = {}


def _img(name, mode):
    if name not in _c:
        _c[name] = np.asarray(
            Image.open(os.path.join(ROOT, 'assets', 'photo', 'earth', name + '.webp')).convert(mode)
        )
    return _c[name]


def _grid(z, x, y, n=256):
    px = (np.arange(n) + 0.5) / n
    lon = (x + px) / 2**z * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (y + px) / 2**z))))
    return lon, lat


def _sample(a, lon, lat):
    h, w = a.shape[:2]
    fx = (lon + 180) / 360 * w - 0.5
    fy = (90 - lat) / 180 * h - 0.5
    x0 = np.floor(fx).astype(int)
    y0 = np.floor(fy).astype(int)
    tx = (fx - x0)[None, :]
    ty = (fy - y0)[:, None]
    if a.ndim == 3:
        tx, ty = tx[..., None], ty[..., None]
    g = lambda yy, xx: a[np.clip(yy, 0, h - 1)][:, xx % w].astype(np.float32)
    return (g(y0, x0) * (1 - tx) + g(y0, x0 + 1) * tx) * (1 - ty) + (
        g(y0 + 1, x0) * (1 - tx) + g(y0 + 1, x0 + 1) * tx
    ) * ty


def picture(kind, z, x, y):
    f = os.path.join(ROOT, 'tests', 'real-tiles', str(z), str(x), f'{y}.jpg')
    if kind == 'satellite' and os.path.exists(f):
        return open(f, 'rb').read()  # drawn by tests/make_satellite.mjs, not a real picture
    lon, lat = _grid(z, x, y)
    a = _sample(_img('day_4k', 'RGB') if kind != 'lights' else _img('night_4k', 'RGB'), lon, lat)
    if kind == 'satellite' and z >= 9:  # 10 m texture so close views are not one flat colour
        a = np.full_like(a, 0) + np.array([104, 112, 92], np.float32)
        rng = np.random.default_rng((z * 7919 + x) * 104729 + y)
        n = np.zeros((256, 256), np.float32)
        for c, g in ((8, 10), (24, 9), (86, 7), (256, 5)):
            n += np.asarray(
                Image.fromarray(rng.normal(0, g, (c, c)).astype(np.float32)).resize((256, 256), Image.BICUBIC)
            )
        a = a + n[..., None] * np.array([1.1, 1, 0.8], np.float32)
    b = io.BytesIO()
    Image.fromarray(a.clip(0, 255).astype(np.uint8)).save(b, 'JPEG', quality=88)
    return b.getvalue()


def elevation(z, x, y, hilly=False):
    """an 1800 m ridge near 46 N 8 E for the terrain test; flat elsewhere, or rolling hills of about 30 m (made up) for the driving test"""
    lon, lat = _grid(z, x, y)
    L, A = np.meshgrid(lon, lat)
    m = (
        1800
        * np.exp(-(((L - 8) / 0.5) ** 2 + ((A - 46) / 0.35) ** 2))
        * (0.7 + 0.3 * np.sin(L * 60) * np.sin(A * 80))
    )
    v = (
        m
        + 32768
        + (100 + 16 * np.sin(L * 640) * np.cos(A * 1100) + 9 * np.sin(L * 1500 + A * 1700) if hilly else 0)
    )
    b = io.BytesIO()
    Image.fromarray(np.dstack([v // 256, v % 256, (v % 1) * 256]).astype(np.uint8)).save(b, 'PNG')
    return b.getvalue()


def wire_photo(page, net):
    H = {'access-control-allow-origin': '*'}
    net.setdefault('photo', {'satellite': 0, 'marble': 0, 'lights': 0, 'terrain': 0})
    net.setdefault('photo_fail', set())

    def go(kind, rx):
        def h(route):
            m = re.search(rx, route.request.url)
            net['photo'][kind] += 1
            if kind in net['photo_fail'] or not m:
                return route.fulfill(status=503, body='busy', headers=H)
            a, b, c = map(int, m.groups())
            z, x, y = (a, b, c) if kind == 'terrain' else (a, c, b)
            route.fulfill(
                body=elevation(z, x, y, net.get('hilly')) if kind == 'terrain' else picture(kind, z, x, y),
                headers={**H, 'content-type': 'image/png' if kind == 'terrain' else 'image/jpeg'},
            )

        return h

    page.route('https://tiles.maps.eox.at/**', go('satellite', r'/g/(\d+)/(\d+)/(\d+)\.jpg'))
    page.route('**/BlueMarble_ShadedRelief_Bathymetry/**', go('marble', r'/(\d+)/(\d+)/(\d+)\.jpeg'))
    page.route('**/VIIRS_CityLights_2012/**', go('lights', r'/(\d+)/(\d+)/(\d+)\.jpg'))
    page.route(
        'https://s3.amazonaws.com/elevation-tiles-prod/**',
        go('terrain', r'/terrarium/(\d+)/(\d+)/(\d+)\.png'),
    )
