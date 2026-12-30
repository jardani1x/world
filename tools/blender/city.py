"""High-quality stills of a real district in Cycles: the live map's own city geometry and textures, with full 3D trees.
usage: city.py CITY_DIR OUT_DIR [day] [dusk] [--width 1920] [--samples 64]        CITY_DIR comes from export_city.mjs
Real: outlines, heights, roads, water, parks (OpenStreetMap). Invented: facades, roofs, single trees, cars."""

from common import *
import argparse, json, cv2
from mathutils import Vector, Matrix
import trees as TR

A = argparse.ArgumentParser()
A.add_argument('city')
A.add_argument('out')
A.add_argument('shots', nargs='*', default=['day', 'dusk'])
A.add_argument('--width', type=int, default=1920)
A.add_argument('--samples', type=int, default=64)
A.add_argument('--trees', type=int, default=14000)
A = A.parse_args()
os.makedirs(A.out, exist_ok=True)
KIT = os.path.join(OUT, 'kit', '1024')
BAY = [3.0, 3.6, 4.0, 3.4, 3.0, 3.0, 3.6, 6.0, 4.0, 4.0]
SPAN = [24, 24, 4, 4, 8, 24, 10, 6, 18, 18, 14, 6, 24]
#          camera lon, lat, height m · looks at lon, lat, height m · lens · sun elevation, azimuth
SHOTS = {
    'day': dict(cam=(5.11053, 52.0621, 330), at=(5.11568, 52.06618, 0), lens=30, el=28, az=244, lit=0.0),
    'dusk': dict(cam=(5.11654, 52.06262, 210), at=(5.11332, 52.06618, 0), lens=30, el=1.2, az=287, lit=1.0),
}  # Utrecht, along its canals; move these for another place

man = json.load(open(os.path.join(A.city, 'city.json')))
T0 = man[0]
TY = {'Float32Array': np.float32, 'Uint8Array': np.uint8, 'Int8Array': np.int8, 'Uint32Array': np.uint32}


def arr(t, k, w):
    return np.fromfile(os.path.join(A.city, f"{t['name']}.{k}"), TY[t['parts'][k][0]]).reshape(-1, w)


def off(t):
    return np.array([(t['x'] - T0['x']) * T0['size'], (t['y'] - T0['y']) * T0['size']], np.float32)


def to_b(p, o):
    return np.column_stack([p[:, 0] + o[0], -(p[:, 2] + o[1]), p[:, 1]])  # x east, y north, z up


def ll(lon, lat):
    n = 2 ** T0['z']
    x = (lon + 180) / 360 * n - T0['x'] - 0.5
    r = math.radians(lat)
    y = (1 - math.asinh(math.tan(r)) / math.pi) / 2 * n - T0['y'] - 0.5
    return x * T0['size'], -y * T0['size']


# ---------------------------------------------------------------- materials
def mat(name):
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    m.node_tree.nodes.clear()
    return m, NT(m.node_tree)


def img(kind, layer, data):
    im = bpy.data.images.load(os.path.join(KIT, f'{kind}_{layer:02d}.webp'), check_existing=True)
    im.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
    return im


HAZE = dict(col=(0.47, 0.54, 0.62), k=1 / 7500)


def finish(nt, shader):  # distance haze, on what the camera sees only
    lp = nt.n('ShaderNodeLightPath')
    d = nt.math('MULTIPLY', lp.outputs['Ray Length'], HAZE['k'])
    f = nt.math(
        'MULTIPLY',
        nt.math('SUBTRACT', 1.0, nt.math('EXPONENT', nt.math('MULTIPLY', nt.math('MULTIPLY', d, d), -1.0))),
        lp.outputs['Is Camera Ray'],
    )
    nt.n(
        'ShaderNodeOutputMaterial',
        {
            0: nt.n(
                'ShaderNodeMixShader',
                {0: f, 1: shader, 2: nt.n('ShaderNodeEmission', {0: (*HAZE['col'], 1), 1: 1.0}).outputs[0]},
            ).outputs[0]
        },
    )


def attr(nt, n, color=False):
    return nt.n('ShaderNodeAttribute', attribute_name=n).outputs['Color' if color else 'Fac']


