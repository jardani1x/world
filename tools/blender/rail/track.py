"""Track and viaduct in pieces ten metres long, which the site bends along the line: the bed with sleepers, rails and the third rail; the
two halves of a deck, one with a parapet and one that joins the neighbour's; and piers.

Frame: x to the right of the way, y along it (0 … 10), z up from the top of the rails. What belongs to a deck half runs from x = 0 to its
edge at EDGE and is stretched to where the edge really lies."""

import math

import ground
import numpy as np
from body import Kit, unit

L, EDGE, JOIN = 10.0, 2.6, 2.5
RAIL = 0.7525  # from the middle of the track to the middle of a rail head (gauge 1435 mm)
GREY, PALE, RUST, WHITE, STEEL = (
    (0.56, 0.55, 0.52),
    (0.62, 0.60, 0.56),
    (0.20, 0.085, 0.048),
    (0.80, 0.82, 0.83),
    (0.60, 0.61, 0.62),
)
SOFFIT = -2.70  # the underside of the deck
SLEEPERS = 16


def sweep(k, key, line, area, rows=4, c=(1, 1, 1), y0=0.0, y1=L, along=None, v0=0.0, smooth=(), flip=False):
    """a section [(x, z) …] drawn out along y. area: part of the sheet, with v measured along the section, or a patch. smooth: corners
    where the shading runs on"""
    p = np.array(line, float)
    d = np.diff(p, axis=0)
    ln = np.hypot(d[:, 0], d[:, 1])
    n = np.stack([-d[:, 1], d[:, 0]], 1) / np.maximum(1e-9, ln)[:, None]
    if flip:
        n = -n
    v = v0 + np.r_[0, np.cumsum(ln)]
    ys = np.linspace(y0, y1, rows + 1)
    if area in ground.AREA:  # cut where the picture begins anew
        ys = np.unique(
            np.round(
                np.r_[ys, np.arange(math.ceil(y0 / ground.AREA[area][4] + 1e-6), 99) * ground.AREA[area][4]],
                5,
            )
        )
        ys = ys[(ys > y0 - 1e-4) & (ys < y1 + 1e-4)]
    for i in range(len(d)):
        na = unit(n[i] + n[i - 1]) if i in smooth else n[i]
        nb = unit(n[i] + n[i + 1]) if i + 1 in smooth and i + 1 < len(n) else n[i]
        for a, b in zip(ys, ys[1:]):
            q = [
                (p[i, 0], a, p[i, 1]),
                (p[i, 0], b, p[i, 1]),
                (p[i + 1, 0], b, p[i + 1, 1]),
                (p[i + 1, 0], a, p[i + 1, 1]),
            ]
            m = [np.array((na[0], 0, na[1]))] * 2 + [np.array((nb[0], 0, nb[1]))] * 2
            if area in ground.PATCH:
                uv = [ground.patch(area)] * 4
            else:
                span, tall = ground.AREA[area][4:]
                base = math.floor((a + 1e-6) / span) * span
                wrap = lambda w: min(tall, max(0.0, w))
                uv = [
                    ground.spot(area, t - base, wrap(w))
                    for t, w in ((a, v[i]), (b, v[i]), (b, v[i + 1]), (a, v[i + 1]))
                ]
            k.quad(key, q, m, uv, c)


def rail_profile(x, s):
    """the section of a rail, base first, up one side and down the other"""
    h = [
        (0.075, -0.172),
        (0.075, -0.160),
        (0.012, -0.138),
        (0.0085, -0.055),
        (0.036, -0.040),
        (0.036, -0.012),
        (0.026, 0.0),
    ]
    return [(x + a, z) for a, z in h] + [(x - a, z) for a, z in h[::-1]]


def rails(k, key, rows=4):
    for s in (-1, 1):
        p = rail_profile(s * RAIL, s)
        sweep(k, key, p[:6], 'rust', rows, RUST, smooth=(2, 3), flip=True)
        sweep(k, key, p[5:9], 'shiny', rows, (0.62, 0.60, 0.58), smooth=(1, 2), flip=True)
        sweep(k, key, p[8:], 'rust', rows, RUST, smooth=(3, 4), flip=True)


