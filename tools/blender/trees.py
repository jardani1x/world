"""Tree sprites: trees grown in Blender, rendered from four heights into one atlas for the live map.

Branches grow towards free space, as real ones do (space colonisation: Runions, Lane and Prusinkiewicz 2007), and leaves sit in
bunches at the ends of the twigs, so that the sky shows through a crown where it would in nature.

Atlas: columns = camera elevation 8, 32, 58, 85 degrees; rows = broadleaf, rain tree, conifer, palm, then a second tree of each kind.
  trees_a.webp  colour + transparency      trees_n.webp  normal in the view frame (x right, y up) · how much light comes through
"""

from common import *
from mathutils import Vector
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

ELEV = [8, 32, 58, 85]
CELL = 512
SPAN = 1.16  # the sprite covers SPAN x the tree's height
LEAVES = []  # where the leaves of the tree in hand are


def leaf_mesh(pts, dirs, size, name, mats, r, aspect=0.5, droop=0.0, tone=None):
    """one folded quad for each leaf, facing roughly outward with a random twist; tone: which material"""
    g = np.random.default_rng(r.randrange(1 << 30))
    P, n = np.asarray(pts, float), np.asarray(dirs, float)
    m = len(P)
    unit = lambda a: a / np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-9)
    n = unit(n + g.normal(0, 0.55, (m, 3)) + [0, 0, 0.25])
    t = unit(np.cross(n, g.normal(0, 1, (m, 3))))
    b = np.cross(n, t)
    s = size * g.uniform(0.6, 1.35, (m, 1))
    tip = P + t * s * 0.5 - np.array([0, 0, droop]) * s
    v = np.stack([P - t * s * 0.5, P + b * s * aspect * 0.5, tip, P - b * s * aspect * 0.5], 1).reshape(-1, 3)
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], np.arange(4 * m).reshape(-1, 4).tolist())
    for q in mats:
        me.materials.append(q)
    k = (
        g.integers(0, len(mats), m)
        if tone is None
        else np.clip(np.asarray(tone) + g.normal(0, 0.7, m), 0, len(mats) - 1)
    )
    me.polygons.foreach_set('material_index', np.asarray(k).astype(np.int32))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    LEAVES.append(P)
    return ob


def limb(a, b, ra, rb, m, wob=0.0, r=None, seg=5):
    p = []
    for i in range(seg + 1):
        t = i / seg
        q = Vector(a).lerp(Vector(b), t)
        if r and 0 < i < seg:
            q += Vector((r.gauss(0, wob), r.gauss(0, wob), r.gauss(0, wob * 0.4)))
        p.append((*q, ra + (rb - ra) * t))
    wood([p], m)


def wood(lines, m, fine=2):
    """branches: lists of (x, y, z, thickness)"""
    cu = bpy.data.curves.new('limb', 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = 1.0
    cu.bevel_resolution = fine
    for p in lines:
        sp = cu.splines.new('POLY')
        sp.points.add(len(p) - 1)
        for q, (x, y, z, w) in zip(sp.points, p):
            q.co = (x, y, z, 1)
            q.radius = w
    cu.materials.append(m)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new('limb', cu))


def bark_of(c):
    """bark: dark furrows along the stem"""

    def build(nt):
        at = nt.n('ShaderNodeNewGeometry').outputs['Position']
        q = nt.n('ShaderNodeVectorMath', {0: at, 1: (260, 260, 42)}, operation='MULTIPLY').outputs[0]
        f = nt.n('ShaderNodeTexNoise', {'Vector': q, 'Scale': 1.0, 'Detail': 4.0, 'Roughness': 0.65}).outputs[
            0
        ]
        return nt.mix(f, tuple(k * 0.25 for k in c), tuple(k * 1.25 for k in c))

    return material('bark', c, 0, build)


def leaf_mats(cols):
    return [material(f'leaf{i}', c, 0) for i, c in enumerate(cols)]


