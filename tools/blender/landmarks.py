"""Real landmarks for the photo view, modelled from published measurements (sources below). Writes assets/photo/landmarks/<name>_raw.glb;
next: node tools/models/optimise.mjs landmark assets/photo/landmarks/<name>_raw.glb

   python3 tools/blender/landmarks.py [eiffel] [--sheet picture.png]

Blender's frame: x east, y north, z up, metres, before the landmark is turned to its true heading (src/photo/landmarks.js).

Eiffel Tower. From toureiffel.paris and structurae.net: 125 m square on the ground, legs 25 m wide, floors at 57.6, 115.7 and
276.1 m, 330 m to the tip (2022). The widths in between are read off the curve that joins those points, and the lattice is drawn
with fewer, thicker bars than the 18,000 real ones. It stands with its legs to the north, east, south and west.
"""

import math
import os
import sys

from common import *
from mathutils import Matrix, Vector

PARTS = {}  # material name -> (vertices, faces, how far along its wall each corner is)
MAT = ['iron']  # what bar() and box() are made of just now


def face(mat, pts, us=None):
    v, f, u = PARTS.setdefault(mat, ([], [], []))
    n = len(v)
    v += [tuple(p) for p in pts]
    f.append(tuple(range(n, n + len(pts))))
    u += us or [0.0] * len(pts)


def box(x0, y0, z0, x1, y1, z1, mat=None):
    prism([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], z0, z1, mat or MAT[0], mat or MAT[0], floor=True)


def prism(low, z0, z1, wall, roof=None, high=None, floor=False, z_high=None):
    """walls between two outlines (counter-clockwise, seen from above); u runs along each wall in metres, so windows start afresh"""
    high = high or low
    tops = z_high or [z1] * len(high)
    for k in range(len(low)):
        a, b, c, d = low[k], low[(k + 1) % len(low)], high[(k + 1) % len(low)], high[k]
        w = math.dist(a, b)
        t = math.dist(d, c)
        face(
            wall,
            [(*a, z0), (*b, z0), (*c, tops[(k + 1) % len(low)]), (*d, tops[k])],
            [0, w, (w + t) / 2, (w - t) / 2],
        )
    if roof:
        face(roof, [(*p, z) for p, z in zip(high, tops)])
    if floor:
        face(roof or wall, [(*p, z0) for p in reversed(low)])