def normal_from(nt, rg, strength):  # the kit stores x and y; z follows
    s = nt.n('ShaderNodeSeparateColor', {0: rg})
    x = nt.math('SUBTRACT', nt.math('MULTIPLY', s.outputs[0], 2.0), 1.0)
    y = nt.math('SUBTRACT', nt.math('MULTIPLY', s.outputs[1], 2.0), 1.0)
    z = nt.math(
        'SQRT',
        nt.math(
            'MAXIMUM',
            nt.math('SUBTRACT', 1.0, nt.math('ADD', nt.math('MULTIPLY', x, x), nt.math('MULTIPLY', y, y))),
            0.05,
        ),
    )
    c = nt.n(
        'ShaderNodeCombineColor',
        {0: s.outputs[0], 1: s.outputs[1], 2: nt.math('ADD', nt.math('MULTIPLY', z, 0.5), 0.5)},
    ).outputs[0]
    return nt.n('ShaderNodeNormalMap', {'Color': c, 'Strength': strength}).outputs[0], s.outputs[2]


def wall_material(layer, lit):
    m, nt = mat(f'wall{layer}')
    uv = nt.n('ShaderNodeUVMap', uv_map='UV').outputs[0]
    sp = nt.n('ShaderNodeSeparateXYZ', {0: uv})
    q = nt.n('ShaderNodeVectorMath', {0: uv, 1: (0.25, 0.25, 0.25)}, operation='MULTIPLY').outputs[0]
    shop = nt.math('MULTIPLY', attr(nt, 'shop'), nt.math('LESS_THAN', sp.outputs[1], 1.0))
    I = lambda k, l, d: nt.n('ShaderNodeTexImage', {0: q}, image=img(k, l, d)).outputs[0]
    a = nt.mix(shop, I('a', layer, False), I('a', 9, False))
    b = nt.mix(shop, I('b', layer, True), I('b', 9, True))
    n, glass = normal_from(nt, b, 0.9)
    cx, cy = nt.math('FLOOR', sp.outputs[0]), nt.math('FLOOR', sp.outputs[1])
    seed = nt.math('MULTIPLY', attr(nt, 'seed'), 91.7)
    wn = nt.n(
        'ShaderNodeTexWhiteNoise',
        {'Vector': nt.n('ShaderNodeCombineXYZ', {0: cx, 1: cy, 2: seed}).outputs[0]},
        noise_dimensions='3D',
    )
    r1 = nt.n('ShaderNodeSeparateColor', {0: wn.outputs[1]})
    tint = attr(nt, 'tint', True)
    wall = nt.mix(1.0, a, tint, 'MULTIPLY')
    g = nt.mix(
        r1.outputs[0], nt.mix(1.0, a, (0.55, 0.55, 0.55), 'MULTIPLY'), nt.mix(0.25, a, (0.25, 0.27, 0.28))
    )
    col = nt.mix(glass, wall, g)
    # weathering: rain streaks and grime, stronger near the ground
    st = nt.n(
        'ShaderNodeTexNoise',
        {
            'Vector': nt.n(
                'ShaderNodeVectorMath',
                {0: nt.n('ShaderNodeNewGeometry').outputs['Position'], 1: (0.9, 0.9, 0.045)},
                operation='MULTIPLY',
            ).outputs[0],
            'Scale': 1.0,
            'Detail': 5.0,
        },
    ).outputs[0]
    col = nt.mix(
        nt.math('MULTIPLY', nt.math('SUBTRACT', 1.0, glass), nt.ramp(st, [(0.42, 0.34), (0.62, 0.0)])),
        col,
        (0.16, 0.155, 0.14),
    )
    P = nt.n(
        'ShaderNodeBsdfPrincipled',
        {
            'Base Color': col,
            'Metallic': nt.math('MULTIPLY', glass, 0.55 if layer == 0 else 0.25),
            'Roughness': nt.math(
                'SUBTRACT',
                0.42 if layer == 7 else 0.82,
                nt.math('MULTIPLY', glass, 0.36 if layer == 7 else 0.76),
            ),
            'Specular IOR Level': 0.5,
            'Normal': n,
        },
    )
    if lit > 0:
        room = nt.math('LESS_THAN', r1.outputs[1], 0.36)
        warm = nt.mix(
            nt.math('GREATER_THAN', r1.outputs[2], 0.70),
            nt.mix(r1.outputs[2], (1.0, 0.56, 0.24), (1.0, 0.78, 0.50)),
            (0.78, 0.90, 1.0),
        )
        on = nt.math(
            'MAXIMUM',
            nt.math('MULTIPLY', room, nt.math('ADD', 0.25, nt.math('MULTIPLY', r1.outputs[0], 0.9))),
            nt.math('MULTIPLY', shop, 0.8),
        )
        P.inputs['Emission Strength'].default_value = 1.0
        nt.link(
            nt.math('MULTIPLY', nt.math('MULTIPLY', on, glass), 1.35 * lit), P.inputs['Emission Strength']
        )
        nt.link(nt.mix(0.55, warm, nt.mix(1.0, a, warm, 'MULTIPLY')), P.inputs['Emission Color'])
    finish(nt, P.outputs[0])
    return m


