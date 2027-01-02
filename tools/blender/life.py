"""Moving things for the live map, modelled in Blender: vehicles, people, animals, birds and an airliner.
Writes assets/photo/life/life.bin (all models in one file) and, with --sheet FILE, a contact sheet to look at.

Frame: x forward, y up, z right, metres. Every vertex carries a colour with a code in alpha (what the map may tint or
light up) and a "limb" (what swings: legs and arms about a pivot, wings that flap, tails that wag).
Codes: 0 fixed · 1 main tint · 2 second tint · 3 skin · 4 hair · 5 glass · 6 headlight · 7 tail light · 8 red lamp · 9 green lamp · 10 strobe · 11 lit cabin
Limbs: 0 none · 1 swings fore and aft about (pivot x, pivot y) · 2 wing · 3 wags sideways about pivot x · 4 bobs with the step ·
5 skin over two bones of tools/people/bones.py: (5, bone, other bone, how much of the other)"""

import json
import struct
import sys

from common import *
from mathutils import Vector, noise

sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../people'))
from bones import ANKLE, BALL, ELBOW, HIP, INDEX, KNEE, SHOULDER, WRIST

M = {}
CUR = []


# ---------------------------------------------------------------- parts
def emit(v, f, col, code=0, limb=(0, 0, 0, 0), smooth=True, bevel=0.0, colour=None):
    """v in the map's frame; faces any winding (normals are fixed by Blender); limb and colour may depend on the place"""
    me = bpy.data.meshes.new('p')
    me.from_pydata([(a, -c, b) for a, b, c in v], [], f)
    me.validate()
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new('p', me)
    bpy.context.scene.collection.objects.link(o)
    if bevel:
        b = o.modifiers.new('b', 'BEVEL')
        b.width = bevel
        b.segments = 1
        b.limit_method = 'ANGLE'
        b.angle_limit = math.radians(40)
    dg = bpy.context.evaluated_depsgraph_get()
    ev = o.evaluated_get(dg)
    m2 = ev.to_mesh()
    m2.calc_loop_triangles()
    fn = [p.normal.copy() for p in m2.polygons]
    vn = {}
    for p in m2.polygons:
        for k in p.vertices:
            vn.setdefault(k, []).append((p.normal.copy(), p.area))
    for t in m2.loop_triangles:
        for k in t.vertices:
            n = fn[t.polygon_index]
            if smooth:
                s = Vector((0, 0, 0))
                [s.__iadd__(q * a) for q, a in vn[k] if q.dot(n) > math.cos(math.radians(42))]
                n = s.normalized() if s.length else n
            c = m2.vertices[k].co
            P = (c.x, c.z, -c.y)
            q = colour(P) if colour else (col, code)
            CUR.append((P, (n.x, n.z, -n.y), q[0], q[1], limb(P) if callable(limb) else limb))
    ev.to_mesh_clear()
    bpy.data.objects.remove(o)
    bpy.data.meshes.remove(me)


def loft(rings, col, code=0, caps=True, **k):
    n = len(rings[0])
    v = [p for r in rings for p in r]
    f = [
        (i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j)
        for i in range(len(rings) - 1)
        for j in range(n)
    ]
    if caps:
        f += [tuple(range(n)), tuple(range((len(rings) - 1) * n, len(rings) * n))]
    emit(v, f, col, code, **k)


def ell_x(x, y, ry, rz, n=10, z=0.0):
    return [
        (x, y + ry * math.sin(6.2832 * i / n), z + rz * math.cos(6.2832 * i / n)) for i in range(n)
    ]  # an ellipse across the forward axis


def ell_y(y, x, rx, rz, n=10, z=0.0):
    return [(x + rx * math.cos(6.2832 * i / n), y, z + rz * math.sin(6.2832 * i / n)) for i in range(n)]


def ball(c, r, col, code=0, n=10, m=6, **k):
    loft(
        [
            ell_y(
                c[1] - r[1] * math.cos(math.pi * i / m),
                c[0],
                max(r[0] * math.sin(math.pi * i / m), 1e-3),
                max(r[2] * math.sin(math.pi * i / m), 1e-3),
                n,
                c[2],
            )
            for i in range(m + 1)
        ],
        col,
        code,
        **k,
    )


def rod(a, b, ra, rb, col, code=0, n=6, **k):
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    u = d.orthogonal().normalized()
    w = d.cross(u)
    loft(
        [
            [tuple(p + (u * math.cos(6.2832 * i / n) + w * math.sin(6.2832 * i / n)) * r) for i in range(n)]
            for p, r in ((a, ra), (b, rb))
        ],
        col,
        code,
        **k,
    )


def box(x0, x1, y0, y1, z0, z1, col, code=0, bevel=0.0, **k):
    emit(
        [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)],
        [(0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)],
        col,
        code,
        smooth=False,
        bevel=bevel,
        **k,
    )


def model(name):
    def deco(fn):
        CUR.clear()
        fn()
        M[name] = list(CUR)
        print(f'[life] {name}: {len(CUR) // 3} triangles', flush=True)
        return fn

    return deco


RUBBER, HUB, TRIM, GLASS, LAMP, TAIL = (
    (0.035, 0.035, 0.04),
    (0.50, 0.51, 0.53),
    (0.05, 0.05, 0.055),
    (0.05, 0.065, 0.075),
    (0.95, 0.95, 0.90),
    (0.55, 0.02, 0.02),
)
reset(16, (64, 64))


# ---------------------------------------------------------------- vehicles
def section(
    x, y0, y1, hw, r=0.10, tuck=0.06
):  # one slice of a car body: rounded box, a little narrower at the sill
    return [
        (x, y0, -hw + tuck),
        (x, y0 + (y1 - y0) * 0.38, -hw),
        (x, y1 - r, -hw + r * 0.25),
        (x, y1, -hw + r * 1.6),
        (x, y1, hw - r * 1.6),
        (x, y1 - r, hw - r * 0.25),
        (x, y0 + (y1 - y0) * 0.38, hw),
        (x, y0, hw - tuck),
    ]


def wheel(x, z, r, w=0.20):
    s = 1 if z > 0 else -1
    rod((x, r, z - s * w), (x, r, z), r, r, RUBBER, n=12, smooth=True)
    rod((x, r, z - s * 0.01), (x, r, z + s * 0.012), r * 0.60, r * 0.55, HUB, n=8)


def lamps(xf, xr, y, hw, dy=0.07, w=0.17):
    for s in (-1, 1):
        box(
            xf - 0.05,
            xf + 0.012,
            y - dy,
            y + dy,
            min(s * hw, s * (hw - w * 2)),
            max(s * hw, s * (hw - w * 2)),
            LAMP,
            6,
        )
        box(
            xr - 0.012,
            xr + 0.05,
            y - dy + 0.08,
            y + dy + 0.10,
            min(s * hw, s * (hw - w * 1.7)),
            max(s * hw, s * (hw - w * 1.7)),
            TAIL,
            7,
        )


def curve(pts):
    """a smooth line through points (x, y), sorted by x; flat where two neighbours are equally high"""
    x, y = (np.array(c, float) for c in zip(*sorted(pts)))
    d = np.diff(y) / np.diff(x)
    m = np.concatenate(
        [d[:1], np.where(d[1:] * d[:-1] > 0, 2 * d[1:] * d[:-1] / (d[1:] + d[:-1] + 1e-12), 0), d[-1:]]
    )

    def f(q):
        q = min(max(q, x[0]), x[-1])
        k = min(len(d) - 1, int(np.searchsorted(x, q, side='right')) - 1)
        h = x[k + 1] - x[k]
        t = (q - x[k]) / h
        return float(
            y[k] * (1 + 2 * t) * (1 - t) ** 2
            + h * m[k] * t * (1 - t) ** 2
            + y[k + 1] * t * t * (3 - 2 * t)
            + h * m[k + 1] * t * t * (t - 1)
        )

    return f


def rim(x, z, r, w=0.21):
    """a wheel with a round shoulder, a deep rim and five spokes; z: its outer side"""
    s = 1 if z > 0 else -1
    n = 20

    def ring(rad, off):
        return [
            (x + rad * math.cos(a), r + rad * math.sin(a), z - s * off)
            for a in np.linspace(0, 6.2832, n, endpoint=False)
        ]

    loft(
        [
            ring(r * 0.80, w),
            ring(r * 0.96, w * 0.96),
            ring(r, w * 0.75),
            ring(r, w * 0.25),
            ring(r * 0.965, 0.012),
            ring(r * 0.74, 0.0),
        ],
        RUBBER,
        caps=False,
    )
    loft([ring(r * 0.74, 0.0), ring(r * 0.70, 0.004), ring(r * 0.66, 0.05)], HUB, caps=False)
    loft([ring(r * 0.67, 0.055), ring(r * 0.01, 0.055)], (0.03, 0.03, 0.033), caps=False)
    for k in range(5):
        a = k * 6.2832 / 5 + 0.3
        c, t = math.cos(a), math.sin(a)
        p = []
        for rad, half, off in ((0.05, 0.10, 0.006), (0.30, 0.085, 0.006), (0.69, 0.13, 0.014)):
            for q in (-1, 1):
                p.append((x + r * (rad * c - q * half * t), r + r * (rad * t + q * half * c), z - s * off))
            for q in (-1, 1):
                p.append(
                    (
                        x + r * (rad * c - q * half * t),
                        r + r * (rad * t + q * half * c),
                        z - s * (off + 0.035),
                    )
                )
        f = []
        for m in (0, 4):
            f += [(m, m + 1, m + 5, m + 4), (m, m + 4, m + 6, m + 2), (m + 1, m + 3, m + 7, m + 5)]
        emit(p, f, HUB, smooth=False)
    rod((x, r, z - s * 0.02), (x, r, z), r * 0.13, r * 0.11, TRIM, n=8)