def bar(a, b, w, d=None):
    a, b = Vector(a), Vector(b)
    w, d = w / 2, (d or w) / 2
    t = (b - a).normalized()
    s = t.cross(Vector((0, 0, 1)))
    s = s.normalized() if s.length > 1e-3 else Vector((1, 0, 0))
    u = t.cross(s).normalized()
    ring = [s * x * w + u * y * d for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    for k in range(4):
        p, q = ring[k], ring[(k + 1) % 4]
        face(MAT[0], (a + p, a + q, b + q, b + p))


def curve(table, z):
    """a smooth line through (height, value) points; the values fall like a power, as the tower's own edges do"""
    for (z0, v0), (z1, v1) in zip(table, table[1:]):
        if z <= z1:
            return (
                v0 * (v1 / v0) ** ((z - z0) / (z1 - z0))
                if v0 > 0 and v1 > 0
                else v0 + (v1 - v0) * (z - z0) / (z1 - z0)
            )
    return table[-1][1]


# half the width of the tower at each height, and how wide one leg is
PROFILE = [
    (0, 62.5),
    (14, 54.6),
    (28, 47.8),
    (43, 41.6),
    (57.6, 36.0),
    (76, 29.4),
    (95, 24.0),
    (115.7, 19.4),
    (140, 15.2),
    (165, 12.0),
    (190, 9.8),
    (220, 7.8),
    (250, 6.2),
    (276, 5.0),
    (296, 4.2),
]
LEG = [(0, 25.0), (28, 20.4), (57.6, 15.6), (86, 12.4), (115.7, 10.2), (140, 9.6), (165, 9.4), (190, 9.8)]
JOIN = 190.0  # above this the four legs are one


def panel(p, q, w, cross=2):
    """one face of a lattice between two edges: p and q are (bottom, top); crossed bars and a level one"""
    (a, c), (b, d) = p, q
    for k in range(cross):
        t0, t1 = k / cross, (k + 1) / cross
        a0, a1, b0, b1 = a.lerp(c, t0), a.lerp(c, t1), b.lerp(d, t0), b.lerp(d, t1)
        bar(a0, b1, w)
        bar(b0, a1, w)
        bar(a1, b1, w * 1.1)


def leg(sx, sy, levels):
    def corners(z):
        o, w = curve(PROFILE, z), curve(LEG, z)
        i = max(o - w, 0.02)
        return [Vector((sx * x, sy * y, z)) for x, y in ((o, o), (i, o), (i, i), (o, i))]

    for z0, z1 in zip(levels, levels[1:]):
        lo, hi = corners(z0), corners(z1)
        chord = 1.5 - 0.7 * z0 / JOIN
        for k in range(4):
            bar(lo[k], hi[k], chord)
            j = (k + 1) % 4
            panel((lo[k], hi[k]), (lo[j], hi[j]), 0.62 - 0.22 * z0 / JOIN, 2 if z0 < 57 else 2)


def eiffel():
    MAT[0] = 'iron'
    first, second, third = 57.6, 115.7, 276.1
    for sx in (-1, 1):
        for sy in (-1, 1):
            leg(sx, sy, [3, 14, 25, 35.5, 45.5, 54])
            leg(sx, sy, [61, 72, 83, 93.5, 103.5, 112.5])
            leg(sx, sy, [119, 129, 139, 149, 159.5, 170, 180, JOIN])
            # the masonry feet, one under each corner of a leg
            for x, y in ((62.5, 62.5), (37.5, 62.5), (62.5, 37.5), (37.5, 37.5)):
                box(sx * x - 3.4, sy * y - 3.4, 0, sx * x + 3.4, sy * y + 3.4, 3.4, 'stone')
    # the column above: one lattice, four faces
    z = JOIN
    while z < 272:
        z1 = min(z + max(6.5, curve(PROFILE, z) * 1.0), 273)
        o0, o1 = curve(PROFILE, z), curve(PROFILE, z1)
        cs = [(1, 1), (-1, 1), (-1, -1), (1, -1)]
        lo, hi = [Vector((x * o0, y * o0, z)) for x, y in cs], [Vector((x * o1, y * o1, z1)) for x, y in cs]
        for k in range(4):
            j = (k + 1) % 4
            bar(lo[k], hi[k], 0.9)
            panel((lo[k], hi[k]), (lo[j], hi[j]), 0.4, 1)
            bar(lo[k].lerp(lo[j], 0.5), hi[k].lerp(hi[j], 0.5), 0.45)
        z = z1
    # the great arches between the legs, just under the first floor, with their fan of short bars
    for turn in range(4):
        R = Matrix.Rotation(turn * math.pi / 2, 3, 'Z')
        n, prev = 30, None
        for k in range(n + 1):
            a = math.pi * k / n
            x, zz = -math.cos(a) * 37.6, 13 + math.sin(a) * 38.5
            y = curve(PROFILE, zz) - 0.8
            p = R @ Vector((x, y, zz))
            r = R @ Vector(
                (-math.cos(a) * 41, curve(PROFILE, 13 + math.sin(a) * 41.4) - 0.8, 13 + math.sin(a) * 41.4)
            )
            if prev:
                bar(prev[0], p, 1.0)
                bar(prev[1], r, 0.7)
                bar(prev[0], r, 0.35)
            bar(p, r, 0.35)
            if 6 <= k <= n - 6 and k % 2 == 0:
                bar(r, R @ Vector((-math.cos(a) * 41, curve(PROFILE, 54) - 0.6, 54.5)), 0.4)
            prev = (p, r)
    # the lattice girders that tie the legs together under each floor
    for z0, z1, w in ((52.5, 56.8, 0.5), (111.5, 115, 0.4)):
        for turn in range(4):
            R = Matrix.Rotation(turn * math.pi / 2, 3, 'Z')
            o0, o1 = curve(PROFILE, z0), curve(PROFILE, z1)
            m = 16 if z0 < 60 else 10
            for k in range(m):
                t0, t1 = 2 * k / m - 1, 2 * (k + 1) / m - 1
                a, b = Vector((t0 * o0, o0, z0)), Vector((t1 * o0, o0, z0))
                c, d = Vector((t0 * o1, o1, z1)), Vector((t1 * o1, o1, z1))
                for s, t in ((a, d), (b, c), (a, b), (c, d)):
                    bar(R @ s, R @ t, w)

    def ring(o, i, z0, z1):
        for x0, y0, x1, y1 in ((-o, i, o, o), (-o, -o, o, -i), (-o, -i, -i, i), (i, -i, o, i)):
            box(x0, y0, z0, x1, y1, z1)

    def rail(o, z, h, step):
        n = round(2 * o / step)
        for turn in range(4):
            R = Matrix.Rotation(turn * math.pi / 2, 3, 'Z')
            for q in (h, h * 0.5):
                bar(R @ Vector((-o, o, z + q)), R @ Vector((o, o, z + q)), 0.16)
            for k in range(n):
                p = -o + 2 * o * k / n
                bar(R @ Vector((p, o, z)), R @ Vector((p, o, z + h)), 0.14)

    # first floor: a square walk round an open middle, its arcade, and the pavilions
    ring(37.6, 14.5, first - 0.9, first)
    ring(38.4, 36.8, first - 1.8, first - 0.4)
    rail(38.2, first, 4.6, 3.2)
    ring(38.4, 36.4, first + 4.4, first + 4.9)
    for x0, y0, x1, y1 in ((-16, 17, 16, 28), (-16, -28, 16, -17), (17, -13, 27, 13), (-27, -13, -17, 13)):
        box(x0, y0, first, x1, y1, first + 5.4)
    # second floor
    ring(20.6, 5.5, second - 0.8, second)
    ring(21.2, 19.8, second - 1.5, second - 0.3)
    rail(21.0, second, 2.6, 2.4)
    ring(16.5, 6.0, second + 0.1, second + 4.0)
    rail(16.4, second + 4.0, 2.4, 2.4)
    # the top: two decks, the caged gallery, the cupola and the mast
    for k in range(4):
        a = curve(PROFILE, 262 + 3 * k)
        ring(a + 0.6 + k * 0.7, a - 0.4, 262 + 3 * k, 263 + 3 * k)
    box(-8.3, -8.3, third - 2.6, 8.3, 8.3, third - 1.9)
    box(-7.9, -7.9, third - 1.9, 7.9, 7.9, third + 1.6)
    box(-8.2, -8.2, third + 1.6, 8.2, 8.2, third + 2.1)
    rail(7.0, third + 2.1, 3.0, 1.6)
    box(-4.4, -4.4, third + 2.1, 4.4, 4.4, third + 8.6)
    box(-5.2, -5.2, third + 8.6, 5.2, 5.2, third + 9.2)
    prev = None
    for k in range(7):
        a = k / 6 * math.pi / 2
        o, zz = 4.2 * math.cos(a) + 0.9, third + 9.2 + 8.6 * math.sin(a)
        cs = [Vector((x * o, y * o, zz)) for x, y in ((1, 1), (-1, 1), (-1, -1), (1, -1))]
        for j in range(4):
            if prev:
                bar(prev[j], cs[j], 0.5)
            bar(cs[j], cs[(j + 1) % 4], 0.35)
        prev = cs
    box(-1.7, -1.7, third + 9.2, 1.7, 1.7, 300)
    for z0, z1, w in ((300, 312, 1.7), (312, 321, 1.1), (321, 330, 0.5)):
        bar((0, 0, z0), (0, 0, z1), w)
    for zz in (303, 306, 309, 314, 317):
        for x, y in ((1.8, 0), (0, 1.8)):
            bar((-x, -y, zz), (x, y, zz), 0.4)


def turned(pts, a, at=(0, 0)):
    c, s = math.cos(a), math.sin(a)
    return [(x * c - y * s + at[0], x * s + y * c + at[1]) for x, y in pts]


def disc(r, n=24, at=(0, 0)):
    return [
        (at[0] + r * math.cos(2 * math.pi * k / n), at[1] + r * math.sin(2 * math.pi * k / n))
        for k in range(n)
    ]


def rect(w, d):
    return [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)]


