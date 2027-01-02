"""A station above the street, in bays of 11.4 m (two doors of a train): the platform's edge with its half-height doors, the platform
between, a vaulted roof over everything, and the hall underneath. The site stretches the pieces to the real distance between the tracks.

Frames: x to the right, y along (0 … BAY), z up from the top of the rails. `edge` is measured from the middle of its track, the others from
the middle of the platform. Nominal: the tracks 16 m apart. What lies within KEEP of the middle keeps its size."""

import math

import ground
import numpy as np
from body import Kit, unit
from track import EDGE, PALE, PARAPET, SOFFIT, STEEL, plain_uv, sweep

BAY, GAP, KEEP, FLOOR = 11.4, 16.0, 1.7, 1.08
LIP, DEEP = (
    1.70,
    3.70,
)  # where the platform begins and where the edge piece ends, from the middle of the track
HALF = GAP / 2 - DEEP  # half the platform's middle piece
ROOF = GAP / 2 + EDGE + 0.25  # from the middle to the columns
DOORS = (2.85, 8.55)
WHITE, INK, GLASS, YELLOW, TEAL, WOOD = (
    (0.80, 0.81, 0.80),
    (0.035, 0.036, 0.04),
    (0.035, 0.050, 0.055),
    (0.85, 0.60, 0.05),
    (0.05, 0.22, 0.24),
    (0.24, 0.13, 0.065),
)
TILE = (0.92, 0.90, 0.86)


def pane(k, part, a, b, x, lo, hi, tone=(0.42, 0.50, 0.50)):
    """clear glass, seen from both sides"""
    for s in (-1, 1):
        q = [(x + s * 0.006, a, lo), (x + s * 0.006, b, lo), (x + s * 0.006, b, hi), (x + s * 0.006, a, hi)]
        k.quad((part, 'clear'), q, [np.array((s, 0, 0.0))] * 4, None, tone)