def roof_material(layer):
    m, nt = mat(f'roof{layer}')
    uv = nt.n('ShaderNodeUVMap', uv_map='UV').outputs[0]
    a = nt.n('ShaderNodeTexImage', {0: uv}, image=img('a', layer, False)).outputs[0]
    n, _ = normal_from(nt, nt.n('ShaderNodeTexImage', {0: uv}, image=img('b', layer, True)).outputs[0], 1.0)
    st = nt.n(
        'ShaderNodeTexNoise',
        {
            'Vector': nt.n('ShaderNodeNewGeometry').outputs['Position'],
            'Scale': 0.16,
            'Detail': 7.0,
            'Roughness': 0.62,
        },
    ).outputs[0]
    col = nt.mix(
        1.0,
        nt.mix(1.0, a, attr(nt, 'tint', True), 'MULTIPLY'),
        nt.ramp(st, [(0.32, 0.62), (0.66, 1.06)]),
        'MULTIPLY',
    )
    finish(
        nt,
        nt.n(
            'ShaderNodeBsdfPrincipled',
            {
                'Base Color': col,
                'Roughness': 0.38 if layer == 14 else 0.86,
                'Metallic': 0.45 if layer == 14 else 0.0,
                'Normal': n,
            },
        ).outputs[0],
    )
    return m


def spread(
    nt, layer, scale=1.0
):  # a ground layer laid out in metres, two sizes mixed so the repeat does not show
    p = nt.n('ShaderNodeNewGeometry').outputs['Position']
    w = SPAN[layer - 10] * scale
    f = lambda k, r: nt.n(
        'ShaderNodeTexImage',
        {
            0: nt.n(
                'ShaderNodeMapping', {'Vector': p, 'Scale': (k / w, k / w, 1), 'Rotation': (0, 0, r)}
            ).outputs[0]
        },
        image=img('a', layer, False),
    ).outputs[0]
    return nt.mix(0.45, f(1.0, 0.0), f(0.273, 1.1))


def base_material(built, box):
    m, nt = mat('base')
    p = nt.n('ShaderNodeNewGeometry').outputs['Position']
    im = bpy.data.images.new('built', built.shape[1], built.shape[0], float_buffer=True)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.dstack([built[::-1]] * 3 + [np.ones_like(built)]).astype(np.float32).ravel())
    im.pack()
    x0, y0, w, h = box
    uv = nt.n(
        'ShaderNodeMapping', {'Vector': p, 'Scale': (1 / w, 1 / h, 1), 'Location': (-x0 / w, -y0 / h, 0)}
    ).outputs[0]
    b = nt.n(
        'ShaderNodeSeparateColor',
        {0: nt.n('ShaderNodeTexImage', {0: uv}, image=im, extension='EXTEND').outputs[0]},
    ).outputs[0]
    n1 = nt.n('ShaderNodeTexNoise', {'Vector': p, 'Scale': 0.012, 'Detail': 9.0, 'Roughness': 0.65}).outputs[
        0
    ]
    n2 = nt.n('ShaderNodeTexNoise', {'Vector': p, 'Scale': 0.09, 'Detail': 6.0}).outputs[0]
    grass = nt.mix(
        nt.ramp(n1, [(0.38, 0.25), (0.62, 0.95)]),
        spread(nt, 18),
        nt.mix(0.18, spread(nt, 19), spread(nt, 20)),
    )
    hard = nt.mix(
        nt.ramp(n2, [(0.46, 0.0), (0.54, 1.0)]),
        spread(nt, 17),
        nt.mix(0.65, spread(nt, 16), (0.22, 0.22, 0.21)),
    )
    k = nt.math('ADD', b, nt.math('MULTIPLY', nt.math('SUBTRACT', n2, 0.5), 0.5))
    grass = nt.mix(1.0, grass, (0.62, 0.72, 0.66), 'MULTIPLY')
    finish(
        nt,
        nt.n(
            'ShaderNodeBsdfPrincipled',
            {'Base Color': nt.mix(nt.ramp(k, [(0.30, 0.0), (0.46, 1.0)]), grass, hard), 'Roughness': 0.95},
        ).outputs[0],
    )
    return m