def sleeper(k, key, y):
    """one piece of concrete, lower in the middle, with the clips that hold the rails"""
    x = [-1.20, -1.12, -0.42, -0.25, 0.25, 0.42, 1.12, 1.20]
    top = [-0.205, -0.180, -0.180, -0.212, -0.212, -0.180, -0.180, -0.205]
    wide = [0.11, 0.115, 0.115, 0.10, 0.10, 0.115, 0.115, 0.11]
    uv = lambda a, b: ground.spot('wall', 1 + a * 2.0 + (y * 0.37) % 4, 1 + b * 2.0 + (y * 0.91) % 2)
    for i in range(7):
        a, b = i, i + 1
        up = unit((top[a] - top[b], 0, x[b] - x[a]))
        q = [
            (x[a], y - wide[a], top[a]),
            (x[b], y - wide[b], top[b]),
            (x[b], y + wide[b], top[b]),
            (x[a], y + wide[a], top[a]),
        ]
        k.quad(key, q, [up] * 4, [uv(p[0], p[1] - y) for p in q], PALE)
        for s in (-1, 1):
            q = [
                (x[a], y + s * wide[a], top[a]),
                (x[b], y + s * wide[b], top[b]),
                (x[b], y + s * (wide[b] + 0.03), -0.30),
                (x[a], y + s * (wide[a] + 0.03), -0.30),
            ]
            k.quad(key, q, [unit((0, s, 0.2))] * 4, [uv(p[0], p[2]) for p in q], PALE)
    for s in (-1, 1):
        k.quad(
            key,
            [
                (s * 1.2, y - 0.11, -0.205),
                (s * 1.2, y + 0.11, -0.205),
                (s * 1.24, y + 0.13, -0.32),
                (s * 1.24, y - 0.13, -0.32),
            ],
            [unit((s, 0, 0.3))] * 4,
            [ground.spot('wall', 1, 1)] * 4,
            PALE,
        )
        for e in (-1, 1):
            at = s * RAIL + e * 0.105
            k.box(key, (at, y, -0.166), (0.075, 0.11, 0.022), (0.10, 0.10, 0.105), skip='z')
            k.box(key, (at - e * 0.02, y, -0.147), (0.07, 0.034, 0.02), RUST, skip='z')


def plain_uv(k, patches):
    """boxes and bars have no place on the sheet yet: give each material its patch"""
    for (part, mat), tris in list(k.data.items()):
        if mat in patches:
            uv = (ground.patch(patches[mat]),) * 3
            del k.data[part, mat]
            k.data.setdefault((part, 'kit'), []).extend((p, n, uv, c) for p, n, _, c in tris)


def bed(k, key, rows, fine=True):
    """ballast: four pieces of picture along, as the picture is 2.5 m long"""
    for j in range(4):
        xs = [-2.06, -1.72, -1.25, -0.6, 0.0, 0.6, 1.25, 1.72, 2.06] if fine else [-2.06, -1.7, 1.7, 2.06]
        zs = (
            [-0.50, -0.245, -0.232, -0.222, -0.226, -0.222, -0.232, -0.245, -0.50]
            if fine
            else [-0.5, -0.235, -0.235, -0.5]
        )
        for i in range(len(xs) - 1):
            n = unit((zs[i] - zs[i + 1], 0, xs[i + 1] - xs[i]))
            y0, y1 = j * 2.5, j * 2.5 + 2.5
            u = lambda x: (x + 2.06) % 2.5 if x < 0.44 else min(2.5, x - 0.44)
            a, b = (xs[i], zs[i]), (xs[i + 1], zs[i + 1])
            if xs[i] < 0.44 < xs[i + 1]:  # the picture ends here: cut
                t = (0.44 - xs[i]) / (xs[i + 1] - xs[i])
                m = (0.44, zs[i] + (zs[i + 1] - zs[i]) * t)
                pieces = [(a, m, u(xs[i]), 2.5), (m, b, 0.0, xs[i + 1] - 0.44)]
            else:
                lo = xs[i] + 2.06 if xs[i] < 0.44 else xs[i] - 0.44
                pieces = [(a, b, lo, lo + xs[i + 1] - xs[i])]
            for p, q, ua, ub in pieces:
                k.quad(
                    key,
                    [(p[0], y0, p[1]), (q[0], y0, q[1]), (q[0], y1, q[1]), (p[0], y1, p[1])],
                    [n] * 4,
                    [
                        ground.spot('ballast', ua, 0),
                        ground.spot('ballast', ub, 0),
                        ground.spot('ballast', ub, 2.5),
                        ground.spot('ballast', ua, 2.5),
                    ],
                    (1, 1, 1),
                )