def edge():
    k = Kit()
    key = ('edge', 'kit')
    # below the lip a wall set back, then the lip itself and the floor as far as the middle piece
    sweep(k, key, [(2.28, -0.50), (2.28, 0.80), (1.80, 0.86)], 'wall', 2, (0.80, 0.79, 0.76), v0=0.5)
    sweep(k, key, [(1.80, 0.86), (LIP, 0.90), (LIP, FLOOR)], 'wall', 2, PALE, v0=2.5)
    sweep(k, key, [(LIP, FLOOR), (2.02, FLOOR)], 'wall', 2, (0.66, 0.65, 0.63), v0=3.2)
    sweep(k, key, [(2.02, FLOOR), (2.72, FLOOR)], 'floor', 2, TILE, v0=0.0)
    sweep(k, key, [(2.72, FLOOR + 0.002), (3.02, FLOOR + 0.002)], 'tactile', 2, (1, 1, 1))
    sweep(k, key, [(3.02, FLOOR), (DEEP, FLOOR)], 'floor', 2, TILE, v0=1.0)
    # the doors that stand on the edge
    x, top = 2.16, FLOOR + 1.42
    b = lambda y0, y1, z0, z1, d, m, c, r=0.0: k.box(
        ('edge', m), (x, (y0 + y1) / 2, (z0 + z1) / 2), (d, y1 - y0, z1 - z0), c, r=r
    )
    for m in DOORS:
        for s in (-1, 1):
            o = sorted((m + s * 0.98, m + s * 1.52))  # the case that the leaf slides into
            b(*o, FLOOR, top + 0.05, 0.22, 'zinc', (0.60, 0.62, 0.63), 0.02)
            k.box(
                ('edge', 'paint'),
                (x + 0.113, sum(o) / 2, top - 0.25),
                (0.006, 0.30, 0.22),
                (0.10, 0.34, 0.20),
            )
            k.box(
                ('edge', 'lamp'), (x, sum(o) / 2, top + 0.085), (0.07, 0.09, 0.07), (0.9, 0.45, 0.08), r=0.02
            )
            o = sorted((m + s * 0.02, m + s * 0.98))  # the leaf
            b(o[0], o[1], FLOOR + 0.02, FLOOR + 0.20, 0.05, 'zinc', STEEL)
            b(o[0], o[1], top - 0.09, top, 0.06, 'zinc', STEEL)
            for q in o:
                b(q - 0.03, q + 0.03, FLOOR + 0.02, top, 0.055, 'zinc', STEEL)
            pane(k, 'edge', o[0] + 0.03, o[1] - 0.03, x, FLOOR + 0.20, top - 0.09)
            k.box(
                ('edge', 'paint'),
                (x + 0.02, m + s * 0.30, FLOOR + 0.95),
                (0.03, 0.16, 0.16),
                (0.55, 0.04, 0.05),
            )
    for a, c in ((0, 1.33), (4.37, 7.03), (10.07, BAY)):
        b(a, c, FLOOR, FLOOR + 0.16, 0.10, 'zinc', STEEL)
        b(a, c, top - 0.07, top, 0.10, 'zinc', STEEL)
        pane(k, 'edge', a, c, x, FLOOR + 0.16, top - 0.07)
        for q in np.linspace(a, c, 3)[1:-1] if c - a > 2 else ():
            b(q - 0.03, q + 0.03, FLOOR, top, 0.09, 'zinc', STEEL)
    # the name of the station, hung from the roof, readable from the train and from the platform
    for y in (5.7 - 1.35, 5.7 + 1.35):
        k.tube(('edge', 'zinc'), [(2.72, y, 4.0), (2.72, y, 6.1)], 0.022, STEEL, seg=6)
    k.box(('edge', 'plain'), (2.72, 5.7, 3.78), (0.13, 3.34, 0.56), INK)
    for s in (-1, 1):
        q = [
            (2.72 + s * 0.07, 5.7 - 1.62, 3.53),
            (2.72 + s * 0.07, 5.7 + 1.62, 3.53),
            (2.72 + s * 0.07, 5.7 + 1.62, 4.03),
            (2.72 + s * 0.07, 5.7 - 1.62, 4.03),
        ]
        uv = [(0, 0), (1, 0), (1, 1), (0, 1)] if s > 0 else [(1, 0), (0, 0), (0, 1), (1, 1)]
        k.quad(('edge', 'sign'), q, [np.array((s, 0, 0.0))] * 4, uv)
    return k


def bench(k, part, y):
    """two rows of steel seats, back to back"""
    for s in (-1, 1):
        for i in range(4):
            a = y - 1.1 + 0.55 * i
            k.box((part, 'zinc'), (s * 0.34, a + 0.275, FLOOR + 0.43), (0.42, 0.50, 0.035), STEEL, r=0.012)
            k.box((part, 'zinc'), (s * 0.115, a + 0.275, FLOOR + 0.68), (0.035, 0.50, 0.42), STEEL, r=0.012)
            k.tube(
                (part, 'zinc'),
                [(s * 0.12, a, FLOOR + 0.62), (s * 0.50, a, FLOOR + 0.62)],
                0.014,
                STEEL,
                seg=5,
            )
    for a in (y - 0.75, y + 0.75):
        k.box((part, 'zinc'), (0, a, FLOOR + 0.22), (0.10, 0.10, 0.44), STEEL)
        k.box((part, 'zinc'), (0, a, FLOOR + 0.39), (0.84, 0.07, 0.05), STEEL)


