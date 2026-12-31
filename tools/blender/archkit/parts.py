"""The architecture kit's components: windows, doors, balconies, railings, cornices, pipes, machines, interiors. Plain functions that add
faces to a Kit; every size is in metres and can be set by the caller, so other projects can build with them too.

Frame: x to the right along the wall, y into the building (0 = the wall's face, negative = towards the street), z up.
lod 0: seen from a few steps away · lod 1: from across the street or further. Parts leave out what cannot be seen at their level."""

import math
import random

# surfaces.py: LAYERS
(
    PLASTER,
    CONCRETE,
    BRICK,
    STONE,
    PAINT,
    WOOD,
    BOARDS,
    STEEL,
    FELT,
    MOSAIC,
    FABRIC,
    IRON,
    FLOOR,
    GOODS,
    CLAY,
    SLATE,
) = range(16)
SPAN = [4, 4, 2, 2, 2, 2, 2, 2, 4, 2, 2, 2, 2.4, 2.4, 2, 2]
SOLID, PANE, CLEAR, LAMP, INSIDE = range(
    5
)  # what the light does with a face: PANE has a room behind it, CLEAR is see-through


class Mat:
    """a surface in a colour (linear). tint: the building's own colour is laid over it"""

    def __init__(self, layer, rgb, tint=False, kind=SOLID):
        self.layer, self.rgb, self.tint, self.kind = layer, tuple(rgb), tint, kind

    def of(self, **k):
        m = Mat(self.layer, self.rgb, self.tint, self.kind)
        for a, b in k.items():
            setattr(m, a, b)
        return m


def rnd(*k):
    return random.Random(repr(k)).random()