def ground_material(layer, lit):
    m, nt = mat(f'ground{layer}')
    col = spread(nt, layer)
    em = None
    if layer == 16:
        al, ac, hw, kind = (attr(nt, n) for n in ('al', 'ac', 'hw', 'kind'))
        a = nt.math('ABSOLUTE', ac)
        eq = lambda k: nt.math('COMPARE', kind, float(k), 0.4)
        ln = lambda x, w: nt.math('LESS_THAN', nt.math('ABSOLUTE', x), w)
        dash = nt.math('GREATER_THAN', nt.math('FRACT', nt.math('DIVIDE', al, 9.0)), 0.42)
        mid = nt.math('MULTIPLY', ln(ac, 0.08), dash)
        dbl = nt.math('MAXIMUM', ln(nt.math('SUBTRACT', ac, 0.16), 0.06), ln(nt.math('ADD', ac, 0.16), 0.06))
        edge = ln(nt.math('ADD', nt.math('SUBTRACT', a, hw), 0.45), 0.07)
        lane = nt.math('MULTIPLY', ln(nt.math('SUBTRACT', a, nt.math('MULTIPLY', hw, 0.5)), 0.07), dash)
        p3 = nt.math('MULTIPLY', eq(3), mid)
        p4 = nt.math('MULTIPLY', eq(4), nt.math('MAXIMUM', nt.math('MAXIMUM', dbl, edge), lane))
        p5 = nt.math('MULTIPLY', eq(5), nt.math('MAXIMUM', edge, lane))
        paint = nt.math('MAXIMUM', p3, nt.math('MAXIMUM', p4, p5))
        worn = nt.n(
            'ShaderNodeTexNoise',
            {'Vector': nt.n('ShaderNodeNewGeometry').outputs['Position'], 'Scale': 0.8, 'Detail': 5.0},
        ).outputs[0]
        wear = nt.math(
            'ADD', 0.86, nt.math('MULTIPLY', nt.math('COSINE', nt.math('MULTIPLY', ac, 3.6)), 0.09)
        )
        col = nt.mix(
            1.0, col, nt.n('ShaderNodeCombineColor', {0: wear, 1: wear, 2: wear}).outputs[0], 'MULTIPLY'
        )
        col = nt.mix(
            nt.math('MULTIPLY', paint, nt.ramp(worn, [(0.30, 0.35), (0.55, 0.9)])), col, (0.72, 0.71, 0.67)
        )
    P = nt.n(
        'ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': 0.80 if layer in (16, 17) else 0.95}
    )
    finish(nt, P.outputs[0])
    return m


def water_material():
    m, nt = mat('water')
    p = nt.n('ShaderNodeNewGeometry').outputs['Position']
    w = nt.n('ShaderNodeTexNoise', {'Vector': p, 'Scale': 0.35, 'Detail': 6.0, 'Roughness': 0.6}).outputs[0]
    w2 = nt.n('ShaderNodeTexNoise', {'Vector': p, 'Scale': 0.03, 'Detail': 4.0}).outputs[0]
    b = nt.n('ShaderNodeBump', {'Strength': 0.35, 'Distance': 0.35, 'Height': nt.math('ADD', w, w2)})
    finish(
        nt,
        nt.n(
            'ShaderNodeBsdfPrincipled',
            {
                'Base Color': nt.mix(w2, (0.018, 0.042, 0.040), (0.040, 0.066, 0.055)),
                'Roughness': 0.08,
                'IOR': 1.33,
                'Normal': b.outputs[0],
            },
        ).outputs[0],
    )
    return m