def sands():
    """long side along y, the overhanging end at +y, the glass side at -x"""
    top, deck = 194.0, 200.0
    # (middle along y, how far the east leg stands out at the ground)
    for mid, out in ((74, 34), (-22, 27), (-114, 21)):
        n = 26
        long0, long1 = 33.0, 31.0
        for k in range(n):
            a, b = k / n, (k + 1) / n
            z0, z1 = a * top, b * top
            y0, y1 = long0 + (long1 - long0) * a, long0 + (long1 - long0) * b

            def lean(t):
                return out * max(0.0, 1 - t / 0.62) ** 1.7

            for x0, x1, west, east in (
                (-15.5, -1.0, 'sands_glass', 'concrete'),
                (-1.0, 13.5, 'concrete', 'sands_garden'),
            ):
                s0, s1 = (0, 0) if x0 < -2 else (lean(a), lean(b))
                lo = [(x0 + s0, mid - y0), (x1 + s0, mid - y0), (x1 + s0, mid + y0), (x0 + s0, mid + y0)]
                hi = [(x0 + s1, mid - y1), (x1 + s1, mid - y1), (x1 + s1, mid + y1), (x0 + s1, mid + y1)]
                for q, mat in enumerate(('concrete', east, 'concrete', west)):
                    if (q == 1 and x0 < -2 or q == 3 and x0 > -2) and lean(b) < 0.4:
                        continue  # the two legs touch here
                    p, r = lo[q], lo[(q + 1) % 4]
                    s, t = hi[(q + 1) % 4], hi[q]
                    w = math.dist(p, r)
                    face(mat, [(*p, z0), (*r, z0), (*s, z1), (*t, z1)], [0, w, w, 0])
        face('concrete', [(x, mid + y, top) for x, y in ((-15.5, -31), (13.5, -31), (13.5, 31), (-15.5, 31))])
        # the glass hall between the legs, at the bottom
        g = out - 3
        if g > 4:
            prism(
                [(-1, mid - 28), (-1 + g, mid - 28), (-1 + g, mid + 28), (-1, mid + 28)],
                0,
                17,
                'glass_clear',
                'glass_clear',
                high=[(-1, mid - 28), (-1 + g * 0.6, mid - 28), (-1 + g * 0.6, mid + 28), (-1, mid + 28)],
            )
        box(-9, mid - 22, top, 7, mid + 22, deck - 6.0 + 1.5, 'concrete')
    # the park on top: a hull 340 m long and 38 m wide, gently bent, its north end 66.5 m past the last tower
    end = 74 + 31 + 66.5
    m, rings = 44, []
    for k in range(m + 1):
        t = k / m
        y = end - 340 * t
        w = (
            19.0
            * min(
                1,
                (math.sin(min(1, t / 0.22) * math.pi / 2) ** 0.6),
                (math.sin(min(1, (1 - t) / 0.14) * math.pi / 2) ** 0.6),
            )
            + 0.05
        )
        x = -1.0 + 9.0 * (1 - (2 * t - 1) ** 2) - 5
        rings.append(
            [
                (x + sx * w, y, zz)
                for sx, zz in (
                    (-1, deck + 1.2),
                    (-0.93, deck - 2.4),
                    (-0.55, deck - 6.0),
                    (0.55, deck - 6.0),
                    (0.93, deck - 2.4),
                    (1, deck + 1.2),
                )
            ]
        )
    for a, b in zip(rings, rings[1:]):
        for q in range(5):
            face('white', (a[q], b[q], b[q + 1], a[q + 1]))
        face('deck', (a[5], b[5], b[0], a[0]))

    def edge(y, side, inset=0.0):
        k = max(0, min(m - 1, int((end - y) / 340 * m)))
        t = (end - y) / 340 * m - k
        q = 0 if side < 0 else 5
        return rings[k][q][0] * (1 - t) + rings[k + 1][q][0] * t - side * inset

    # the 146 m pool on the city side, palms, the round restaurants, the lift houses
    n = 16
    for k in range(n):
        y0, y1 = 34 - 146 * k / n, 34 - 146 * (k + 1) / n
        a, b = edge(y0, -1, 0.8), edge(y1, -1, 0.8)
        face(
            'pool',
            (
                (a, y0, deck + 1.55),
                (b, y1, deck + 1.55),
                (b + 7.5, y1, deck + 1.55),
                (a + 7.5, y0, deck + 1.55),
            ),
        )
        face('white', ((a, y0, deck + 1.55), (a, y0, deck + 0.9), (b, y1, deck + 0.9), (b, y1, deck + 1.55)))
    for y in (92, 58, -30, -76, -122, -150):
        prism(
            disc(6.5, 20, ((edge(y, -1) + edge(y, 1)) / 2 + 3, y)),
            deck + 1.2,
            deck + 6.4,
            'glass_clear',
            'white',
        )
    rnd = np.random.default_rng(4)
    for k in range(120):
        y = float(rnd.uniform(-156, 150))
        side = 1 if k % 3 else -1
        if side < 0 and -114 < y < 36:
            side = 1
        x, h = edge(y, side, float(rnd.uniform(2.0, 9.0))), float(rnd.uniform(4.0, 7.5))
        r = h * 0.42
        for a, b in ((0, 1), (1, 0)):
            face(
                'leaf',
                (
                    (x - a * r, y - b * r, deck + h * 0.45),
                    (x + a * r, y + b * r, deck + h * 0.45),
                    (x + a * r * 0.7, y + b * r * 0.7, deck + 1.2 + h),
                    (x - a * r * 0.7, y - b * r * 0.7, deck + 1.2 + h),
                ),
            )
        face(
            'leaf',
            [
                (x + r * math.cos(q * math.pi / 3), y + r * math.sin(q * math.pi / 3), deck + h * 0.85)
                for q in range(6)
            ],
        )