def grow(
    inside,
    trunk,
    thick,
    r,
    points=900,
    step=0.022,
    reach=0.16,
    kill=0.035,
    lean=(0, 0, 0.18),
    wob=0.25,
    forks=(),
):
    """inside(g, n) → n random places in the crown. → (branches for wood(), the places of the twigs, their directions)"""
    g = np.random.default_rng(r.randrange(1 << 30))
    want = inside(g, points)
    z = np.arange(0, trunk + 1e-6, step)
    bend = np.cumsum(g.normal(0, step * 0.045, (len(z), 2)), 0)
    node = [np.array([*bend[i], z[i]]) for i in range(len(z))]
    up = [-1, *range(len(z) - 1)]
    first = len(node) - 1
    for a, out, rise in forks:  # boughs that leave the stem low down and bend outwards
        at = first
        for t in np.arange(step, 1, step / math.hypot(out, rise)):
            node.append(
                node[first] + [math.cos(a) * out * t**1.25, math.sin(a) * out * t**1.25, rise * t**0.85]
            )
            up.append(at)
            at = len(node) - 1
    base = len(node)
    for _ in range(140):
        d, i = cKDTree(np.array(node[first:])).query(
            want, distance_upper_bound=reach if len(node) > first + 12 else 1
        )
        ok = np.isfinite(d)
        if not ok.any():
            break
        pull = {}
        for w, n in zip(want[ok], i[ok] + first):
            v = w - node[n]
            pull.setdefault(n, []).append(v / (np.linalg.norm(v) + 1e-9))
        new = 0
        for n, vs in pull.items():
            v = np.mean(vs, 0) + g.normal(0, wob, 3) * 0.5 + lean
            q = node[n] + v / (np.linalg.norm(v) + 1e-9) * step
            node.append(q)
            up.append(n)
            new += 1
        d, _ = cKDTree(np.array(node[-new:])).query(want)
        want = want[d > kill]
        if not len(want):
            break
    n = len(node)
    kids = [[] for _ in range(n)]
    for i, u in enumerate(up):
        if u >= 0:
            kids[u].append(i)
    load = np.zeros(n)  # a branch is as thick as all it carries (da Vinci's rule)
    for i in range(n - 1, -1, -1):
        load[i] = sum(load[k] for k in kids[i]) if kids[i] else float(i >= base)
    w = thick * (load / load[0]) ** 0.46
    w[: first + 1] *= np.linspace(1.22, 1, first + 1) ** 2
    lines, todo = [], [(0, None)]
    while todo:
        i, frm = todo.pop()
        p = [(*node[frm], min(w[frm], w[i] * 1.3))] if frm is not None else []
        while True:
            p.append((*node[i], w[i]))
            if not kids[i] or not load[i]:
                break
            big = max(kids[i], key=lambda k: load[k])
            todo += [(k, i) for k in kids[i] if k != big and load[k]]
            i = big
        if len(p) > 1:
            lines.append(p)
    twig = [i for i in range(base + 2, n) if load[i] <= 4]
    at = np.array([node[i] for i in twig])
    way = np.array([node[i] - node[up[i]] for i in twig])
    return lines, at, way / np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-9)


def bunches(at, way, each, wide, r, middle, tones):
    """leaves round every twig; a bunch has one tone, and the outer ones are lighter"""
    g = np.random.default_rng(r.randrange(1 << 30))
    n = len(at)
    i = np.repeat(np.arange(n), np.maximum(2, g.poisson(each * np.clip(g.normal(1, 0.45, n), 0.15, 2.2))))
    p = at[i] + g.normal(0, 1, (len(i), 3)) * wide * np.clip(g.normal(1, 0.25, n), 0.5, 1.6)[i, None] * [
        1,
        1,
        0.72,
    ]
    out = p - middle
    out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)
    far = np.linalg.norm(at - middle, axis=1)
    light = (far - far.mean()) / (far.std() + 1e-9) * 0.5 + g.normal(0, 0.8, n) + (tones - 1) / 2
    return p, out * 0.8 + way[i] * 0.3, light[i]


def lumps(list_):
    """places in a union of ellipsoids (x, y, z, rx, ry, rz)"""

    def inside(g, n):
        b = np.array(list_)
        vol = b[:, 3] * b[:, 4] * b[:, 5]
        i = g.choice(len(b), n, p=vol / vol.sum())
        d = g.normal(0, 1, (n, 3))
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        return b[i, :3] + d * b[i, 3:] * (0.25 + 0.75 * g.random((n, 1)) ** 0.4)

    return inside


GREEN = [
    (0.030, 0.062, 0.014),
    (0.042, 0.082, 0.018),
    (0.058, 0.104, 0.024),
    (0.078, 0.128, 0.032),
    (0.104, 0.152, 0.042),
]


def around(r, n, ring, low, high, size):
    """lumps for a crown that is not quite round"""
    out = []
    for i in range(n):
        a = i * 2.399 + r.uniform(-0.4, 0.4)
        z = low + (high - low) * (i + 0.5) / n
        k = math.sin(math.pi * min(1, (z - low) / (high - low) * 0.9 + 0.12)) ** 0.7
        q = ring * k * r.uniform(0.55, 1.1)
        s = size * r.uniform(0.75, 1.25)
        out.append((q * math.cos(a), q * math.sin(a), z, s, s, s * 0.85))
    return out