def floor(k, part, hole=None):
    key = (part, 'kit')
    xs = [-HALF, -3.0, -KEEP, 0.0, KEEP, 3.0, HALF]
    for i in range(len(xs) - 1):
        a, b = xs[i], xs[i + 1]
        mid = abs((a + b) / 2) < KEEP
        for y0, y1 in ((0, BAY),) if not (hole and mid) else ((0, hole[0]), (hole[1], BAY)):
            sweep(k, key, [(a, FLOOR), (b, FLOOR)], 'floor', 2, TILE, y0=y0, y1=y1, v0=abs(a) % 0.6)
    sweep(
        k,
        key,
        [(HALF + 1.25, SOFFIT), (0, SOFFIT), (-HALF - 1.25, SOFFIT)],
        'wall',
        1,
        (0.98, 0.97, 0.94),
        v0=-0.6,
    )


def mid():
    """the platform with a bench, a board with the map, and a fan on the ceiling"""
    k = Kit()
    floor(k, 'mid')
    bench(k, 'mid', 2.85)
    k.box(('mid', 'paint'), (0, 7.3, FLOOR + 1.10), (0.16, 2.3, 2.0), (0.09, 0.10, 0.11), r=0.02)
    for s in (-1, 1):
        for a, w, c in ((6.62, 0.78, (0.74, 0.76, 0.74)), (7.72, 1.10, (0.66, 0.74, 0.78))):
            k.box(('mid', 'glassy'), (s * 0.085, a + 0.05, FLOOR + 1.25), (0.012, w, 1.34), c)
    k.tube(
        ('mid', 'zinc'), [(0, 9.4, FLOOR), (0, 9.4, FLOOR + 0.9)], 0.24, (0.34, 0.36, 0.37), seg=14, caps=True
    )
    fan(k, 'mid', 5.7)
    return k


def fan(k, part, y):
    k.tube((part, 'paint'), [(0, y, 6.25), (0, y, 7.9)], 0.05, WHITE, seg=8)
    k.tube((part, 'paint'), [(0, y, 6.12), (0, y, 6.32)], 0.19, (0.55, 0.57, 0.58), seg=12, caps=True)
    for i in range(6):
        a = i * math.pi / 3 + 0.3
        d, s = np.array((math.cos(a), math.sin(a), 0)), np.array((-math.sin(a), math.cos(a), 0))
        o = np.array((0, y, 6.20))
        for f in (1, -1):
            q = [
                o + d * 0.2 + s * 0.07,
                o + d * 1.62 + s * 0.06,
                o + d * 1.62 - s * 0.07 - (0, 0, 0.02),
                o + d * 0.2 - s * 0.09 - (0, 0, 0.05),
            ]
            k.quad((part, 'paint'), q, [np.array((0, 0, 1.0 * f))] * 4, None, (0.70, 0.71, 0.72))


