"""The player's car, an original design (no real make or badge), for the driving mode.
  python3 tools/blender/drivecar.py [--preview]     writes assets/drive/car.glb (then slimmed by gltf-transform, see README)
Built from a hand-placed cage that subdivision smooths; lamps, grille, plates and shut lines are pressed onto the finished skin.
Blender frame: front towards -Y, left +X, up +Z, metres, tyres on Z = 0. glTF frame: front +Z, left +X, up +Y (Jolt's car axes)."""

import math
import os
import sys

import bpy  # before bmesh, which comes with it

# isort: split
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'assets', 'drive')
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
COL = bpy.context.scene.collection
FRONT, REAR, TRACK, WR = -1.31, 1.30, 0.79, 0.335


def mat(name, color, metal=0.0, rough=0.5, alpha=1.0, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    b.inputs['Alpha'].default_value = alpha
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = 1.5
    return m


M = {
    k: mat(k, *v)
    for k, v in dict(
        paint=((0.42, 0.03, 0.025), 0.35, 0.32),
        glass=((0.02, 0.025, 0.03), 0.0, 0.05, 0.55),
        trim=((0.018, 0.018, 0.02), 0.0, 0.55),
        gloss=((0.01, 0.01, 0.012), 0.0, 0.12),
        gauge=((0.02, 0.05, 0.09), 0.0, 0.3),
        chrome=((0.75, 0.76, 0.78), 1.0, 0.16),
        seam=((0.006, 0.006, 0.007), 0.0, 0.8),
        cabin=((0.03, 0.03, 0.033), 0.0, 0.75),
        seat=((0.055, 0.052, 0.05), 0.0, 0.7),
        head=((0.9, 0.93, 1.0), 0.0, 0.08),
        tail=((0.45, 0.01, 0.012), 0.0, 0.15),
        turn=((0.8, 0.30, 0.02), 0.0, 0.2),
        plate=((0.86, 0.86, 0.84), 0.0, 0.4),
        tyre=((0.02, 0.02, 0.021), 0.0, 0.85),
        rim=((0.30, 0.31, 0.33), 0.9, 0.28),
        disc=((0.35, 0.34, 0.33), 0.9, 0.38),
        caliper=((0.55, 0.05, 0.03), 0.2, 0.4),
    ).items()
}


def obj(name, verts, faces, m, smooth=True, uv=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.validate()
    o = bpy.data.objects.new(name, me)
    COL.objects.link(o)
    me.materials.append(m)
    for p in me.polygons:
        p.use_smooth = smooth
    if uv:
        l = me.uv_layers.new(name='UVMap')
        [setattr(l.data[i], 'uv', uv[me.loops[i].vertex_index]) for i in range(len(me.loops))]
    return o


def apply(o):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)
    o.modifiers.clear()
    o.data = me
    return o


def recalc(me):
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()


# ---------- the skin. one row per section, front to back: y, then (x, z) of eight points from the floor's middle round to the roof's middle
S = [  # y      floor       floor edge     sill          door         shoulder      belt          roof edge     middle
    (
        -2.10,
        (0, 0.235),
        (0.60, 0.235),
        (0.70, 0.32),
        (0.74, 0.46),
        (0.73, 0.585),
        (0.66, 0.665),
        (0.40, 0.700),
        (0, 0.712),
    ),
    (
        -1.96,
        (0, 0.215),
        (0.74, 0.215),
        (0.83, 0.31),
        (0.86, 0.47),
        (0.845, 0.620),
        (0.74, 0.712),
        (0.42, 0.752),
        (0, 0.768),
    ),
    (
        -1.68,
        (0, 0.200),
        (0.80, 0.200),
        (0.875, 0.30),
        (0.898, 0.49),
        (0.885, 0.665),
        (0.76, 0.765),
        (0.43, 0.806),
        (0, 0.822),
    ),
    (
        -1.31,
        (0, 0.195),
        (0.80, 0.195),
        (0.885, 0.30),
        (0.910, 0.51),
        (0.900, 0.705),
        (0.765, 0.802),
        (0.44, 0.842),
        (0, 0.858),
    ),
    (
        -0.92,
        (0, 0.190),
        (0.79, 0.190),
        (0.870, 0.30),
        (0.888, 0.51),
        (0.880, 0.728),
        (0.765, 0.830),
        (0.45, 0.872),
        (0, 0.888),
    ),
    (
        -0.58,
        (0, 0.185),
        (0.79, 0.185),
        (0.862, 0.30),
        (0.880, 0.51),
        (0.874, 0.745),
        (0.775, 0.866),
        (0.665, 0.905),
        (0, 0.935),
    ),
    (
        0.10,
        (0, 0.185),
        (0.79, 0.185),
        (0.862, 0.30),
        (0.880, 0.51),
        (0.876, 0.768),
        (0.790, 0.890),
        (0.575, 1.292),
        (0, 1.350),
    ),
    (
        0.52,
        (0, 0.185),
        (0.79, 0.185),
        (0.862, 0.30),
        (0.882, 0.51),
        (0.880, 0.780),
        (0.795, 0.902),
        (0.580, 1.318),
        (0, 1.378),
    ),
    (
        0.98,
        (0, 0.190),
        (0.79, 0.190),
        (0.868, 0.30),
        (0.892, 0.52),
        (0.892, 0.796),
        (0.792, 0.922),
        (0.560, 1.292),
        (0, 1.352),
    ),
    (
        1.30,
        (0, 0.200),
        (0.79, 0.200),
        (0.880, 0.31),
        (0.910, 0.53),
        (0.905, 0.815),
        (0.785, 0.945),
        (0.540, 1.205),
        (0, 1.262),
    ),
    (
        1.72,
        (0, 0.230),
        (0.77, 0.230),
        (0.865, 0.33),
        (0.898, 0.54),
        (0.890, 0.835),
        (0.770, 0.962),
        (0.560, 1.000),
        (0, 1.022),
    ),
    (
        1.98,
        (0, 0.280),
        (0.72, 0.280),
        (0.815, 0.37),
        (0.850, 0.55),
        (0.840, 0.845),
        (0.735, 0.968),
        (0.560, 0.992),
        (0, 1.004),
    ),
    (
        2.12,
        (0, 0.330),
        (0.62, 0.330),
        (0.700, 0.41),
        (0.735, 0.56),
        (0.725, 0.800),
        (0.640, 0.880),
        (0.420, 0.900),
        (0, 0.908),
    ),
]
n, N = len(S), 8
V, F, tag = [], [], []
for sg in (1, -1):
    for row in S:
        for x, z in row[1:]:
            V.append((x * sg, row[0], z))
ix = lambda sg, j, i: (0 if sg > 0 else n * N) + j * N + i
for sg in (1, -1):
    for j in range(n - 1):
        for i in range(N - 1):
            a, b, c, d = ix(sg, j, i), ix(sg, j + 1, i), ix(sg, j + 1, i + 1), ix(sg, j, i + 1)
            F.append((a, b, c, d) if sg > 0 else (d, c, b, a))
            t = 'paint'
            if i <= 1:
                t = 'trim'
            if i == 6 and j == 5:
                t = 'wind'
            if i == 5 and j in (5, 6, 7):
                t = 'side'
            if i == 5 and j == 8:
                t = 'side'
            if i == 6 and j in (9,):
                t = 'back'
            tag.append(t)
    for j, bulge in (
        (0, -0.055),
        (n - 1, 0.03),
    ):  # nose and tail: a column of points down the middle closes each end
        col = [ix(1, j, 0)]
        for i in (2, 3, 4, 5):
            V.append((0, S[j][0] + bulge, S[j][1 + i][1]))
            col.append(len(V) - 1)
        col.append(ix(1, j, 7))
        ring = [ix(sg, j, i) for i in range(N)]
        q = [
            (col[0], ring[1], ring[2], col[1]),
            (col[1], ring[2], ring[3], col[2]),
            (col[2], ring[3], ring[4], col[3]),
            (col[3], ring[4], ring[5], col[4]),
            (col[4], ring[5], ring[6], ring[7]),
        ]
        for k, f in enumerate(q):
            F.append(f if (sg > 0) == (j == 0) else f[::-1])
            tag.append('trim' if k == 0 else 'paint')
skin = obj('skin', V, F, M['paint'])
names = ['paint', 'trim', 'wind', 'side', 'back', 'frame']
[skin.data.materials.append(M['trim']) for _ in names[1:]]
for p, t in zip(skin.data.polygons, tag):
    p.material_index = names.index(t)
bm = bmesh.new()
bm.from_mesh(skin.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
cr = bm.edges.layers.float.new('crease_edge')
rows = {round(r[0], 3): j for j, r in enumerate(S)}


def where(v):
    j = min(range(n), key=lambda k: abs(S[k][0] - v.co.y))
    i = min(range(N), key=lambda k: (S[j][1 + k][0] - abs(v.co.x)) ** 2 + (S[j][1 + k][1] - v.co.z) ** 2)
    return j, i


for e in bm.edges:
    (j0, i0), (j1, i1) = where(e.verts[0]), where(e.verts[1])
    if i0 == i1 == 4:
        e[cr] = 0.42  # shoulder line
    if i0 == i1 == 5:
        e[cr] = 0.62 if 4 <= min(j0, j1) <= 9 else 0.30  # belt line, bonnet edge
    if i0 == i1 == 6 and min(j0, j1) >= 5:
        e[cr] = 0.35  # roof edge
    if i0 == i1 == 2:
        e[cr] = 0.45  # sill
    if j0 == j1 and j0 in (5,) and min(i0, i1) >= 5:
        e[cr] = 0.75  # foot of the windscreen
    if j0 == j1 and j0 in (11,) and min(i0, i1) >= 4:
        e[cr] = 0.80  # tail lip
    if j0 == j1 and j0 in (0,):
        e[cr] = 0.18
# window frames: each window is inset, and what is left around it becomes pillar and seal
for k, w, dp in ((2, 0.026, -0.004), (4, 0.030, -0.004)):
    fs = [f for f in bm.faces if f.material_index == k]
    r = bmesh.ops.inset_region(bm, faces=fs, thickness=w, depth=dp, use_even_offset=True)
    [setattr(f, 'material_index', 5) for f in r['faces']]
for sg in (1, -1):
    for ys in ((-0.6, 0.53), (0.52, 1.31)):
        fs = [
            f
            for f in bm.faces
            if f.material_index == 3
            and f.calc_center_median().x * sg > 0
            and ys[0] < f.calc_center_median().y < ys[1]
        ]
        if fs:
            r = bmesh.ops.inset_region(bm, faces=fs, thickness=0.020, depth=-0.004, use_even_offset=True)
            [setattr(f, 'material_index', 5) for f in r['faces']]
for e in bm.edges:  # crisp window edges
    g = [f.material_index in (2, 3, 4) for f in e.link_faces]
    if len(g) == 2 and g[0] != g[1]:
        e[cr] = 0.80
bm.to_mesh(skin.data)
bm.free()
slots = ('paint', 'trim', 'glass', 'gloss')
SL = [0, 1, 2, 2, 2, 3]
ids = [SL[p.material_index] for p in skin.data.polygons]
skin.data.materials.clear()
[skin.data.materials.append(M[k]) for k in slots]
skin.data.polygons.foreach_set('material_index', ids)  # one slot per material: the boolean cut merges doubles
sub = skin.modifiers.new('s', 'SUBSURF')
sub.levels = 3
apply(skin)
recalc(skin.data)
for p in skin.data.polygons:
    p.use_smooth = True
tree = lambda: BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())
whole = tree()

# wheel arches: cut right through the solid skin; the cutter leaves a black wheel house behind
cutters = []
for y in (FRONT, REAR):
    for sg in (1, -1):
        R, k = 0.392, 40
        vs = [
            (x * sg, y + math.cos(a) * R, 0.345 + math.sin(a) * R)
            for x in (0.53, 1.2)
            for a in [math.tau * i / k for i in range(k)]
        ]
        fs = [tuple(range(k)), tuple(range(2 * k - 1, k - 1, -1))] + [
            (i, i + k, (i + 1) % k + k, (i + 1) % k) for i in range(k)
        ]
        c = obj('cut', vs, fs, M['seam'], False)
        recalc(c.data)
        cutters.append(c)
for c in cutters:
    b = skin.modifiers.new('b', 'BOOLEAN')
    b.object = c
    b.operation = 'DIFFERENCE'
    b.solver = 'EXACT'
    b.material_mode = 'TRANSFER' if hasattr(b, 'material_mode') else b.bl_rna
    apply(skin)
    bpy.data.objects.remove(c)


# ---------- things pressed onto the skin
def press(name, pts, faces, along, m, off=0.004, start=3.0, smooth=True):
    """drops points onto the skin along a direction; those that miss are left out"""
    d = Vector(along).normalized()
    out, keep = [], {}
    for i, p in enumerate(pts):
        hit = whole.ray_cast(Vector(p) - d * start, d)
        if hit[0] is not None:
            keep[i] = len(out)
            out.append(hit[0] + hit[1] * off if hit[1].dot(d) < 0 else hit[0] - hit[1] * off)
    return obj(name, out, [tuple(keep[i] for i in f) for f in faces if all(i in keep for i in f)], m, smooth)


def patch(fn, nu, nv):
    return [fn(u / nu, v / nv) for v in range(nv + 1) for u in range(nu + 1)], [
        (v * (nu + 1) + u, v * (nu + 1) + u + 1, (v + 1) * (nu + 1) + u + 1, (v + 1) * (nu + 1) + u)
        for v in range(nv)
        for u in range(nu)
    ]


def both(fn):
    fn(1)
    fn(-1)


def rect(x0, x1, z0, z1, y=0, round_=0.3, nu=20, nv=8):  # a soft-cornered patch seen from the front or back
    def f(u, v):
        X, Z = 2 * u - 1, 2 * v - 1
        k = 1 - round_ * (abs(X) ** 6) * (Z * Z)
        return (
            (x0 + x1) / 2 + X * (x1 - x0) / 2 * k,
            y,
            (z0 + z1) / 2 + Z * (z1 - z0) / 2 * (1 - round_ * abs(X) ** 8),
        )

    return patch(f, nu, nv)


B, K = (0, 1, 0), (0, -1, 0)


def lamps(s):
    head = lambda grow: patch(
        lambda u, v: (
            s * (0.375 + (0.405 + grow) * u),
            0,
            0.598 + 0.052 * u + (v - 0.5) * ((0.082 + grow) * (1 - 0.45 * u**3)),
        ),
        26,
        6,
    )
    press('gloss', *head(0.012), B, M['gloss'], 0.003)
    press(
        'head',
        *patch(lambda u, v: (s * (0.395 + 0.36 * u), 0, 0.622 + 0.045 * u + (v - 0.5) * 0.017), 24, 2),
        B,
        M['head'],
        0.007,
    )  # daytime strip
    for q in range(3):  # three round lenses under it
        cx, cz, r = 0.455 + q * 0.105, 0.586 + q * 0.012, 0.0205
        press(
            'head',
            [(s * cx, 0, cz)]
            + [
                (s * (cx + r * math.cos(a)), 0, cz + r * math.sin(a))
                for a in [math.tau * i / 14 for i in range(14)]
            ],
            [(0, 1 + i, 1 + (i + 1) % 14) for i in range(14)],
            B,
            M['head'],
            0.008,
        )
    press(
        'turn',
        *patch(lambda u, v: (s * (0.70 + 0.10 * u), 0, 0.555 + (v - 0.5) * 0.018), 8, 2),
        B,
        M['turn'],
        0.005,
    )
    press(
        'tail',
        *patch(lambda u, v: (s * (0.20 + 0.60 * u), 0, 0.802 + (v - 0.5) * (0.030 + 0.045 * u**2)), 30, 5),
        K,
        M['tail'],
        0.005,
    )
    press(
        'turn',
        *patch(lambda u, v: (s * (0.52 + 0.20 * u), 0, 0.742 + (v - 0.5) * 0.016), 10, 2),
        K,
        M['turn'],
        0.005,
    )
    press('gloss', *rect(s * 0.52, s * 0.72, 0.33, 0.47), B, M['gloss'], 0.004)  # brake ducts


both(lamps)
press('gloss', *rect(-0.46, 0.46, 0.285, 0.465, nu=30, nv=10), B, M['gloss'], 0.004)
[
    press(
        'trim',
        *patch(lambda u, v, z=z: (-0.43 + 0.86 * u, 0, z + (v - 0.5) * 0.010), 30, 1),
        B,
        M['trim'],
        0.010,
    )
    for z in (0.325, 0.360, 0.395, 0.430)
]
press(
    'chrome',
    *patch(
        lambda u, v: (-0.055 + 0.11 * u, 0, 0.632 + (v - 0.5) * 0.030 * (1 - abs(2 * u - 1) ** 2.5)), 14, 4
    ),
    B,
    M['chrome'],
    0.006,
)
press('plate', *rect(-0.26, 0.26, 0.505, 0.605, round_=0.03, nu=8, nv=4), B, M['plate'], 0.010)
press('plate', *rect(-0.26, 0.26, 0.600, 0.705, round_=0.03, nu=8, nv=4), K, M['plate'], 0.010)
press('gloss', *rect(-0.60, 0.60, 0.345, 0.475, nu=30, nv=8), K, M['gloss'], 0.004)
press(
    'tail', *patch(lambda u, v: (-0.20 + 0.40 * u, 0, 0.802 + (v - 0.5) * 0.012), 20, 1), K, M['tail'], 0.005
)


def line(pts, along, w=0.0055, m='seam', off=0.0016):  # a thin dark line along a path: door and bonnet gaps
    P = [Vector(p) for p in pts]
    d = Vector(along).normalized()
    dense = []
    for a, b in zip(P, P[1:]):
        k = max(1, int((b - a).length / 0.03))
        dense += [a + (b - a) * i / k for i in range(k)]
    dense.append(P[-1])
    vs = []
    for i, p in enumerate(dense):
        t = (dense[min(i + 1, len(dense) - 1)] - dense[max(i - 1, 0)]).normalized()
        s = t.cross(d).normalized() * w / 2
        vs += [p + s, p - s]
    press(
        'seam',
        vs,
        [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(dense) - 1)],
        along,
        M[m],
        off,
    )