def broadleaf(r, second=False):
    """a lime tree; or, lighter and more open, a honey locust as they stand along many streets"""
    if second:
        bark = bark_of((0.115, 0.095, 0.078))
        L = leaf_mats([(c[0] * 1.35, c[1] * 1.22, c[2] * 1.1) for c in GREEN])
        lines, at, way = grow(
            lumps(around(r, 15, 0.27, 0.42, 0.93, 0.105)),
            0.27,
            0.021,
            r,
            800,
            0.021,
            0.17,
            0.036,
            (0, 0, 0.30),
        )
        wood(lines, bark)
        p, d, t = bunches(at, way, 32, 0.0205, r, np.array([0, 0, 0.55]), 5)
        leaf_mesh(p, d, 0.0155, 'leaves', L, r, 0.42, 0.15, t)
        return 1.0
    bark = bark_of((0.095, 0.078, 0.062))
    L = leaf_mats(GREEN)
    lines, at, way = grow(
        lumps([(0, 0, 0.60, 0.17, 0.17, 0.22), *around(r, 20, 0.265, 0.32, 0.95, 0.125)]),
        0.22,
        0.026,
        r,
        1100,
        0.020,
        0.15,
        0.032,
    )
    wood(lines, bark)
    p, d, t = bunches(at, way, 24, 0.0185, r, np.array([0, 0, 0.58]), 5)
    leaf_mesh(p, d, 0.0158, 'leaves', L, r, 0.62, 0.1, t)
    return 1.0


def raintree(r, second=False):
    bark = bark_of((0.085, 0.068, 0.055))
    L = leaf_mats([(c[0] * 1.2, c[1] * 1.1, c[2] * 1.15) for c in GREEN])
    b = []
    for i in range(20):
        a = i * 2.399 + r.uniform(-0.3, 0.3)
        q = (0.60 if second else 0.57) * math.sqrt((i + 0.5) / 20) * r.uniform(0.85, 1.08)
        s = r.uniform(0.10, 0.17)
        b.append(
            (q * math.cos(a), q * math.sin(a), 0.86 - 0.36 * q * q + r.uniform(-0.05, 0.02), s, s, s * 0.42)
        )
    fork = [
        (i * 6.283 / 7 + r.uniform(-0.3, 0.3), r.uniform(0.20, 0.36), r.uniform(0.34, 0.46)) for i in range(7)
    ]
    lines, at, way = grow(lumps(b), 0.24, 0.030, r, 2600, 0.022, 0.16, 0.026, (0, 0, 0.06), 0.3, fork)
    wood(lines, bark)
    p, d, t = bunches(at, way, 21, 0.018, r, np.array([0, 0, 0.35]), 5)
    leaf_mesh(p, d * [0.6, 0.6, 1.2], 0.0145, 'leaves', L, r, 0.5, 0.05, t)
    return 1.0


NEEDLE = [(0.016, 0.034, 0.016), (0.023, 0.046, 0.021), (0.032, 0.060, 0.027), (0.044, 0.076, 0.034)]


