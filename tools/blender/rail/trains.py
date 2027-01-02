"""The cars of the three trains, modelled after photographs of 1:120 models at the size of the real ones: 3.2 m wide, 3.7 m high, four
double doors on a side, 138 m for six cars. The shapes are the same for all three; their paint (paint.py) differs.

Frame as for the buses: x to the left, y backwards, z up from the top of the rails; the nose at y = 0. Everything painted or plain lies
on the picture sheet (`sheet`), what is indoors carries its light in its colours (`inside`), the panes are `glass`."""

import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'buses'))
import paint
from body import Kit, Shell, rrect, table, unit

FLOOR, HEAD = 1.10, 3.18  # floor and ceiling indoors
GRIP, CEIL, WALL, DARK, LAMP = (
    (0.62, 0.63, 0.64),
    (0.74, 0.74, 0.72),
    (0.60, 0.60, 0.57),
    (0.035, 0.036, 0.04),
    (3.0, 3.0, 2.9),
)
SEAT = dict(cab=(0.42, 0.05, 0.055), mid=(0.05, 0.16, 0.26))
BOGIE = dict(cab=(3.9, 19.5), mid=(3.3, 18.9))
WHEEL = 0.43


def half(z):
    return float(np.interp(z, (0.86, 1.02, 2.05, 3.05), (1.575, 1.60, 1.60, 1.53)))