def third(k, part, rows=4):
    """the rail that feeds the trains, left of the track, under a white cover"""
    x = -1.43
    key = (part, 'kit')
    sweep(
        k,
        key,
        [(x - 0.03, 0.06), (x - 0.03, 0.15), (x + 0.03, 0.15), (x + 0.03, 0.06), (x - 0.03, 0.06)],
        'steel',
        rows,
        STEEL,
        flip=True,
    )
    cover = [
        (x - 0.085, 0.03),
        (x - 0.085, 0.185),
        (x - 0.06, 0.205),
        (x + 0.06, 0.205),
        (x + 0.085, 0.185),
        (x + 0.085, 0.155),
    ]
    sweep(k, key, cover, 'paint', rows, WHITE, flip=True, smooth=(2, 3))
    sweep(k, key, [(a * 0.96 + x * 0.04, z - 0.008) for a, z in cover[::-1]], 'paint', rows, WHITE, flip=True)
    for y in (1.25, 3.75, 6.25, 8.75):
        k.box((part, 'plain'), (x - 0.12, y, -0.02), (0.05, 0.16, 0.40), (0.66, 0.68, 0.70))
        k.box((part, 'plain'), (x - 0.02, y, -0.215), (0.34, 0.20, 0.05), (0.66, 0.68, 0.70), skip='z')
        k.box((part, 'plain'), (x - 0.05, y, 0.085), (0.14, 0.10, 0.05), (0.42, 0.20, 0.10))


PARAPET = 1.02