class Kit:
    """collects faces: (material, corners, normal, uv in metres, opening)"""

    def __init__(self, lod=0, width=None):
        self.lod = lod
        self.width = width  # of the bay: what runs on into the next bay gets a side there after all, because a wall ends somewhere
        self.faces = []
        self.boxes = []  # what sticks out far enough to throw a shadow on the wall: x0, x1, y0, y1, z0, z1
        self.open = (0, 0, 0, 0)  # the opening faces belong to just now: x0, x1, z0, z1

    # ------------------------------------------------ faces
    def quad(self, m, p, uv=None, normal=None):
        a, b, c = p[0], p[1], p[2]
        u, v = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
        n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        ln = math.sqrt(sum(q * q for q in n))
        if ln < 1e-9:
            return
        if normal and sum(a * b for a, b in zip(n, normal)) < 0:  # a face shows the side its normal is on
            p = [p[0], p[3], p[2], p[1]]
            uv = uv and [uv[0], uv[3], uv[2], uv[1]]
        n = normal or [q / ln for q in n]
        if uv is None:
            ax = max(range(3), key=lambda i: abs(n[i]))
            uv = [((q[1] if ax == 0 else q[0]), (q[1] if ax == 2 else q[2])) for q in p]
        self.faces.append((m, [tuple(q) for q in p], n, uv, self.open))

    def wall(self, m, x0, x1, z0, z1, y=0.0):
        """a face towards the street"""
        if x1 - x0 > 1e-4 and z1 - z0 > 1e-4:
            self.quad(m, [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)])

    def box(self, m, x0, x1, y0, y1, z0, z1, skip='b'):
        """skip: faces nobody sees: b back, l left, r right, t top, u underside, f front"""
        if self.at_end(x0):
            skip = skip.replace('l', '')
        if self.at_end(x1, True):
            skip = skip.replace('r', '')
        if 'f' not in skip:
            self.wall(m, x0, x1, z0, z1, y0)
        if 'b' not in skip:
            self.quad(m, [(x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1)])
        if 'l' not in skip:
            self.quad(m, [(x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1)])
        if 'r' not in skip:
            self.quad(m, [(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)])
        if 't' not in skip:
            self.quad(m, [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)])
        if 'u' not in skip:
            self.quad(m, [(x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0)])

    def at_end(self, x, right=False):
        return self.width is not None and abs(x - (self.width if right else 0)) < 1e-6

    def shade(self, x0, x1, y0, y1, z0, z1):
        """this part throws a shadow"""
        self.boxes.append((x0, x1, y0, y1, z0, z1))

    def tube(self, m, a, b, r, seg=None, caps=False):
        """a round bar from a to b"""
        seg = seg or (8 if self.lod == 0 else 4)
        d = [b[i] - a[i] for i in range(3)]
        ln = math.sqrt(sum(q * q for q in d)) or 1
        d = [q / ln for q in d]
        s = (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)
        e = [d[1] * s[2] - d[2] * s[1], d[2] * s[0] - d[0] * s[2], d[0] * s[1] - d[1] * s[0]]
        el = math.sqrt(sum(q * q for q in e))
        e = [q / el for q in e]
        f = [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]]
        ring = []
        for k in range(seg):
            t = 2 * math.pi * (k + 0.5) / seg
            ring.append([math.cos(t) * e[i] + math.sin(t) * f[i] for i in range(3)])
        for k in range(seg):
            p, q = ring[k], ring[(k + 1) % seg]
            w = 2 * math.pi * r / seg
            mid = [(p[i] + q[i]) for i in range(3)]
            ml = math.sqrt(sum(v * v for v in mid))
            pts = [
                [a[i] + p[i] * r for i in range(3)],
                [a[i] + q[i] * r for i in range(3)],
                [b[i] + q[i] * r for i in range(3)],
                [b[i] + p[i] * r for i in range(3)],
            ]
            self.quad(
                m, pts, [(k * w, 0), (k * w + w, 0), (k * w + w, ln), (k * w, ln)], [v / ml for v in mid]
            )
        if caps:
            self.quad_fan(m, [[b[i] + p[i] * r for i in range(3)] for p in ring])

    def quad_fan(self, m, p):
        for k in range(1, len(p) - 1, 2):
            self.quad(m, [p[0], p[k], p[k + 1], p[min(k + 2, len(p) - 1)]])

    def mould(self, m, x0, x1, profile, ends=True):
        """a moulding along the wall. profile: (y, z) from its upper back corner round the front to its lower back corner"""
        if self.lod:
            ys = [p[0] for p in profile]
            zs = [p[1] for p in profile]
            return self.box(m, x0, x1, min(ys) * 0.85, max(ys), min(zs), max(zs), 'blr' if not ends else 'b')
        run = 0
        for (ya, za), (yb, zb) in zip(profile, profile[1:]):
            w = math.hypot(yb - ya, zb - za)
            self.quad(
                m,
                [(x0, yb, zb), (x1, yb, zb), (x1, ya, za), (x0, ya, za)],
                [(x0, -run - w), (x1, -run - w), (x1, -run), (x0, -run)],
            )
            run += w
        y1 = profile[0][0]
        for (ya, za), (yb, zb) in zip(profile, profile[1:]):
            if ends or self.at_end(x0):
                self.quad(m, [(x0, y1, zb), (x0, yb, zb), (x0, ya, za), (x0, y1, za)])
            if ends or self.at_end(x1, True):
                self.quad(m, [(x1, yb, zb), (x1, y1, zb), (x1, y1, za), (x1, ya, za)])


# ---------------------------------------------------------------- colours (linear light)
ALU = Mat(PAINT, (0.36, 0.38, 0.40))
DARK = Mat(PAINT, (0.055, 0.058, 0.062))
WHITE = Mat(BOARDS, (0.70, 0.69, 0.66))
BRONZE = Mat(PAINT, (0.12, 0.085, 0.055))
BLACK = Mat(IRON, (0.030, 0.030, 0.034))
GALV = Mat(STEEL, (0.42, 0.43, 0.44))
CREAM = Mat(PAINT, (0.62, 0.61, 0.57))
RUBBER = Mat(PAINT, (0.018, 0.018, 0.02))
GREEN = Mat(FABRIC, (0.055, 0.12, 0.03))
POT = Mat(CLAY, (0.35, 0.14, 0.08))