def petronas():
    """the towers stand west (-x) and east (+x) of the bridge's middle"""

    def star(r):
        # two squares, one turned by an eighth, with a round bay in each of the eight inner corners
        out, inner = [], r * math.cos(math.pi / 4) / math.cos(math.pi / 8)
        for k in range(8):
            a = k * math.pi / 4
            out.append((r * math.cos(a), r * math.sin(a)))
            c, rr = inner * 0.90, r * 0.175
            for q in (-0.9, 0, 0.9):
                b = a + math.pi / 8
                out.append((c * math.cos(b) + rr * math.cos(b + q), c * math.sin(b) + rr * math.sin(b + q)))
        return out

    # height of each stage and the tower's radius there; six steps in, the last ones close together
    steps = [
        (0, 23.1),
        (243, 23.1),
        (243, 21.6),
        (298, 21.4),
        (298, 18.4),
        (336, 18.0),
        (336, 14.6),
        (354, 14.0),
        (354, 10.8),
        (367, 9.8),
        (367, 6.6),
        (378, 5.2),
    ]
    for sx in (-1, 1):
        at = (sx * 50.5, 0)

        def put(r):
            return [(x + at[0], y) for x, y in star(r)]

        for (z0, r0), (z1, r1) in zip(steps[::2], steps[1::2]):
            prism(put(r0), z0, z1, 'petronas', 'steel', high=put(r1))
            prism(put(r0 + 0.5), z1 - 1.2, z1, 'steel', 'steel')
        # the pinnacle: 73.5 m of rings, a ball and a mast
        z, r = 378.0, 4.6
        for k in range(9):
            prism(disc(r, 16, at), z, z + 3.0, 'steel', 'steel', high=disc(r * 0.88, 16, at))
            z, r = z + 3.0, r * 0.80
        prism(disc(1.0, 10, at), z, 440, 'steel', 'steel', high=disc(0.45, 10, at))
        for a, b, z0, z1 in ((0.7, 2.1, 438, 440), (2.1, 2.1, 440, 441.4), (2.1, 0.7, 441.4, 443.4)):
            prism(disc(a, 14, at), z0, z1, 'steel', 'steel', high=disc(b, 14, at))
        prism(disc(0.35, 8, at), 443, 451.9, 'steel', 'steel', high=disc(0.08, 8, at))
        # the 44-storey round annexe beside each tower
        prism(disc(11.5, 28, (at[0] + sx * 9, -28.5)), 0, 178, 'petronas', 'steel')
        prism(disc(9.4, 28, (at[0] + sx * 9, -28.5)), 178, 186, 'petronas', 'steel')
    # the bridge at 170 m: two floors, 58.4 m long, with its two legs down to the 29th floor
    MAT[0] = 'steel'
    prism(
        [(-29.2, -2.65), (29.2, -2.65), (29.2, 2.65), (-29.2, 2.65)],
        170,
        179.45,
        'glass_clear',
        'steel',
        floor=True,
    )
    for z in (169.6, 174.4, 179.2):
        box(-29.4, -2.95, z, 29.4, 2.95, z + 0.6)
    for sx in (-1, 1):
        for y in (-1.6, 1.6):
            bar((sx * 1.2, y * 0.7, 169.8), (sx * 29.0, y, 120.0), 1.3)
    # the shared podium
    prism([(-72, -30), (72, -30), (72, 26), (-72, 26)], 0, 21, 'stone', 'concrete')