def stairs():
    """the platform with an opening: steps and two escalators down to the hall, glass round them"""
    k = Kit()
    y0, y1 = 1.2, 10.4
    floor(k, 'stairs', (y0, y1))
    key = ('stairs', 'kit')
    w = KEEP
    n = 24
    rise, run = 4.3 / n, (y1 - y0 - 0.6) / n
    for i in range(n):  # steps in the middle half, an escalator beside them
        a, z = y0 + 0.3 + i * run, FLOOR - i * rise
        for x0, x1, m, c in (
            (-w + 0.12, 0.10, 'floor', (0.72, 0.71, 0.69)),
            (0.42, w - 0.30, 'plain', (0.15, 0.155, 0.16)),
        ):
            for p, q_ in (((a, z - rise), (a + run, z - rise)), ((a, z), (a, z - rise))):
                q = [(x0, p[0], p[1]), (x1, p[0], p[1]), (x1, q_[0], q_[1]), (x0, q_[0], q_[1])]
                nn = np.array((0, 0, 1.0)) if p[1] == q_[1] else np.array((0, 1.0, 0))
                uv = (
                    [ground.patch('plain')] * 4
                    if m == 'plain'
                    else [ground.spot('floor', u, v) for u, v in ((0, 0), (1.7, 0), (1.7, 0.35), (0, 0.35))]
                )
                k.quad(key, q, [nn] * 4, uv, c)
    for x in (0.34, w - 0.22):  # the escalator's sides and handrails
        for o in (0, 1):
            a, b = (x, y0 + 0.1, FLOOR + 0.95), (x, y1 - 0.2, FLOOR - 4.3 + 0.95)
            if o:
                k.tube(
                    ('stairs', 'rubber'), [(x, y0 - 0.5, FLOOR + 0.92), a, b], 0.045, INK, seg=6, caps=True
                )
            else:
                k.quad(
                    ('stairs', 'zinc'),
                    [
                        (x - 0.04, a[1], a[2] - 1.0),
                        (x - 0.04, b[1], b[2] - 1.0),
                        (x - 0.04, b[1], b[2]),
                        (x - 0.04, a[1], a[2]),
                    ],
                    [np.array((-1.0, 0, 0))] * 4,
                    None,
                    STEEL,
                )
                k.quad(
                    ('stairs', 'zinc'),
                    [
                        (x + 0.04, a[1], a[2] - 1.0),
                        (x + 0.04, b[1], b[2] - 1.0),
                        (x + 0.04, b[1], b[2]),
                        (x + 0.04, a[1], a[2]),
                    ],
                    [np.array((1.0, 0, 0))] * 4,
                    None,
                    STEEL,
                )
    for s in (-1, 1):  # the walls of the shaft, and the glass above
        q = [(s * w, y0, FLOOR - 4.3), (s * w, y1, FLOOR - 4.3), (s * w, y1, FLOOR), (s * w, y0, FLOOR)]
        k.quad(
            key,
            q,
            [np.array((-s, 0, 0.0))] * 4,
            [ground.spot('wall', *p) for p in ((0, 0), (9.2, 0), (9.2, 4.3), (0, 4.3))],
            (0.95, 0.94, 0.92),
        )
        pane(k, 'stairs', y0, y1, s * w, FLOOR + 0.10, FLOOR + 1.12)
        k.box(('stairs', 'zinc'), (s * w, (y0 + y1) / 2, FLOOR + 1.15), (0.07, y1 - y0 + 0.07, 0.05), STEEL)
        k.box(('stairs', 'zinc'), (s * w, (y0 + y1) / 2, FLOOR + 0.05), (0.09, y1 - y0 + 0.07, 0.10), STEEL)
        for y in np.linspace(y0, y1, 7):
            k.box(('stairs', 'zinc'), (s * w, y, FLOOR + 0.58), (0.05, 0.05, 1.1), STEEL)
    k.quad(
        key,
        [(-w, y1, FLOOR - 4.3), (w, y1, FLOOR - 4.3), (w, y1, FLOOR), (-w, y1, FLOOR)],
        [np.array((0, -1.0, 0))] * 4,
        [ground.spot('wall', *p) for p in ((0, 0), (3.4, 0), (3.4, 4.3), (0, 4.3))],
        (0.9, 0.89, 0.87),
    )
    k.box(('stairs', 'zinc'), (0, y1, FLOOR + 1.15), (2 * w, 0.06, 0.05), STEEL)
    k.quad(
        ('stairs', 'clear'),
        [(-w, y1, FLOOR + 0.1), (w, y1, FLOOR + 0.1), (w, y1, FLOOR + 1.12), (-w, y1, FLOOR + 1.12)],
        [np.array((0, 1.0, 0))] * 4,
        None,
        (0.42, 0.5, 0.5),
    )
    # the sign that shows the way out
    for x in (-0.9, 0.9):
        k.tube(('stairs', 'zinc'), [(x, y0 - 0.3, 4.1), (x, y0 - 0.3, 7.7)], 0.02, STEEL, seg=5)
    k.box(('stairs', 'plain'), (0, y0 - 0.3, 3.86), (2.7, 0.12, 0.50), (0.04, 0.20, 0.09))
    k.box(('stairs', 'lamp'), (0.9, y0 - 0.365, 3.86), (0.30, 0.01, 0.30), (0.85, 0.86, 0.84))
    return k