def auto(
    L,
    W,
    top,
    belt,
    wheels,
    wr,
    pillars,
    screen,
    rear,
    doors,
    sill=0.19,
    lean=0.36,
    lamp=(0.30, 0.16),
    tail=(0.16, 0.20),
    flat=0.0,
    blind=(),
):
    """A car as one skin over a grid of lines along and around it, so that light runs over it as over real sheet metal.
    top: the outline from the side; belt: the line under the windows; pillars: (from, to) of the side windows; screen and rear:
    (foot, head) of the windscreen and the rear window; doors: where the gaps are; flat: how upright the sides are (vans);
    blind: side windows that are sheet metal"""
    h, hw = L / 2, W / 2
    roof, line = curve(top), curve(belt)
    wide = curve(
        [
            (-h, hw - 0.20),
            (-h + 0.10, hw - 0.085),
            (-h + 0.55, hw - 0.015),
            (0, hw),
            (h - 0.95, hw - 0.015),
            (h - 0.28, hw - 0.10),
            (h - 0.07, hw - 0.24),
            (h, hw - 0.36),
        ]
    )
    ra = wr + 0.055
    cols = {
        *np.linspace(-h, h, 15)[1:-1],
        -h,
        -h + 0.03,
        -h + 0.10,
        -h + tail[0],
        h,
        h - 0.03,
        h - 0.09,
        h - lamp[0],
    }
    for w in wheels:
        cols |= {w + ra * math.cos(a) for a in np.linspace(0, math.pi, 11)}
    for a, b in pillars:
        cols |= {a, b}
    cols |= {*screen, *rear, (screen[0] + screen[1]) / 2, (rear[0] + rear[1]) / 2}
    xs = [x for x in sorted(cols) if -h <= x <= h]
    xs = [x for i, x in enumerate(xs) if i == 0 or x - xs[i - 1] > 0.012]

    def foot(x):
        y = sill + 0.05 * max(0, abs(x) - h + 0.5) / 0.5
        for w in wheels:
            if abs(x - w) < ra:
                y = max(y, wr + math.sqrt(ra * ra - (x - w) ** 2))
        return y

    def slice_(x):
        t, b, w, f = roof(x), line(x), wide(x), foot(x)
        b = min(b, t - 0.025)
        up = t - b
        full = min(1, up / 0.28)  # 1: there is a cabin here; 0: bonnet or boot
        side = w - 0.030 - up * lean * (1 - flat)
        rail = side if full >= 1 else (w - 0.085) * (1 - full) + side * full
        y = [
            f,
            f + (b - f) * 0.17,
            f + (b - f) * 0.64,
            b - 0.035,
            b,
            b + up * 0.10,
            t - up * 0.16 - 0.006,
            t - up * 0.055 - 0.003,
            t - 0.010 * full,
            t,
        ]
        z = [
            w - 0.045,
            w - 0.004,
            w,
            w - 0.014,
            w - 0.030,
            w - 0.030 - up * 0.10 * lean,
            rail + 0.018 * full,
            rail - 0.030,
            rail - 0.085,
            0,
        ]
        return [(x, a, c) for a, c in zip(y, z)]

    rows = 10
    g = [slice_(x) for x in xs]
    faces = {}
    for i in range(len(xs) - 1):
        m = (xs[i] + xs[i + 1]) / 2
        for k in range(rows - 1):
            kind = 'paint'
            cabin = roof(m) - line(m) > 0.06
            if (
                k == 5
                and cabin
                and any(a < m < b for a, b in pillars)
                and not any(a < m < b for a, b in blind)
            ):
                kind = 'glass'
            if k == 8 and (min(screen) < m < max(screen) or min(rear) < m < max(rear)):
                kind = 'glass'
            if k in (2, 3) and m > h - lamp[0] and m < h - 0.012:
                kind = 'lamp'
            if k in (2, 3) and m < -h + tail[0]:
                kind = 'tail'
            if k == 0 and foot(m) < sill + 0.09:
                kind = 'sill'
            faces.setdefault(kind, []).append((i, k))
    look = {
        'paint': ((1, 1, 1), 1),
        'glass': (GLASS, 5),
        'lamp': ((0.34, 0.37, 0.40), 6),
        'tail': (TAIL, 7),
        'sill': (TRIM, 0),
    }
    for kind, fs in faces.items():
        for s in (-1, 1) if kind != 'paint' else (0,):
            at, v, f = {}, [], []

            def vert(i, k, s):
                key = (i, k, s if k < rows - 1 else 0)
                if key not in at:
                    at[key] = len(v)
                    x, y, z = g[i][k]
                    v.append((x, y, z * s))
                return at[key]

            for q in (-1, 1) if s == 0 else (s,):
                f += [
                    (vert(i, k, q), vert(i + 1, k, q), vert(i + 1, k + 1, q), vert(i, k + 1, q))
                    for i, k in fs
                ]
            col, code = look[kind]
            # less light reaches the foot of the doors
            shade = (
                (lambda P: (lambda c: ((c, c, c), 1))(0.70 + 0.30 * min(1, max(0, (P[1] - sill) / 0.45))))
                if kind == 'paint'
                else None
            )
            emit(v, f, col, code, colour=shade)
    # the two ends
    for i, s in ((0, -1), (len(xs) - 1, 1)):
        p = g[i]
        emit(
            [*p[:-1], p[-1], *[(a, b, -c) for a, b, c in reversed(p[:-1])]],
            [tuple(range(2 * rows - 1))],
            (0.86, 0.86, 0.86),
            1,
            smooth=False,
        )
    # dark wells with the wheels in them, and a floor: nobody looks through a car
    for w in wheels:
        for s in (-1, 1):
            z = s * (wide(w) - 0.012)
            rod(
                (w, wr + 0.03, z - s * 0.30),
                (w, wr + 0.03, z - s * 0.27),
                ra + 0.04,
                ra + 0.04,
                (0.012, 0.012, 0.014),
                n=14,
            )
            rim(w, z, wr)
    box(-h + 0.25, h - 0.25, sill + 0.005, sill + 0.03, -hw + 0.12, hw - 0.12, (0.015, 0.015, 0.017))
    # the gaps round the doors, the pillar between them, handles and mirrors
    for s in (-1, 1):
        for x in doors:
            p = [slice_(x - 0.006), slice_(x + 0.006)]
            emit(
                [(a, b, (c + 0.0025) * s) for q in p for a, b, c in q[1:5]],
                [(k, k + 1, k + 5, k + 4) for k in range(3)],
                (0.02, 0.02, 0.022),
                smooth=False,
            )
        for a, b in zip(doors, doors[1:]):
            x = a + 0.16
            y = line(x) - 0.13
            z = wide(x) * s
            box(
                x - 0.09,
                x + 0.09,
                y - 0.014,
                y + 0.014,
                min(z, z + 0.028 * s),
                max(z, z + 0.028 * s),
                (0.9, 0.9, 0.9),
                1,
                bevel=0.006,
            )
        x = max(b for _, b in pillars) - 0.20
        y = line(x) + 0.06
        z = (wide(x) + 0.095) * s
        loft(
            [
                [
                    (x + dx, y + hh * math.sin(a), z + 0.095 * k * math.cos(a))
                    for a in np.linspace(0, 6.2832, 10, endpoint=False)
                ]
                for dx, hh, k in ((-0.055, 0.068, 1), (0.0, 0.072, 1.04), (0.055, 0.045, 0.7))
            ],
            (1, 1, 1),
            1,
        )
        emit(
            [
                (x - 0.058, y + 0.055 * math.sin(a), z + 0.080 * math.cos(a))
                for a in np.linspace(0, 6.2832, 10, endpoint=False)
            ],
            [tuple(range(10))],
            GLASS,
            5,
            smooth=False,
        )
        rod((x + 0.02, y - 0.05, z - 0.08 * s), (x + 0.02, y - 0.085, z - 0.16 * s), 0.018, 0.022, TRIM, n=6)
    # grille, intake, number plates without a number, bumpers
    y = line(h - 0.05)
    nose = roof(h) - 0.02
    emit(
        [
            (h + 0.004, nose - 0.02, 0.34),
            (h + 0.004, nose - 0.02, -0.34),
            (h + 0.006, nose - 0.13, -0.30),
            (h + 0.006, nose - 0.13, 0.30),
        ],
        [(0, 1, 2, 3)],
        (0.018, 0.018, 0.02),
        smooth=False,
    )
    box(h - 0.10, h + 0.012, sill + 0.10, sill + 0.24, -hw + 0.34, hw - 0.34, (0.02, 0.02, 0.022), bevel=0.01)
    box(h - 0.02, h + 0.022, sill + 0.275, sill + 0.385, -0.26, 0.26, (0.80, 0.80, 0.78))
    box(-h - 0.016, -h + 0.02, line(-h) - 0.26, line(-h) - 0.15, -0.26, 0.26, (0.80, 0.80, 0.78))
    box(
        -h - 0.012,
        -h + 0.10,
        sill + 0.05,
        sill + 0.19,
        -hw + 0.30,
        hw - 0.30,
        (0.03, 0.03, 0.033),
        bevel=0.01,
    )
    for s in (-1, 1):  # wipers
        a = min(screen, key=lambda q: roof(q))
        emit(
            [
                (a + 0.02, roof(a) + 0.012, 0.05 * s),
                (a + 0.02, roof(a) + 0.012, 0.52 * s),
                (a - 0.03, roof(a - 0.03) + 0.016, 0.52 * s),
                (a - 0.02, roof(a - 0.02) + 0.016, 0.05 * s),
            ],
            [(0, 1, 2, 3)],
            (0.02, 0.02, 0.02),
            smooth=False,
        )


