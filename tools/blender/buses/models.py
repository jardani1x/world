"""The two buses in parts: a green double-decker on three axles and a silver city bus on two, modelled after photographs of two model
buses. Sizes are those of the real kind: about 12 × 2.55 m and 4.4 or 3.05 m high. Doors on the left, the driver on the right: they
come from a country that drives on the left.

What is what: `livery` painted panels (the picture sheet), `gloss` black glass, `glass` tinted panes, `screen` the windscreens, `trim`
black plastic, `inside` everything indoors (its light is worked out beforehand and lies in the colours), `led` and `dial` shine."""

import math

import livery
import numpy as np
from body import Kit, Shell, arch, rrect, table

# colours indoors (linear light)
FLOOR, CEIL, PANEL, CAB, DARK = (
    (0.10, 0.105, 0.11),
    (0.62, 0.62, 0.60),
    (0.42, 0.43, 0.43),
    (0.17, 0.18, 0.19),
    (0.030, 0.031, 0.034),
)
RED, BLUE, PINK, STEEL = (0.62, 0.085, 0.045), (0.045, 0.16, 0.30), (0.42, 0.045, 0.40), (0.52, 0.54, 0.56)
YELLOW, WHITE = (0.75, 0.50, 0.04), (0.72, 0.72, 0.70)
R_TYRE, R_RIM, TYRE_W = 0.48, 0.286, 0.275  # 275/70 R22.5


def turn(axis, a):
    c, s = math.cos(a), math.sin(a)
    return np.array(
        {
            'x': [[1, 0, 0], [0, c, -s], [0, s, c]],
            'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]],
            'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]],
        }[axis]
    )


# ---------------------------------------------------------------- wheels: the axle along x, the outer face towards +x
def wheels(k):
    tyre = [(0.100, 0.290), (0.128, 0.310), (0.1375, 0.370), (0.134, 0.430), (0.120, 0.462), (0.098, 0.480)]
    both = tyre + [(-x, r) for x, r in tyre[::-1]]
    for name, at in (('front', (0,)), ('rear', (0, -0.33))):
        for x in at:
            k.lathe((name, 'tyre'), [(a + x, r) for a, r in both], seg=48)
            k.lathe((name, 'trim'), [(x - 0.10, 0.290), (x - 0.10, 0.12)], seg=24)
    lip = [(0.062, 0.243), (0.088, 0.256), (0.112, 0.266), (0.122, 0.276), (0.118, 0.288), (0.100, 0.292)]
    k.lathe(
        ('front', 'rim'),
        [
            (0.150, 0.0),
            (0.150, 0.045),
            (0.142, 0.062),
            (0.118, 0.070),
            (0.112, 0.118),
            (0.100, 0.124),
            (0.098, 0.192),
            (0.088, 0.208),
            (0.060, 0.226),
            *lip,
        ],
        seg=48,
    )
    k.lathe(
        ('rear', 'rim'),
        [
            (0.070, 0.0),
            (0.070, 0.088),
            (0.062, 0.100),
            (-0.060, 0.106),
            (-0.066, 0.118),
            (-0.072, 0.122),
            (-0.074, 0.196),
            (-0.070, 0.222),
            (-0.055, 0.236),
            (0.040, 0.246),
            *lip[1:],
        ],
        seg=48,
    )
    for name, x, r, hole in (('front', 0.100, 0.158, 0.217), ('rear', -0.073, 0.158, 0.210)):
        for i in range(10):
            a = 2 * math.pi * (i + 0.5) / 10
            c, s = math.cos(a), math.sin(a)
            k.tube(
                (name, 'chrome'),
                [(x - 0.004, r * c, r * s), (x + 0.026, r * c, r * s), (x + 0.034, r * c, r * s)],
                [0.0165, 0.0165, 0.010],
                seg=6,
                caps=True,
            )
            a += math.pi / 10
            c, s = math.cos(a), math.sin(a)
            slope = 0.5 if name == 'front' else 0.0
            for j in range(2):  # the holes that let the brakes breathe
                pts = [
                    (
                        x + 0.0035 - slope * (hole + 0.020 * math.sin(t) - 0.198),
                        hole + 0.016 * math.sin(t),
                        0.027 * math.cos(t),
                    )
                    for t in np.linspace(0, 2 * math.pi, 10, endpoint=False)
                ]
                if j:
                    break
                p = [np.array((q[0], q[1] * c - q[2] * s, q[1] * s + q[2] * c)) for q in pts]
                for t in range(1, 9):
                    k.tri(
                        (name, 'seam'),
                        [p[0], p[t], p[t + 1]]
                        if np.cross(p[t] - p[0], p[t + 1] - p[0])[0] > 0
                        else [p[0], p[t + 1], p[t]],
                        [np.array((1.0, 0, 0))] * 3,
                    )