EAVE, RISE = 4.75, 3.35


def vault(t, lift=0.0, wide=ROOF):
    """a place on the roof's curve: t from −1 to 1"""
    return np.array((t * wide, EAVE + lift + RISE * (1 - abs(t) ** 2.3)))


def roof():
    k = Kit()
    key = ('roof', 'kit')
    ts = np.concatenate([[-1.10], np.linspace(-1, 1, 15), [1.10]])
    up = [vault(t, 0.30) for t in ts]
    # the skin: ribbed sheets, seen from above and from below. Along the ridge a strip that lets light through
    for i in range(len(up) - 1):
        a, b = up[i], up[i + 1]
        n = unit((-(b - a)[1], 0, (b - a)[0]))
        clear = abs((ts[i] + ts[i + 1]) / 2) < 0.08
        for j in range(12):
            y0, y1 = j * 0.95, (j + 1) * 0.95
            uv = (
                [ground.spot('sheeting', *p) for p in ((0, 0), (0.95, 0), (0.95, 1), (0, 1))]
                if not clear
                else [ground.patch('glassy')] * 4
            )
            top, low = ((0.60, 0.72, 0.74),) * 2 if clear else ((0.86, 0.88, 0.88), (0.92, 0.92, 0.90))
            p = [(a[0], y0, a[1]), (a[0], y1, a[1]), (b[0], y1, b[1]), (b[0], y0, b[1])]
            k.quad(key, p, [n] * 4, uv, top)
            k.quad(key, [np.array(q) - n * 0.09 for q in p], [-n] * 4, uv, low)
    for s in (-1, 1):  # the gutter along the eaves
        e = vault(1.10, 0.30)
        k.box(
            ('roof', 'paint'),
            (s * (e[0] + 0.05), BAY / 2, e[1] - 0.02),
            (0.22, BAY, 0.26),
            (0.66, 0.69, 0.70),
        )
    for y in (0.0, 5.7):  # ribs on columns
        main = y == 0
        pts = [vault(t) for t in np.linspace(-1, 1, 15)]
        for p, q in zip(pts, pts[1:]):
            d = unit((q[0] - p[0], 0, q[1] - p[1]))
            m = np.array((-d[2], 0, d[0]))
            A, B = np.array((p[0], y, p[1])), np.array((q[0], y, q[1]))
            h, w = (0.17, 0.10) if main else (0.10, 0.06)
            o = np.array((0, w, 0))
            for f, g, nn in (
                (-m * h, o, -m),
                (o, m * h, np.array((0, 1.0, 0))),
                (-o, m * h, np.array((0, -1.0, 0))),
            ):
                c = [A + f - g, B + f - g, B + f + g, A + f + g]
                k.quad(('roof', 'paint'), c, [nn] * 4, None, WHITE)
        if main:
            for s in (-1, 1):
                k.tube(
                    ('roof', 'paint'),
                    [(s * ROOF, y, PARAPET - 0.1), (s * ROOF, y, EAVE + 0.1)],
                    0.16,
                    WHITE,
                    seg=12,
                )
                k.box(('roof', 'zinc'), (s * ROOF, y, PARAPET + 0.02), (0.5, 0.5, 0.06), STEEL)
                k.tube(
                    ('roof', 'paint'),
                    [(s * ROOF, y, EAVE - 1.3), (s * (ROOF - 2.1), y, vault(1 - 2.1 / ROOF)[1] - 0.1)],
                    0.075,
                    WHITE,
                    seg=8,
                )
    for t in (-0.86, -0.58, -0.30, 0.30, 0.58, 0.86):  # purlins
        p = vault(t, 0.12)
        k.box(('roof', 'paint'), (p[0], BAY / 2, p[1]), (0.07, BAY, 0.13), WHITE)
    for t in (-0.44, 0.44):  # lamps in rows over the platform's edges
        p = vault(t, -0.55)
        k.box(('roof', 'paint'), (p[0], BAY / 2, p[1] + 0.06), (0.26, BAY - 0.6, 0.07), (0.7, 0.71, 0.72))
        k.box(
            ('roof', 'lamp'),
            (p[0], BAY / 2, p[1] + 0.015),
            (0.16, BAY - 0.8, 0.03),
            (0.98, 0.97, 0.92),
            skip='Z',
        )
        for y in (1.5, 9.9):
            k.tube(('roof', 'zinc'), [(p[0], y, p[1] + 0.1), (p[0], y, p[1] + 0.75)], 0.012, STEEL, seg=4)
    return k