def turn(axis, a):
    c, s = math.cos(a), math.sin(a)
    return np.array(
        {'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis], float
    )


def stamp(to, src, at=(0, 0, 0), R=None, part=None):
    """a copy of another kit's faces, turned and moved"""
    R = np.eye(3) if R is None else R
    at = np.asarray(at, float)
    for (p, m), tris in src.data.items():
        for pts, n, uv, c in tris:
            q, k = [R @ np.asarray(a, float) + at for a in pts], [R @ np.asarray(a, float) for a in n]
            if np.linalg.det(R) < 0:
                q, k, uv = q[::-1], k[::-1], uv[::-1]
            to.tri((part or p, m), q, k, uv, c)


def bogie(detail=True):
    """two axles 2.5 m apart about y = 0, frames outside the wheels, as under the models"""
    k = Kit()
    one = Kit()
    if detail:
        r = WHEEL
        one.lathe(
            ('b', 'steel'),
            [(0.79, 0.0), (0.79, 0.10), (0.755, 0.12), (0.752, 0.30), (0.785, 0.34), (0.785, r - 0.012)],
            seg=28,
        )
        one.lathe(('b', 'tread'), [(0.785, r - 0.012), (0.775, r), (0.68, r + 0.004)], seg=28)
        one.lathe(
            ('b', 'steel'),
            [(0.68, r + 0.004), (0.672, r + 0.028), (0.655, r + 0.028), (0.648, r - 0.03), (0.648, 0.1)],
            seg=28,
        )
        for y in (-1.25, 1.25):
            stamp(k, one, (0, y, WHEEL), part='b')
            stamp(k, one, (0, y, WHEEL), turn('z', math.pi), part='b')
            k.tube(('b', 'bogie'), [(-0.66, y, WHEEL), (0.66, y, WHEEL)], 0.085, seg=8)
            k.box(('b', 'bogie'), (0.25 * np.sign(y), y * 0.62, 0.50), (0.72, 0.62, 0.52), r=0.05)
    else:
        for y in (-1.25, 1.25):
            for s in (-1, 1):
                k.tube(('b', 'steel'), [(s * 0.66, y, WHEEL), (s * 0.79, y, WHEEL)], WHEEL, seg=10, caps=True)
    frame = [
        (-1.72, 0.60),
        (-1.72, 0.40),
        (-1.46, 0.30),
        (-1.04, 0.30),
        (-0.86, 0.46),
        (-0.50, 0.36),
        (0.50, 0.36),
        (0.86, 0.46),
        (1.04, 0.30),
        (1.46, 0.30),
        (1.72, 0.40),
        (1.72, 0.60),
        (1.30, 0.72),
        (0.55, 0.66),
        (-0.55, 0.66),
        (-1.30, 0.72),
    ]
    for s in (-1, 1):
        k.prism(('b', 'bogie'), frame, 1.02, 0.90, lambda a, b, y, s=s: (s * y, a, b))
        if not detail:
            continue
        for y in (-1.25, 1.25):
            k.box(('b', 'bogie'), (s * 1.06, y, WHEEL), (0.16, 0.30, 0.30), r=0.03)
            k.tube(('b', 'under'), [(s * 1.12, y, WHEEL), (s * 1.17, y, WHEEL)], 0.105, seg=12, caps=True)
            for d in (-0.27, 0.27):
                k.tube(
                    ('b', 'rubber'),
                    [(s * 1.05, y + d, 0.42), (s * 1.05, y + d, 0.66)],
                    [0.075, 0.055],
                    seg=8,
                    caps=True,
                )
        k.tube(
            ('b', 'rubber'),
            [(s * 0.95, 0, 0.62), (s * 0.95, 0, 0.70), (s * 0.95, 0, 0.78), (s * 0.95, 0, 0.86)],
            [0.20, 0.25, 0.25, 0.20],
            seg=14,
        )
        k.tube(('b', 'grille'), [(s * 1.10, 0.36, 0.46), (s * 1.10, 0.42, 0.84)], 0.034, seg=7, caps=True)
        k.box(('b', 'bogie'), (s * 1.10, -0.35, 0.52), (0.10, 0.34, 0.14), r=0.02)
        # the shoe that takes the current from the third rail beside the track
        k.box(('b', 'dark'), (s * 1.16, 0.0, 0.33), (0.12, 0.62, 0.12), r=0.02)
        k.box(('b', 'shoe'), (s * 1.34, 0.0, 0.30), (0.26, 0.24, 0.035), r=0.008)
    if detail:
        k.box(('b', 'bogie'), (0, 0, 0.56), (1.84, 0.46, 0.22), r=0.03)
    return k


def under(k, part, kind, n):
    """boxes with the machinery between the bogies, never two alike beside each other"""
    k.box((part, 'under'), (0, n / 2 + (0.25 if kind == 'cab' else 0), 0.84), (2.9, n - 0.9, 0.16), skip='Z')
    b0, b1 = BOGIE[kind][0] + 2.2, BOGIE[kind][1] - 2.2
    plan = [(0.0, 2.1, 0.30), (2.35, 1.0, 0.36), (3.6, 2.5, 0.26), (6.5, 1.4, 0.34), (8.15, 2.6, 0.28)]
    for i, (a, w, z) in enumerate(plan):
        if b0 + a + w > b1 + 0.1:
            continue
        for s in (-1, 1):
            k.box(
                (part, 'under'),
                (s * 0.86, b0 + a + w / 2, (z + 0.78) / 2),
                (1.12, w, 0.78 - z),
                r=0.035,
            )
            if i % 2:
                for j in range(4):
                    k.box(
                        (part, 'grille'),
                        (s * 1.425, b0 + a + w / 2, z + 0.10 + 0.09 * j),
                        (0.02, w * 0.8, 0.045),
                        skip='x' if s > 0 else 'X',
                    )
            else:
                k.box((part, 'dark'), (s * 1.43, b0 + a + w * 0.5, z + 0.24), (0.03, 0.10, 0.06), r=0.01)


def roof(k, part, n, cab, detail=True):
    """two cooling units, one towards either end, long ribs between them"""
    for y in (4.6 if cab else 3.6, n - 3.6):
        place = lambda a, b, d, y=y: (b * 0.0 + a, y + d, b)
        shape = [(-1.06, 3.50), (-0.92, 3.80), (0.92, 3.80), (1.06, 3.50)]
        k.prism((part, 'unit'), shape, -1.7, 1.7, place)
        if detail:
            for s in (-1, 1):
                for q in (-0.85, 0.85):
                    k.box((part, 'grille'), (s * 0.45, y + q, 3.805), (0.66, 1.1, 0.02), skip='z')
                    k.tube(
                        (part, 'dark'),
                        [(s * 0.45, y + q, 3.81), (s * 0.45, y + q, 3.835)],
                        [0.27, 0.25],
                        seg=14,
                        caps=True,
                    )
    if detail:
        for s in (-1, 1):
            for x, z in ((0.62, 3.662), (1.10, 3.565)):
                k.box((part, 'roof'), (s * x, n / 2, z), (0.035, n - 12.5, 0.035), skip='z')


def face(k, part, detail=True):
    """coupler, climbing stops and the curved bar that pushes things off the track"""
    k.box((part, 'dark'), (0, 0.45, 0.74), (2.2, 0.7, 0.34))
    if detail:
        k.box((part, 'coupler'), (0, -0.10, 0.60), (0.46, 0.34, 0.28), r=0.03)
        k.box((part, 'coupler'), (0, -0.22, 0.60), (0.30, 0.16, 0.20), r=0.04)
        k.tube((part, 'dark'), [(0, 0.1, 0.60), (0, 0.9, 0.62)], 0.09, seg=8)
        for s in (-1, 1):
            k.box((part, 'grille'), (s * 0.28, -0.08, 0.60), (0.08, 0.22, 0.22), r=0.02)
            for j in range(4):
                k.box(
                    (part, 'trim'),
                    (s * 1.06, -0.02, 0.655 + 0.055 * j),
                    (0.50, 0.30, 0.032),
                    r=0.01,
                )
            k.box((part, 'trim'), (s * 1.06, 0.15, 0.74), (0.40, 0.36, 0.20))
    path = [
        (1.56, 0.95, 0.90),
        (1.50, 0.55, 0.66),
        (1.30, 0.16, 0.47),
        (0.95, -0.10, 0.37),
        (0.5, -0.20, 0.34),
    ]
    path = path + [(-x, y, z) for x, y, z in path[::-1]]
    rows = []
    for i, p in enumerate(path):
        p = np.array(p)
        d = unit(np.array(path[min(len(path) - 1, i + 1)]) - np.array(path[max(0, i - 1)]))
        out = unit(np.cross(d, (0, 0, 1)))
        if out[1] > 0:
            out = -out
        up = np.array((0, 0, 1.0))
        rows.append(
            [
                p + out * a + up * b
                for a, b in (
                    (0, -0.10),
                    (0.035, -0.07),
                    (0.035, 0.07),
                    (0, 0.10),
                    (-0.05, 0.10),
                    (-0.05, -0.10),
                )
            ]
        )
    k.grid((part, 'valance'), rows, closed=True, flip=True)


def gangway(k, part, y, s):
    """the passage to the next car: black folds round an opening; s: which way it leads"""
    for j in range(3):
        o = 0.02 * (j % 2)
        rim = lambda w, lo, hi: [(-w, lo), (w, lo), (w, hi), (-w, hi)]
        a, b = rim(1.02 - o, 0.98 + o, 3.20 - o), rim(0.78, 1.10, 3.06)
        y0, y1 = y + s * 0.10 * j, y + s * 0.10 * (j + 1)
        for e in range(4):
            p, q, u, v = a[e], a[(e + 1) % 4], b[(e + 1) % 4], b[e]
            at = lambda c, d: np.array((c[0], d, c[1]))
            out = unit(np.array(((p[0] + q[0]) / 2, 0, (p[1] + q[1]) / 2 - 2.08)))
            k.quad((part, 'rubber'), [at(p, y0), at(q, y0), at(q, y1), at(p, y1)], [out] * 4)
            k.quad((part, 'inside'), [at(v, y0), at(u, y0), at(u, y1), at(v, y1)], [-out] * 4, c=DARK)
            k.quad(
                (part, 'rubber'), [at(p, y1), at(q, y1), at(u, y1), at(v, y1)], [np.array((0, s, 0.0))] * 4
            )


def shell(kind, k, part='body', holes=True):
    cab = kind == 'cab'
    n = paint.CAB if cab else paint.MID
    s = Shell(
        k,
        n,
        half,
        table([(0.86, 0.05), (1.20, 0.0), (1.66, 0.03), (3.05, 0.46)]) if cab else lambda z: 0.0,
        lambda z: 0.0,
        3.05,
        3.70,
        (0.40, 3.2) if cab else (0.03, 9),
        (0.03, 9),
        skirt=0.90,
        roof=(0.42, 0.62 if cab else 0.03, 0.03),
        crown=0.12,
    )
    s.zs = [0.90, 1.02, 1.22, 1.45, 1.66, 2.05, 2.45, 2.80, 3.05]
    for which in ('left', 'right'):
        regions = []
        if holes:
            for m in paint.DOORS[kind]:
                regions.append((rrect(m - 0.72, m + 0.72, 1.055, 3.0, 0.012, 1), 'livery', 0.035))
                for e in (-1, 1):
                    regions.append(
                        (rrect(m + e * 0.36 - 0.17, m + e * 0.36 + 0.17, 1.835, 2.76, 0.07, 4), 'glass', 0.05)
                    )
            for m in paint.PANES[kind]:
                for e in (-1, 1):
                    regions.append(
                        (
                            rrect(m + e * 0.62 - 0.565, m + e * 0.62 + 0.565, 2.01, 2.76, 0.075, 4),
                            'glass',
                            0.02,
                        )
                    )
            if cab:
                a, b = paint.CABDOOR
                regions.append((rrect(a, b, 1.055, 3.0, 0.012, 1), 'livery', 0.03))
                regions.append((rrect(a + 0.135, b - 0.135, 1.935, 2.825, 0.04, 3), 'glass', 0.045))
        s.skin(
            which, regions, paint.uv(which if cab else 'mid'), lining=(FLOOR, 3.05, WALL) if holes else None
        )
    dark = lambda *_: paint.patch('dark')
    if cab:
        regions = [(paint.wing(e, *paint.WING), 'glass', 0.025) for e in (-1, 1)] if holes else []
        s.skin('front', regions, paint.uv('front'), lining=(FLOOR, 3.05, DARK) if holes else None)
    for which in ('back',) if cab else ('front', 'back'):
        hole = [(rrect(-0.90, 0.90, 1.04, 3.04, 0.05, 2), None)] if holes else []
        s.skin(which, hole, dark, lining=(FLOOR, 3.05, WALL) if holes else None)
    s.dome(lambda *_: paint.patch('roof'), rows=5 if holes else 3, lining=(HEAD, CEIL) if holes else None)
    return s


def seats(k, kind, a, b):
    """a bench for seven along either wall, each place a little hollow"""
    n = 7
    tone = SEAT[kind]
    for s in (-1, 1):
        prof = [
            (1.08, 1.42),
            (1.06, 1.50),
            (1.10, 1.545),
            (1.40, 1.525),
            (1.455, 1.60),
            (1.50, 1.98),
            (1.52, 2.02),
            (1.56, 2.02),
        ]
        rows = []
        for y in np.linspace(a, b, n * 4 + 1):
            t = (y - a) / (b - a) * n
            dip = 0.5 - 0.5 * math.cos(2 * math.pi * t)
            rows.append(
                [
                    (s * (x + 0.018 * dip * (i > 3)), y, z - 0.022 * dip * (1 < i < 5))
                    for i, (x, z) in enumerate(prof)
                ]
            )
        k.grid(('body', 'inside'), rows, c=tone, flip=s > 0)
        k.box(
            ('body', 'inside'), (s * 1.34, (a + b) / 2, 1.26), (0.36, b - a - 0.1, 0.30), (0.30, 0.31, 0.32)
        )
        for y in (a - 0.04, b + 0.04):  # the screen at either end, and its rail
            k.box(('body', 'inside'), (s * 1.33, y, 1.72), (0.42, 0.03, 0.80), (0.46, 0.50, 0.52))
            k.tube(('body', 'inside'), [(s * 1.10, y, 1.32), (s * 1.10, y, 3.14)], 0.017, GRIP, seg=6)
        k.tube(
            ('body', 'inside'),
            [(s * 1.10, a - 0.04, 2.93), (s * 1.10, b + 0.04, 2.93)],
            0.016,
            GRIP,
            seg=5,
        )
        for y in np.arange(a + 0.3, b - 0.1, 0.56):
            k.box(('body', 'inside'), (s * 1.10, y, 2.80), (0.014, 0.035, 0.22), (0.10, 0.10, 0.11))
            k.box(('body', 'inside'), (s * 1.10, y, 2.66), (0.022, 0.13, 0.085), (0.52, 0.52, 0.50), r=0.01)


def inside(k, kind, n):
    cab = kind == 'cab'
    y0 = 2.45 if cab else 0.0
    c = ('body', 'inside')
    # the floor in strips, so that it can carry light from the doors
    ys, xs = np.arange(0.3, n + 0.01, 0.475), np.linspace(-1.56, 1.56, 9)
    k.grid(c, [[(x, y, FLOOR) for x in xs] for y in ys], c=(0.20, 0.215, 0.23))
    doors, panes = paint.DOORS[kind], paint.PANES[kind]
    for m in panes:
        seats(k, kind, m - 2.0, m + 2.0)
    for m in doors:
        k.tube(c, [(0, m, FLOOR), (0, m, HEAD)], 0.019, GRIP, seg=7)
        for s in (-1, 1):
            k.box(c, (s * 1.40, m, 3.06), (0.16, 1.5, 0.16), (0.70, 0.70, 0.68), turn=np.eye(3))
            k.box(c, (s * 1.315, m, 3.05), (0.012, 1.1, 0.10), (0.20, 0.42, 0.30))
    for s in (-1, 1):  # lamps along the ceiling
        for a in np.arange(y0 + 0.5, n - 1.4, 1.9):
            k.box(c, (s * 0.52, a + 0.85, HEAD - 0.008), (0.15, 1.7, 0.016), LAMP, skip='Z')
    k.box(c, (0, (y0 + n) / 2, HEAD - 0.03), (0.34, n - y0 - 0.8, 0.05), (0.62, 0.62, 0.61), skip='Z')
    if cab:  # the wall behind the driver, the desk and the seat
        for a, b, lo, hi in (
            (-1.52, -0.42, FLOOR, 3.04),
            (0.42, 1.52, FLOOR, 3.04),
            (-0.42, 0.42, 3.02, 3.04),
            (-1.25, 1.25, 3.04, 3.30),
        ):
            k.box(c, ((a + b) / 2, y0, (lo + hi) / 2), (b - a, 0.05, hi - lo), (0.50, 0.50, 0.48))
        k.box(c, (0, y0 - 0.01, 2.05), (0.86, 0.03, 1.92), (0.36, 0.37, 0.37))
        k.box(c, (0, 0.86, 1.52), (2.9, 0.62, 0.86), DARK, r=0.06)
        k.box(c, (-0.75, 0.98, 2.02), (0.9, 0.10, 0.26), (0.05, 0.055, 0.06), turn=turn('x', -0.5))
        k.box(c, (-0.75, 1.70, 1.60), (0.48, 0.46, 0.12), (0.06, 0.065, 0.08), r=0.03)
        k.box(c, (-0.75, 1.94, 1.98), (0.46, 0.12, 0.72), (0.06, 0.065, 0.08), r=0.03)


def car(kind):
    """the car as it is seen up close, and two lighter ones"""
    k = Kit()
    cab = kind == 'cab'
    n = paint.CAB if cab else paint.MID
    shell(kind, k)
    inside(k, kind, n)
    gangway(k, 'body', n - 0.02, 1)
    if not cab:
        gangway(k, 'body', 0.02, -1)
    else:
        face(k, 'body')
    under(k, 'body', kind, n)
    roof(k, 'body', n, cab)
    b = bogie()
    for y in BOGIE[kind]:
        stamp(k, b, (0, y, 0), part='body')
    if cab:  # rails to hold on to beside the driver's door
        for s in (-1, 1):
            for y in (paint.CABDOOR[0] - 0.07, paint.CABDOOR[1] + 0.07):
                k.tube(
                    ('body', 'steel'),
                    [(s * 1.60, y, 1.15), (s * 1.655, y, 1.19), (s * 1.655, y, 1.92), (s * 1.60, y, 1.96)],
                    0.014,
                    seg=6,
                )
    shell(kind, far := Kit(), 'far', holes=False)
    stamp(k, far, part='far')
    under(k, 'far', kind, n)
    roof(k, 'far', n, cab, False)
    if cab:
        face(k, 'far', False)
    b = bogie(False)
    for y in BOGIE[kind]:
        stamp(k, b, (0, y, 0), part='far')
    speck(k, kind, n)
    return k


def speck(k, kind, n):
    """the car on the horizon: the sides from the sheet, ends and roof"""
    cab = kind == 'cab'
    for s, which in ((1, 'left'), (-1, 'right')):
        uv = paint.uv(which if cab else 'mid')
        zs = (0.90, 2.05, 3.05)
        for a, b in zip(zs, zs[1:]):
            nose = lambda z: float(np.interp(z, (1.66, 3.05), (0.3, 0.75))) if cab else 0.0
            p = [
                (s * half(a), nose(a), a),
                (s * half(a), n, a),
                (s * half(b), n, b),
                (s * half(b), nose(b), b),
            ]
            k.quad(('speck', 'livery'), p, [np.array((s, 0, 0.0))] * 4, [uv(q[1], q[2]) for q in p])
        top = [
            (s * 1.53, 0.75 if cab else 0, 3.05),
            (s * 1.53, n, 3.05),
            (s * 1.05, n, 3.58),
            (s * 1.05, 0.95 if cab else 0, 3.58),
        ]
        k.quad(('speck', 'roof'), top, [unit((s, 0, 1.0))] * 4)
    k.quad(
        ('speck', 'roof'),
        [
            (-1.05, 0.95 if cab else 0, 3.58),
            (1.05, 0.95 if cab else 0, 3.58),
            (1.05, n, 3.58),
            (-1.05, n, 3.58),
        ],
        [(0, 0, 1.0)] * 4,
    )
    uv = paint.uv('front')
    if cab:
        p = [(-1.55, 0.15, 0.9), (1.55, 0.15, 0.9), (1.58, 0.15, 1.66), (-1.58, 0.15, 1.66)]
        k.quad(('speck', 'livery'), p, [np.array((0, -1.0, 0))] * 4, [uv(q[0], q[2]) for q in p])
        p = [(-1.58, 0.15, 1.66), (1.58, 0.15, 1.66), (1.45, 0.6, 3.05), (-1.45, 0.6, 3.05)]
        k.quad(('speck', 'livery'), p, [unit((0, -1.0, 0.3))] * 4, [uv(q[0], q[2]) for q in p])
    k.box(('speck', 'under'), (0, n / 2, 0.56), (2.5, n - 2, 0.68), skip='Z')