# ---------------------------------------------------------------- geometry
def mesh(name, v, t, material, attrs=None, uv=None, tint=None):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.astype(np.float32).ravel())
    me.loops.add(t.size)
    me.loops.foreach_set('vertex_index', t.astype(np.int32).ravel())
    me.polygons.add(len(t))
    me.polygons.foreach_set('loop_start', np.arange(0, t.size, 3, dtype=np.int32))
    for k, a in (attrs or {}).items():
        me.attributes.new(k, 'FLOAT', 'POINT').data.foreach_set('value', a.astype(np.float32))
    if tint is not None:
        me.attributes.new('tint', 'FLOAT_COLOR', 'POINT').data.foreach_set(
            'color', np.column_stack([tint, np.ones(len(tint))]).astype(np.float32).ravel()
        )
    if uv is not None:
        me.uv_layers.new(name='UV').data.foreach_set('uv', uv[t.ravel()].astype(np.float32).ravel())
    me.materials.append(material)
    me.update(calc_edges=True)
    me.validate()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def pick(v, t, *arrays):  # keep only the vertices these triangles use
    u, inv = np.unique(t, return_inverse=True)
    return v[u], inv.reshape(t.shape), [a[u] for a in arrays]


def city(shot):
    lit = shot['lit']
    S = T0['size']
    X, Y = [], []
    V, N, U, M, TT, I = [], [], [], [], [], []
    n = 0
    for t in man:
        o = off(t)
        p = to_b(arr(t, 'p', 3), o)
        V.append(p)
        q = arr(t, 'n', 4)[:, :3].astype(np.float32)
        N.append(np.column_stack([q[:, 0], -q[:, 2], q[:, 1]]))
        U.append(arr(t, 'u', 2))
        M.append(arr(t, 'm', 4))
        TT.append(arr(t, 't', 4)[:, :3] / 128.0)
        I.append(arr(t, 'i', 3).astype(np.int64) + n)
        n += len(p)
        X.append(o[0])
        Y.append(-o[1])
    V, N, U, M, TT, I = map(np.concatenate, (V, N, U, M, TT, I))
    a, b, c = V[I[:, 0]], V[I[:, 1]], V[I[:, 2]]
    fn = np.cross(b - a, c - a)
    flip = (fn * N[I[:, 0]]).sum(1) < 0
    I[flip] = I[flip][:, ::-1]
    lay, roof = M[I[:, 0], 0], M[I[:, 0], 3] > 0
    for l in np.unique(lay[~roof]):
        v, t, (u, m, tt) = pick(V, I[(lay == l) & ~roof], U, M, TT)
        mesh(
            f'wall{l}',
            v,
            t,
            wall_material(int(l), lit),
            {'shop': (m[:, 1] < 100) * 1.0, 'seed': m[:, 2] / 255},
            u,
            tt,
        )
    for l in np.unique(lay[roof]):
        v, t, (u, m, tt) = pick(V, I[(lay == l) & roof], U, M, TT)
        mesh(f'roof{l}', v, t, roof_material(int(l)), None, u, tt)
    # how built-up each spot is, to choose between lawn and paving
    x0, y0, w = min(X) - S / 2, min(Y) - S / 2, max(X) - min(X) + S
    h = max(Y) - min(Y) + S
    k = 2048 / max(w, h)
    im = np.zeros((round(h * k), round(w * k)), np.uint8)
    tr = (
        np.stack([(V[I[roof]][..., 0] - x0) * k, (y0 + h - V[I[roof]][..., 1]) * k], -1)
        .round()
        .astype(np.int32)
    )
    [cv2.fillConvexPoly(im, q, 255) for q in tr]
    built = cv2.GaussianBlur(im.astype(np.float32) / 255, (0, 0), 14 * k)
    R = 60000
    mesh(
        'base',
        np.array([[-R, -R, -0.05], [R, -R, -0.05], [R, R, -0.05], [-R, R, -0.05]]),
        np.array([[0, 1, 2], [0, 2, 3]]),
        base_material(built, (x0, y0, w, h)),
    )
    # ground in drawing order, each surface a hair above the one before, so nothing flickers
    G = {}
    roads = []
    wm = water_material()
    for t in man:
        o = off(t)
        p, m, r, i = (
            to_b(arr(t, 'gp', 3), o),
            arr(t, 'gm', 4),
            arr(t, 'gr', 3),
            arr(t, 'gi', 3).astype(np.int64),
        )
        order = np.arange(len(i)) / max(1, len(i))
        sp = t['split'] // 3
        z = np.where(
            np.arange(len(i)) < sp, 0.01 + 0.03 * np.arange(len(i)) / max(1, sp), 0.08 + 0.14 * order
        )
        for l in np.unique(m[i[:, 0], 0]):
            s = m[i[:, 0], 0] == l
            tri = i[s]
            v = p[tri].reshape(-1, 3).copy()
            v[:, 2] = np.repeat(z[s], 3)
            G.setdefault(int(l), []).append((v, m[tri].reshape(-1, 4), r[tri].reshape(-1, 3)))
        if len(
            arr(t, 'wi', 3)
        ):  # a canal can be mapped as an area and as a line: keep the two apart and facing up, or Cycles draws one of them black
            v = to_b(arr(t, 'wp', 3), o)
            v[:, 2] = 0.055 + np.linspace(0, 0.05, len(v))
            q = arr(t, 'wi', 3)[:, ::-1].copy()
            a, b, c = v[q[:, 0]], v[q[:, 1]], v[q[:, 2]]
            down = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0]) < 0
            q[down] = q[down][:, ::-1]
            mesh('water', v, q, wm)
        ks = m[:, 2] & 15
        roads.append((p, ks, r, i))
    for l, parts in G.items():
        v, m, r = (np.concatenate(q) for q in zip(*parts))
        mesh(
            f'ground{l}',
            v,
            np.arange(len(v)).reshape(-1, 3),
            ground_material(l, lit),
            {'al': r[:, 0], 'ac': r[:, 1], 'hw': r[:, 2], 'kind': (m[:, 2] & 15) * 1.0},
        )
    return roads