def gable():
    """the open end of the roof: a deeper rib and glass under the crown"""
    k = Kit()
    pts = [vault(t, 0.16) for t in np.linspace(-1.08, 1.08, 19)]
    for p, q in zip(pts, pts[1:]):
        d = unit((q[0] - p[0], 0, q[1] - p[1]))
        m = np.array((-d[2], 0, d[0]))
        A, B = np.array((p[0], 0, p[1])), np.array((q[0], 0, q[1]))
        for f, g, nn in ((m * 0.26, (0, 0.16, 0), m), (-m * 0.26, (0, 0.16, 0), -m)):
            g = np.array(g)
            k.quad(
                ('gable', 'paint'),
                [A + f - g, B + f - g, B + f + g, A + f + g],
                [nn] * 4,
                None,
                (0.72, 0.75, 0.76),
            )
        for s in (-1, 1):
            g = np.array((0, s * 0.16, 0))
            k.quad(
                ('gable', 'paint'),
                [A - m * 0.26 + g, B - m * 0.26 + g, B + m * 0.26 + g, A + m * 0.26 + g],
                [np.array((0, s, 0.0))] * 4,
                None,
                (0.72, 0.75, 0.76),
            )
    return k


def endwall():
    """closes the platform at its end: the wall under the floor, a rail on top, and the face of the deck"""
    k = Kit()
    n = np.array((0, -1.0, 0))
    for w, lo, hi in ((GAP / 2 - LIP, -0.50, FLOOR), (HALF + 1.25, SOFFIT, -0.50)):
        for s in (-1, 1):
            q = [(0, 0, lo), (s * w, 0, lo), (s * w, 0, hi), (0, 0, hi)]
            k.quad(
                ('endwall', 'kit'), q, [n] * 4, [ground.spot('wall', abs(p[0]), p[2] - lo) for p in q], PALE
            )
    for z in (0.45, 0.8, 1.12):
        k.box(('endwall', 'zinc'), (0, 0.06, FLOOR + z), (2 * (GAP / 2 - LIP - 0.3), 0.045, 0.045), STEEL)
    for x in np.linspace(-1, 1, 11) * (GAP / 2 - LIP - 0.32):
        k.box(('endwall', 'zinc'), (x, 0.06, FLOOR + 0.56), (0.045, 0.045, 1.12), STEEL)
    return k


BASE = -10.0