@model('sedan')
def _():
    auto(
        4.68,
        1.84,
        [
            (-2.34, 0.78),
            (-2.28, 0.98),
            (-2.05, 1.055),
            (-1.72, 1.075),
            (-1.05, 1.36),
            (-0.45, 1.445),
            (0.15, 1.43),
            (0.45, 1.36),
            (1.20, 0.975),
            (1.60, 0.93),
            (2.10, 0.80),
            (2.28, 0.68),
            (2.34, 0.56),
        ],
        [(-2.34, 0.76), (-2.20, 0.90), (-1.4, 0.945), (0, 0.925), (1.2, 0.895), (2.0, 0.76), (2.34, 0.54)],
        (-1.40, 1.44),
        0.335,
        [(-1.42, -0.98), (-0.94, -0.06), (0.0, 1.02)],
        (1.24, 0.42),
        (-1.76, -1.02),
        [-0.98, 0.0, 1.10],
    )


@model('hatch')
def _():
    auto(
        4.12,
        1.79,
        [
            (-2.06, 0.80),
            (-2.03, 1.03),
            (-1.90, 1.16),
            (-1.62, 1.36),
            (-1.20, 1.47),
            (-0.30, 1.515),
            (0.30, 1.48),
            (0.52, 1.42),
            (1.16, 1.03),
            (1.45, 0.985),
            (1.85, 0.84),
            (2.01, 0.70),
            (2.06, 0.56),
        ],
        [(-2.06, 0.79), (-1.9, 0.99), (-1.2, 0.985), (0, 0.955), (1.1, 0.93), (1.75, 0.79), (2.06, 0.54)],
        (-1.24, 1.30),
        0.32,
        [(-1.62, -1.16), (-0.98, -0.16), (-0.10, 0.96)],
        (1.20, 0.48),
        (-1.98, -1.62),
        [-1.02, -0.13, 1.02],
        lamp=(0.34, 0.16),
        tail=(0.20, 0.2),
    )


@model('suv')
def _():
    auto(
        4.72,
        1.93,
        [
            (-2.36, 0.90),
            (-2.33, 1.18),
            (-2.22, 1.34),
            (-1.98, 1.60),
            (-1.55, 1.70),
            (-0.40, 1.735),
            (0.25, 1.70),
            (0.50, 1.63),
            (1.18, 1.19),
            (1.55, 1.13),
            (2.10, 1.00),
            (2.30, 0.86),
            (2.36, 0.70),
        ],
        [(-2.36, 0.88), (-2.2, 1.12), (-1.2, 1.12), (0, 1.09), (1.15, 1.07), (1.95, 0.95), (2.36, 0.68)],
        (-1.40, 1.44),
        0.385,
        [(-1.98, -1.34), (-1.14, -0.14), (-0.07, 0.98)],
        (1.22, 0.47),
        (-2.29, -1.96),
        [-1.20, -0.10, 1.10],
        sill=0.27,
        lean=0.30,
        lamp=(0.30, 0.16),
        tail=(0.17, 0.2),
    )


@model('van')
def _():
    auto(
        5.10,
        1.96,
        [
            (-2.55, 1.00),
            (-2.53, 1.80),
            (-2.48, 2.02),
            (-2.30, 2.10),
            (0.60, 2.12),
            (1.05, 2.05),
            (1.22, 1.96),
            (1.98, 1.27),
            (2.20, 1.14),
            (2.44, 0.98),
            (2.52, 0.82),
            (2.55, 0.64),
        ],
        [(-2.55, 0.98), (-2.4, 1.20), (0, 1.22), (1.2, 1.20), (1.95, 1.12), (2.3, 0.90), (2.55, 0.62)],
        (-1.55, 1.58),
        0.345,
        [(0.50, 1.66)],
        (2.02, 1.18),
        (-2.553, -2.551),
        [-0.75, 0.44, 1.46],
        sill=0.25,
        lean=0.20,
        lamp=(0.34, 0.16),
        tail=(0.06, 0.3),
    )
    box(-2.575, -2.545, 1.28, 1.82, -0.72, -0.05, GLASS, 5)
    box(-2.575, -2.545, 1.28, 1.82, 0.05, 0.72, GLASS, 5)


@model('truck')
def _():
    box(1.55, 3.15, 0.55, 2.35, -1.02, 1.02, (1, 1, 1), 1, bevel=0.10)
    box(3.14, 3.17, 1.42, 2.15, -0.90, 0.90, GLASS, 5)
    [box(2.0, 2.85, 1.45, 2.12, min(s * 1.0, s * 1.03), max(s * 1.0, s * 1.03), GLASS, 5) for s in (-1, 1)]
    box(-3.35, 1.42, 0.95, 3.05, -1.12, 1.12, (0.78, 0.79, 0.80), 2, bevel=0.03)
    box(-3.3, 3.0, 0.50, 0.86, -0.55, 0.55, TRIM)
    [wheel(x, s * 1.05, 0.42, 0.3) for x in (-2.2, 2.3) for s in (-1, 1)]
    lamps(3.10, -3.33, 0.80, 0.95)
    box(3.13, 3.2, 0.45, 0.75, -1.0, 1.0, TRIM)


def bus(L, H, axles, decks, doors, grille, rake=0.14, W=2.55):
    """a town bus, shaped like the ones you can drive (buses/): upright sides, a leaning round nose, dark bands with the panes in them.
    axles: metres behind the nose · decks: [(low, high, [pane edges])] · doors: [(from, to)] on the side away from the traffic, which is
    the left here; the map mirrors it where traffic keeps to the right"""
    h, hw = L / 2, W / 2
    lean = lambda y: rake * max(0, y - 1) / (H - 1)

    def ring(y, pull):
        pts = []
        for sx, sz, r in ((1, 1, 0.26), (-1, 1, 0.14), (-1, -1, 0.14), (1, -1, 0.26)):
            for k in range(3):
                a = math.pi / 4 * (k if sx * sz > 0 else 2 - k)
                x = h - pull - r + r * math.cos(a)
                z = hw - pull * 0.7 - r + r * math.sin(a)
                pts.append((x - lean(y) if sx > 0 else -x, y, sz * z))
        return pts

    levels = ((0.30, 0.05), (0.46, 0), (1.0, 0), (H - 0.30, 0.02), (H - 0.10, 0.08), (H, 0.28))
    loft([ring(*q) for q in levels], (1, 1, 1), 1)
    side = lambda s, x0, x1, y0, y1, out, col, code=0: emit(
        [(h - x, y, s * (hw + out)) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))],
        [(0, 1, 2, 3)],
        col,
        code,
        smooth=False,
    )

    def face(z0, z1, y0, y1, out, col, code=0, back=False):
        x = lambda y: -h - out if back else h - lean(y) + out
        emit(
            [(x(y), y, z) for z, y in ((z0, y0), (z1, y0), (z1, y1), (z0, y1))],
            [(0, 1, 2, 3)],
            col,
            code,
            smooth=False,
        )

    for s in (-1, 1):
        side(s, 0.35, L - 0.2, 0.33, 0.56, 0.004, (0.86, 0.87, 0.88), 2)  # the stripe along the foot
        for y0, y1, edges in decks:
            side(s, edges[0] - 0.10, edges[-1] + 0.10, y0 - 0.08, y1 + 0.10, 0.006, TRIM)
            for x0, x1 in zip(edges, edges[1:]):
                side(s, x0 + 0.04, x1 - 0.04, y0, y1, 0.012, GLASS, 11)
        for x in axles:
            rod((h - x, 0.50, s * (hw - 0.2)), (h - x, 0.50, s * (hw + 0.010)), 0.60, 0.60, TRIM, n=14)
            wheel(h - x, s * (hw + 0.022), 0.48, 0.3)
        box(
            h - lean(2) - 0.02,
            h - lean(2) + 0.10,
            H * 0.25 + 1.0,
            H * 0.25 + 1.38,
            *sorted((s * (hw - 0.02), s * (hw + 0.20))),
            TRIM,
        )
    for x0, x1 in doors:
        side(-1, x0, x1, 0.36, 2.30, 0.016, TRIM)
        m = (x0 + x1) / 2
        for a, b in ((x0 + 0.07, m - 0.04), (m + 0.04, x1 - 0.07)):
            side(-1, a, b, 0.48, 2.18, 0.022, GLASS, 11)
    # the face: windscreen, the sign over it, above that the window of the upper deck
    w = hw - 0.20
    top = decks[-1][1] + 0.12 if len(decks) > 1 else H - 0.14
    face(-w, w, 0.92, top, 0.010, TRIM)
    face(-w + 0.06, w - 0.06, 1.0, 2.18, 0.018, GLASS, 5)
    sign = 2.52 if len(decks) > 1 else 2.56
    face(-0.72, 0.72, sign - 0.11, sign + 0.13, 0.020, (0.95, 0.55, 0.10), 6)
    if len(decks) > 1:
        face(-w + 0.06, w - 0.06, 2.86, top - 0.06, 0.018, GLASS, 5)
    for s in (-1, 1):
        face(*sorted((s * 0.62, s * 1.02)), 0.58, 0.74, 0.016, LAMP, 6)
        face(*sorted((s * 1.02, s * 1.17)), 0.80, 1.16 if len(decks) > 1 else 1.55, 0.014, TAIL, 7, back=True)
    y0, y1, _ = decks[-1]
    face(-w + 0.15, w - 0.15, y0 - 0.05, y1 + 0.02, 0.010, TRIM, back=True)
    face(-w + 0.24, w - 0.24, y0 + 0.04, y1 - 0.06, 0.016, GLASS, 5, back=True)
    for y in np.arange(*grille, 0.13):
        face(-w + 0.1, w - 0.1, y, y + 0.08, 0.012, TRIM, back=True)
    return h