# ---------------------------------------------------------------- things both buses have
class Bus:
    def __init__(self, shell, axles, sheet, steer):
        self.k, self.s, self.axles, self.sheet = shell.k, shell, axles, sheet
        self.steer = np.array(steer, float)  # the middle of the steering wheel

    def box(self, m, mid, size, c=(1, 1, 1), **w):
        self.k.box(('body', m), mid, size, c, **w)

    def tube(self, m, path, r, c=(1, 1, 1), **w):
        self.k.tube(('body', m), path, r, c, **w)

    def arches(self, r, lip='livery', depth=0.62):
        """wheel housings with a flared edge"""
        for y in self.axles:
            for sg in (-1, 1):
                x = sg * self.s.half(1)
                ang = np.linspace(-0.42, math.pi + 0.42, 31)
                ring = [(y - r * math.cos(t), 0.48 + r * math.sin(t)) for t in ang]
                ring = [(a, b) for a, b in ring if b >= self.s.skirt - 0.01]
                rows = [[(x - sg * d, a, b) for a, b in ring] for d in (0.0, depth)]
                self.k.grid(('body', 'trim'), rows, flip=sg < 0)
                wall = [np.array((x - sg * depth, a, b)) for a, b in ring]
                mid = np.array((x - sg * depth, y, self.s.skirt))
                for p, q in zip(wall[:-1], wall[1:]):
                    f = [mid, p, q] if np.cross(p - mid, q - mid)[0] * sg > 0 else [mid, q, p]
                    self.k.tri(('body', 'trim'), f, [np.array((float(sg), 0, 0))] * 3)
                sec = [
                    (0.0, 0.0),
                    (0.014, 0.003),
                    (0.024, 0.013),
                    (0.022, 0.027),
                    (0.009, 0.041),
                    (0.0, 0.046),
                ]  # outwards, away from the hole
                g = []
                for a, b in ring:
                    d = np.array((a - y, b - 0.48)) / math.hypot(a - y, b - 0.48)
                    g.append([(x + sg * o, a + d[0] * e, b + d[1] * e) for o, e in sec])
                self.k.grid(('body', lip), g, uv=livery.plain if lip == 'livery' else None, flip=sg > 0)

    def boxes(self, r=0.62, wide=0.61, top=1.10):
        """the same housings from indoors"""
        w = self.s.half(1) - 0.045
        for y in self.axles:
            for sg in (-1, 1):
                x, q = sg * (w - wide), 0.05
                out = [
                    (w - wide, 0.36),
                    (w - wide, top - q),
                    (w - wide + q * 0.3, top - q * 0.3),
                    (w - wide + q, top),
                    (w, top),
                ]
                self.k.grid(
                    ('body', 'inside'),
                    [[(sg * a, c, h) for a, h in out] for c in np.linspace(y - r, y + r, 4)],
                    c=PANEL,
                    flip=sg > 0,
                )
                for c, d in ((y - r, -1.0), (y + r, 1.0)):
                    self.k.quad(
                        ('body', 'inside'),
                        [(x, c, 0.36), (sg * w, c, 0.36), (sg * w, c, top), (x, c, top)],
                        [np.array((0, d, 0))] * 4,
                        None,
                        PANEL,
                    )

    def under(self, z=0.30, r=0.60):
        """the underside, with room for the wheels"""
        w, e = self.s.half(1) - 0.02, [0.25]
        for y in self.axles:
            e += [y - r, y + r]
        e += [self.s.long - 0.15]
        for i, (a, b) in enumerate(zip(e[:-1], e[1:])):
            x = w if i % 2 == 0 else w - 0.60
            if b > a:
                self.k.quad(
                    ('body', 'trim'),
                    [(-x, a, z), (x, a, z), (x, b, z), (-x, b, z)],
                    [np.array((0, 0, -1.0))] * 4,
                )

    def lamp(self, where, u, z, r, m, ring='chrome', proud=0.012):
        """a round lamp on the front or back"""
        fn = getattr(self.s, where)
        p, n = fn(u, z), self.s._out(fn, u, z)
        a = np.cross(n, (0, 0, 1))
        a /= np.linalg.norm(a)
        b = np.cross(a, n)
        seg = 16
        rows = []
        for q, h in ((1.18, -0.01), (1.18, proud * 0.6), (1.06, proud), (1.0, proud * 0.5)):
            rows.append(
                [
                    p + n * h + (a * math.cos(t) + b * math.sin(t)) * r * q
                    for t in np.linspace(0, 2 * math.pi, seg, endpoint=False)
                ]
            )
        self.k.grid(('body', ring), rows, closed=True, flip=self._inward(rows, n))
        rows = [
            [
                p + n * h + (a * math.cos(t) + b * math.sin(t)) * r * q
                for t in np.linspace(0, 2 * math.pi, seg, endpoint=False)
            ]
            for q, h in ((1.0, proud * 0.5), (0.7, proud * 1.25), (0.02, proud * 1.6))
        ]
        self.k.grid(('body', m), rows, closed=True, flip=self._inward(rows, n))

    @staticmethod
    def _inward(rows, n):
        g = np.asarray(rows)
        f = np.cross(g[1, 1] - g[1, -1], g[2, 0] - g[0, 0])
        mid = g[1, 0] - g[1].mean(0)
        return np.dot(f, n + mid / np.linalg.norm(mid)) < 0

    def wiper(self, where, pivot, tip, blade, off=0.03):
        """an arm from the pivot to the middle of its blade. All places are (across, height) on the glass"""
        f = lambda q, d: getattr(self.s, where)(*q, -d)
        self.tube('trim', [f(pivot, 0), f(pivot, off + 0.02)], 0.022, seg=8, caps=True)
        mid = [
            (pivot[0] * (1 - t) + tip[0] * t, pivot[1] * (1 - t) + tip[1] * t)
            for t in (0, 0.25, 0.5, 0.75, 1)
        ]
        self.tube(
            'trim',
            [f(q, off + 0.014 * math.sin(math.pi * i / 4) + 0.008) for i, q in enumerate(mid)],
            [0.011, 0.010, 0.008, 0.007, 0.006],
            seg=6,
        )
        u = [
            (tip[0] + (blade[0] - tip[0]) * t, tip[1] + (blade[1] - tip[1]) * t)
            for t in (-1, -0.5, 0, 0.5, 1)
        ]
        self.tube('trim', [f(q, off * 0.45) for q in u], [0.006, 0.010, 0.012, 0.010, 0.006], seg=6)

    def mirror(self, root, head, size, arm=0.016, tilt=0.0):
        """an outside mirror on its arm. The glass looks backwards, towards the driver"""
        r, h = np.array(root, float), np.array(head, float)
        bend = np.array((h[0], min(r[1], h[1]) - 0.06, max(r[2], h[2] + size[2] / 2) + 0.05))
        self.tube(
            'trim', [r, (r + bend) / 2 + (0, -0.03, 0.02), bend, h + (0, 0, size[2] * 0.45)], arm, seg=8
        )
        sg = 1 if h[0] > 0 else -1
        R = turn('z', sg * tilt)
        self.box('gloss', h, size, r=min(size) * 0.42, turn=R)
        w, t = size[0] * 0.42, size[2] * 0.44
        y = size[1] / 2 + 0.002
        self.k.quad(
            ('body', 'mirror'),
            [h + R @ np.array(q) for q in ((-w, y, -t), (w, y, -t), (w, y, t), (-w, y, t))],
            [R @ np.array((0, 1.0, 0))] * 4,
        )

    def sign(self, where, u0, u1, z0, z1, box=None, proud=0.004, steps=8):
        """an amber sign that follows the glass"""
        f = livery.patch(box or livery.SIGN)
        fn = getattr(self.s, where)
        us = np.linspace(u0, u1, steps + 1)
        for i in range(steps):
            a, b = us[i], us[i + 1]
            p = [fn(a, z0, -proud), fn(b, z0, -proud), fn(b, z1, -proud), fn(a, z1, -proud)]
            n = [self.s._out(fn, u, z) for u, z in ((a, z0), (b, z0), (b, z1), (a, z1))]
            # as you read: on the front from the bus's right to its left, on the back the other way
            g = (lambda t: t) if where == 'front' else (lambda t: 1 - t)
            uv = [
                f(g((u - u0) / (u1 - u0)), (z - z0) / (z1 - z0))
                for u, z in ((a, z0), (b, z0), (b, z1), (a, z1))
            ]
            self.k.quad(('body', 'led'), p, n, uv)

    def sign_side(self, sg, s0, s1, z0, z1, proud=0.006):
        f, x = livery.patch(livery.SIGN), sg * (self.s.half((z0 + z1) / 2) + proud)
        p = [(x, s0, z0), (x, s1, z0), (x, s1, z1), (x, s0, z1)]
        uv = [f(t if sg > 0 else 1 - t, h) for t, h in ((0, 0), (1, 0), (1, 1), (0, 1))]
        self.k.quad(('body', 'led'), p, [np.array((float(sg), 0, 0))] * 4, uv)

    def plate(self, where, z, yellow=False, w=0.52, h=0.115):
        fn = getattr(self.s, where)
        p, n = fn(0, z), self.s._out(fn, 0, z)
        y = p[1] + n[1] * 0.012
        self.box('trim', (0, y - n[1] * 0.006, z), (w + 0.03, 0.012, h + 0.03))
        d = n[1]
        q = [
            (-w / 2, y + d * 0.002, z - h / 2),
            (w / 2, y + d * 0.002, z - h / 2),
            (w / 2, y + d * 0.002, z + h / 2),
            (-w / 2, y + d * 0.002, z + h / 2),
        ]
        self.k.quad(('body', 'plate'), q, [np.array((0, d, 0.0))] * 4)

    # ------------------------------------------------ indoors
    def seat(self, x, y, z, c, w=0.44, back=0.0, legs=True, face=1):
        """a passenger's seat that looks forward (face = -1: backwards); y: the front edge of the cushion"""
        t = math.radians(12)
        R = turn('x', -t * face)
        self.box('inside', (x, y + face * 0.21, z + 0.43), (w - 0.015, 0.43, 0.10), c, r=0.035)
        p = np.array((x, y + face * 0.40, z + 0.46))
        self.box('inside', p + (0, 0, 0.27), (w - 0.02, 0.075, 0.54), c, r=0.032, turn=R, pivot=p)
        self.box(
            'inside',
            p + (0, face * 0.004, 0.595),
            (w * 0.60, 0.066, 0.17),
            c,
            r=0.030,
            turn=R,
            pivot=p,
            skip='z',
        )
        if legs:
            self.box('inside', (x, y + face * 0.25, z + 0.19), (0.07, 0.34, 0.38), DARK, skip='zZ')

    def pair(self, side, y, z, c, grip=None, face=1):
        """two seats at the side wall (side 1: the bus's left)"""
        for x in (0.52, 0.98):
            self.seat(side * x, y, z, c, face=face)
        if grip:  # the handle on the corner of the back
            q = y + face * 0.55
            self.tube(
                'inside',
                [
                    (side * 0.31, q - face * 0.03, z + 0.80),
                    (side * 0.275, q + face * 0.02, z + 0.92),
                    (side * 0.30, q + face * 0.055, z + 1.06),
                    (side * 0.40, q + face * 0.055, z + 1.12),
                ],
                0.014,
                grip,
                seg=6,
            )

    def pole(self, x, y, z0, z1, c, r=0.017, knobs=()):
        self.tube('inside', [(x, y, a) for a in np.linspace(z0, z1, 6)], r, c, seg=8)
        for h in knobs:  # the button that asks the driver to stop
            self.box('inside', (x, y - 0.028, h), (0.055, 0.045, 0.10), YELLOW, r=0.012)
            self.box('inside', (x, y - 0.054, h + 0.01), (0.026, 0.012, 0.026), (0.45, 0.02, 0.02))

    def straps(self, x, ys, z, c):
        """grips that hang from a rail"""
        for y in ys:
            self.tube('inside', [(x, y, z), (x, y, z - 0.13)], 0.011, DARK, seg=5)
            pts = [
                (x, y - 0.055 * a, z - 0.13 - b)
                for a, b in ((0, 0), (1, 0.085), (0.85, 0.11), (-0.85, 0.11), (-1, 0.085), (0, 0))
            ]
            self.tube('inside', pts, 0.009, c, seg=5)

    def level(self, y0, y1, z, c, up=True, pull=0.06, sag=0.0, narrow=0.0):
        """a floor or ceiling that stays within the round nose and tail"""
        s, w = self.s, self.s.half(z) - 0.05
        ys = np.linspace(y0, y1, max(2, round((y1 - y0) / 0.35) + 1))
        ys = sorted(
            {
                *ys,
                *[y for y in y0 + np.array([0.02, 0.05, 0.1, 0.18]) if y < y1],
                *[y for y in y1 - np.array([0.02, 0.05, 0.1]) if y > y0],
            }
        )
        rows = []
        for y in ys:
            a, b = (y - pull - s.nose(z)) / s.fd, (s.long - s.tail(z) - pull - y) / s.bd
            x = min(1, float(np.interp(a, s.fp.d, s.fp.x)), float(np.interp(b, s.bp.d, s.bp.x))) * (
                w - narrow
            )
            rows.append([(t * x, y, z - sag * t * t) for t in np.linspace(-1, 1, 9)])
        self.k.grid(('body', 'inside'), rows, c=c, flip=not up)

    def floor(self, steps):
        """a floor in steps: (from, to, height)"""
        w = self.s.half(1) - 0.05
        xs = np.linspace(-w, w, 9)
        last = None
        cuts = sorted(v for y in self.axles for v in (y - 0.62, y + 0.62))
        for a, b, h in steps:
            e = [a, *[v for v in cuts if a < v < b], b]
            for p, q in zip(e[:-1], e[1:]):
                over = any(
                    abs((p + q) / 2 - y) < 0.62 for y in self.axles
                )  # between the wheels the floor is narrow
                self.level(p, q, h, FLOOR, narrow=0.60 if over else 0)
            if last is not None and h != last:
                self.k.grid(('body', 'inside'), [[(x, a, q) for x in xs] for q in (last, h)], c=PANEL)
                self.k.grid(
                    ('body', 'inside'),
                    [
                        [(x, a + d, h + e) for x in xs]
                        for d, e in ((-0.002, -0.05), (-0.002, 0.002), (0.05, 0.002))
                    ],
                    c=YELLOW,
                )
            last = h

    def cab(self, z, dash, tone=CAB, cover=DARK, wide=None):
        """the driver's place, on the right: platform, seat, dashboard with its dials, steering wheel, pedals, half door.
        z: the platform; dash: (front edge, rear edge, height) of the ledge behind the windscreen"""
        X, Y, Z = self.steer
        b, W = 'inside', self.s.half(1) - 0.06
        y0, y1, top = dash
        self.box(b, (-0.66, 1.30, (z + 0.36) / 2), (2 * (W - 0.66), 1.9, z - 0.36), FLOOR, skip='z')
        # the ledge all across, rounded towards the cabin, closer to the nose in the middle of the bus than in front of the driver
        lo, hi = -W, wide if wide is not None else W
        xs = np.linspace(lo, hi, 15)
        bend = table([(-W, y1 + 0.02), (X, y1), (X + 0.45, y1 - 0.02), (X + 0.62, y1 - 0.16), (W, y1 - 0.20)])
        nose = lambda x: (
            self.s.front(self.s.fp.at(min(1, abs(x) / self.s.half(1))) * (1 if x > 0 else -1), top)[1] + 0.03
        )
        prof = lambda x: [
            (nose(x), top - 0.02),
            (nose(x) + 0.03, top),
            ((nose(x) + bend(x)) / 2, top + 0.006),
            (bend(x) - 0.05, top),
            (bend(x) - 0.012, top - 0.018),
            (bend(x), top - 0.055),
            (bend(x) - 0.02, top - 0.30),
            (bend(x) - 0.10, 0.40),
        ]
        self.k.grid(('body', b), [[(x, *q) for q in prof(x)] for x in xs], c=tone, flip=True)
        # the instruments in their hood
        t = math.radians(38)
        R, p = turn('x', t), np.array((X, y1 - 0.065, top + 0.075))
        put = lambda x, y, h: p + R @ np.array((x, y, h))
        self.box(b, p + R @ np.array((0, -0.045, 0)), (0.60, 0.085, 0.22), cover, r=0.03, turn=R)
        self.box(b, put(0, 0.022, 0.118), (0.62, 0.13, 0.016), cover, r=0.007, turn=R)
        f = livery.patch(livery.DIAL)
        w, h = 0.20, 0.10
        q = [(-w, 0, -h), (w, 0, -h), (w, 0, h), (-w, 0, h)]
        self.k.quad(
            ('body', 'dial'),
            [put(*v) + R @ np.array((0, 0.0015, 0)) for v in q],
            [R @ np.array((0, 1.0, 0))] * 4,
            [f(1 - a, c) for a, c in ((0, 0), (1, 0), (1, 1), (0, 1))]
            if False
            else [f(a, c) for a, c in ((1, 0), (0, 0), (0, 1), (1, 1))],
        )
        self.needles = [(put(s * 0.23 * 2 * w, 0.006, 0), R) for s in (1, -1)]
        # rows of switches on both sides of the dials, a screen, the ticket machine
        for sx in (-1, 1):
            for i in range(3):
                for j in range(2):
                    c = [
                        (0.24, 0.24, 0.25),
                        (0.30, 0.03, 0.03),
                        (0.04, 0.16, 0.06),
                        (0.24, 0.24, 0.25),
                        (0.30, 0.20, 0.02),
                        (0.24, 0.24, 0.25),
                    ][(i + j * 3 + (sx > 0)) % 6]
                    self.box(
                        b,
                        put(sx * (0.235 + 0.027 * j), 0.004, -0.06 + 0.055 * i),
                        (0.019, 0.012, 0.036),
                        c,
                        turn=R,
                    )
        m = np.array((X + 0.44, y1 - 0.10, top + 0.13))
        Q = turn('z', 0.42) @ turn('x', math.radians(20))
        self.box(b, m, (0.24, 0.035, 0.17), cover, r=0.012, turn=Q)
        self.k.quad(
            ('body', 'screenlit'),
            [
                m + Q @ np.array(v)
                for v in (
                    (-0.10, 0.0185, -0.065),
                    (0.10, 0.0185, -0.065),
                    (0.10, 0.0185, 0.065),
                    (-0.10, 0.0185, 0.065),
                )
            ],
            [Q @ np.array((0, 1.0, 0))] * 4,
            [livery.patch(livery.MAP)(*v) for v in ((1, 0), (0, 0), (0, 1), (1, 1))],
        )
        self.tube(b, [m - (0, 0.01, 0.06), m - (0, 0.03, 0.15)], 0.016, cover, seg=6)
        # the column and the seat, both for a driver whose eyes are at `eye`
        d = self.axis()
        self.tube(
            b,
            [
                self.steer - d * 0.02,
                self.steer - d * 0.16,
                self.steer - d * 0.34,
                (X, Y - 0.34, z + 0.22),
                (X, Y - 0.30, z),
            ],
            [0.030, 0.045, 0.055, 0.075, 0.085],
            cover,
            seg=10,
        )
        for sx in (-1, 1):  # the stalks
            a = self.steer - d * 0.075
            self.tube(
                b,
                [a, a + np.array((sx * 0.10, 0.0, 0.01)), a + np.array((sx * 0.19, 0.03, 0.035))],
                [0.010, 0.009, 0.012],
                cover,
                seg=6,
            )
        for sx, l in ((-0.13, 0.19), (0.04, 0.15)):
            self.box(
                b,
                (X + sx, Y - 0.30, z + 0.11),
                (0.085, 0.02, l),
                (0.02, 0.02, 0.02),
                turn=turn('x', math.radians(-48)),
            )
        y = Y + 0.30
        self.box(b, (X, y + 0.25, z + 0.46), (0.50, 0.50, 0.13), DARK, r=0.045)
        T, o = turn('x', -math.radians(9)), np.array((X, y + 0.50, z + 0.50))
        self.box(b, o + (0, 0, 0.33), (0.48, 0.12, 0.64), DARK, r=0.045, turn=T, pivot=o)
        self.box(b, o + (0, 0.0, 0.76), (0.27, 0.09, 0.18), DARK, r=0.038, turn=T, pivot=o)
        self.box(b, (X, y + 0.26, z + 0.20), (0.30, 0.34, 0.40), (0.02, 0.02, 0.022), skip='zZ')
        self.eye = (X, y + 0.30, z + 0.46 + 0.065 + 0.72)
        return self.eye

    def axis(self):
        """the way the steering wheel's hub looks: up and back at the driver"""
        t = math.radians(58)  # of the plane's rise: a bus wheel lies flat
        return np.array((0, math.cos(t), math.sin(t)))

    def wheel(self, R=0.235):
        """the steering wheel lies about the origin with its hub along +z; the site turns and tilts it"""
        key = ('steer', 'inside')
        ring = [(R * math.cos(a), R * math.sin(a), 0) for a in np.linspace(0, 2 * math.pi, 37)]
        self.k.tube(key, ring, 0.0155, DARK, seg=8)
        hub = [(0.0, -0.022), (0.060, -0.022), (0.072, -0.032), (0.074, -0.055)]
        self.k.grid(
            key,
            [
                [
                    (r * math.cos(a), r * math.sin(a), h)
                    for a in np.linspace(0, 2 * math.pi, 20, endpoint=False)
                ]
                for r, h in [(0.002, -0.020), *hub[1:]]
            ],
            closed=True,
            c=(0.045, 0.046, 0.05),
            flip=True,
        )
        for a in (math.radians(v) for v in (-28, 208, 62, 118)):  # four spokes, two and two
            c, s = math.cos(a), math.sin(a)
            q = lambda r, w, h: np.array((r * c - w * s, r * s + w * c, h))
            w0, w1 = 0.022, 0.014
            rows = [
                [
                    q(r, -w, h),
                    q(r, -w * 0.5, h + 0.007),
                    q(r, w * 0.5, h + 0.007),
                    q(r, w, h),
                    q(r, w * 0.5, h - 0.006),
                    q(r, -w * 0.5, h - 0.006),
                ]
                for r, w, h in ((0.055, w0, -0.036), (0.13, w0 * 0.85, -0.026), (R - 0.006, w1, -0.002))
            ]
            self.k.grid(key, rows, closed=True, c=(0.05, 0.05, 0.055))
        for name in ('speed', 'revs'):  # needles: point along +x, turn about +z
            n = (name, 'needle')
            self.k.quad(
                n,
                [(-0.012, -0.0022, 0.0), (0.064, -0.0007, 0.0), (0.064, 0.0007, 0.0), (-0.012, 0.0022, 0.0)],
                [np.array((0, 0, 1.0))] * 4,
            )