def khalifa():
    """one wing points to +y; three wings, 120 degrees apart, step back in turn as they rise"""

    def wing(r, w, a):
        nose = [(w * math.cos(q * math.pi / 8), r - w + w * math.sin(q * math.pi / 8)) for q in range(9)]
        pts = [(w, 0.0)] + nose + [(-w, 0.0)]
        return turned(pts, a)

    n = 27
    tops = [68 + (585 - 68) * ((k + 1) / n) ** 0.92 for k in range(n)]
    low = [0.0, 0.0, 0.0]
    size = [[62.0 - 6.0 * j for j in range(9)] for _ in range(3)]
    for k in range(n):
        w, j = k % 3, k // 3
        r, half = size[w][j], 11.2 - 0.62 * j
        a = w * 2 * math.pi / 3
        if r > half + 1:
            prism(wing(r, half, a), low[w], tops[k], 'khalifa', 'steel')
            prism(
                wing(r + 0.25, half + 0.25, a), tops[k] - 5.5, tops[k] - 0.2, 'steel'
            )  # the dark band of each plant floor
        low[w] = tops[k]
    # the six-sided core, and above the last floor the telescoping spire
    core = [
        (13.8, 0, 440),
        (12.2, 440, 520),
        (10.2, 520, 585),
        (7.6, 585, 628),
        (5.6, 628, 668),
        (4.0, 668, 706),
        (2.7, 706, 745),
        (1.7, 745, 783),
        (0.9, 783, 812),
    ]
    for r, z0, z1 in core:
        prism(disc(r, 6 if r > 9 else 14), z0, z1, 'khalifa' if z0 < 585 else 'steel', 'steel')
    prism(disc(0.6, 8), 812, 828, 'steel', 'steel', high=disc(0.1, 8))
    for k in range(3):
        a = k * 2 * math.pi / 3 + math.pi / 3
        prism(disc(15, 20, (30 * -math.sin(a), 30 * math.cos(a))), 0, 11, 'glass_clear', 'steel')