# ---------------------------------------------------------------- openings
def hole(B, m, X0, X1, Z0, Z1, x0, x1, z0, z1, depth, reveal=None):
    """a wall with an opening: the wall's face around it and the four sides of the opening"""
    B.open = (x0, x1, z0, z1)
    B.wall(m, X0, x0, Z0, Z1)
    B.wall(m, x1, X1, Z0, Z1)
    B.wall(m, x0, x1, Z0, z0)
    B.wall(m, x0, x1, z1, Z1)
    r = reveal or m
    B.quad(r, [(x0, 0, z0), (x0, depth, z0), (x0, depth, z1), (x0, 0, z1)])
    B.quad(r, [(x1, depth, z0), (x1, 0, z0), (x1, 0, z1), (x1, depth, z1)])
    B.quad(r, [(x0, 0, z0), (x1, 0, z0), (x1, depth, z0), (x0, depth, z0)])
    B.quad(r, [(x0, depth, z1), (x1, depth, z1), (x1, 0, z1), (x0, 0, z1)])


def glass(B, x0, x1, z0, z1, y, key, curtains=0.5, rail=False):
    """one pane with a room behind it. Its colour tells the shader what hangs there: red = 0 nothing, 1/4…2/4 a blind drawn that far,
    2/4…3/4 curtains drawn that far; green = which cloth; blue = which room"""
    r = rnd(*key, 'c')
    kind = 0.0
    if r < curtains * 0.5:
        kind = 0.26 + 0.22 * rnd(*key, 'h')
    elif r < curtains:
        kind = 0.51 + 0.22 * rnd(*key, 'w')
    m = Mat(PAINT, (kind, rnd(*key, 'cm'), rnd(*key, 'rm')), False, PANE)
    keep = B.open
    B.open = (x0, x1, z0, z1)
    B.quad(m, [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)])
    B.open = keep