@model('bus')
def _():
    edges = [2.05, 3.45, 4.85, 6.25, 7.75, 9.25, 10.45, 11.35]
    h = bus(
        11.95, 3.05, (2.65, 8.5), [(1.35, 2.35, edges)], [(0.55, 1.85), (5.65, 6.95)], (0.98, 1.30), rake=0.12
    )
    loft(
        [
            [(h - x, y, -z), (h - x, y, z)]
            for x, y, z in ((1.6, 3.03, 1.0), (1.9, 3.23, 0.86), (4.6, 3.23, 0.86), (4.9, 3.03, 1.0))
        ],
        (0.30, 0.31, 0.33),
        caps=False,
        smooth=False,
    )
    for s in (-1, 1):
        emit(
            [(h - 1.6, 3.03, s), (h - 1.9, 3.23, s * 0.86), (h - 4.6, 3.23, s * 0.86), (h - 4.9, 3.03, s)],
            [(0, 1, 2, 3)],
            (0.05, 0.05, 0.055),
            smooth=False,
        )


@model('bus2')
def _():
    low, high = [2.0, 3.4, 4.8, 6.3, 7.6, 8.9, 10.2, 11.4], [0.75, 2.1, 3.6, 5.1, 6.6, 8.1, 9.6, 11.4]
    bus(
        12.0,
        4.39,
        (2.45, 7.9, 9.4),
        [(1.32, 2.12, low), (3.02, 3.86, high)],
        [(0.55, 1.85), (5.05, 6.35)],
        (1.75, 2.35),
        rake=0.20,
    )


@model('motorbike')
def _():
    [rod((x, 0.30, -0.055), (x, 0.30, 0.055), 0.30, 0.30, RUBBER, n=12) for x in (-0.62, 0.66)]
    loft(
        [
            ell_x(-0.70, 0.74, 0.07, 0.10, 8),
            ell_x(-0.30, 0.66, 0.16, 0.14, 8),
            ell_x(0.12, 0.72, 0.18, 0.16, 8),
            ell_x(0.42, 0.80, 0.12, 0.10, 8),
        ],
        (1, 1, 1),
        1,
    )
    rod((0.66, 0.30, 0), (0.42, 1.02, 0), 0.05, 0.04, HUB)
    rod((0.40, 1.02, -0.34), (0.40, 1.02, 0.34), 0.022, 0.022, TRIM)
    ball((0.58, 0.84, 0), (0.08, 0.09, 0.10), LAMP, 6, 8, 4)
    box(-0.98, -0.90, 0.66, 0.74, -0.07, 0.07, TAIL, 7)
    box(-0.30, 0.28, 0.20, 0.48, -0.14, 0.14, TRIM, 0, 0.03)
    box(-1.0, -0.52, 0.84, 1.24, -0.24, 0.24, (0.10, 0.62, 0.36), 2, 0.04)  # delivery box
    loft(
        [
            ell_y(0.80, -0.14, 0.17, 0.19),
            ell_y(1.05, -0.06, 0.14, 0.17),
            ell_y(1.30, 0.06, 0.13, 0.20),
            ell_y(1.42, 0.10, 0.06, 0.08),
        ],
        (0.2, 0.2, 0.22),
        2,
    )
    ball((0.16, 1.56, 0), (0.14, 0.15, 0.13), (0.9, 0.9, 0.9), 1, 10, 6)
    box(0.24, 0.30, 1.50, 1.60, -0.09, 0.09, GLASS, 5)
    for s in (-1, 1):
        rod((0.06, 1.34, s * 0.20), (0.14, 1.08, s * 0.27), 0.05, 0.045, (0.2, 0.2, 0.22), 2)
        rod((0.14, 1.08, s * 0.27), (0.40, 1.03, s * 0.28), 0.042, 0.035, (1, 1, 1), 3)
        rod((-0.10, 0.82, s * 0.12), (0.26, 0.78, s * 0.20), 0.085, 0.065, (0.10, 0.12, 0.18))
        rod((0.26, 0.78, s * 0.20), (0.10, 0.30, s * 0.19), 0.06, 0.045, (0.10, 0.12, 0.18))
        ball((0.15, 0.27, s * 0.19), (0.13, 0.05, 0.05), RUBBER, 0, 6, 4)


# ---------------------------------------------------------------- people, 1.72 m
def skin(first, *then):
    """the bones a place hangs on, from the top down: skin('thigh.L', (0.58, 0.44, 'shin.L')) goes over from thigh to shin
    between the heights 0.58 and 0.44"""

    def at(p):
        bone = first
        for top, low, other in then:
            t = min(1, max(0, (top - p[1]) / (top - low)))
            if t <= 0:
                break
            if t < 1:
                return (5, INDEX[bone], INDEX[other], t * t * (3 - 2 * t))
            bone = other
        return (5, INDEX[bone], INDEX[bone], 0)

    return at


def along(path, rings, n):
    """ellipses at heights, each about where the path (joints, top first) runs there: (height, half depth, half width, dx, dz)"""
    out = []
    for y, rx, rz, *d in rings:
        k = next((i for i in range(1, len(path) - 1) if y >= path[i][1]), len(path) - 1)
        a, b = path[k - 1], path[k]
        t = (a[1] - y) / (a[1] - b[1])
        out.append(
            ell_y(
                y,
                a[0] + (b[0] - a[0]) * t + (d[0] if d else 0),
                rx,
                rz,
                n,
                a[2] + (b[2] - a[2]) * t + (d[1] if len(d) > 1 else 0),
            )
        )
    return out