def sides(s):
    X = (-s, 0, 0)
    line(
        [
            (0, -0.50, 0.86),
            (0, -0.60, 0.70),
            (0, -0.60, 0.40),
            (0, -0.52, 0.315),
            (0, 0.50, 0.315),
            (0, 0.60, 0.45),
            (0, 0.60, 0.74),
            (0, 0.55, 0.895),
        ],
        X,
    )
    line([(0, 1.02, 0.72), (0, 1.13, 0.72), (0, 1.13, 0.80), (0, 1.02, 0.80), (0, 1.02, 0.72)], X, 0.004)
    line([(s * 0.735, -2.0, 0), (s * 0.755, -1.5, 0), (s * 0.758, -0.64, 0)], (0, 0, -1))
    line([(s * 0.63, 1.66, 0), (s * 0.70, 1.90, 0)], (0, 0, -1))
    press(
        'trim',
        *patch(
            lambda u, v: (0, 0.34 + 0.155 * u, 0.782 + (v - 0.5) * 0.024 * (1 - abs(2 * u - 1) ** 4 * 0.6)),
            10,
            3,
        ),
        X,
        M['paint'],
        0.018,
    )  # door handle
    side = [v for v in patch(lambda u, v: (0, -0.86 + 1.72 * u, 0.225 + 0.055 * v), 30, 3)]
    press('trim', *side, X, M['gloss'], 0.012)  # side skirt