R_SHELL = 75.2  # every shell is cut from a ball of this radius


def shell(at, heading, foot, apex, back, scale=1.0, base=0.0):
    """one roof: two mirrored pieces of the ball. foot = (half width, along), apex and back = (along, height) on the ridge;
    the ribs fan out from the foot to the ridge, as the real ones do"""
    F, A, B = Vector((foot[0], foot[1], base)), Vector((0, *apex)), Vector((0, *back))
    # the ball through those three points whose middle lies inside and below
    ab, ac = B - A, F - A
    nn = ab.cross(ac)
    mid = A + (nn.cross(ab) * ac.length_squared + ac.cross(nn) * ab.length_squared) / (2 * nn.length_squared)
    rise = math.sqrt(max(R_SHELL**2 * scale**2 - (mid - A).length_squared, 0))
    C = min((mid + nn.normalized() * rise, mid - nn.normalized() * rise), key=lambda c: c.z + c.x)
    c0 = Vector((0, C.y, C.z))
    r0 = (A - c0).length
    a0, a1 = math.atan2(A.z - C.z, A.y - C.y), math.atan2(B.z - C.z, B.y - C.y)
    ca, sa = math.cos(heading), math.sin(heading)

    def out(p, side):
        x, y, z = p.x * side, p.y, p.z
        return (x * ca - y * sa + at[0], x * sa + y * ca + at[1], z)

    n, m = 14, 12
    ribs = []
    for k in range(n + 1):
        a = a0 + (a1 - a0) * k / n
        e = c0 + Vector((0, math.cos(a), math.sin(a))) * r0
        u, v = (F - C).normalized(), (e - C).normalized()
        w = math.acos(max(-1, min(1, u.dot(v))))
        ribs.append(
            [
                C + (u * math.sin(w * (1 - q / m)) + v * math.sin(w * q / m)) / math.sin(w) * R_SHELL * scale
                for q in range(m + 1)
            ]
        )
    for side in (-1, 1):
        for a, b in zip(ribs, ribs[1:]):
            for q in range(m):
                pts = [out(p, side) for p in ((a[q], b[q], b[q + 1], a[q + 1]) if q else (a[0], b[1], a[1]))]
                face('tile', pts if side > 0 else pts[::-1])
        # a rim in concrete, and the glass wall: the mouth's own outline, a little smaller and further in
        inward = -1 if apex[0] > back[0] else 1
        pivot = Vector((0, foot[1], base))

        def hung(t):
            t = pivot + (t - pivot) * 0.94
            return t + Vector((0, inward * (1.0 + 0.10 * (t.z - base)), 0))

        for q in range(m):
            p, r = ribs[0][q], ribs[0][q + 1]
            inn = Vector((0, inward * 0.4, -1.3))
            face('concrete', [out(t, side) for t in (p, r, r + inn, p + inn)])
            g = [hung(p), hung(r)]
            low = [Vector((t.x, pivot.y + inward, base)) for t in g]
            face(
                'glass_amber',
                [out(t, side) for t in (low[0], low[1], g[1], g[0])],
                [low[0].x, low[1].x, low[1].x, low[0].x],
            )


def opera():
    """north is +y: the bigger hall west, the smaller east, both fanning out to the harbour; the restaurant south-west"""
    podium = [
        (-46, -91),
        (46, -91),
        (59, -40),
        (57, 46),
        (40, 80),
        (22, 91),
        (-24, 91),
        (-44, 78),
        (-60, 44),
        (-60, -40),
    ]
    prism(podium, 0, 6.5, 'granite', 'granite')
    prism([(x * 0.93, y * 0.93 + 4) for x, y in podium[:]], 6.5, 12.5, 'granite', 'granite')
    # the great steps on the south side
    for k in range(12):
        box(-43, -92 + 1.9 * k, 0, 43, -90.1 + 1.9 * k, 1.0 * (k + 1), 'granite')
    b = 12.5
    for at, head, s in (((-24, -4), math.radians(5.5), 1.0), ((25, -8), math.radians(-7.0), 0.83)):

        def hall(foot, apex, back):
            shell(
                at,
                head,
                (foot[0] * s, foot[1] * s),
                (apex[0] * s, b + (apex[1] - b) * s),
                (back[0] * s, b + (back[1] - b) * s),
                1.0,
                b,
            )

        hall((23.5, -8), (18, 67.0), (-30, 34))  # the tallest
        hall((20.5, 24), (47, 52.0), (3, 33))
        hall((15.5, 50), (69, 38.0), (32, 24))  # the one over the northern foyer
        hall((18.5, -26), (-49, 42.0), (-10, 31))  # and the one that looks back to the steps
    for y, k in ((-62, 1.0), (-48, 0.8)):
        shell(
            (-47, y),
            math.radians(8 if k == 1 else 188),
            (8.0 * k, 0),
            (9 * k, b + 13 * k),
            (-9 * k, b + 4.5 * k),
            0.45,
            b - 3,
        )