def template(fn, seed):
    before = set(bpy.data.objects)
    fn(random.Random(seed))
    new = [o for o in bpy.data.objects if o not in before]
    bpy.ops.object.select_all(action='DESELECT')
    [o.select_set(True) for o in new]
    bpy.context.view_layer.objects.active = new[0]
    bpy.ops.object.convert(target='MESH')
    new = list(bpy.context.selected_objects)
    bpy.context.view_layer.objects.active = new[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    me = o.data
    me.transform(o.matrix_world)
    bpy.data.objects.remove(o)
    for m in me.materials:  # leaves let light through
        t = m.node_tree
        P = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
        c = tuple(P.inputs['Base Color'].default_value)
        t.nodes.clear()
        nt = NT(t)
        v = nt.n('ShaderNodeObjectInfo').outputs['Random']
        if m.name.startswith('leaf'):
            col = nt.mix(v, tuple(x * 0.85 for x in c), (c[0] * 1.5, c[1] * 1.15, c[2]))
            P = nt.n(
                'ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': 0.55, 'Specular IOR Level': 0.35}
            )
            sh = nt.n(
                'ShaderNodeMixShader',
                {
                    0: 0.35,
                    1: P.outputs[0],
                    2: nt.n(
                        'ShaderNodeBsdfTranslucent', {0: nt.mix(1.0, col, (1.7, 1.9, 0.8), 'MULTIPLY')}
                    ).outputs[0],
                },
            ).outputs[0]
        else:
            sh = nt.n('ShaderNodeBsdfPrincipled', {'Base Color': c, 'Roughness': 0.9}).outputs[0]
        finish(nt, sh)
    return me


def plant(cam, aim):
    kinds = [template(f, 7 + i) for i, f in enumerate((TR.broadleaf, TR.raintree, TR.conifer, TR.palm))]
    al = []
    for t in man:
        q = arr(t, 'trees', 4)
        o = off(t)
        al.append(np.column_stack([q[:, 0] + o[0], -(q[:, 1] + o[1]), q[:, 2], q[:, 3]]))
    q = np.concatenate(al)
    d = q[:, :2] - np.array(cam[:2])
    L = np.hypot(*d.T)
    f = np.array(aim[:2]) - np.array(cam[:2])
    f /= np.hypot(*f)
    keep = ((d @ f) / np.maximum(L, 1) > 0.70) | (L < 160)
    q, L = q[keep], L[keep]
    q = q[np.argsort(L)][: A.trees]
    col = bpy.data.collections.new('trees')
    bpy.context.scene.collection.children.link(col)
    for x, y, h, k in q:
        s, r = int(k), k % 1
        o = bpy.data.objects.new('t', kinds[s])
        o.location = (x, y, 0)
        o.rotation_euler = (0, 0, r * 6.283)
        o.scale = (h * (0.92 + 0.2 * (r * 7 % 1)), h * (0.92 + 0.2 * (r * 13 % 1)), h)
        col.objects.link(o)
    print(f'[city] {len(q)} trees', flush=True)