def window(
    B, m, x0, x1, z0, z1, y, key, lights=2, bars=(), fr=0.06, d=0.07, curtains=0.5, opens=True, sash=False
):
    """a window y metres behind the wall's face. lights: side by side; bars: heights (0…1) of cross bars; sash: the upper half stands forward"""
    if B.lod:
        f = y - d * 0.4
        glass(B, x0, x1, z0, z1, y, key, curtains)
        for a in (x0, x1 - fr):
            B.wall(m, a, a + fr, z0, z1, f)
        for a in (z0, z1 - fr):
            B.wall(m, x0 + fr, x1 - fr, a, a + fr, f)
        for q in range(1, lights):
            a = x0 + (x1 - x0) * q / lights - fr * 0.45
            B.wall(m, a, a + fr * 0.9, z0 + fr, z1 - fr, f)
        for b in bars:
            a = z0 + (z1 - z0) * b
            B.wall(m, x0 + fr, x1 - fr, a - fr * 0.35, a + fr * 0.35, f)
        return
    # the frame in the opening
    f = y - d
    B.box(m, x0, x0 + fr, f, y, z0, z1, 'blut')
    B.box(m, x1 - fr, x1, f, y, z0, z1, 'brut')
    B.box(m, x0 + fr, x1 - fr, f, y, z1 - fr, z1, 'blrt')
    B.box(m, x0 + fr, x1 - fr, f - 0.012, y, z0, z0 + fr, 'blru')
    w = (x1 - x0 - 2 * fr) / lights
    s = fr * 0.72  # each light has a casement of its own
    g = f + 0.018
    halves = (
        ((z0 + fr, z1 - fr),)
        if not sash
        else ((z0 + fr, (z0 + z1) / 2 + s / 2), ((z0 + z1) / 2 - s / 2, z1 - fr))
    )
    for q in range(
        lights + 1
    ):  # the dark joint around it: just behind the faces and under both, or one sees through at a slant
        a = x0 + fr + w * q
        for k, (za, zb) in enumerate(halves):
            B.wall(RUBBER, a - 0.02, a + 0.02, za, zb, g + (0.0 if k or not sash else 0.022) + 0.005)
    for q in range(lights):
        a = x0 + fr + w * q
        b = a + w
        for k, (za, zb) in enumerate(halves):
            h = g + (0.0 if k or not sash else 0.022)
            e = max(y, h + 0.028)  # its frame reaches behind the glass, or one sees past the pane at a slant
            B.box(m, a + 0.004, a + s, h, e, za, zb, 'blut')
            B.box(m, b - s, b - 0.004, h, e, za, zb, 'brut')
            B.box(m, a + s, b - s, h, e, za, za + s, 'blru')
            B.box(m, a + s, b - s, h, e, zb - s, zb, 'blrt')
            # a dark gasket, then the glass
            for ga, gb, gc, gd in (
                (a + s, a + s + 0.008, za + s, zb - s),
                (b - s - 0.008, b - s, za + s, zb - s),
            ):
                B.wall(RUBBER, ga, gb, gc, gd, h + 0.024)
            glass(B, a + s, b - s, za + s, zb - s, h + 0.026, (*key, q, 0), curtains)
            for v in bars:
                t = za + (zb - za) * v
                B.box(m, a + s, b - s, h + 0.006, h + 0.026, t - 0.012, t + 0.012, 'blr')
        if opens and w > 0.4 and not sash:
            hx = b - s * 0.55 if q % 2 == 0 else a + s * 0.55
            hz = z0 + (z1 - z0) * 0.42
            B.box(GALV, hx - 0.008, hx + 0.008, g - 0.03, g, hz, hz + 0.11, 'b')


def sill(B, m, x0, x1, z, out=0.10, t=0.07):
    """sloped, with a drip groove, wider than the opening"""
    a, b = x0 - 0.06, x1 + 0.06
    if B.lod:
        B.box(m, a, b, -out, 0.0, z - t, z)
    else:
        B.mould(
            m,
            a,
            b,
            [
                (0.0, z),
                (-out, z - 0.018),
                (-out, z - t),
                (-out + 0.02, z - t),
                (-out + 0.02, z - t + 0.012),
                (-out + 0.035, z - t + 0.012),
                (-out + 0.035, z - t),
                (0.0, z - t),
            ],
        )
        B.quad(m, [(x0, 0.0, z), (x1, 0.0, z), (x1, 0.12, z + 0.012), (x0, 0.12, z + 0.012)])
    B.shade(a, b, -out, 0.0, z - t, z)


def lintel(B, m, x0, x1, z, h=0.18, out=0.03):
    B.box(m, x0 - 0.12, x1 + 0.12, -out, 0.0, z, z + h)


CORNICE = [
    (0, 0.22),
    (-0.24, 0.22),
    (-0.24, 0.18),
    (-0.215, 0.165),
    (-0.20, 0.13),
    (-0.15, 0.095),
    (-0.10, 0.08),
    (-0.10, 0.055),
    (-0.06, 0.04),
    (-0.05, 0.0),
    (0, 0),
]
STRING = [(0, 0.10), (-0.09, 0.10), (-0.10, 0.085), (-0.10, 0.055), (-0.07, 0.035), (-0.05, 0.0), (0, 0)]


def run(B, m, x0, x1, z, profile=STRING, k=1.0):
    """a cornice or string course right across the bay"""
    B.mould(m, x0, x1, [(y * k, z + h * k) for y, h in profile], ends=False)
    B.shade(x0 - 3, x1 + 3, min(p[0] for p in profile) * k, 0, z, z + max(p[1] for p in profile) * k)