both(sides)
line([(-0.758, -0.64, 0), (0, -0.665, 0), (0.758, -0.64, 0)], (0, 0, -1))
line([(-0.63, 1.66, 0), (0.63, 1.66, 0)], (0, 0, -1))
line([(-0.60, 0, 0.60), (-0.60, 0, 0.75)], K)
line([(0.60, 0, 0.60), (0.60, 0, 0.75)], K)
line([(-0.60, 0, 0.585), (0.60, 0, 0.585)], K)
line([(-0.55, -0.60, 0), (0.12, -0.575, 0)], (0, 0, -1), 0.016, 'trim', 0.012)
line([(0.02, -0.60, 0), (0.62, -0.565, 0)], (0, 0, -1), 0.016, 'trim', 0.012)  # wipers


def ball(c, r, m, seg=20, rings=12, name='trim'):
    return obj(
        name,
        [
            (
                c[0] + r[0] * math.sin(p) * math.cos(t),
                c[1] + r[1] * math.sin(p) * math.sin(t),
                c[2] + r[2] * math.cos(p),
            )
            for p in [math.pi * i / rings for i in range(rings + 1)]
            for t in [math.tau * j / seg for j in range(seg)]
        ],
        [
            (i * seg + j, (i + 1) * seg + j, (i + 1) * seg + (j + 1) % seg, i * seg + (j + 1) % seg)
            for i in range(rings)
            for j in range(seg)
        ],
        m,
    )