def cars(roads, cam, lit):
    mats = []
    for i, c in enumerate(
        [
            (0.75, 0.76, 0.77),
            (0.62, 0.63, 0.64),
            (0.035, 0.036, 0.04),
            (0.18, 0.19, 0.20),
            (0.35, 0.03, 0.03),
            (0.03, 0.08, 0.24),
        ]
    ):
        m, nt = mat(f'car{i}')
        finish(
            nt,
            nt.n(
                'ShaderNodeBsdfPrincipled',
                {'Base Color': (*c, 1), 'Metallic': 0.3, 'Roughness': 0.22, 'Coat Weight': 0.6},
            ).outputs[0],
        )
        mats.append(m)
    g, nt = mat('carglass')
    finish(
        nt,
        nt.n('ShaderNodeBsdfPrincipled', {'Base Color': (0.012, 0.014, 0.017, 1), 'Roughness': 0.05}).outputs[
            0
        ],
    )
    hl, nt = mat('head')
    finish(nt, nt.n('ShaderNodeEmission', {0: (1, 0.9, 0.72, 1), 1: 9.0 * lit + 0.35}).outputs[0])
    tl, nt = mat('tail')
    finish(nt, nt.n('ShaderNodeEmission', {0: (1, 0.03, 0.015, 1), 1: 4.0 * lit + 0.12}).outputs[0])
    meshes = []
    for m in mats:
        B = (
            [
                (-2.2, -0.88, 0.28, 2.2, 0.88, 0.86, 0),
                (-1.55, -0.80, 0.86, 0.95, 0.80, 1.42, 1),
                (-1.25, -0.72, 1.42, 0.55, 0.72, 1.47, 0),
            ]
            + [
                (x - 0.33, y - 0.1, 0, x + 0.33, y + 0.1, 0.64, 1)
                for x in (-1.35, 1.35)
                for y in (-0.80, 0.80)
            ]
            + [(2.19, y - 0.2, 0.55, 2.23, y + 0.2, 0.72, 2) for y in (-0.6, 0.6)]
            + [(-2.23, y - 0.2, 0.6, -2.19, y + 0.2, 0.76, 3) for y in (-0.6, 0.6)]
        )
        v, f, mi = [], [], []
        for x0, y0, z0, x1, y1, z1, k in B:
            o = len(v)
            ins = 0.32 if k == 1 and z1 > 1 else 0
            v += [
                (x0, y0, z0),
                (x1, y0, z0),
                (x1, y1, z0),
                (x0, y1, z0),
                (x0 + ins * 0.8, y0 + ins * 0.3, z1),
                (x1 - ins * 1.6, y0 + ins * 0.3, z1),
                (x1 - ins * 1.6, y1 - ins * 0.3, z1),
                (x0 + ins * 0.8, y1 - ins * 0.3, z1),
            ]
            f += [
                (o + 4, o + 5, o + 6, o + 7),
                (o, o + 1, o + 5, o + 4),
                (o + 1, o + 2, o + 6, o + 5),
                (o + 2, o + 3, o + 7, o + 6),
                (o + 3, o, o + 4, o + 7),
            ]
            mi += [k] * 5
        me = bpy.data.meshes.new('car')
        me.from_pydata(v, [], f)
        [me.materials.append(x) for x in (m, g, hl, tl)]
        me.polygons.foreach_set('material_index', mi)
        me.update()
        meshes.append(me)
    r = random.Random(3)
    col = bpy.data.collections.new('cars')
    bpy.context.scene.collection.children.link(col)
    n = 0
    for p, kind, rd, tri in roads:  # a ribbon is pairs of vertices (left, right) in order
        for a in range(0, len(p) - 3, 2):
            if (
                kind[a] not in (3, 4, 5)
                or kind[a + 2] != kind[a]
                or rd[a + 2, 0] <= rd[a, 0]
                or rd[a + 2, 1] != rd[a, 1]
            ):
                continue
            m0, m1 = (p[a] + p[a + 1]) / 2, (p[a + 2] + p[a + 3]) / 2
            d = m1 - m0
            l = float(np.hypot(d[0], d[1]))
            if l < 6 or np.hypot(*(m0[:2] - np.array(cam[:2]))) > 1500:
                continue
            d = d / l
            nrm = np.array([-d[1], d[0], 0])
            hw = rd[a, 2]
            for sd in (-1, 1):  # Singapore keeps left
                x = r.uniform(4, 40)
                while x < l - 3:
                    q = (
                        m0
                        + d * x
                        + nrm * (-sd) * -1 * (hw * (0.26 if r.random() < 0.5 or hw < 4.4 else 0.72)) * 1
                    )
                    o = bpy.data.objects.new('c', r.choice(meshes + meshes[:2]))
                    o.location = (q[0], q[1], 0.24)
                    o.rotation_euler = (0, 0, math.atan2(d[1], d[0]) + (math.pi if sd < 0 else 0))
                    col.objects.link(o)
                    n += 1
                    x += r.uniform(14, 95)
    print(f'[city] {n} cars', flush=True)