# ---------------------------------------------------------------- balconies and rails
def bars_rail(B, m, x0, x1, y, z0, h=1.05, step=0.11, r=0.008, belly=0.0):
    """upright bars between two flats; belly: how far they swell outwards at the foot"""
    B.box(m, x0, x1, y - 0.02, y + 0.02, z0 + h - 0.012, z0 + h, '')
    B.box(m, x0, x1, y - 0.012, y + 0.012, z0 + 0.08, z0 + 0.092, '')
    n = max(2, round((x1 - x0) / (step if B.lod == 0 else step * 2)))
    for q in range(n + 1):
        x = x0 + (x1 - x0) * q / n
        if belly and B.lod == 0:
            pts = [(y, z0 + h), (y, z0 + h * 0.55), (y - belly, z0 + h * 0.25), (y, z0 + 0.09)]
            for (ya, za), (yb, zb) in zip(pts, pts[1:]):
                B.tube(m, (x, yb, zb), (x, ya, za), r, 4)
        elif B.lod == 0:
            B.tube(m, (x, y, z0 + 0.09), (x, y, z0 + h), r, 4)
        else:
            B.box(m, x - r, x + r, y - r, y + r, z0 + 0.09, z0 + h, 'btu')


def end_rail(B, m, x, y0, y1, z0, h=1.05, step=0.11, r=0.008):
    n = max(1, round((y1 - y0) / (step if B.lod == 0 else step * 2)))
    B.box(m, x - 0.02, x + 0.02, y0, y1, z0 + h - 0.012, z0 + h, '')
    for q in range(n + 1):
        y = y0 + (y1 - y0) * q / n
        B.box(m, x - r, x + r, y - r, y + r, z0, z0 + h, 'tu')


def glass_rail(B, m, x0, x1, y, z0, h=1.05):
    B.quad(
        Mat(PAINT, (0.30, 0.38, 0.38), False, CLEAR),
        [(x0, y, z0 + 0.06), (x1, y, z0 + 0.06), (x1, y, z0 + h - 0.03), (x0, y, z0 + h - 0.03)],
    )
    if B.lod == 0:
        B.tube(m, (x0, y, z0 + h), (x1, y, z0 + h), 0.021, 8)
    else:
        B.box(m, x0, x1, y - 0.02, y + 0.02, z0 + h - 0.02, z0 + h + 0.02)
    n = max(1, round((x1 - x0) / 1.3))
    for q in range(n + 1):
        x = min(max(x0 + (x1 - x0) * q / n, x0 + 0.03), x1 - 0.03)
        B.box(m, x - 0.02, x + 0.02, y - 0.012, y + 0.03, z0 - 0.02, z0 + h, 'tu')


# ---------------------------------------------------------------- things on walls
def air_con(B, x, z, y=0.0, pipe=True):
    """an outdoor unit 0.80 m wide on two brackets, its fan behind a grille"""
    w, h, d = 0.80, 0.55, 0.28
    f = y - d - 0.06
    B.box(CREAM, x, x + w, f, f + d, z, z + h, '')
    B.shade(x, x + w, f, y, z, z + h)
    if B.lod:
        B.box(DARK, x + 0.07, x + 0.51, f - 0.006, f, z + 0.05, z + 0.49)
        return
    c = (x + 0.29, z + 0.275)
    n = 14
    for k in range(n):  # the fan's dark mouth, its rim, and rings of wire
        a, b = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        B.quad(
            DARK,
            [
                (c[0], f - 0.002, c[1]),
                (c[0] + 0.22 * math.cos(a), f - 0.002, c[1] + 0.22 * math.sin(a)),
                (c[0] + 0.22 * math.cos((a + b) / 2), f - 0.002, c[1] + 0.22 * math.sin((a + b) / 2)),
                (c[0] + 0.22 * math.cos(b), f - 0.002, c[1] + 0.22 * math.sin(b)),
            ],
        )
        for r in (0.23, 0.15, 0.08):
            p = [
                (c[0] + q * math.cos(t), f - 0.014, c[1] + q * math.sin(t))
                for t in (a, b)
                for q in (r - 0.006, r + 0.006)
            ]
            B.quad(GALV, [p[0], p[1], p[3], p[2]])
    for q in range(6):
        B.box(CREAM, x + 0.56, x + 0.77, f - 0.008, f, z + 0.10 + q * 0.06, z + 0.13 + q * 0.06)
    for q in (0.12, 0.66):
        B.box(GALV, x + q, x + q + 0.03, f + 0.02, y, z - 0.03, z, 'b')
        B.box(GALV, x + q, x + q + 0.03, y - 0.03, y, z - 0.28, z - 0.03, 'b')
    if pipe:
        B.tube(CREAM, (x + w + 0.03, y - 0.02, z - 0.5), (x + w + 0.03, y - 0.02, z + 0.3), 0.018, 6)
        B.tube(CREAM, (x + w, f + 0.2, z + 0.3), (x + w + 0.03, y - 0.02, z + 0.3), 0.018, 6)