def person(top='jacket', legs='trousers', hair='short', pack=False, cap=False, slim=1.0):
    """top: jacket (long sleeves, collar) | shirt (short sleeves) | dress; legs: trousers | bare | shorts; hair: short | long | tied"""
    one, SH, TR, SK, HA = (1, 1, 1), 1, 2, 3, 4  # colours come from the map: shirt, trousers, skin, hair
    dark = (0.10, 0.10, 0.11)
    body = skin('chest', (1.22, 0.98, 'pelvis'))
    for q, s in (('L', -1), ('R', 1)):
        put = lambda j, s=s: (j[0], j[1], j[2] * s)
        hip, knee, ankle, shoulder, elbow, wrist = map(put, (HIP, KNEE, ANKLE, SHOULDER, ELBOW, WRIST))
        # ---- leg
        path = [hip, knee, ankle]
        leg = skin('pelvis', (1.00, 0.80, f'thigh.{q}'), (0.59, 0.43, f'shin.{q}'))
        bare = [
            (0.80, 0.076, 0.070), (0.68, 0.068, 0.063), (0.57, 0.056, 0.053), (0.52, 0.056, 0.052, 0.004), (0.47, 0.051, 0.048),
            (0.38, 0.054, 0.049, -0.010), (0.30, 0.050, 0.045, -0.010), (0.18, 0.036, 0.034, -0.002), (0.085, 0.034, 0.030, 0.0),
        ]  # fmt: skip
        if legs == 'trousers':
            loft(along(path, [
                (0.965, 0.092, 0.062, 0.0, -0.012 * s), (0.88, 0.098, 0.082), (0.76, 0.088, 0.078), (0.64, 0.074, 0.068),
                (0.56, 0.067, 0.062), (0.51, 0.068, 0.061, 0.004), (0.45, 0.062, 0.058), (0.34, 0.061, 0.057, -0.006),
                (0.20, 0.056, 0.052, -0.002), (0.075, 0.060, 0.052, 0.006),
            ], 9), one, TR, limb=leg)  # fmt: skip
        else:
            loft(along(path, bare if legs == 'bare' else bare[1:], 8), one, SK, limb=leg)
            if legs == 'shorts':
                loft(along(path, [
                    (0.965, 0.092, 0.062, 0.0, -0.012 * s), (0.88, 0.098, 0.084), (0.74, 0.092, 0.084), (0.60, 0.086, 0.080),
                ], 9), one, TR, limb=leg)  # fmt: skip
        # ---- shoe: flat below, its tip on the toes
        sole = lambda p, q=q: (
            5,
            INDEX[f'foot.{q}'],
            INDEX[f'toe.{q}'],
            min(1, max(0, (p[0] - BALL[0] + 0.025) / 0.05)),
        )
        z = (ankle[2] + BALL[2] * s) / 2
        high = legs == 'bare' and top == 'dress'
        shoe = [
            (-0.078, 0.046, 0.026, 0.022), (-0.066, 0.046, 0.046, 0.034), (-0.020, 0.052, 0.052 if not high else 0.030, 0.038),
            (0.040, 0.040, 0.040 if not high else 0.024, 0.044), (0.085, 0.030, 0.030, 0.047), (0.130, 0.022, 0.022, 0.042), (0.165, 0.014, 0.013, 0.024),
        ]  # fmt: skip
        loft([[(x, max(y, 0.0), w) for x, y, w in ell_x(x, y, ry, rz, 8, z)] for x, y, ry, rz in shoe],
             dark if legs == 'trousers' else (0.42, 0.10, 0.09) if high else (0.72, 0.73, 0.75), 0, limb=sole)  # fmt: skip
        # ---- arm
        path = [shoulder, elbow, wrist]
        arm = skin('chest', (1.455, 1.325, f'arm.{q}'), (1.19, 1.09, f'forearm.{q}'))
        k = slim
        sleeve = [
            (1.436, 0.024, 0.024, 0.0, -0.046 * s), (1.424, 0.044, 0.038, 0.0, -0.028 * s), (1.395, 0.055, 0.047, 0.0, -0.010 * s), (1.33, 0.055, 0.048),
            (1.21, 0.049, 0.045),
        ]  # fmt: skip
        lower = [(1.145, 0.045, 0.042), (1.10, 0.044, 0.041), (1.00, 0.041, 0.038), (0.905, 0.034, 0.031)]
        if top == 'jacket':
            loft(along(path, [(y, a * k, b * k, *d) for y, a, b, *d in sleeve + lower], 8), one, SH, limb=arm)
            fore = [(0.925, 0.027, 0.023), (0.880, 0.026, 0.021)]
        else:
            loft(
                along(
                    path,
                    [(y, a * k, b * k, *d) for y, a, b, *d in (sleeve if top == 'shirt' else sleeve[:4])],
                    8,
                ),
                one,
                SH,
                limb=arm,
            )
            fore = [(1.37, 0.041, 0.038), (1.20, 0.039, 0.036), (1.14, 0.036, 0.035), (1.08, 0.038, 0.035), (0.98, 0.032, 0.029), (0.880, 0.025, 0.021)]  # fmt: skip
        hand = [(0.855, 0.030, 0.018), (0.815, 0.036, 0.017, 0.002), (0.770, 0.033, 0.015, 0.0), (0.725, 0.024, 0.012, -0.006), (0.705, 0.012, 0.008, -0.010)]  # fmt: skip
        loft(along(path, [(y, a * k, b * k, *d) for y, a, b, *d in fore] + hand, 7), one, SK, limb=arm)
        rod(
            (wrist[0] + 0.022, 0.850, wrist[2] - 0.004 * s),
            (wrist[0] + 0.050, 0.785, wrist[2] - 0.010 * s),
            0.0115,
            0.0085,
            one,
            SK,
            5,
            limb=arm,
        )
    # ---- trunk
    if top == 'dress':
        # the skirt goes some way with the leg that is under it
        def skirt(p):
            if p[1] > 0.99:
                return body(p)
            t = (0.99 - p[1]) / 0.26
            side = min(1, abs(p[2]) / 0.06)
            return (
                5,
                INDEX['pelvis'],
                INDEX['thigh.L' if p[2] < 0 else 'thigh.R'],
                min(0.93, t) * (0.45 + 0.55 * side),
            )

        rings = lambda *r: [ell_y(y, x, a, b, 16) for y, x, a, b in r]
        waist = ((1.050, 0.003, 0.100, 0.136), (1.095, 0.004, 0.095, 0.127))
        loft(rings(
            (0.560, 0.008, 0.165, 0.222), (0.66, 0.006, 0.156, 0.212), (0.78, 0.0, 0.144, 0.196), (0.90, -0.004, 0.128, 0.176), (1.00, 0.0, 0.107, 0.147), waist[0],
        ), one, SH, caps=False, limb=skirt)  # fmt: skip
        loft(rings(*waist), (0.16, 0.11, 0.08), 0, caps=False, limb=skirt)
        loft(rings(
            waist[1], (1.17, 0.008, 0.102, 0.134), (1.27, 0.016, 0.118, 0.150), (1.36, 0.004, 0.102, 0.160), (1.405, -0.004, 0.086, 0.160),
            (1.440, -0.005, 0.068, 0.120), (1.464, -0.004, 0.054, 0.066),
        ), one, SH, caps=False, limb=skirt)  # fmt: skip
    else:
        loft([ell_y(y, x, a, b, 14) for y, x, a, b in (
            (0.845, 0.0, 0.070, 0.085), (0.875, -0.004, 0.108, 0.150), (0.94, -0.006, 0.114, 0.160), (1.03, 0.0, 0.104, 0.146),
        )], one, TR, limb=body)  # fmt: skip
        fit = lambda y: 1 + (k - 1) * min(1, max(0, (y - 0.94) / 0.16))  # slim above the hips

        def hang(p):
            if p[1] > 0.985:
                return body(p)
            side = min(1, abs(p[2]) / 0.07)
            return (
                5,
                INDEX['pelvis'],
                INDEX['thigh.L' if p[2] < 0 else 'thigh.R'],
                min(0.75, (0.985 - p[1]) / 0.16) * (0.25 + 0.75 * side) * (1 if p[0] > 0 else 0.45),
            )

        loft([ell_y(y, x, a * fit(y), b * fit(y), 14) for y, x, a, b in (
            *(((0.865, -0.002, 0.132, 0.184), (0.91, -0.002, 0.131, 0.182)) if top == 'jacket' else ((0.930, -0.002, 0.127, 0.175),)), (0.985, -0.002, 0.127, 0.174), (1.06, 0.002, 0.120, 0.161), (1.16, 0.006, 0.122, 0.164),
            (1.27, 0.010, 0.131, 0.176), (1.35, 0.004, 0.124, 0.184), (1.405, -0.005, 0.102, 0.180), (1.442, -0.008, 0.078, 0.134), (1.466, -0.007, 0.060, 0.076), (1.480, -0.006, 0.054, 0.060),
        )], one, SH, limb=hang)  # fmt: skip
        if top == 'jacket':  # collar, zip and the pockets' edges
            loft([ell_y(y, x, a, b, 10) for y, x, a, b in ((1.455, -0.006, 0.068, 0.076), (1.500, -0.014, 0.067, 0.070), (1.500, -0.014, 0.058, 0.060), (1.462, -0.006, 0.056, 0.062))], one, SH, caps=False, limb=body)  # fmt: skip
            strip = [(y, x + a * fit(y) + 0.003) for y, x, a in ((0.880, -0.002, 0.131), (0.985, -0.002, 0.127), (1.06, 0.002, 0.120), (1.16, 0.006, 0.122), (1.27, 0.010, 0.131), (1.35, 0.004, 0.122), (1.415, -0.006, 0.098))]  # fmt: skip
            emit(
                [(x, y, z) for y, x in strip for z in (-0.007, 0.007)],
                [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(strip) - 1)],
                dark,
                0,
                limb=body,
            )
    # ---- head
    up = skin('head', (1.53, 1.47, 'chest'))
    loft(
        [
            ell_y(y, x, r, r, 8)
            for y, x, r in ((1.45, -0.006, 0.054), (1.50, -0.002, 0.050), (1.56, 0.008, 0.050))
        ],
        one,
        SK,
        limb=up,
    )
    head = [
        (1.508, 0.050, 0.018, 0.022), (1.520, 0.046, 0.038, 0.036), (1.548, 0.030, 0.064, 0.053), (1.580, 0.018, 0.081, 0.065), (1.615, 0.010, 0.093, 0.072),
        (1.655, 0.004, 0.100, 0.076), (1.690, 0.000, 0.096, 0.074), (1.722, -0.004, 0.078, 0.061), (1.740, -0.006, 0.045, 0.036), (1.746, -0.006, 0.010, 0.008),
    ]  # fmt: skip
    loft([ell_y(y, x, a, b, 12) for y, x, a, b in head], one, SK, limb=up)
    emit(
        [(0.094, 1.640, 0), (0.098, 1.592, -0.013), (0.098, 1.592, 0.013), (0.121, 1.598, 0)],
        [(0, 1, 3), (0, 3, 2), (1, 2, 3), (0, 2, 1)],
        one,
        SK,
        limb=up,
    )  # nose
    for s in (-1, 1):
        ball((0.002, 1.620, 0.074 * s), (0.018, 0.028, 0.009), one, SK, 6, 4, limb=up)  # ear
        ball(
            (0.0875, 1.634, 0.030 * s), (0.008, 0.0065, 0.0125), (0.035, 0.025, 0.02), 0, 6, 4, limb=up
        )  # eye
        box(0.088, 0.099, 1.651, 1.656, 0.016 * s, 0.045 * s, one, HA, limb=up)  # brow
    box(0.083, 0.0965, 1.5625, 1.5685, -0.020, 0.020, (0.30, 0.12, 0.10), 0, limb=up)  # mouth

    # ---- hair: a shell over the skull that leaves the face free
    def shell(low, out, n=14):
        """low(angle): how far down it reaches there; angle 0 is the forehead"""
        ring = []
        for i in range(n):
            a = 6.2832 * i / n
            ring.append((a, low(abs(a if a < math.pi else a - 2 * math.pi))))
        skull = [(y, x, a, b) for y, x, a, b in head]

        def at(a, y):
            k = next((i for i in range(1, len(skull)) if skull[i][0] >= y), len(skull) - 1)
            p, q = skull[k - 1], skull[k]
            t = (y - p[0]) / (q[0] - p[0])
            x, rx, rz = (p[j] + (q[j] - p[j]) * t for j in (1, 2, 3))
            return (
                x + (rx + out) * math.cos(a),
                y + out * 0.9 * max(0, (y - 1.66) / 0.08),
                (rz + out) * math.sin(a),
            )

        rows = [[at(a, low + (1.742 - low) * t) for a, low in ring] for t in (0, 0.35, 0.65, 0.88, 1)]
        loft(
            [
                [
                    (x - (out + 0.006) * math.cos(a), y, z - (out + 0.006) * math.sin(a))
                    for (x, y, z), (a, _) in zip(rows[0], ring)
                ],
                *rows,
            ],
            one,
            HA,
            limb=up,
        )

    if cap:
        loft([ell_y(y, x, a, b, 12) for y, x, a, b in ((1.668, 0.0, 0.108, 0.085), (1.705, -0.002, 0.105, 0.083), (1.738, -0.006, 0.082, 0.064), (1.757, -0.008, 0.035, 0.028))], one, TR, limb=up)  # fmt: skip
        loft([[(0.085 + 0.095 * math.cos(t) * r, 1.672 - 0.008 * r + dy, 0.072 * math.sin(t) * (0.9 + 0.1 * r)) for t in [(-1 + 2 * i / 6) * 1.5708 for i in range(7)]] for r, dy in ((0.15, 0), (1, 0), (1, 0.006), (0.15, 0.006))], one, TR, limb=up)  # fmt: skip
        shell(lambda a: 1.668 if a < 1.3 else 1.60 if a < 2 else 1.565, 0.006)
    elif hair == 'short':
        shell(lambda a: 1.698 if a < 0.7 else 1.660 if a < 1.2 else 1.622 if a < 1.7 else 1.560, 0.011)
    else:
        shell(lambda a: 1.694 if a < 0.7 else 1.625 if a < 1.2 else 1.560 if a < 1.7 else 1.530, 0.013)
    if hair == 'long':
        fall = skin('head', (1.50, 1.40, 'chest'))
        loft([ell_y(y, x, a, b, 9) for y, x, a, b in ((1.655, -0.062, 0.048, 0.074), (1.57, -0.072, 0.046, 0.084), (1.47, -0.088, 0.040, 0.088), (1.36, -0.112, 0.030, 0.080), (1.30, -0.116, 0.014, 0.058))], one, HA, limb=fall)  # fmt: skip
    elif hair == 'tied':
        tail = skin('head', (1.50, 1.38, 'chest'))
        loft([ell_y(y, x, a, b, 7) for y, x, a, b in ((1.690, -0.108, 0.020, 0.022), (1.665, -0.128, 0.027, 0.028), (1.58, -0.138, 0.028, 0.030), (1.48, -0.135, 0.022, 0.026), (1.41, -0.130, 0.008, 0.010))], one, HA, limb=tail)  # fmt: skip
    if pack:
        C = skin('chest')
        box(-0.285, -0.125, 1.03, 1.43, -0.145, 0.145, (0.16, 0.20, 0.30), 0, 0.045, limb=C)
        box(-0.315, -0.280, 1.07, 1.24, -0.105, 0.105, (0.13, 0.16, 0.25), 0, 0.015, limb=C)
        for s in (-1, 1):
            strap = [
                (-0.13, 1.40),
                (-0.06, 1.462),
                (0.02, 1.470),
                (0.090, 1.425),
                (0.128, 1.34),
                (0.140, 1.25),
                (0.128, 1.13),
                (0.05, 1.07),
                (-0.12, 1.06),
            ]
            z = [0.085, 0.090, 0.092, 0.096, 0.098, 0.102, 0.120, 0.170, 0.140]
            emit([(x, y, (w + d) * s) for (x, y), w in zip(strap, z) for d in (-0.020, 0.020)], [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(8)], (0.10, 0.12, 0.18), 0, limb=C)  # fmt: skip