def conifer(r, second=False):
    """a spruce with hanging boughs; or a pine with a bare stem"""
    if second:
        bark = bark_of((0.115, 0.074, 0.050))
        L = leaf_mats([(c[0] * 1.35, c[1] * 1.3, c[2] * 1.25) for c in NEEDLE])
        b = [
            (q * math.cos(a), q * math.sin(a), z, s, s, s * 0.5)
            for a, q, z, s in (
                (
                    i * 2.399,
                    r.uniform(0.03, 0.21) * (1.15 - 0.55 * i / 13),
                    0.56 + 0.40 * i / 13,
                    r.uniform(0.06, 0.105),
                )
                for i in range(14)
            )
        ]
        lines, at, way = grow(lumps(b), 0.50, 0.0135, r, 800, 0.020, 0.22, 0.032, (0, 0, 0.1), 0.35)
        wood(lines, bark)
        p, d, t = bunches(at, way, 44, 0.0165, r, np.array([0, 0, 0.66]), 4)
        leaf_mesh(p, d, 0.017, 'needles', L, r, 0.16, 0.0, t)
        return 1.0
    bark = bark_of((0.080, 0.062, 0.048))
    L = leaf_mats(NEEDLE)
    g = np.random.default_rng(r.randrange(1 << 30))
    lines = [[(0, 0, z, 0.0165 * (1 - z) ** 0.8 + 0.0012) for z in np.linspace(0, 0.985, 24)]]
    pts, dirs, tone = [], [], []
    z = 0.075
    while z < 0.965:
        k = (z - 0.075) / 0.89
        full = 0.205 * (1 - k) ** 0.82 * (0.55 + 0.45 * min(1, k * 9)) + 0.008
        n = int(r.uniform(5, 8))
        start = r.uniform(0, 6.283)
        for b in range(n):
            a = start + 6.283 * b / n + r.gauss(0, 0.22)
            ln = full * min(1.25, max(0.45, r.gauss(0.95, 0.20)))
            zb = z + r.gauss(0, 0.007)
            rise, sag = 0.25 + 0.55 * k, 0.62 * (1 - 0.6 * k)
            s = np.linspace(0, 1, 9)
            bough = np.stack(
                [s * ln * math.cos(a), s * ln * math.sin(a), zb + ln * (rise * s - sag * s**2 + 0.12 * s**4)],
                1,
            )
            lines.append([(*q, 0.0032 * (1 - 0.8 * t) * (0.4 + full * 3)) for q, t in zip(bough, s)])
            m = int(30 + 2300 * ln)
            t = g.random(m) ** 0.75
            q = np.stack([np.interp(t, s, bough[:, c]) for c in range(3)], 1)
            w = ln * 0.30 * (1.05 - t) ** 0.7 + 0.004
            off = g.normal(0, 0.55, m) * w
            hang = np.abs(g.normal(0, 1, m)) * 0.020 * (1 - 0.55 * k)
            q += np.stack(
                [-np.sin(a) * off, np.cos(a) * off, -hang - np.abs(off) * 0.22 + g.normal(0, 0.003, m)], 1
            )
            pts.append(q)
            dirs.append(np.tile([math.cos(a) * 0.7, math.sin(a) * 0.7, 0.7], (m, 1)))
            tone.append(0.4 + 2.6 * t + r.gauss(0, 0.5) - hang * 25)
        z += 0.021 + 0.018 * (1 - k) * r.uniform(0.7, 1.3)
    wood(lines, bark, 1)
    leaf_mesh(
        np.concatenate(pts), np.concatenate(dirs), 0.0125, 'needles', L, r, 0.26, 0.35, np.concatenate(tone)
    )
    return 1.0


def palm(r, second=False):
    bark = bark_of((0.24, 0.19, 0.14))
    L = leaf_mats([(0.046, 0.080, 0.022), (0.066, 0.100, 0.030), (0.034, 0.062, 0.018)])
    limb((0, 0, 0), (0.03, 0.01, 0.74), 0.020, 0.013, bark, 0.006 if second else 0.003, r, 8)
    v, f, mi = [], [], []
    top = Vector((0.03, 0.01, 0.74))
    for k in range(26):
        a = k * 2.399 + r.gauss(0, 0.14)
        up = 1.15 - 1.62 * (k / 26) + r.gauss(0, 0.09)
        ln = r.uniform(0.30, 0.38)
        prev = None
        m = r.randrange(3)
        for q in range(19):
            t = q / 18
            h = ln * t * math.cos(min(1.2, up * (1 - t * 0.4)) * 0.75)
            z = ln * (math.sin(up) * t - 0.95 * t * t * (0.62 + 0.25 * (k / 26)))
            c = top + Vector((math.cos(a) * h, math.sin(a) * h, z + 0.02))
            if prev is not None:
                side = Vector((-math.sin(a), math.cos(a), 0))
                w = 0.085 * math.sin(math.pi * min(1, 0.12 + t * 0.92)) + 0.004
                for sg in (-1, 1):
                    for u in (0, 0.5):
                        p0 = prev.lerp(c, u)
                        tip = p0 + side * sg * w + (c - prev) * 1.6 - Vector((0, 0, w * 0.55))
                        o = len(v)
                        wd = (c - prev) * 0.32
                        v += [p0, p0 + wd, tip]
                        f.append((o, o + 1, o + 2))
                        mi.append(m)
            prev = c
    me = bpy.data.meshes.new('fronds')
    me.from_pydata([tuple(x) for x in v], [], f)
    [me.materials.append(m) for m in L]
    me.polygons.foreach_set('material_index', mi)
    me.update()
    bpy.context.scene.collection.objects.link(bpy.data.objects.new('fronds', me))
    LEAVES.append(np.array([tuple(x) for x in v[::3]]))
    return 1.0


KINDS = (broadleaf, raintree, conifer, palm)