def down_pipe(B, x, z0, z1, m=GALV, r=0.05):
    """a rainwater pipe with a socket and a clip"""
    B.tube(m, (x, -r - 0.03, z0), (x, -r - 0.03, z1), r, 10 if B.lod == 0 else 5)
    if B.lod == 0:
        t = z0 + (z1 - z0) * 0.55
        B.tube(m, (x, -r - 0.03, t), (x, -r - 0.03, t + 0.12), r * 1.22, 10, True)
        B.box(m, x - r * 1.35, x + r * 1.35, -2 * r - 0.036, 0, t + 0.3, t + 0.33)


def shutter(B, m, x0, x1, z0, z1, out=0.045):
    """a louvred leaf folded back against the wall"""
    B.box(m, x0, x0 + 0.05, -out, 0, z0, z1)
    B.box(m, x1 - 0.05, x1, -out, 0, z0, z1)
    for a, b in ((z0, z0 + 0.07), ((z0 + z1) / 2 - 0.035, (z0 + z1) / 2 + 0.035), (z1 - 0.07, z1)):
        B.box(m, x0 + 0.05, x1 - 0.05, -out, 0, a, b, 'blr')
    if B.lod:
        B.wall(m.of(rgb=[c * 0.72 for c in m.rgb]), x0 + 0.05, x1 - 0.05, z0, z1, -out * 0.55)
        return
    n = round((z1 - z0) / 0.055)
    for q in range(n):
        a = z0 + (z1 - z0) * q / n
        B.quad(
            m,
            [
                (x0 + 0.05, -out * 0.9, a),
                (x1 - 0.05, -out * 0.9, a),
                (x1 - 0.05, -out * 0.3, a + 0.05),
                (x0 + 0.05, -out * 0.3, a + 0.05),
            ],
        )


def awning(B, m, x0, x1, z, out=1.15, drop=0.5):
    """a sloping canvas with a valance, on two arms"""
    stripe = 0.32
    n = max(1, round((x1 - x0) / stripe)) if B.lod == 0 else 1
    pale = m.of(rgb=[0.6, 0.58, 0.53])
    for q in range(n):
        a, b = x0 + (x1 - x0) * q / n, x0 + (x1 - x0) * (q + 1) / n
        c = m if q % 2 == 0 else pale
        B.quad(c, [(a, -out, z - drop), (b, -out, z - drop), (b, -0.03, z), (a, -0.03, z)])
        B.quad(
            c,
            [
                (a, -0.03, z - 0.012),
                (b, -0.03, z - 0.012),
                (b, -out, z - drop - 0.012),
                (a, -out, z - drop - 0.012),
            ],
        )
        B.quad(
            c,
            [
                (a, -out - 0.002, z - drop - 0.2),
                (b, -out - 0.002, z - drop - 0.2),
                (b, -out, z - drop),
                (a, -out, z - drop),
            ],
        )
    B.shade(x0, x1, -out, 0, z - drop - 0.05, z - drop * 0.55)
    if B.lod == 0:
        for x in (x0 + 0.05, x1 - 0.05):
            B.tube(GALV, (x, 0, z - drop - 0.25), (x, -out + 0.05, z - drop - 0.02), 0.012, 5)