@model('man')
def _():
    person()


@model('woman')
def _():
    person(top='dress', legs='bare', hair='long', slim=0.86)


@model('lady')
def _():
    person(hair='tied', slim=0.90)


@model('student')
def _():
    person(top='shirt', pack=True, cap=True, slim=0.96)


@model('runner')
def _():
    person(top='shirt', legs='shorts', hair='short', slim=0.94)


# ---------------------------------------------------------------- four legs
def beast(
    L,
    H,
    leg,
    girth,
    neck,
    head,
    ear,
    tail,
    hoof=(0.06, 0.05, 0.05),
    patch=None,
    muzzle=(0.10, 0.08, 0.07),
    woolly=False,
    horns=False,
):
    """L body length, H height at the back, leg length, girth (half height, half width), neck (dx, dy, r), head (len, r)"""
    x0, x1 = -L / 2, L / 2
    y = H - girth[0]
    gy, gz = girth
    col = (1, 1, 1)
    B = (4, 0, 0, 0)

    def paint(p):
        if patch and noise.noise(Vector((p[0] * patch[0] + 3, p[1] * patch[0], p[2] * patch[0]))) > patch[1]:
            return patch[2], 0
        return col, 1

    bump = (lambda i: 1.0 + 0.07 * (i % 2)) if woolly else (lambda i: 1.0)
    st = [
        (x0, 0.45, 0.02),
        (x0 + L * 0.08, 0.84, 0.0),
        (x0 + L * 0.3, 1.0, -0.01),
        (x0 + L * 0.6, 0.98, -0.02),
        (x0 + L * 0.85, 1.0, 0.0),
        (x1, 0.55, 0.03),
    ]
    loft(
        [ell_x(x, y + d, gy * k * bump(i), gz * k * bump(i), 12) for i, (x, k, d) in enumerate(st)],
        col,
        1,
        colour=paint,
        limb=B,
    )
    nx, ny, nr = neck
    hx, hy = x1 - 0.02 + nx, y + ny
    loft(
        [
            [(a + p[0], b + p[1], p[2]) for p in ell_x(0, 0, r, r * 0.8, 9)]
            for a, b, r in (
                (x1 - L * 0.14, y + gy * 0.25, gy * 0.80),
                (x1 + nx * 0.45, y + ny * 0.55, nr * 1.15),
                (hx, hy, nr),
            )
        ],
        col,
        1,
        colour=paint,
        limb=B,
    )
    hl, hr = head
    loft(
        [
            ell_x(hx - hl * 0.28, hy + 0.01, hr * 0.75, hr * 0.70, 9),
            ell_x(hx + hl * 0.10, hy + 0.01, hr, hr * 0.86, 9),
            ell_x(hx + hl * 0.50, hy - hr * 0.25, hr * 0.62, hr * 0.55, 9),
        ],
        col if not woolly else muzzle,
        1 if not woolly else 0,
        limb=B,
    )
    loft(
        [
            ell_x(hx + hl * 0.46, hy - hr * 0.28, hr * 0.60, hr * 0.54, 8),
            ell_x(hx + hl * 0.82, hy - hr * 0.42, hr * 0.40, hr * 0.38, 8),
        ],
        muzzle,
        0,
        limb=B,
    )
    for s in (-1, 1):
        er, up = ear
        emit(
            [
                (hx - hl * 0.20, hy + hr * 0.55, s * hr * 0.45),
                (hx + hl * 0.02, hy + hr * 0.55, s * hr * 0.62),
                (hx - hl * 0.12, hy + hr * (0.55 + up), s * hr * (0.70 + er)),
            ],
            [(0, 1, 2)],
            col,
            1,
            smooth=False,
            limb=B,
        )
        ball(
            (hx + hl * 0.22, hy + hr * 0.28, s * hr * 0.74),
            (hr * 0.10,) * 3,
            (0.01, 0.01, 0.01),
            0,
            5,
            4,
            limb=B,
        )
        if horns:
            rod(
                (hx - hl * 0.05, hy + hr * 0.8, s * hr * 0.4),
                (hx - hl * 0.25, hy + hr * 2.6, s * hr * 1.5),
                0.018,
                0.008,
                (0.55, 0.45, 0.32),
                limb=B,
            )
            rod(
                (hx - hl * 0.14, hy + hr * 1.6, s * hr * 0.9),
                (hx + hl * 0.20, hy + hr * 2.4, s * hr * 1.3),
                0.012,
                0.006,
                (0.55, 0.45, 0.32),
                limb=B,
            )
        for x, ph in ((x0 + L * 0.12, s), (x1 - L * 0.14, -s)):
            r = gz * 0.34
            z = s * gz * 0.58
            G = (1, 0.9 * ph, x, leg + gy * 0.4)
            rod((x, leg + gy * 0.55, z), (x + 0.01, leg * 0.52, z), r * 1.25, r * 0.72, col, 1, 6, limb=G)
            rod(
                (x + 0.01, leg * 0.54, z),
                (x, 0.05, z),
                r * 0.72,
                r * 0.55,
                col if not woolly else muzzle,
                1 if not woolly else 0,
                6,
                limb=G,
            )
            ball((x + r * 0.3, 0.035, z), (r * 0.9, 0.04, r * 0.7), hoof, 0, 6, 4, limb=G)
    tl, tr, drop = tail
    T = (3, 0.5, x0, 0)
    rod(
        (x0 + 0.02, y + gy * 0.45, 0),
        (x0 - tl * 0.55, y + gy * 0.45 - drop * 0.4 + 0.02, 0),
        tr,
        tr * 0.85,
        col,
        1,
        6,
        limb=T,
    )
    rod(
        (x0 - tl * 0.55, y + gy * 0.45 - drop * 0.4 + 0.02, 0),
        (x0 - tl * 0.75, y + gy * 0.45 - drop, 0),
        tr * 0.85,
        tr * 0.45,
        col,
        1,
        6,
        limb=T,
    )