def through(e, span):
    """how much light a crown lets by, seen from the height e: few leaves one behind the other = much"""
    p = np.concatenate(LEAVES) - [0, 0, 0.5]
    x = p[:, 0]
    y = p[:, 1] * math.sin(e) + p[:, 2] * math.cos(e)
    n = 128
    h, _, _ = np.histogram2d(0.5 - y / span, 0.5 + x / span, n, [[0, 1], [0, 1]])
    h = gaussian_filter(h, 1.6)
    return np.kron(
        np.exp(-h / max(np.percentile(h[h > 0.5], 60), 1e-6) * 1.1), np.ones((CELL // n, CELL // n))
    )


def main():
    rows = [int(a) for a in sys.argv[1:] if a.isdigit() and a != '9'] or ([] if '9' in sys.argv else range(8))
    os.makedirs(f'{TMP}/trees', exist_ok=True)
    for row in rows:
        fn = KINDS[row % 4]
        for col, el in enumerate(ELEV):
            s = reset(40, (CELL, CELL))
            s.render.film_transparent = True
            world_flat(s)
            s.world.light_settings.distance = 0.22
            LEAVES.clear()
            fn(random.Random(7 + row), row > 3)
            e = math.radians(el)
            span = SPAN * (1.4 if row % 4 == 1 else 1.0)
            ortho_camera(
                s,
                Vector((0, 0, 0.5)) + Vector((0, -math.cos(e), math.sin(e))) * 5,
                (math.pi / 2 - e, 0, 0),
                span,
            )
            p = render_passes(s, f'tree{row}{col}')
            al = np.clip(p['alpha'], 0, 1)
            a3 = np.maximum(al, 1e-3)[..., None]
            ao = np.clip(p['ao'].mean(-1, keepdims=True) / a3, 0, 1)
            colr = np.clip(p['color'] / a3, 0, 1) * (0.16 + 0.84 * ao**1.25)
            w = p['normal']
            vn = np.dstack(
                [
                    w[..., 0],
                    w[..., 1] * math.sin(e) + w[..., 2] * math.cos(e),
                    -w[..., 1] * math.cos(e) + w[..., 2] * math.sin(e),
                ]
            )
            vn = np.where(vn[..., 2:3] < 0, -vn, vn)
            # the normals of leaves lean towards the shape of the bunch and of the crown, so that the lit side reads as a volume
            soft = np.dstack([gaussian_filter(vn[..., c] * al, 7) for c in range(3)])
            soft /= np.maximum(np.linalg.norm(soft, axis=-1, keepdims=True), 1e-6)
            deep = gaussian_filter(al, 26)
            gy, gx = np.gradient(deep)
            dome = np.dstack([-gx * 90, gy * 90, np.full_like(gx, 0.8)])
            dome /= np.linalg.norm(dome, axis=-1, keepdims=True)
            vn = vn * 0.34 + soft * 0.33 + dome * 0.45
            vn /= np.maximum(np.linalg.norm(vn, axis=-1, keepdims=True), 1e-6)
            thin = through(e, span)
            # colour bleeds outward so that smaller copies have no dark fringe
            c8 = srgb(colr)
            mask = (al > 0.35).astype(float)
            ww = gaussian_filter(mask, 9)[..., None]
            acc = np.dstack([gaussian_filter(c8[..., c] * mask, 9) for c in range(3)])
            c8 = np.where(
                mask[..., None] > 0, c8, np.where(ww > 0.01, acc / np.maximum(ww, 1e-3), c8[mask > 0].mean(0))
            )
            np.savez(
                f'{TMP}/trees/{row}{col}.npz',
                a=to8(np.dstack([c8, al])),
                n=to8(np.dstack([vn[..., 0] * 0.5 + 0.5, vn[..., 1] * 0.5 + 0.5, thin])),
            )
            print(
                f'[trees] {fn.__name__} {row} {el}deg coverage {al.mean():.2f} leaves {sum(map(len, LEAVES))}',
                flush=True,
            )
    if 'keep' in sys.argv:  # only some rows: put them together later with `trees.py 9`
        return
    got = [[np.load(f'{TMP}/trees/{row}{col}.npz') for col in range(4)] for row in range(8)]
    A, N = (np.vstack([np.hstack([c[k] for c in row]) for row in got]) for k in 'an')
    save(A, '', 76, {2048: f'{OUT}/kit/1024/trees_a.webp', 1024: f'{OUT}/kit/512/trees_a.webp'}, alpha=40)
    save(N, '', 84, {1024: f'{OUT}/kit/1024/trees_n.webp', 512: f'{OUT}/kit/512/trees_n.webp'})


if __name__ == '__main__':
    main()