def lantern(B, x, z):
    B.box(BLACK, x - 0.02, x + 0.02, -0.16, 0, z + 0.27, z + 0.30)
    B.box(Mat(PAINT, (1.0, 0.72, 0.38), False, LAMP), x - 0.055, x + 0.055, -0.20, -0.09, z, z + 0.2, '')
    B.box(BLACK, x - 0.075, x + 0.075, -0.22, -0.07, z + 0.2, z + 0.225, '')


def planter(B, x0, x1, y, z, key):
    """a box of leaves"""
    B.box(POT, x0, x1, y - 0.09, y + 0.09, z, z + 0.17, '')
    leaves(B, x0, x1, y, z + 0.17, 0.26, key)


def leaves(B, x0, x1, y, z, h, key):
    n = round((x1 - x0) / (0.09 if B.lod == 0 else 0.22))
    for q in range(max(2, n)):
        x = x0 + (x1 - x0) * (q + 0.5) / max(2, n)
        a, k, s = rnd(*key, q, 'a') * 3.14, h * (0.6 + 0.6 * rnd(*key, q, 'h')), 0.07 if B.lod == 0 else 0.13
        dx, dy = math.cos(a) * s, math.sin(a) * s
        lean = (rnd(*key, q, 'l') - 0.6) * 0.16
        c = GREEN.of(rgb=[v * (0.7 + 0.8 * rnd(*key, q, 'c')) for v in GREEN.rgb])
        for flip in (1, -1):
            B.quad(
                c,
                [
                    (x - dx * flip, y - dy * flip, z - 0.02),
                    (x + dx * flip, y + dy * flip, z - 0.02),
                    (x + dx * 1.5 * flip, y + dy * 1.5 * flip + lean, z + k * 0.6),
                    (x - dx * 0.2 * flip, y - dy * 0.2 * flip + lean * 1.5, z + k),
                ],
                normal=[0, -0.6, 0.8],
            )


# ---------------------------------------------------------------- doors, shops and what is behind them
def panel_door(B, m, x0, x1, z0, z1, y, glazed=True, key=()):
    """a front door: frame, four panels or a glass upper half, letter plate, handle, hinges"""
    fr = 0.07
    B.box(WHITE, x0, x0 + fr, y - 0.06, y, z0, z1, 'blu')
    B.box(WHITE, x1 - fr, x1, y - 0.06, y, z0, z1, 'bru')
    B.box(WHITE, x0 + fr, x1 - fr, y - 0.06, y, z1 - fr, z1, 'blrt')
    a, b, t = x0 + fr, x1 - fr, z1 - fr
    if B.lod:
        B.wall(m, a, b, z0, t, y - 0.02)
        return
    st = 0.11
    mid = z0 + (t - z0) * 0.46
    for u, v in ((a, a + st), (b - st, b), ((a + b) / 2 - st / 2, (a + b) / 2 + st / 2)):
        B.box(m, u, v, y - (0.035 if u != (a + b) / 2 - st / 2 else 0.033), y, z0, t, 'btu')
    for u, v in ((z0, z0 + 0.2), (mid - st / 2, mid + st / 2), (t - st, t)):
        B.box(m, a + st, b - st, y - 0.035, y, u, v, 'blr')
    for u, v in ((a + st, (a + b) / 2 - st / 2), ((a + b) / 2 + st / 2, b - st)):
        B.wall(m, u, v, z0 + 0.2, mid - st / 2, y - 0.012)
        B.box(m, u + 0.03, v - 0.03, y - 0.022, y - 0.012, z0 + 0.23, mid - st / 2 - 0.03, 'b')
        if glazed:
            glass(B, u, v, mid + st / 2, t - st, y - 0.012, (*key, u), 0)
        else:
            B.wall(m, u, v, mid + st / 2, t - st, y - 0.012)
    B.box(BRONZE, (a + b) / 2 - 0.13, (a + b) / 2 + 0.13, y - 0.042, y - 0.035, mid - 0.025, mid + 0.025)
    B.tube(BRONZE, (b - 0.055, y - 0.04, z0 + 1.02), (b - 0.055, y - 0.085, z0 + 1.02), 0.018, 8, True)