@model('dog')
def _():
    beast(
        0.52,
        0.52,
        0.27,
        (0.115, 0.095),
        (0.12, 0.16, 0.070),
        (0.20, 0.078),
        (0.10, 0.8),
        (0.30, 0.025, -0.12),
        hoof=(0.75, 0.72, 0.68),
        muzzle=(0.12, 0.09, 0.07),
    )


@model('cat')
def _():
    beast(
        0.34,
        0.27,
        0.14,
        (0.070, 0.055),
        (0.05, 0.075, 0.040),
        (0.09, 0.050),
        (0.05, 1.15),
        (0.34, 0.014, -0.10),
        hoof=(0.85, 0.82, 0.78),
        muzzle=(0.80, 0.74, 0.68),
    )


@model('cow')
def _():
    beast(
        1.55,
        1.42,
        0.70,
        (0.37, 0.31),
        (0.30, 0.16, 0.19),
        (0.48, 0.165),
        (1.1, 0.1),
        (0.18, 0.030, 0.75),
        patch=(1.7, 0.04, (0.045, 0.035, 0.03)),
        muzzle=(0.62, 0.45, 0.40),
    )


@model('sheep')
def _():
    beast(
        0.92,
        0.80,
        0.33,
        (0.25, 0.23),
        (0.13, 0.12, 0.13),
        (0.24, 0.085),
        (0.9, 0.05),
        (0.08, 0.035, 0.12),
        muzzle=(0.10, 0.09, 0.085),
        woolly=True,
    )


@model('deer')
def _():
    beast(
        1.05,
        0.98,
        0.55,
        (0.21, 0.16),
        (0.24, 0.34, 0.075),
        (0.28, 0.085),
        (0.6, 0.9),
        (0.10, 0.03, 0.08),
        muzzle=(0.08, 0.06, 0.05),
        horns=True,
    )


@model('fowl')  # red junglefowl, common in Singapore's parks
def _():
    B = (4, 0, 0, 0)
    loft(
        [
            ell_x(-0.15, 0.25, 0.045, 0.035, 8),
            ell_x(-0.07, 0.22, 0.085, 0.070, 8),
            ell_x(0.05, 0.21, 0.085, 0.070, 8),
            ell_x(0.13, 0.25, 0.045, 0.038, 8),
        ],
        (0.42, 0.13, 0.04),
        1,
        limb=B,
    )
    loft(
        [
            ell_x(0.09, 0.24, 0.055, 0.045, 7),
            ell_x(0.15, 0.34, 0.032, 0.028, 7),
            ell_x(0.16, 0.385, 0.026, 0.023, 7),
        ],
        (0.70, 0.32, 0.06),
        0,
        limb=B,
    )
    ball((0.175, 0.395, 0), (0.033, 0.028, 0.022), (0.55, 0.06, 0.05), 0, 7, 5, limb=B)
    emit(
        [(0.15, 0.415, 0), (0.215, 0.415, 0), (0.20, 0.46, 0), (0.17, 0.455, 0)],
        [(0, 1, 2, 3)],
        (0.75, 0.03, 0.03),
        0,
        smooth=False,
        limb=B,
    )
    rod((0.20, 0.392, 0), (0.235, 0.385, 0), 0.010, 0.003, (0.75, 0.55, 0.20), limb=B)
    for a in (-0.35, 0, 0.35):
        emit(
            [
                (-0.12, 0.26, 0.02 * a),
                (-0.30, 0.43 + 0.02 * a, 0.06 * a),
                (-0.40, 0.34 - 0.10 * abs(a), 0.12 * a),
                (-0.30, 0.27, 0.08 * a),
            ],
            [(0, 1, 2, 3)],
            (0.03, 0.10, 0.08),
            0,
            smooth=False,
            limb=B,
        )
    for s in (-1, 1):
        rod(
            (0.01, 0.16, s * 0.035),
            (0.015, 0.015, s * 0.038),
            0.012,
            0.009,
            (0.45, 0.38, 0.28),
            0,
            5,
            limb=(1, s, 0.01, 0.16),
        )
        box(
            -0.02,
            0.06,
            0,
            0.012,
            s * 0.038 - 0.02,
            s * 0.038 + 0.02,
            (0.45, 0.38, 0.28),
            limb=(1, s, 0.01, 0.16),
        )


@model('bird')  # wingspan 1 m; the map scales it to the species
def _():
    loft(
        [
            ell_x(-0.17, 0.0, 0.012, 0.020, 7),
            ell_x(-0.08, 0.0, 0.040, 0.042, 7),
            ell_x(0.05, 0.0, 0.050, 0.048, 7),
            ell_x(0.15, 0.012, 0.030, 0.028, 7),
            ell_x(0.20, 0.02, 0.028, 0.025, 7),
            ell_x(0.235, 0.015, 0.006, 0.006, 7),
        ],
        (1, 1, 1),
        1,
    )
    emit(
        [(-0.13, 0.0, -0.02), (-0.13, 0.0, 0.02), (-0.27, 0.0, 0.055), (-0.27, 0.0, -0.055)],
        [(0, 1, 2, 3)],
        (1, 1, 1),
        2,
        smooth=False,
    )
    rod((0.225, 0.016, 0), (0.275, 0.008, 0), 0.009, 0.002, (0.75, 0.50, 0.12), 0, 5)
    st = [
        (0.03, 0.10, -0.08),
        (0.12, 0.125, -0.075),
        (0.22, 0.13, -0.07),
        (0.33, 0.095, -0.085),
        (0.42, 0.045, -0.10),
        (0.50, -0.03, -0.115),
    ]
    for s in (-1, 1):
        v = [q for z, a, b in st for q in ((a, 0.02, s * z), (b, 0.015, s * z))]
        emit(
            v,
            [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(5)],
            (1, 1, 1),
            1,
            limb=(2, 1, 0, 0),
            smooth=False,
            colour=lambda p: ((1, 1, 1), 2 if abs(p[2]) > 0.40 else 1),
        )


@model(
    'airliner'
)  # 37.6 m long, 35.8 m span: the size of a common single-aisle jet, no real airline's colours
def _():
    WH = (0.88, 0.89, 0.91)
    st = [
        (-18.8, 0.95, 0.25, 0.22),
        (-17.2, 0.78, 0.70, 0.62),
        (-13.5, 0.32, 1.45, 1.40),
        (-9, 0.05, 1.95, 1.95),
        (0, 0, 1.98, 1.98),
        (10, 0, 1.98, 1.98),
        (14.2, -0.06, 1.88, 1.86),
        (16.6, -0.28, 1.42, 1.38),
        (18.0, -0.52, 0.82, 0.78),
        (18.75, -0.66, 0.15, 0.14),
    ]
    loft(
        [ell_x(x, y, a, b, 16) for x, y, a, b in st],
        WH,
        0,
        colour=lambda p: (
            ((1, 1, 1), 1)
            if p[0] < -9.5 - p[1] * 1.2
            else ((0.62, 0.64, 0.67), 0)
            if p[1] < -1.2
            else (WH, 0)
        ),
    )
    for s in (-1, 1):
        box(
            -11.5,
            13.6,
            0.42,
            0.74,
            min(s * 1.90, s * 1.985),
            max(s * 1.90, s * 1.985),
            (0.06, 0.07, 0.09),
            11,
        )

        def wing(sec, col, code=0):
            loft(
                [
                    [(xl, y, z), (xl - c * 0.35, y + t, z), (xl - c, y, z), (xl - c * 0.35, y - t * 0.6, z)]
                    for xl, c, y, z, t in sec
                ],
                col,
                code,
            )

        wing(
            [
                (3.9, 7.0, -1.0, s * 1.5, 0.42),
                (0.4, 4.0, -0.55, s * 6.2, 0.26),
                (-4.6, 1.7, 0.35, s * 16.4, 0.10),
            ],
            (0.70, 0.72, 0.74),
        )
        wing(
            [
                (-4.6, 1.7, 0.35, s * 16.4, 0.10),
                (-5.6, 1.0, 1.0, s * 17.2, 0.06),
                (-6.6, 0.55, 2.6, s * 17.7, 0.04),
            ],
            (1, 1, 1),
            1,
        )
        wing([(-14.2, 3.4, 0.85, s * 0.5, 0.16), (-17.4, 1.3, 1.25, s * 6.2, 0.07)], WH)
        loft(
            [
                ell_x(x, -1.85, r, r, 14, s * 5.75)
                for x, r in ((-1.2, 0.55), (0.2, 0.95), (2.4, 1.08), (3.5, 1.02))
            ],
            (1, 1, 1),
            2,
        )
        loft(
            [ell_x(x, -1.85, r, r, 14, s * 5.75) for x, r in ((3.46, 0.92), (3.53, 0.92))],
            (0.03, 0.03, 0.035),
        )
        box(-0.4, 2.2, -1.2, -0.5, s * 5.75 - 0.12, s * 5.75 + 0.12, WH)
        ball(
            (-4.6, 0.42, s * 16.9),
            (0.22, 0.18, 0.22),
            (0.9, 0.05, 0.05) if s < 0 else (0.05, 0.8, 0.2),
            8 if s < 0 else 9,
            6,
            4,
        )
    loft(
        [
            [(xl, y, -t), (xl, y, t), (xl - c, y, t * 0.4), (xl - c, y, -t * 0.4)]
            for xl, c, y, t in ((-11.0, 6.4, 1.3, 0.20), (-15.3, 3.0, 7.6, 0.08))
        ],
        (1, 1, 1),
        1,
        smooth=False,
    )
    emit(
        [(17.35, 0.22, -0.85), (17.35, 0.22, 0.85), (16.35, 0.78, 1.05), (16.35, 0.78, -1.05)],
        [(0, 1, 2, 3)],
        (0.03, 0.035, 0.045),
        5,
        smooth=False,
    )
    ball((-18.75, 0.95, 0), (0.22, 0.18, 0.18), (1, 1, 1), 10, 6, 4)
    ball((1.0, 2.0, 0), (0.25, 0.14, 0.2), (0.9, 0.1, 0.08), 8, 6, 4)
    box(4.4, 4.7, -1.5, -1.1, -1.9, 1.9, LAMP, 6)