PANES2 = [
    (0.43, 1.29),
    (1.44, 2.83),
    (3.00, 4.37),
    (4.56, 5.93),
    (6.15, 7.06),
    (7.26, 8.63),
    (8.83, 10.20),
    (10.40, 11.35),
]


def green():
    k = Kit()
    nose = table([(0, 0.02), (0.55, 0.0), (1.6, 0.02), (2.4, 0.055), (3.2, 0.12), (4.05, 0.24)])
    tail = table([(0, 0.02), (0.6, 0.0), (2.4, 0.01), (4.05, 0.09)])
    half = table([(0, 1.262), (0.9, 1.275), (2.9, 1.275), (4.05, 1.235)])
    s = Shell(
        k,
        12.0,
        half,
        nose,
        tail,
        4.05,
        4.39,
        (0.30, 3.0),
        (0.20, 3.4),
        skirt=0.27,
        roof=(0.30, 0.62, 0.30),
        crown=0.05,
    )
    b = Bus(s, (2.45, 7.90, 9.40), 'bus2', (-0.64, 0.86, 1.245))
    dark = ('gloss', 0.004)
    edge = lambda d: lambda z: s.s0(z) + d  # so far behind the corner, at every height
    top = [(rrect(0, 11.66, 2.92, 3.93, (0.16, 0.05, 0.05, 0.20), lean=edge(0.015)), *dark)]
    top += [
        (rrect(a, c, 3.02, 3.72, 0.055), 'glass', 0.012)
        if i
        else (rrect(0, c, 3.02, 3.72, (0.10, 0.055, 0.055, 0.16), lean=edge(0.11)), 'glass', 0.012)
        for i, (a, c) in enumerate(PANES2)
    ]
    wheels_ = [(arch(y, 0.56, s.skirt - 0.05), None) for y in b.axles]

    def door(a, c, z0, z1):
        m = (a + c) / 2
        out = [(rrect(a, c, z0, z1, 0.03), 'trim', 0.022)]
        for p, q in ((a + 0.06, m - 0.045), (m + 0.045, c - 0.06)):
            out += [
                (rrect(p, q, z0 + 0.06, z1 - 0.05, 0.05), 'gloss', 0.026),
                (rrect(p + 0.045, q - 0.045, z0 + 0.13, z1 - 0.28, 0.05), 'glass', 0.034),
            ]
        return out

    left = top + wheels_
    left += [(rrect(0.335, 10.98, 1.115, 2.07, (0.02, 0.05, 0.05, 0.06)), *dark)]
    left += door(0.365, 1.62, 0.31, 2.045) + door(4.56, 6.08, 0.31, 2.045)
    left += [
        (rrect(1.72, 2.94, 1.63, 1.96, 0.05), 'glass', 0.012),
        (rrect(1.72, 2.94, 1.20, 1.57, 0.05), 'glass', 0.012),
    ]
    left += [
        (rrect(p, q, 1.22, 1.90, 0.055), 'glass', 0.012)
        for p, q in ((3.12, 4.43), (6.20, 7.05), (7.25, 8.62), (8.80, 10.15), (10.31, 10.87))
    ]
    right = top + wheels_
    right += [
        (rrect(0.335, 10.98, 1.115, 2.07, (0.16, 0.05, 0.05, 0.10)), *dark),
        (rrect(0.43, 1.40, 1.19, 1.96, (0.12, 0.05, 0.05, 0.07)), 'glass', 0.012),
    ]
    right += [
        (rrect(p, q, 1.22, 1.90, 0.055), 'glass', 0.012)
        for p, q in ((4.84, 6.16), (6.36, 7.23), (7.42, 8.68), (8.87, 10.15), (10.31, 10.87))
    ]
    lin = (0.34, 4.06, PANEL)
    s.skin('left', left, livery.uv('left'), lining=lin)
    s.skin('right', right, livery.uv('right'), lining=lin)

    # the front: one tall pane with a round chin
    U = s.fp.at(0.925)
    sag = lambda u, z0: z0 + 0.50 * abs(u / 1.2) ** 3.2

    def chin(w, z0, z1, r):
        us = np.linspace(-w, w, 29)
        side = [(w - r + r * math.cos(t), z1 - r + r * math.sin(t)) for t in np.linspace(0, math.pi / 2, 6)]
        return [(u, sag(u, z0)) for u in us] + side + [(-a, c) for a, c in side[::-1]]

    front = [(chin(U, 0.885, 4.02, 0.20), *dark)]
    front += [
        (chin(U - 0.085, 0.985, 2.13, 0.05), 'screen', 0.008),
        (rrect(0.085 - U, U - 0.085, 2.99, 3.90, (0.05, 0.05, 0.17, 0.17)), 'screen', 0.008),
    ]
    s.skin('front', front, livery.uv('front'), lining=lin)
    b.sign('front', -0.86, 0.86, 2.38, 2.62)
    V = s.bp.at(0.90)
    hood = lambda w, z0, z1, rise: (
        [(-w, z0), (w, z0)]
        + [(w * math.cos(t), z1 + rise * math.sin(t) ** 0.9) for t in np.linspace(0, math.pi, 19)]
    )
    back = [(hood(V, 2.985, 3.44, 0.50), *dark)]
    # seen from behind, the sign is on the left: that is the bus's left, +u
    back += [
        (
            [
                (-0.80, 3.20),
                (0.10, 3.20),
                (0.10, 3.60),
                (0.52, 3.62),
                (0.40, 3.70),
                (0.12, 3.79),
                (-0.22, 3.80),
                (-0.52, 3.73),
                (-0.73, 3.60),
                (-0.80, 3.48),
            ],
            'glass',
            0.012,
        )
    ]
    s.skin('back', back, livery.uv('back'), lining=lin)
    b.sign('back', 0.24, 0.82, 3.22, 3.46, livery.BACK, steps=3)
    s.dome(livery.plain, lining=(4.24, CEIL))
    # the raised skin over the roof, as on the model
    lid = lambda x, d: s.high - s.crown * (x / (half(4.05) - 0.30)) ** 2 + d
    k.grid(
        ('body', 'livery'),
        [
            [(x, y, lid(x, d)) for x in np.linspace(-0.84, 0.84, 9)]
            for y, d in (
                (1.55, -0.01),
                (1.58, 0.012),
                (1.63, 0.018),
                (6, 0.018),
                (11.0, 0.018),
                (11.05, 0.012),
                (11.08, -0.01),
            )
        ],
        uv=livery.plain,
    )
    for sg in (-1, 1):
        k.grid(
            ('body', 'livery'),
            [
                [(sg * x, y, lid(x, d)) for x, d in ((0.87, -0.012), (0.865, 0.008), (0.84, 0.018))]
                for y in (1.56, 6, 11.07)
            ],
            uv=livery.plain,
            flip=sg > 0,
        )
    b.arches(0.56, 'livery')
    b.under(0.29)
    # lamps
    for sg in (-1, 1):
        for x, z, r in ((0.955, 0.80, 0.050), (0.865, 0.755, 0.060), (0.745, 0.715, 0.066)):
            b.lamp('front', sg * s.fp.at(x), z, r, 'head' if x < 0.9 else 'turn')
        for x, z, r, m in (
            (0.955, 1.27, 0.062, 'turn'),
            (0.955, 1.07, 0.062, 'tail'),
            (0.955, 0.52, 0.055, 'plate'),
        ):
            b.lamp('back', sg * s.bp.at(x), z, r, m)
        b.lamp('back', sg * 0.97, 2.86, 0.045, 'tail', 'trim')
        for y in (4.25, 6.6, 8.65, 10.9) if sg > 0 else (1.5, 4.5, 6.6, 8.65, 10.9):  # side markers
            b.box('turn', (sg * (half(0.97) + 0.004), y, 0.985), (0.016, 0.085, 0.035), r=0.007)
    b.plate('front', 0.37)
    b.plate('back', 0.38, True)
    b.wiper('front', (-0.92, 2.10), (-0.42, 1.90), (-0.02, 1.90))
    b.wiper('front', (0.02, 2.10), (0.56, 1.90), (0.96, 1.90))
    b.mirror((1.20, 0.22, 2.20), (1.42, 0.02, 2.00), (0.21, 0.09, 0.36), tilt=0.20)
    b.mirror((-1.20, 0.22, 2.20), (-1.42, 0.02, 2.00), (0.21, 0.09, 0.36), tilt=0.20)

    # indoors, lower deck
    b.floor([(0.10, 6.45, 0.36), (6.45, 10.55, 0.60), (10.55, 11.75, 1.02)])
    w = half(1) - 0.05
    b.boxes()
    b.level(0.17, 11.85, 2.28, CEIL, up=False, sag=0.012)
    b.level(0.20, 11.85, 2.42, FLOOR)
    b.cab(0.56, (0.1, 0.64, 1.02))
    # behind the driver: the wall, and the stairs in their box
    b.box('inside', (-0.72, 2.02, 1.12), (1.0, 0.04, 1.5), PANEL)
    b.box('inside', (-0.72, 3.18, 1.33), (0.98, 2.28, 1.88), PANEL, skip='zZ')
    for i in range(8):  # the steps, seen from the middle door
        b.box(
            'inside',
            (-0.72, 4.42 - 0.24 * i, 0.36 + 0.235 * (i + 0.5)),
            (0.94, 0.26, 0.235),
            (0.30, 0.31, 0.32),
        )
    b.box('inside', (-0.235, 1.34, 0.86), (0.03, 1.30, 1.0), CAB, r=0.012)  # the half door of the cab
    b.tube('inside', [(-0.235, 0.74, 1.37), (-0.235, 1.34, 1.37), (-0.235, 1.99, 1.37)], 0.018, PINK, seg=8)
    for x, y in (
        (-0.20, 2.02),
        (0.62, 1.72),
        (0.30, 4.46),
        (0.34, 6.18),
        (-0.34, 4.62),
        (-0.34, 6.18),
        (0.34, 7.60),
        (-0.34, 7.60),
        (0.34, 9.2),
        (-0.34, 9.2),
    ):
        b.pole(x, y, 0.36 if y < 6.4 else 0.60, 2.27, PINK, knobs=(1.55,) if y > 1 else ())
    for sg in (-1, 1):
        b.tube(
            'inside',
            [(sg * 0.34, 4.62 if sg < 0 else 2.0, 2.12), (sg * 0.34, 7, 2.12), (sg * 0.34, 10.4, 2.12)],
            0.016,
            PINK,
            seg=6,
        )
        b.straps(sg * 0.34, np.arange(5.0, 7.4, 0.42), 2.12, YELLOW)
    for x in (0.16, 0.62):  # the two readers for travel cards at the front door
        b.tube('inside', [(x, 0.74, 0.36), (x, 0.74, 1.12)], 0.022, PINK, seg=8)
        b.box(
            'inside', (x, 0.74, 1.24), (0.15, 0.09, 0.25), (0.34, 0.05, 0.33), r=0.03, turn=turn('x', -0.35)
        )
        b.box('inside', (x, 0.792, 1.262), (0.10, 0.012, 0.10), (0.03, 0.10, 0.22), turn=turn('x', -0.35))
    for y in (3.05, 3.80):
        b.pair(1, y, 0.36, RED)
    for y, f in ((6.45, 1), (7.20, 1), (8.72, -1), (8.80, 1), (9.58, 1)):
        for sg in (-1, 1):
            b.pair(sg, y if f > 0 else y - 0.10, 0.60, RED, face=f)
    for x in (-0.92, -0.46, 0, 0.46, 0.92):
        b.seat(x, 10.62, 0.98, RED, legs=False)
    # upper deck
    for i in range(12):
        y = 1.05 + 0.80 * i
        for sg in (-1, 1):
            if sg < 0 and 2.0 < y < 4.2:  # the stairwell
                continue
            b.pair(sg, y, 2.42, RED)
    for x in (-0.92, -0.46, 0, 0.46, 0.92):
        b.seat(x, 10.72, 2.42, RED)
    b.box(
        'inside', (0, 0.42, 2.70), (2 * w - 0.06, 0.34, 0.54), (0.20, 0.20, 0.21), r=0.05
    )  # the shelf behind the upper windscreen
    b.tube('inside', [(-1.08, 0.64, 3.10), (0, 0.60, 3.10), (1.08, 0.64, 3.10)], 0.018, PINK, seg=8)
    b.box('inside', (-0.235, 3.10, 2.92), (0.03, 2.2, 1.0), PANEL, r=0.012)
    b.box('inside', (-0.72, 2.0, 2.92), (1.0, 0.03, 1.0), PANEL, r=0.012)
    for y in (1.9, 4.3, 5.9, 7.5, 9.1):
        for sg in (-1, 1):
            b.pole(sg * 0.30, y, 2.42, 4.23, PINK)
    b.box(
        'inside', (0, 0.50, 3.99), (1.05, 0.03, 0.20), (0.02, 0.14, 0.05), r=0.01, turn=turn('x', 0.35)
    )  # the green strip against the sun
    for y in np.arange(1.0, 11, 1.25):  # strip lights
        for sg in (-1, 1):
            b.box('strip', (sg * 0.72, y, 4.215), (0.12, 1.0, 0.018), r=0)
            if y > 1.9:
                b.box('strip', (sg * 0.72, y, 2.268), (0.12, 1.0, 0.018), r=0)
    b.wheel()
    wheels(k)
    s.shadow([(0.27, 0), (2.6, 0), (4.05, 0.0), (4.36, 0.28)])
    return b