def tube(p, q, r, m, k=12, name='trim', r2=None):
    p, q = Vector(p), Vector(q)
    d = (q - p).normalized()
    a = d.orthogonal().normalized()
    b = d.cross(a)
    vs = [
        w + (a * math.cos(t) + b * math.sin(t)) * rr
        for w, rr in ((p, r), (q, r2 or r))
        for t in [math.tau * i / k for i in range(k)]
    ]
    return obj(
        name,
        vs,
        [(i, (i + 1) % k, (i + 1) % k + k, i + k) for i in range(k)]
        + [tuple(range(k))[::-1], tuple(range(k, 2 * k))],
        m,
    )


def box(c, s, m, name='cabin', tilt=0.0, bevel=0.0):
    x, y, z = (v / 2 for v in s)
    vs = [Vector((a * x, b * y, e * z)) for a in (-1, 1) for b in (-1, 1) for e in (-1, 1)]
    ct, st = math.cos(tilt), math.sin(tilt)
    vs = [(c[0] + v.x, c[1] + v.y * ct - v.z * st, c[2] + v.y * st + v.z * ct) for v in vs]
    o = obj(
        name,
        vs,
        [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)],
        m,
        False,
    )
    if bevel:
        b = o.modifiers.new('b', 'BEVEL')
        b.width = bevel
        b.segments = 3
        apply(o)
        [setattr(p, 'use_smooth', True) for p in o.data.polygons]
    return o