def lamps(roads, cam):  # street lights at dusk
    me = bpy.data.lights.new('lamp', 'POINT')
    me.energy = 1500
    me.color = (1, 0.66, 0.36)
    me.shadow_soft_size = 0.3
    n = 0
    pts = []
    for p, kind, rd, tri in roads:
        for a in range(0, len(p) - 3, 2):
            if kind[a] not in (3, 4, 5) or kind[a + 2] != kind[a] or rd[a + 2, 0] <= rd[a, 0]:
                continue
            for q in np.arange(math.ceil(rd[a, 0] / 32) * 32, rd[a + 2, 0], 32):
                t = (q - rd[a, 0]) / (rd[a + 2, 0] - rd[a, 0])
                pts.append(p[a] * (1 - t) + p[a + 2] * t)
    pts.sort(key=lambda q: np.hypot(*(q[:2] - np.array(cam[:2]))))
    for q in pts[:420]:
        o = bpy.data.objects.new('l', me)
        o.location = (q[0], q[1], 8.5)
        bpy.context.scene.collection.objects.link(o)
        n += 1
    print(f'[city] {n} street lights', flush=True)


def build(name):
    k = SHOTS[name]
    s = reset(A.samples, (A.width, A.width * 9 // 16))
    s.view_settings.view_transform = 'AgX'
    looks = [l.identifier for l in s.view_settings.bl_rna.properties['look'].enum_items]
    s.view_settings.look = next(
        (l for l in ('AgX - High Contrast', 'AgX - Medium High Contrast') if l in looks), s.view_settings.look
    )
    HAZE.update(
        dict(col=(0.27, 0.205, 0.205), k=1 / 4800) if k['lit'] else dict(col=(0.47, 0.54, 0.62), k=1 / 7500)
    )
    nt = NT(s.world.node_tree)
    s.world.node_tree.nodes.clear()
    t = nt.t.nodes.new('ShaderNodeTexSky')
    ty = [e.identifier for e in t.bl_rna.properties['sky_type'].enum_items]
    t.sky_type = 'MULTIPLE_SCATTERING' if 'MULTIPLE_SCATTERING' in ty else ty[-1]
    for a, v in (
        ('sun_disc', not k['lit']),
        ('sun_size', math.radians(0.6)),
        ('sun_elevation', math.radians(k['el'])),
        ('sun_rotation', math.radians(k['az'])),
        ('altitude', 60.0),
        ('aerosol_density', 1.6),
        ('dust_density', 1.6),
    ):
        if hasattr(t, a):
            setattr(t, a, v)
    nt.n(
        'ShaderNodeOutputWorld',
        {0: nt.n('ShaderNodeBackground', {0: t.outputs[0], 1: 0.42 if k['lit'] else 0.066}).outputs[0]},
    )
    cam, aim = (*ll(*k['cam'][:2]), k['cam'][2]), (*ll(*k['at'][:2]), k['at'][2])
    c = bpy.data.cameras.new('c')
    c.lens = k['lens']
    c.clip_end = 90000
    o = bpy.data.objects.new('c', c)
    o.location = cam
    o.rotation_euler = (Vector(aim) - Vector(cam)).to_track_quat('-Z', 'Y').to_euler()
    s.collection.objects.link(o)
    s.camera = o
    roads = city(k)
    plant(cam, aim)
    cars(roads, cam, k['lit'])
    if k['lit']:
        lamps(roads, cam)
        s.cycles.use_light_tree = True
    s.cycles.max_bounces = 5
    s.cycles.diffuse_bounces = 2
    s.cycles.glossy_bounces = 3
    s.cycles.transmission_bounces = 2
    s.cycles.sample_clamp_indirect = 4
    s.view_settings.exposure = 0.6 if k['lit'] else 0.25
    im = s.render.image_settings
    im.file_format = 'PNG'
    im.color_mode = 'RGB'
    s.render.filepath = os.path.join(A.out, f'town_{name}.png')
    bpy.ops.render.render(write_still=True)
    print(f'[city] {name} → {s.render.filepath}', flush=True)


for q in A.shots:
    build(q)