def half(k, part, kind, rows, fine=True):
    """half a deck, to the right. edge: walkway, parapet, the girder's flank; join: flat to the neighbour"""
    key = (part, 'kit')
    g = lambda *a, **w: sweep(k, key, *a, rows=rows, **w)
    if kind == 'edge':
        g([(0, -0.50), (2.02, -0.50), (2.02, -0.16)], 'wall', c=GREY, v0=0.3)
        g([(2.02, -0.16), (2.30, -0.16)], 'wall', c=PALE, v0=3.0)
        g([(2.30, -0.16), (2.36, -0.14), (2.38, PARAPET)], 'face', c=(1.0, 1.0, 1.0), v0=0.9)
        g([(2.38, PARAPET), (EDGE, PARAPET)], 'wall', c=(1.25, 1.24, 1.2), v0=4.0)
        # outside: the face of the parapet, a drip edge, then the underside sloping in to the girder
        face = [(EDGE, PARAPET), (EDGE, -0.78), (2.52, -0.84)]
        p = np.array(face)
        v = 2.45 - np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        ys = np.linspace(0, L, rows + 1)
        for i in range(2):
            d = p[i + 1] - p[i]
            n = unit((-d[1], 0, d[0]))
            for a, b in zip(ys, ys[1:]):
                k.quad(
                    key,
                    [
                        (p[i, 0], a, p[i, 1]),
                        (p[i, 0], b, p[i, 1]),
                        (p[i + 1, 0], b, p[i + 1, 1]),
                        (p[i + 1, 0], a, p[i + 1, 1]),
                    ],
                    [n] * 4,
                    [
                        ground.spot('face', a, v[i]),
                        ground.spot('face', b, v[i]),
                        ground.spot('face', b, v[i + 1]),
                        ground.spot('face', a, v[i + 1]),
                    ],
                    (1.06, 1.05, 1.02),
                )
        g(
            [(2.52, -0.84), (1.62, -1.10), (1.50, -1.22), (1.18, SOFFIT + 0.06), (1.10, SOFFIT), (0, SOFFIT)],
            'wall',
            c=(0.98, 0.97, 0.94),
            v0=0.2,
            smooth=(1, 2, 3, 4),
        )
        if fine:  # cables along the walkway, a handrail on the parapet
            for i, r in enumerate((0.028, 0.022, 0.03)):
                x = 2.10 + 0.07 * i
                sweep(
                    k,
                    key,
                    [
                        (x - r, -0.16),
                        (x - r * 0.7, -0.16 + r * 1.5),
                        (x + r * 0.7, -0.16 + r * 1.5),
                        (x + r, -0.16),
                    ],
                    'rubber',
                    rows,
                    (0.04, 0.04, 0.045),
                    smooth=(1, 2),
                )
            for z in (PARAPET + 0.10,):
                sweep(
                    k,
                    key,
                    [
                        (2.47, z),
                        (2.475, z + 0.03),
                        (2.505, z + 0.03),
                        (2.51, z),
                        (2.49, z - 0.015),
                        (2.47, z),
                    ],
                    'zinc',
                    rows,
                    STEEL,
                    smooth=(1, 2, 3, 4),
                )
            for y in (1.25, 3.75, 6.25, 8.75):
                k.box((part, 'zinc'), (2.49, y, PARAPET + 0.045), (0.03, 0.05, 0.09), STEEL, skip='z')
    else:
        g([(0, -0.50), (JOIN, -0.50)], 'wall', c=GREY, v0=0.3)
        g([(JOIN, SOFFIT), (0, SOFFIT)], 'wall', c=(0.98, 0.97, 0.94), v0=0.2)


def piers(k):
    """a column that opens into a head like a cup. z = 0 is the top, under the bearings; what lies at −10 stands on the ground"""
    for name, head, w, d in (('pier2', 2.95, 1.10, 0.95), ('pier1', 1.25, 0.80, 0.80)):
        key = (name, 'kit')
        n = 28
        prof = [(0.0, head, d + 0.10), (-0.75, head, d + 0.10), (-1.10, head * 0.93, d + 0.06)]
        for t in np.linspace(0.12, 1, 8):
            s = (1 - t) ** 1.9
            prof.append((-1.10 - 1.9 * t, w + (head * 0.93 - w) * s, d + 0.06 * s))
        prof += [(-3.4, w, d), (-10.0, w, d)]
        ring = []
        for z, a, b in prof:
            row = []
            for t in np.linspace(0, 2 * math.pi, n, endpoint=False):
                c, s = math.cos(t), math.sin(t)
                e = 2 / 5.0
                row.append((a * math.copysign(abs(c) ** e, c), b * math.copysign(abs(s) ** e, s), z))
            ring.append(row)
        per = np.r_[0, np.cumsum(np.hypot(*np.diff(np.array(ring[-1] + [ring[-1][0]])[:, :2], axis=0).T))]
        nrm = []
        g = np.array(ring)
        for i in range(len(g)):
            dz = g[min(len(g) - 1, i + 1)] - g[max(0, i - 1)]
            dt = np.roll(g[i], -1, 0) - np.roll(g[i], 1, 0)
            m = np.cross(dt, -dz)
            nrm.append(m / np.maximum(1e-9, np.linalg.norm(m, axis=1, keepdims=True)))
        for i in range(len(g) - 1):
            for j in range(n):
                q = [(i, j), (i, (j + 1) % n), (i + 1, (j + 1) % n), (i + 1, j)]
                us = [per[j], per[j + 1], per[j + 1], per[j]]
                uv = []
                for (a, b), u in zip(q, us):
                    uv.append(ground.spot('wall', min(9.9, -g[a, b][2] * 0.98), u / per[-1] * 4.9))
                k.quad(key, [g[a, b] for a, b in q], [nrm[a][b] for a, b in q], uv, (1.02, 1.01, 0.98))
        top = g[0]
        for j in range(1, n - 1):
            k.tri(
                key,
                [top[0], top[j], top[j + 1]],
                [np.array((0, 0, 1.0))] * 3,
                [ground.spot('wall', 1, 1)] * 3,
                GREY,
            )
        for s in (-1, 1):  # bearings
            if name == 'pier2':
                k.box((name, 'plain'), (s * 1.9, 0, 0.06), (0.7, 0.7, 0.14), (0.16, 0.16, 0.17))
            else:
                k.box((name, 'plain'), (s * 0.7, 0, 0.06), (0.5, 0.6, 0.14), (0.16, 0.16, 0.17))