def mirror(s):
    ball((s * 0.955, -0.412, 0.935), (0.105, 0.056, 0.072), M['paint'], name='paint')
    box((s * 0.955, -0.352, 0.935), (0.165, 0.012, 0.105), M['chrome'], 'chrome', 0, 0.005)
    tube((s * 0.80, -0.42, 0.875), (s * 0.92, -0.405, 0.905), 0.020, M['trim'])
    tube((s * 0.44, 2.02, 0.330), (s * 0.44, 2.135, 0.330), 0.046, M['chrome'], 20, 'chrome')
    tube((s * 0.44, 2.05, 0.330), (s * 0.44, 2.137, 0.330), 0.038, M['seam'], 20, 'seam')


both(mirror)

# ---------- inside: floor, dash, wheel, seats, and a dark lining so you never see through the paint from within
box((0, 0.35, 0.40), (1.36, 2.1, 0.06), M['cabin'])
box((0, -0.36, 0.80), (1.42, 0.34, 0.20), M['cabin'], bevel=0.05)
box((0, 0.28, 0.56), (0.22, 1.0, 0.24), M['cabin'], bevel=0.03)
box((0, 1.38, 0.72), (1.30, 0.5, 0.36), M['cabin'], bevel=0.05)
# the dials: a screen under a hood, looking up at the driver; the site draws on it (GAUGE in src/drive/carview.js)
DIAL, UP = Vector((0.36, -0.20, 0.935)), Vector((0, -math.sin(0.3), math.cos(0.3)))
obj(
    'gauge',
    [DIAL + Vector((-u * 0.16, 0, 0)) + UP * (v * 0.054) for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))],
    [(1, 0, 3, 2)],
    M['gauge'],
)
box(DIAL + Vector((0, -0.045, 0.066)), (0.37, 0.15, 0.014), M['cabin'], bevel=0.006)
for sx in (-1, 1):
    box(DIAL + Vector((sx * 0.178, -0.03, 0.004)), (0.014, 0.11, 0.125), M['cabin'], bevel=0.005)