# ---------------------------------------------------------------- one compact file
def pack():
    head, blob = [], bytearray()
    for name, c in M.items():
        P = np.array([q[0] for q in c], np.float32)
        S = float(np.abs(P).max())
        N = np.array([q[1] for q in c])
        C = np.array([(*srgb(np.array(q[2], float)), q[3]) for q in c])
        L = np.array([q[4] for q in c], float)
        rec = np.zeros(
            len(c), [('p', '<i2', 3), ('x', '<i2'), ('n', 'i1', 4), ('c', 'u1', 4), ('l', '<i2', 4)]
        )
        rec['p'] = np.round(P / S * 32767)
        rec['n'][:, :3] = np.round(N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6) * 127)
        rec['c'][:, :3] = np.round(C[:, :3] * 255)
        rec['c'][:, 3] = C[:, 3]
        rec['l'][:, 0] = L[:, 0]
        rec['l'][:, 1] = np.round(L[:, 1] * 1000)
        rec['l'][:, 2] = np.round(L[:, 2] / S * 32767)
        rec['l'][:, 3] = np.round(L[:, 3] / S * 32767)
        skin = (
            L[:, 0] == 5
        )  # two bones in one number, how much of the second, and the scale: the bones count in metres
        rec['l'][skin, 1] = L[skin, 1] + 16 * L[skin, 2]
        rec['l'][skin, 2] = np.round(L[skin, 3] * 32767)
        rec['l'][skin, 3] = round(S * 1000)
        u, inv = np.unique(rec, return_inverse=True)
        inv = inv.reshape(-1)
        assert len(u) < 65536
        v0 = len(blob)
        blob += u.tobytes()
        i0 = len(blob)
        blob += inv.astype('<u2').tobytes()
        blob += b'\0' * (-len(blob) % 4)
        lo, hi = P.min(0), P.max(0)
        head.append(
            {
                'name': name,
                'scale': S,
                'v': v0,
                'verts': len(u),
                'i': i0,
                'tris': len(c) // 3,
                'min': [round(float(q), 3) for q in lo],
                'max': [round(float(q), 3) for q in hi],
            }
        )
    j = json.dumps({'stride': 24, 'models': head}, separators=(',', ':')).encode()
    j += b' ' * (-(len(j) + 8) % 4)
    os.makedirs(f'{OUT}/life', exist_ok=True)
    raw = (
        f'{OUT}/life/life_raw.bin'  # next: node tools/models/optimise.mjs life assets/photo/life/life_raw.bin
    )
    with open(raw, 'wb') as f:
        f.write(b'LIFE' + struct.pack('<I', len(j)) + j + blob)
    print(
        f'[life] {len(M)} models, {sum(len(c) for c in M.values()) // 3} triangles, {os.path.getsize(raw) // 1024} KB',
        flush=True,
    )


def sheet(path):
    s = reset(24, (1800, 1000))
    world_flat(s, 0.9, (0.75, 0.85, 1.0))
    L = bpy.data.lights.new('s', 'SUN')
    L.energy = 3
    L.angle = 0.02
    o = bpy.data.objects.new('s', L)
    o.rotation_euler = (0.7, 0.25, 0.9)
    s.collection.objects.link(o)
    s.view_settings.view_transform = 'AgX'
    T1 = {
        'sedan': (0.05, 0.12, 0.30),
        'hatch': (0.45, 0.04, 0.04),
        'suv': (0.80, 0.80, 0.80),
        'van': (0.85, 0.85, 0.85),
        'truck': (0.75, 0.78, 0.8),
        'bus': (0.30, 0.55, 0.16),
        'bus2': (0.30, 0.55, 0.16),
        'motorbike': (0.03, 0.03, 0.035),
        'man': (0.10, 0.22, 0.42),
        'woman': (0.62, 0.22, 0.24),
        'lady': (0.14, 0.30, 0.28),
        'student': (0.80, 0.78, 0.70),
        'runner': (0.85, 0.35, 0.05),
        'dog': (0.45, 0.26, 0.11),
        'cat': (0.50, 0.24, 0.08),
        'cow': (0.80, 0.77, 0.72),
        'sheep': (0.72, 0.68, 0.60),
        'deer': (0.33, 0.18, 0.08),
        'fowl': (0.42, 0.13, 0.04),
        'bird': (0.85, 0.85, 0.85),
        'airliner': (0.10, 0.25, 0.45),
    }
    T2 = {
        'bus': (0.86, 0.86, 0.86),
        'bus2': (0.86, 0.86, 0.86),
        'bird': (0.05, 0.05, 0.05),
        'man': (0.07, 0.08, 0.12),
        'lady': (0.07, 0.08, 0.12),
        'student': (0.10, 0.12, 0.18),
        'runner': (0.03, 0.03, 0.04),
        'truck': (0.78, 0.78, 0.78),
        'motorbike': (0.10, 0.45, 0.25),
        'airliner': (0.75, 0.75, 0.78),
    }
    slots = [
        ('bus2', 1, 5.5),
        ('bus', 1, 5.5),
        ('truck', 1.4, 5.2),
        ('van', 1.5, 4.8),
        ('suv', 1.6, 4.6),
        ('sedan', 1.6, 4.6),
        ('hatch', 1.6, 4.6),
        ('motorbike', 3, 4.6),
        ('man', 3.4, 3.8),
        ('woman', 3.4, 3.8),
        ('student', 3.4, 3.8),
        ('dog', 6, 4.2),
        ('cat', 8, 4.2),
        ('cow', 2.6, 4.6),
        ('sheep', 4, 4.4),
        ('deer', 3, 4.4),
        ('fowl', 9, 4.2),
        ('bird', 5, 5),
        ('airliner', 0.16, 6.5),
    ]
    for k, (name, sc, _) in enumerate(slots):
        c = M[name]
        me = bpy.data.meshes.new(name)
        me.from_pydata(
            [(p[0][0], -p[0][2], p[0][1]) for p in c], [], [(i, i + 1, i + 2) for i in range(0, len(c), 3)]
        )
        at = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        for i, q in enumerate(c):
            t = {
                1: T1[name],
                2: T2.get(name, (0.2, 0.2, 0.2)),
                3: (0.55, 0.33, 0.22),
                4: (0.03, 0.02, 0.015),
            }.get(q[3])
            at.data[i].color = (
                *(
                    t
                    if t and q[3] in (3, 4)
                    else tuple(a * b for a, b in zip(t, q[2]))
                    if t and name in ('cow',) and False
                    else t
                    if t
                    else q[2]
                ),
                1,
            )
        me.normals_split_custom_set_from_vertices([(q[1][0], -q[1][2], q[1][1]) for q in c])
        m = bpy.data.materials.new(name)
        nt = NT(m.node_tree)
        m.node_tree.nodes.clear()
        nt.n(
            'ShaderNodeOutputMaterial',
            {
                0: nt.n(
                    'ShaderNodeBsdfPrincipled',
                    {
                        'Base Color': nt.n('ShaderNodeAttribute', attribute_name='Col').outputs['Color'],
                        'Roughness': 0.45,
                    },
                ).outputs[0]
            },
        )
        me.materials.append(m)
        o = bpy.data.objects.new(name, me)
        col, row = k % 7, k // 7
        o.location = (row * -11.0, (3 - col) * 8.4, 1.5 if name == 'airliner' else 2 if name == 'bird' else 0)
        o.scale = (sc,) * 3
        o.rotation_euler = (0, 0, math.radians(-38))
        s.collection.objects.link(o)
    bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, -0.02))
    g = bpy.data.materials.new('g')
    nt = NT(g.node_tree)
    g.node_tree.nodes.clear()
    nt.n(
        'ShaderNodeOutputMaterial', {0: nt.n('ShaderNodeBsdfDiffuse', {0: (0.30, 0.31, 0.32, 1)}).outputs[0]}
    )
    bpy.context.object.data.materials.append(g)
    c = bpy.data.cameras.new('c')
    c.type = 'ORTHO'
    c.ortho_scale = 62
    o = bpy.data.objects.new('c', c)
    at = Vector((-10.5, 0, 2))
    d = Vector((1, 0, 0.72)).normalized()
    o.location = at + d * 90
    o.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    c.clip_end = 400
    s.collection.objects.link(o)
    s.camera = o
    s.render.image_settings.file_format = 'PNG'
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)


pack()
if '--sheet' in sys.argv:
    sheet(sys.argv[sys.argv.index('--sheet') + 1])