def room(B, x0, x1, y0, y1, z0, z1, wall=(0.5, 0.47, 0.42), floor=(0.35, 0.32, 0.28), layer=PLASTER):
    """an interior: floor, ceiling and three walls, lit from inside"""
    w = Mat(layer, wall, False, INSIDE)
    f = Mat(FLOOR, floor, False, INSIDE)
    B.quad(f, [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)])
    B.quad(
        w.of(layer=PLASTER, rgb=(0.62, 0.61, 0.58)), [(x0, y1, z1), (x1, y1, z1), (x1, y0, z1), (x0, y0, z1)]
    )
    B.wall(w, x0, x1, z0, z1, y1)
    B.quad(w, [(x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1)])
    B.quad(w, [(x1, y1, z0), (x1, y0, z0), (x1, y0, z1), (x1, y1, z1)])


def ceiling_lights(B, x0, x1, y0, y1, z, n=2):
    lamp = Mat(PAINT, (1.0, 0.93, 0.80), False, LAMP)
    for q in range(n):
        y = y0 + (y1 - y0) * (q + 0.5) / n
        B.quad(
            lamp,
            [
                (x0 + 0.4, y + 0.06, z - 0.02),
                (x1 - 0.4, y + 0.06, z - 0.02),
                (x1 - 0.4, y - 0.06, z - 0.02),
                (x0 + 0.4, y - 0.06, z - 0.02),
            ],
        )


def shelves(B, x0, x1, y0, y1, z0, z1):
    """a gondola of goods, seen from the front and the sides"""
    g = Mat(GOODS, (0.42, 0.42, 0.42), False, INSIDE)
    s = Mat(PAINT, (0.45, 0.45, 0.44), False, INSIDE)
    B.box(g, x0, x1, y0, y1, z0 + 0.1, z1, '')
    B.box(s, x0 - 0.02, x1 + 0.02, y0 - 0.02, y1 + 0.02, z0, z0 + 0.1, '')
    B.box(s, x0 - 0.02, x1 + 0.02, y0 - 0.02, y1 + 0.02, z1, z1 + 0.03, '')


def table(B, x, y, z, m=None, stools=True):
    m = m or Mat(WOOD, (0.30, 0.18, 0.10), False, INSIDE)
    dk = Mat(PAINT, (0.05, 0.05, 0.05), False, INSIDE)
    B.box(m, x - 0.35, x + 0.35, y - 0.35, y + 0.35, z + 0.72, z + 0.75, '')
    B.box(dk, x - 0.03, x + 0.03, y - 0.03, y + 0.03, z, z + 0.72, '')
    if stools:
        for a in (-0.62, 0.62):
            B.box(m, x + a - 0.18, x + a + 0.18, y - 0.18, y + 0.18, z + 0.43, z + 0.47, '')
            B.box(m, x + a * 1.3 - 0.02, x + a * 1.3 + 0.02, y - 0.18, y + 0.18, z + 0.47, z + 0.86, '')
            for p in (-0.15, 0.15):
                for q in (-0.15, 0.15):
                    B.box(
                        dk,
                        x + a + p - 0.012,
                        x + a + p + 0.012,
                        y + q - 0.012,
                        y + q + 0.012,
                        z,
                        z + 0.43,
                        'tu',
                    )