def shard():
    # eight sloping sheets of glass that never quite meet, all aimed at one point far up
    plan = [(-33, -20), (-12, -31), (17, -29), (33, -12), (31, 15), (12, 29), (-15, 30), (-32, 13)]
    ends = [292, 304.1, 297, 309.6, 300, 306, 289, 302]
    tip = 326.0
    levels = [0, 20, 60, 100, 150, 200, 244.3]

    def at(p, z, k=1.0):
        t = 1 - z / tip
        return (p[0] * t * k, p[1] * t * k)

    for z0, z1 in zip(levels, levels[1:]):
        prism([at(p, z0, 0.955) for p in plan], z0, z1, 'shard', high=[at(p, z1, 0.955) for p in plan])
    face('concrete', [(*at(p, 244.3, 0.955), 244.3) for p in plan])
    for k, p in enumerate(plan):
        q = plan[(k + 1) % 8]
        a = tuple(p[i] + (q[i] - p[i]) * 0.045 for i in (0, 1))
        b = tuple(p[i] + (q[i] - p[i]) * 0.955 for i in (0, 1))
        w = math.dist(a, b)
        zz = [0, 100, 200, 250, ends[k]]
        for z0, z1 in zip(zz, zz[1:]):
            t0, t1 = 1 - z0 / tip, 1 - z1 / tip
            face(
                'shard',
                [(*at(a, z0), z0), (*at(b, z0), z0), (*at(b, z1), z1), (*at(a, z1), z1)],
                [0, w * t0, w * (t0 + t1) / 2, w * (t0 - t1) / 2],
            )
    # the open steel floors inside the spire
    MAT[0] = 'steel'
    for k in range(14):
        z = 248 + 3.7 * k
        o = [at(p, z, 0.86) for p in plan]
        prism(o, z, z + 0.45, 'steel', 'steel', floor=True)
    bar((0, 0, 244), (0, 0, 303), 1.6)


def empire():
    """the long side lies along x (its street, 33rd to 34th), Fifth Avenue at +x"""

    def notched(w, d, cut_w, cut_d):
        x, y, a, c = w / 2, d / 2, w / 2 - cut_w, d / 2 - cut_d
        return [
            (-a, -y),
            (a, -y),
            (a, -c),
            (x, -c),
            (x, c),
            (a, c),
            (a, y),
            (-a, y),
            (-a, c),
            (-x, c),
            (-x, -c),
            (-a, -c),
        ]

    # base and setbacks: five floors over the whole site, then stepping in to the shaft, which runs to the 86th floor at 320 m
    prism(rect(129.2, 57.0), 0, 23.5, 'limestone', 'concrete')
    for w, d, cw, cd, z0, z1 in (
        (101, 47.5, 11, 4, 23.5, 80),
        (87, 45, 10, 5, 80, 98),
        (76, 43.5, 10, 6, 98, 116),
        (57, 41.5, 7.5, 5, 116, 272),
        (51, 37, 7, 5, 272, 304),
        (45, 31, 6.5, 4.5, 304, 320),
    ):
        prism(notched(w, d, cw, cd), z0, z1, 'limestone', 'concrete')
    MAT[0] = 'steel'
    prism(rect(26, 22), 320, 326, 'limestone', 'steel')
    prism(rect(15, 15), 326, 334, 'limestone', 'steel')
    prism(disc(5.4, 16), 334, 367, 'mast', 'steel')
    for k in range(4):  # the winged corners of the mast
        a = k * math.pi / 2 + math.pi / 4
        prism(
            turned([(3.5, -1.0), (8.2, -1.0), (8.2, 1.0), (3.5, 1.0)], a),
            326,
            350,
            'steel',
            'steel',
            high=turned([(3.5, -0.8), (5.8, -0.8), (5.8, 0.8), (3.5, 0.8)], a),
        )
    prism(disc(5.9, 16), 367, 373.1, 'mast', 'steel')
    prism(disc(5.2, 16), 373.1, 381, 'steel', 'steel', high=disc(1.6, 16))
    for z0, z1, w in ((381, 404, 2.4), (404, 425, 1.6), (425, 443.2, 0.6)):
        bar((0, 0, z0), (0, 0, z1), w)