def build():
    k = Kit()
    bed(k, ('track', 'kit'), 4)
    for i in range(SLEEPERS):
        y = (i + 0.5) * L / SLEEPERS
        sleeper(k, ('track', 'kit'), y)
    rails(k, ('track', 'kit'))
    third(k, 'third')
    half(k, 'edge', 'edge', 4)
    half(k, 'join', 'join', 4)
    piers(k)
    # from afar: the bed is a picture
    for j in range(2):
        y0, y1 = j * 5.0, j * 5.0 + 5
        xs, zs = (-2.06, -1.7, 1.7, 2.06), (-0.5, -0.15, -0.15, -0.5)
        for i in range(3):
            n = unit((zs[i] - zs[i + 1], 0, xs[i + 1] - xs[i]))
            ua, ub = (0, 3.4) if i == 1 else (0.0, 0.25)
            k.quad(
                ('farbed', 'kit'),
                [
                    (xs[i], y0, zs[i]),
                    (xs[i + 1], y0, zs[i + 1]),
                    (xs[i + 1], y1, zs[i + 1]),
                    (xs[i], y1, zs[i]),
                ],
                [n] * 4,
                [
                    ground.spot('far', ua, 0),
                    ground.spot('far', ub, 0),
                    ground.spot('far', ub, 5),
                    ground.spot('far', ua, 5),
                ],
            )
    half(k, 'faredge', 'edge', 1, False)
    half(k, 'farjoin', 'join', 1, False)
    sweep(
        k,
        ('farbed', 'kit'),
        [(-1.52, -0.15), (-1.52, 0.205), (-1.34, 0.205), (-1.34, 0.1)],
        'paint',
        1,
        WHITE,
        flip=True,
    )
    plain_uv(k, dict(plain='plain', zinc='zinc'))
    return k


def rig(mid):
    """sleepers and rails for the picture from above (ground.py), five metres of them"""
    import bpy
    from ground import bare

    mats = dict(
        kit=bare('sleeper', (0.50, 0.485, 0.45), grain=0.16),
        rust=bare('rusty', (0.155, 0.07, 0.042), grain=0.25),
        top=bare('railtop', (0.62, 0.61, 0.60), grain=0.05),
    )
    k = Kit()
    for i in range(-1, 9):
        sleeper(k, ('s', 'kit'), (i + 0.5) * 0.625)
    for s in (-1, 1):
        for a, b, lo, hi, m in (
            (0.075, 0.075, -0.172, -0.15, 'rust'),
            (0.036, 0.036, -0.15, -0.003, 'rust'),
            (0.027, 0.027, -0.01, 0.0, 'top'),
        ):
            k.box(('s', m), (s * RAIL, 2.5, (lo + hi) / 2), (2 * a, 8, hi - lo))
    for (_, m), tris in k.data.items():
        me = bpy.data.meshes.new(m)
        co = np.array([p for t in tris for p in t[0]], np.float32) + (mid, 0, 0.215)
        me.from_pydata(co.tolist(), [], np.arange(len(co)).reshape(-1, 3).tolist())
        me.materials.append(mats[m])
        o = bpy.data.objects.new(m, me)
        bpy.context.scene.collection.objects.link(o)