box((0, -0.19, 0.90), (0.26, 0.03, 0.15), M['gloss'], 'gloss', -0.25, 0.006)  # the big screen in the middle
for x in (0.64, -0.64, -0.36):
    box((x, -0.185, 0.875), (0.12, 0.02, 0.045), M['trim'], 'vent', -0.2, 0.008)
    [box((x, -0.172, 0.862 + 0.013 * i), (0.105, 0.012, 0.003), M['chrome'], 'vent') for i in range(3)]


# the steering wheel lies about the origin with its hub along +Z: the site tilts it (src/drive/vehicles.js) and turns it
def grip(a, r=0.182, t=0.0155):
    """the rim, a little flat at the bottom; thicker where the hands lie"""
    r = min(r, 0.166 / max(1e-6, -math.sin(a))) if math.sin(a) < 0 else r
    return r, t * (1 + 0.16 * math.exp(-(((abs(math.cos(a)) - 0.97) / 0.06) ** 2)))


k, n = 56, 10
ring = []
for i in range(k):
    r, t = grip(math.tau * i / k)
    for j in range(n):
        b = math.tau * j / n
        ring.append(
            (
                (r + t * math.cos(b)) * math.cos(math.tau * i / k),
                (r + t * math.cos(b)) * math.sin(math.tau * i / k),
                t * math.sin(b),
            )
        )
STEER = [
    obj(
        'grip',
        ring,
        [
            (i * n + j, ((i + 1) % k) * n + j, ((i + 1) % k) * n + (j + 1) % n, i * n + (j + 1) % n)
            for i in range(k)
            for j in range(n)
        ],
        M['cabin'],
    ),
    box((0, -0.002, -0.022), (0.125, 0.092, 0.036), M['cabin'], bevel=0.016),
    box((0, -0.106, -0.014), (0.036, 0.13, 0.010), M['chrome'], bevel=0.004),
    tube((0, 0, -0.05), (0, 0, -0.17), 0.030, M['trim']),
]
for s in (-1, 1):
    STEER += [
        box((s * 0.112, 0.004, -0.014), (0.135, 0.034, 0.012), M['trim'], bevel=0.005),
        box((s * 0.088, 0.004, -0.007), (0.046, 0.022, 0.006), M['gloss'], bevel=0.002),
    ]
for sx in (0.36, -0.36):
    box((sx, 0.32, 0.545), (0.50, 0.52, 0.15), M['seat'], 'seat', -0.12, 0.05)
    box((sx, 0.64, 0.82), (0.48, 0.13, 0.62), M['seat'], 'seat', -0.26, 0.05)
    box((sx, 0.745, 1.15), (0.25, 0.10, 0.15), M['seat'], 'seat', -0.26, 0.04)