def hall():
    """one bay of the hall under the tracks: glass between posts, louvres above, a plinth below. Its height is stretched to the ground"""
    k = Kit()
    w = GAP / 2 + EDGE - 0.5
    top, band = SOFFIT, SOFFIT - 1.35
    for s in (-1, 1):
        for j in range(10):  # louvres in pieces the size of their picture
            y0, y1 = j * 1.14, (j + 1) * 1.14
            q = [(s * w, y0, band), (s * w, y1, band), (s * w, y1, top), (s * w, y0, top)]
            k.quad(
                ('hall', 'kit'),
                q,
                [np.array((s, 0, 0.0))] * 4,
                [ground.spot('louvre', *p) for p in ((0, 0), (1.14, 0), (1.14, 1.2), (0, 1.2))],
                (0.80, 0.82, 0.83),
            )
        k.box(('hall', 'paint'), (s * (w + 0.10), BAY / 2, band - 0.05), (0.50, BAY, 0.16), WHITE)
        k.quad(
            ('hall', 'glassy'),
            [
                (s * (w - 0.12), 0, BASE + 0.35),
                (s * (w - 0.12), BAY, BASE + 0.35),
                (s * (w - 0.12), BAY, band),
                (s * (w - 0.12), 0, band),
            ],
            [np.array((s, 0, 0.0))] * 4,
            None,
            GLASS,
        )
        for y in np.arange(0, BAY - 0.1, 1.9):
            k.box(
                ('hall', 'paint'),
                (s * (w - 0.05), y, (BASE + band) / 2),
                (0.14, 0.07, band - BASE),
                (0.50, 0.53, 0.55),
            )
        for z in (BASE + 3.0, BASE + 5.0):
            k.box(('hall', 'paint'), (s * (w - 0.07), BAY / 2, z), (0.10, BAY, 0.07), (0.50, 0.53, 0.55))
        k.box(
            ('hall', 'plain'), (s * (w - 0.04), BAY / 2, BASE + 0.16), (0.24, BAY, 0.38), (0.30, 0.295, 0.285)
        )
        k.tube(
            ('hall', 'paint'),
            [(s * (w + 0.06), 0, BASE), (s * (w + 0.06), 0, top)],
            0.26,
            (0.62, 0.62, 0.60),
            seg=12,
        )
        k.box(
            ('hall', 'lamp'), (s * (w - 0.9), BAY / 2, band - 0.15), (0.3, BAY - 1, 0.04), (0.95, 0.92, 0.84)
        )
    return k


def wall_end():
    """the end of the hall: doors in the middle, glass beside them"""
    k = Kit()
    w = GAP / 2 + EDGE - 0.55
    top, band = SOFFIT, SOFFIT - 1.35
    n = np.array((0, -1.0, 0))
    k.quad(
        ('hallend', 'paint'), [(-w, 0, band), (w, 0, band), (w, 0, top), (-w, 0, top)], [n] * 4, None, WHITE
    )
    k.quad(
        ('hallend', 'glassy'),
        [(-w, 0.1, BASE), (w, 0.1, BASE), (w, 0.1, band), (-w, 0.1, band)],
        [n] * 4,
        None,
        GLASS,
    )
    for x in np.linspace(-w, w, 13):
        k.box(
            ('hallend', 'paint'), (x, 0.02, (BASE + band) / 2), (0.08, 0.14, band - BASE), (0.50, 0.53, 0.55)
        )
    for z in (BASE + 3.0,):
        k.box(('hallend', 'paint'), (0, 0.0, z), (2 * w, 0.14, 0.14), (0.50, 0.53, 0.55))
    k.box(('hallend', 'zinc'), (0, -1.1, BASE + 3.25), (7.0, 2.4, 0.16), STEEL, r=0.03)
    return k


def board():
    """the name on the outside, over the eaves"""
    k = Kit()
    e = vault(1.10, 0.30)
    x = e[0] + 0.36
    k.box(('board', 'plain'), (x, BAY / 2, e[1] + 0.30), (0.16, 8.3, 1.24), INK)
    q = [
        (x + 0.085, BAY / 2 - 4.05, e[1] - 0.26),
        (x + 0.085, BAY / 2 + 4.05, e[1] - 0.26),
        (x + 0.085, BAY / 2 + 4.05, e[1] + 0.86),
        (x + 0.085, BAY / 2 - 4.05, e[1] + 0.86),
    ]
    k.quad(('board', 'sign'), q, [np.array((1.0, 0, 0))] * 4, [(0, 0), (1, 0), (1, 1), (0, 1)])
    return k


def build():
    k = Kit()
    for part in (edge(), mid(), stairs(), roof(), gable(), endwall(), hall(), wall_end(), board()):
        for key, tris in part.data.items():
            k.data.setdefault(key, []).extend(tris)
    plain_uv(k, {m: m for m in ground.PATCH})
    return k