def silver():
    k = Kit()
    nose = table([(0, 0.03), (0.5, 0.0), (0.95, 0.02), (2.75, 0.17)])
    tail = table([(0, 0.02), (0.6, 0.0), (1.5, 0.0), (2.75, 0.07)])
    half = table([(0, 1.268), (0.6, 1.275), (1.3, 1.275), (2.82, 1.245)])
    s = Shell(
        k,
        11.95,
        half,
        nose,
        tail,
        2.82,
        3.05,
        (0.17, 4.2),
        (0.15, 4.6),
        skirt=0.28,
        roof=(0.17, 0.20, 0.17),
        crown=0.045,
    )
    b = Bus(s, (2.65, 8.50), 'bus', (-0.64, 0.84, 1.235))
    dark = ('gloss', 0.004)
    holes = [(arch(y, 0.56, s.skirt - 0.05), None) for y in b.axles]

    def door(a, c, z0, z1):
        m = (a + c) / 2
        out = [(rrect(a, c, z0, z1, 0.03), 'trim', 0.020)]
        for p, q in ((a + 0.05, m - 0.04), (m + 0.04, c - 0.05)):
            out += [
                (rrect(p, q, z0 + 0.05, z1 - 0.04, 0.05), 'gloss', 0.024),
                (rrect(p + 0.05, q - 0.05, z0 + 0.14, z1 - 0.06, 0.05), 'glass', 0.030),
            ]
        return out

    left = list(holes)
    left += [
        (
            [
                (0.17, 0.34),
                (1.62, 0.34),
                (1.62, 1.20),
                (10.72, 1.20),
                (10.86, 1.34),
                (11.78, 1.36),
                (11.78, 2.74),
                (0.17, 2.74),
            ],
            *dark,
        )
    ]
    left += door(0.215, 1.58, 0.33, 2.33) + door(6.08, 7.46, 0.33, 2.33)
    # the windows: clear below, a dark strip above
    left += [
        (rrect(p, q, z, 2.30, 0.05), 'glass', 0.012)
        for p, q, z in (
            (1.70, 3.28, 1.30),
            (3.42, 4.80, 1.30),
            (4.95, 5.98, 1.30),
            (7.60, 9.26, 1.34),
            (9.42, 10.27, 1.42),
            (10.43, 11.60, 1.50),
        )
    ]
    right = list(holes)
    right += [
        (
            [
                (0.02, 0.98),
                (0.55, 0.98),
                (0.92, 1.20),
                (11.80, 1.20),
                (11.80, 2.74),
                (0.12, 2.74),
                (0.06, 1.8),
            ],
            *dark,
        )
    ]
    right += [
        (rrect(0.16, 0.86, 1.28, 2.28, (0.10, 0.03, 0.04, 0.05)), 'glass', 0.012),
        (rrect(0.94, 1.52, 1.28, 2.28, 0.04), 'glass', 0.012),
    ]
    right += [
        (rrect(p, q, 1.30, 2.30, 0.05), 'glass', 0.012)
        for p, q in ((1.76, 3.40), (3.54, 4.93), (5.06, 6.00), (6.16, 7.59), (7.69, 9.31), (9.46, 10.43))
    ]
    right += [
        (
            [
                (11.10, 1.50),
                (11.10, 1.78),
                (11.17, 1.86),
                (11.68, 1.86),
                (11.68, 2.30),
                (10.56, 2.30),
                (10.56, 1.50),
            ],
            'glass',
            0.012,
        )
    ]
    lin = (0.34, 2.83, PANEL)
    s.skin('left', left, livery.uv('left'), lining=lin)
    s.skin('right', right, livery.uv('right'), lining=lin)
    U = s.fp.at(0.955)
    front = [
        (rrect(-U, U, 0.86, 2.78, (0.06, 0.06, 0.10, 0.10)), *dark),
        (rrect(0.06 - U, U - 0.06, 1.05, 2.25, 0.07), 'screen', 0.008),
    ]
    front += [(ccw_lamp(sg), 'gloss', 0.045) for sg in (-1, 1)]
    s.skin('front', front, livery.uv('front'), lining=lin)
    b.sign('front', -1.02, 1.02, 2.38, 2.67)
    e = s.bp.end
    back = [
        (rrect(-0.86, 0.86, 1.68, 2.46, 0.06), 'trim', 0.0),
        (rrect(-0.83, 0.83, 1.71, 2.43, 0.05), 'glass', 0.010),
        (rrect(1.045, e - 0.03, 0.78, 1.44, 0.05), 'tail', -0.012),
        (rrect(0.03 - e, -1.045, 0.78, 1.44, 0.05), 'tail', -0.012),
    ]
    s.skin('back', back, livery.uv('back'), lining=lin)
    for sg in (-1, 1):
        for z in (0.98, 1.11, 1.24):
            us = np.linspace(1.06, e - 0.05, 6)
            for p, q in zip(us[:-1], us[1:]):
                k.quad(
                    ('body', 'plate'),
                    [
                        s.back(sg * p, z - 0.014, -0.016),
                        s.back(sg * q, z - 0.014, -0.016),
                        s.back(sg * q, z + 0.014, -0.016),
                        s.back(sg * p, z + 0.014, -0.016),
                    ],
                    [s._out(s.back, sg * v, z) for v in (p, q, q, p)],
                )
        b.lamp('back', sg * 1.10, 2.56, 0.035, 'tail', 'trim')
        b.lamp('back', sg * 1.13, 0.60, 0.042, 'turn')
        # the headlamps in their black beds
        for u, r, m in ((0.80, 0.060, 'head'), (0.95, 0.068, 'head'), (1.08, 0.048, 'turn')):
            b.lamp('front', sg * u, 0.545, r, m, proud=0.02)
        for y in (1.75, 3.6, 5.6, 7.7, 9.6, 11.4):
            b.box('turn', (sg * (half(0.6) + 0.004), y, 0.60), (0.016, 0.085, 0.035), r=0.007)
    b.sign_side(1, 1.86, 3.12, 2.42, 2.60)
    b.sign('back', 0.34, 0.80, 2.21, 2.40, livery.BACK, steps=2, proud=-0.004)
    s.dome(livery.plain, lining=(2.86, CEIL))
    b.arches(0.56, 'trim')
    b.under(0.30)
    b.plate('front', 0.345, h=0.10)
    b.plate('back', 0.50, True)
    b.wiper('front', (-0.42, 0.955), (-0.62, 1.40), (-0.95, 1.52))
    b.wiper('front', (0.62, 0.955), (0.36, 1.38), (0.04, 1.52))
    b.mirror((1.18, 0.16, 2.42), (1.40, -0.06, 2.10), (0.22, 0.10, 0.40), tilt=0.20)
    b.mirror((-1.18, 0.16, 2.42), (-1.40, -0.06, 2.10), (0.22, 0.10, 0.40), tilt=0.20)
    # the machine on the roof that cools the bus
    z = 2.99
    prof = [(1.09, 0.0), (1.085, 0.10), (1.02, 0.175), (0.90, 0.205), (0.48, 0.215)]
    for sg in (-1, 1):
        ys = [(1.62, 0.55), (1.72, 0.92), (1.84, 1.0), (4.60, 1.0), (4.72, 0.92), (4.82, 0.55)]
        k.grid(('body', 'gloss'), [[(sg * x, y, z + h * f) for x, h in prof] for y, f in ys], flip=sg < 0)
    for a, c, f0, f1 in ((1.62, 1.95, 0.55, 1.0), (4.49, 4.82, 1.0, 0.55)):
        k.grid(
            ('body', 'gloss'),
            [
                [(x, y, z + 0.215 * f) for x in np.linspace(-0.48, 0.48, 5)]
                for y, f in ((a, f0), ((a + c) / 2, 0.97), (c, f1))
            ],
        )
    full = (
        [(x, h * 0.55) for x, h in prof] + [(0, prof[-1][1] * 0.55)] + [(-x, h * 0.55) for x, h in prof[::-1]]
    )
    for y, sg in ((1.62, -1), (4.82, 1)):
        k.grid(
            ('body', 'gloss'),
            [[(x, y, z + h * f - 0.03 * (1 - f)) for x, h in full] for f in (0, 1)],
            flip=sg > 0,
        )
    b.box('metal', (0, 3.22, z + 0.19), (0.95, 2.54, 0.03))
    for x in (-0.36, -0.28, 0.28, 0.36):
        b.box('metal', (x, 3.22, z + 0.212), (0.035, 2.44, 0.018), r=0.006)
    for i in range(5):
        y = 2.25 + 0.485 * i
        c = (0, y, z + 0.206)
        rings = [0.168, 0.118, 0.068]
        disc = [
            np.array((0.17 * math.cos(t), y + 0.17 * math.sin(t), z + 0.2065))
            for t in np.linspace(0, 2 * math.pi, 20, endpoint=False)
        ]
        for j in range(1, 19):
            k.tri(('body', 'seam'), [disc[0], disc[j], disc[j + 1]], [np.array((0, 0, 1.0))] * 3)
        for r in rings:
            b.tube(
                'metal',
                [(r * math.cos(t), y + r * math.sin(t), z + 0.212) for t in np.linspace(0, 2 * math.pi, 19)],
                0.008,
                seg=4,
            )
        for t in (0.4, 0.4 + math.pi / 2):
            d = np.array((math.cos(t), math.sin(t), 0)) * 0.17
            b.tube('metal', [np.array(c) - d + (0, 0, 0.007), np.array(c) + d + (0, 0, 0.007)], 0.008, seg=4)
    k.box(('body', 'metal'), (0, 11.22, 3.055), (0.62, 0.60, 0.05), r=0.02)
    k.box(('body', 'metal'), (0, 11.22, 3.10), (0.50, 0.46, 0.08), r=0.035)

    # indoors
    b.floor([(0.06, 7.72, 0.36), (7.72, 10.75, 0.60), (10.75, 11.80, 0.88)])
    b.boxes()
    b.cab(0.56, (0.1, 0.62, 1.035), tone=(0.24, 0.245, 0.25))
    b.box('inside', (-0.72, 1.98, 1.06), (1.0, 0.035, 1.4), PANEL)
    b.box('inside', (-0.235, 1.34, 0.86), (0.03, 1.24, 1.0), (0.24, 0.245, 0.25), r=0.012)
    b.tube('inside', [(-0.235, 0.74, 1.37), (-0.235, 1.34, 1.37), (-0.235, 1.95, 1.37)], 0.018, STEEL, seg=8)
    b.box('inside', (-0.66, 0.34, 2.20), (0.95, 0.012, 0.13), DARK)  # the blind against the sun, rolled up
    for x, y in (
        (-0.20, 1.98),
        (0.62, 1.70),
        (0.34, 3.30),
        (-0.34, 3.30),
        (0.40, 4.95),
        (-0.40, 4.95),
        (0.34, 6.02),
        (0.34, 7.52),
        (-0.34, 6.50),
        (-0.34, 7.6),
        (0.34, 9.3),
        (-0.34, 9.3),
    ):
        b.pole(x, y, 0.36 if y < 7.7 else 0.60, 2.84, STEEL, knobs=(1.55,) if y > 1 else ())
    for sg in (-1, 1):
        b.tube(
            'inside',
            [(sg * 0.40, 2.0, 2.28), (sg * 0.40, 5, 2.28), (sg * 0.40, 7.6, 2.28), (sg * 0.40, 10.6, 2.28)],
            0.017,
            STEEL,
            seg=6,
        )
        b.straps(
            sg * 0.40, [3.6, 3.95, 4.3, 4.65, 5.3, 5.65, 6.4, 6.75, 7.1, 8.0, 8.5, 9.0, 9.7], 2.28, WHITE
        )
    for x in (0.16, 0.62):
        b.tube('inside', [(x, 0.74, 0.36), (x, 0.74, 1.12)], 0.022, STEEL, seg=8)
        b.box(
            'inside', (x, 0.74, 1.24), (0.15, 0.09, 0.25), (0.30, 0.31, 0.33), r=0.03, turn=turn('x', -0.35)
        )
        b.box('inside', (x, 0.792, 1.262), (0.10, 0.012, 0.10), (0.03, 0.10, 0.22), turn=turn('x', -0.35))
    b.pair(1, 3.35, 0.36, BLUE, STEEL)
    for y in (3.35, 4.12, 5.0):
        b.pair(-1, y, 0.36, BLUE, STEEL)
    for y, f in ((7.80, 1), (9.20, -1), (9.30, 1), (10.05, 1)):
        for sg in (-1, 1):
            b.pair(sg, y if f > 0 else y - 0.02, 0.60, BLUE, STEEL if f > 0 else None, face=f)
    for x in (-0.92, -0.46, 0, 0.46, 0.92):
        b.seat(x, 10.82, 0.86, BLUE, legs=False)
    for y in np.arange(2.6, 11.2, 1.25):
        for sg in (-1, 1):
            b.box('strip', (sg * 0.78, y, 2.845), (0.13, 1.0, 0.018), r=0)
    b.wheel()
    wheels(k)
    s.shadow([(0.28, 0), (1.5, 0), (2.82, 0), (3.02, 0.17)])
    return b


def ccw_lamp(sg):
    """the black bed of the headlamps on the silver bus"""
    p = [(0.70, 0.47), (1.17, 0.46), (1.17, 0.63), (0.86, 0.63), (0.72, 0.58)]
    return [(sg * a, b) for a, b in p]