box((0, 1.12, 0.60), (1.18, 0.46, 0.14), M['seat'], 'seat', -0.1, 0.04)
box((0, 1.36, 0.82), (1.16, 0.13, 0.44), M['seat'], 'seat', -0.35, 0.04)
liner = obj('cabin', V, [f[::-1] for f, t in zip(F, tag) if t in ('paint', 'trim')], M['cabin'])
bm = bmesh.new()
bm.from_mesh(liner.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
[setattr(v, 'co', Vector((v.co.x * 0.955, v.co.y * 0.97, 0.62 + (v.co.z - 0.62) * 0.955))) for v in bm.verts]
keep = [
    f
    for f in bm.faces
    if f.calc_center_median().z < 0.80 or -0.6 > f.calc_center_median().y or f.calc_center_median().z > 0.8
]
bm.to_mesh(liner.data)
bm.free()
sub = liner.modifiers.new('s', 'SUBSURF')
sub.levels = 1
apply(liner)


# ---------- wheel: at the origin, axle along X, outer face towards +X
def lathe(name, prof, m, k=48, tread=False):  # prof: (x, r) from the inside round to the outside
    vs = [
        (x, r * math.cos(a), r * math.sin(a))
        for a in [math.tau * i / k for i in range(k + 1)]
        for x, r in prof
    ]
    p = len(prof)
    L = [0]
    [L.append(L[-1] + math.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(prof, prof[1:])]
    o = obj(
        name,
        vs,
        [
            (i * p + j, i * p + j + 1, (i + 1) * p + j + 1, (i + 1) * p + j)
            for i in range(k)
            for j in range(p - 1)
        ],
        m,
        uv=[(i / k, L[j] / L[-1]) for i in range(k + 1) for j in range(p)],
    )
    recalc_out(o)
    return o


def recalc_out(o):
    me = o.data
    flip = sum(p.normal.dot(Vector((0, p.center.y, p.center.z))) * p.area for p in me.polygons) < 0
    if flip:
        me.flip_normals()


hw = 0.1125
tyre = lathe(
    'tyre',
    [
        (-0.090, 0.232),
        (-0.108, 0.243),
        (-0.1165, 0.270),
        (-0.114, 0.300),
        (-0.104, 0.322),
        (-0.088, 0.3315),
        (-0.045, 0.335),
        (0, 0.3355),
        (0.045, 0.335),
        (0.088, 0.3315),
        (0.104, 0.322),
        (0.114, 0.300),
        (0.1165, 0.270),
        (0.108, 0.243),
        (0.090, 0.232),
    ],
    M['tyre'],
)
lip = lathe(
    'rim',
    [
        (-0.095, 0.236),
        (-0.085, 0.222),
        (0.060, 0.214),
        (0.085, 0.224),
        (0.103, 0.236),
        (0.1065, 0.232),
        (0.092, 0.218),
        (0.060, 0.207),
        (-0.085, 0.212),
        (-0.095, 0.236),
    ],
    M['rim'],
)


def spoke(a, w0, w1):
    vs = []
    ca, sa = math.cos(a), math.sin(a)
    for r, x, w, t in (
        (0.028, 0.070, w0, 0.030),
        (0.10, 0.078, w0 * 0.72, 0.026),
        (0.165, 0.090, w1 * 0.8, 0.022),
        (0.216, 0.094, w1, 0.022),
    ):
        for dx, dw in ((0, -1), (0.006, -0.55), (0.006, 0.55), (0, 1), (-t, 0.8), (-t, -0.8)):
            y, z = dw * w, r
            vs.append((x + dx, y * ca - z * sa, y * sa + z * ca))
    return obj(
        'rim',
        vs,
        [
            (i * 6 + j, i * 6 + (j + 1) % 6, (i + 1) * 6 + (j + 1) % 6, (i + 1) * 6 + j)
            for i in range(3)
            for j in range(6)
        ]
        + [tuple(range(18, 24))],
        M['rim'],
        False,
    )


for i in range(5):
    for d in (-0.17, 0.17):
        o = spoke(math.tau * i / 5 + d, 0.017, 0.015)
        recalc(o.data)
        b = o.modifiers.new('b', 'BEVEL')
        b.width = 0.0022
        b.segments = 2
        apply(o)
lathe('rim', [(0.05, 0.052), (0.080, 0.050), (0.088, 0.040), (0.0885, 0.001)], M['rim'], 28)
lathe('chrome', [(0.0885, 0.026), (0.092, 0.024), (0.093, 0.0005)], M['chrome'], 24)
for i in range(5):
    a = math.tau * (i + 0.5) / 5
    tube(
        (0.084, 0.036 * math.cos(a), 0.036 * math.sin(a)),
        (0.091, 0.036 * math.cos(a), 0.036 * math.sin(a)),
        0.0055,
        M['chrome'],
        6,
        'chrome',
    )
lathe('disc', [(0.018, 0.06), (0.018, 0.168), (0.040, 0.168), (0.040, 0.06)], M['disc'], 48)
wheel = [
    o
    for o in COL.objects
    if o.name.split('.')[0] in ('tyre', 'rim', 'disc')
    or (
        o.name.startswith('chrome')
        and max(abs(v.co.y) for v in o.data.vertices) < 0.06
        and max(abs(v.co.z) for v in o.data.vertices) < 0.06
    )
]
cal = obj(
    'caliper',
    [
        (x, r * math.cos(a), r * math.sin(a))
        for x in (0.002, 0.060)
        for r in (0.105, 0.188)
        for a in [0.35 + 0.95 * i / 10 - 0.5 for i in range(11)]
    ],
    [],
    M['caliper'],
)
bm = bmesh.new()
bm.from_mesh(cal.data)
bmesh.ops.convex_hull(bm, input=bm.verts)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(cal.data)
bm.free()
b = cal.modifiers.new('b', 'BEVEL')
b.width = 0.006
b.segments = 2
b.limit_method = 'ANGLE'
apply(cal)


# ---------- one object per material and part
def join(objs, name, parent):
    by = {}
    for o in objs:
        for i, m in enumerate(o.data.materials):
            if m is None:
                continue
            by.setdefault(m.name, []).append((o, i))
    for mn, parts in by.items():
        bm = bmesh.new()
        bm.loops.layers.uv.new('UVMap')
        for o, mi in parts:
            t = bmesh.new()
            t.from_mesh(o.data)
            bmesh.ops.delete(t, geom=[f for f in t.faces if f.material_index != mi], context='FACES')
            me = bpy.data.meshes.new('t')
            t.to_mesh(me)
            t.free()
            bm.from_mesh(me)
            bpy.data.meshes.remove(me)
        for f in bm.faces:
            f.material_index = 0
        if not bm.faces:
            bm.free()
            continue
        bmesh.ops.triangulate(bm, faces=bm.faces)
        me = bpy.data.meshes.new(f'{name}_{mn}')
        bm.to_mesh(me)
        bm.free()
        me.materials.append(M[mn])
        o = bpy.data.objects.new(f'{name}_{mn}', me)
        COL.objects.link(o)
        o.parent = parent
        if mn != 'tyre' and me.uv_layers:
            me.uv_layers.remove(me.uv_layers[0])
        print(f'[car] {name}_{mn}: {len(me.polygons)} triangles', flush=True)


wheelset, rest = set(wheel), [o for o in COL.objects if o not in {*wheel, *STEER, cal}]
E = {}
for k in ('body', 'wheel', 'caliper', 'steer'):
    E[k] = bpy.data.objects.new(k, None)
    COL.objects.link(E[k])
join(rest, 'body', E['body'])
join(wheel, 'wheel', E['wheel'])
join([cal], 'caliper', E['caliper'])
join(STEER, 'steer', E['steer'])
old = rest + wheel + STEER + [cal]
[bpy.data.objects.remove(o) for o in old]
bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT, 'car_raw.glb'),
    export_format='GLB',
    export_yup=True,
    export_apply=False,
    export_materials='EXPORT',
    export_texcoords=True,
    export_normals=True,
)
print('[car]', os.path.getsize(os.path.join(OUT, 'car_raw.glb')) // 1024, 'KB', flush=True)

if '--keep' in sys.argv:
    import shutil

    shutil.copy(os.path.join(OUT, 'car_raw.glb'), '/tmp/car_raw.glb')
if '--preview' in sys.argv:
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.samples = 24
    s.cycles.use_denoising = True
    s.render.resolution_x, s.render.resolution_y = 900, 560
    s.view_settings.view_transform = 'AgX'
    for i, (y, sg) in enumerate(((FRONT, 1), (FRONT, -1), (REAR, 1), (REAR, -1))):
        for src in ('wheel', 'caliper'):
            for c in E[src].children:
                o = bpy.data.objects.new('p', c.data)
                COL.objects.link(o)
                o.location = (TRACK * sg, y, WR)
                o.rotation_euler = (0, 0, 0 if sg > 0 else math.pi)
    [setattr(c, 'hide_render', True) for k in ('wheel', 'caliper') for c in E[k].children]
    bpy.ops.mesh.primitive_plane_add(size=60)
    bpy.context.object.data.materials.append(mat('floor', (0.18, 0.18, 0.19), 0, 0.6))
    w = bpy.data.worlds.new('w')
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.65, 0.8, 1)
    w.node_tree.nodes['Background'].inputs[1].default_value = 0.7
    for loc, e, sz in (((5, -5, 6), 900, 3), ((-6, -2, 3), 250, 4), ((2, 7, 4), 450, 3)):
        l = bpy.data.lights.new('l', 'AREA')
        l.energy = e
        l.size = sz
        o = bpy.data.objects.new('l', l)
        COL.objects.link(o)
        o.location = loc
        o.rotation_euler = (Vector((0, 0, 0.5)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    cam = bpy.data.cameras.new('c')
    cam.lens = 50
    co = bpy.data.objects.new('c', cam)
    COL.objects.link(co)
    s.camera = co
    for name, loc, at in (
        ('front', (3.6, -5.4, 1.5), (0, -0.1, 0.62)),
        ('rear', (-3.4, 5.6, 1.7), (0, 0.1, 0.65)),
        ('side', (7.4, 0, 1.1), (0, 0, 0.66)),
    ):
        co.location = loc
        co.rotation_euler = (Vector(at) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        s.render.filepath = f'/tmp/car_{name}.png'
        bpy.ops.render.render(write_still=True)