# name: (what builds it, height it must come out at, its colours for the picture)
BUILD = {
    'eiffel': (eiffel, 330.0),
    'sands': (sands, None),
    'petronas': (petronas, 451.9),
    'khalifa': (khalifa, 828.0),
    'opera': (opera, None),
    'shard': (shard, 309.6),
    'empire': (empire, 443.2),
}
LOOK = {
    'iron': (0.235, 0.15, 0.082),
    'stone': (0.5, 0.46, 0.4),
    'concrete': (0.52, 0.51, 0.49),
    'steel': (0.55, 0.57, 0.6),
    'white': (0.75, 0.75, 0.74),
    'tile': (0.80, 0.77, 0.70),
    'granite': (0.42, 0.31, 0.25),
    'limestone': (0.55, 0.50, 0.42),
    'leaf': (0.06, 0.14, 0.03),
    'deck': (0.35, 0.28, 0.2),
    'pool': (0.05, 0.35, 0.45),
    'glass_amber': (0.2, 0.11, 0.05),
    'sands_garden': (0.3, 0.33, 0.25),
}


def make(name):
    PARTS.clear()
    BUILD[name][0]()
    out = []
    for mat, (v, f, u) in sorted(PARTS.items()):
        me = bpy.data.meshes.new(mat)
        me.from_pydata(v, [], f)
        uv = me.uv_layers.new(name='uv')
        for lp in me.loops:
            uv.data[lp.index].uv = (min(1, max(0, u[lp.vertex_index] / 512)), 0)
        o = bpy.data.objects.new(mat, me)
        bpy.context.scene.collection.objects.link(o)
        if mat == 'tile':  # the shells are smooth, everything else is flat
            import bmesh

            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-3)
            bm.to_mesh(me)
            bm.free()
            me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        m = bpy.data.materials.new(mat)
        m.use_nodes = True
        m.use_backface_culling = False
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*LOOK.get(mat, (0.10, 0.16, 0.21)), 1)
        b.inputs['Roughness'].default_value = 0.6 if mat in LOOK else 0.15
        me.materials.append(m)
        out.append(o)
    pts = np.array([p for v, _, _ in PARTS.values() for p in v])
    lo, hi = pts.min(0), pts.max(0)
    tris = sum(len(q) - 2 for _, f, _ in PARTS.values() for q in f)
    print(f'[{name}] {tris} triangles, {hi[0] - lo[0]:.1f} x {hi[1] - lo[1]:.1f} m, {hi[2]:.1f} m tall')
    want = BUILD[name][1]
    assert want is None or abs(hi[2] - want) < 0.1, 'height differs from the published one'
    return out, hi


def picture(hi, path, seen=(1, -1)):
    s = bpy.context.scene
    w = bpy.data.worlds.new('w')
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.72, 0.95, 1)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4
    sun.rotation_euler = (math.radians(50), 0, math.radians(40))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    far = max(hi[2], max(hi[0], hi[1]) * 1.5) * 1.25
    cam.location = (seen[0] * far, seen[1] * far, hi[2] * 0.75 + 25)
    cam.rotation_euler = (
        (Vector((0, 0, hi[2] * 0.48)) - Vector(cam.location)).to_track_quat('-Z', 'Y').to_euler()
    )
    cam.data.lens = 38
    cam.data.clip_end = 9000
    for q in (sun, cam):
        s.collection.objects.link(q)
    s.camera = cam
    s.render.filepath = os.path.abspath(path)
    s.render.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    args = sys.argv[1:]
    sheet = args[args.index('--sheet') + 1] if '--sheet' in args else ''
    for name in [a for a in args if a in BUILD] or BUILD:
        reset(24, (640, 800))
        _, hi = make(name)
        os.makedirs(f'{OUT}/landmarks', exist_ok=True)
        bpy.ops.object.select_all(action='SELECT')
        bpy.ops.export_scene.gltf(
            filepath=f'{OUT}/landmarks/{name}_raw.glb', export_format='GLB', export_yup=True
        )
        if sheet:
            picture(
                hi,
                f'{sheet}_{name}.png',
                (-1, -1) if name in ('sands',) else (0.8, 1.1) if name == 'opera' else (0.75, -1.2),
            )
