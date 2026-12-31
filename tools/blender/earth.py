"""High-quality stills of the Earth in Cycles, from the same NASA imagery as the live globe.
usage: earth.py SRC_DIR OUT_DIR [day] [night] [--width 1920] [--samples 96]     SRC_DIR as for earth_textures.py"""

import argparse

from common import *
from mathutils import Vector

A = argparse.ArgumentParser()
A.add_argument('src')
A.add_argument('out')
A.add_argument('shots', nargs='*', default=['day', 'night'])
A.add_argument('--width', type=int, default=1920)
A.add_argument('--samples', type=int, default=96)
A = A.parse_args()
os.makedirs(A.out, exist_ok=True)


def on(lat, lon, r=1.0):
    a, o = math.radians(lat), math.radians(lon)
    return Vector((math.cos(a) * math.cos(o), math.cos(a) * math.sin(o), math.sin(a))) * r


#        looks at (lat, lon) · camera over (lat, lon), distance in radii · sun over (lat, lon) · lens · up tilt
SHOTS = {
    'day': dict(at=(6, 104, 0.0), cam=(14, 101, 6.4), sun=(22, 58), lens=61, night=False),
    'night': dict(at=(27, 104, 0.94), cam=(-8, 98, 1.62), sun=(12, 212), lens=30, night=True),
}


def ball(name, r, seg=256):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, radius=r)
    o = bpy.context.object
    o.name = name
    bpy.ops.object.shade_smooth()
    return o


def picture(nt, uv, file, data=True):
    im = bpy.data.images.load(os.path.join(A.src, file), check_existing=True)
    im.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
    return nt.n('ShaderNodeTexImage', {0: uv}, image=im, interpolation='Cubic')


def lonlat(nt):  # equirectangular uv straight from the position, so there is no seam and no polar pinch
    p = nt.n('ShaderNodeTexCoord').outputs['Object']
    s = nt.n(
        'ShaderNodeSeparateXYZ', {0: nt.n('ShaderNodeVectorMath', {0: p}, operation='NORMALIZE').outputs[0]}
    )
    u = nt.math('ADD', nt.math('DIVIDE', nt.math('ARCTAN2', s.outputs[1], s.outputs[0]), 2 * math.pi), 0.5)
    v = nt.math('ADD', nt.math('DIVIDE', nt.math('ARCSINE', s.outputs[2]), math.pi), 0.5)
    return nt.n('ShaderNodeCombineXYZ', {0: u, 1: v}).outputs[0]


def tree(ob, name):
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    m.node_tree.nodes.clear()
    ob.data.materials.append(m)
    return m, NT(m.node_tree)


def dot(nt, a, b):
    return nt.n('ShaderNodeVectorMath', {0: a, 1: b}, operation='DOT_PRODUCT').outputs['Value']


def smooth(nt, x, a, b):
    return nt.n(
        'ShaderNodeMapRange', {0: x, 1: a, 2: b, 3: 0.0, 4: 1.0}, interpolation_type='SMOOTHSTEP'
    ).outputs[0]


def build(shot):
    k = SHOTS[shot]
    s = reset(A.samples, (A.width, A.width * 5 // 8))
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = (
        'AgX - High Contrast'
        if 'AgX - High Contrast'
        in [l.identifier for l in s.view_settings.bl_rna.properties['look'].enum_items]
        else s.view_settings.look
    )
    world_flat(s, 0.0, (0, 0, 0))
    sun = on(*k['sun']).normalized()
    eye = on(k['cam'][0], k['cam'][1], k['cam'][2])
    at = on(k['at'][0], k['at'][1], 1.0) * k['at'][2]
    L = bpy.data.lights.new('sun', 'SUN')
    L.energy = 5.4
    L.angle = 0.0093
    L.color = (1.0, 0.96, 0.90)
    o = bpy.data.objects.new('sun', L)
    o.rotation_euler = sun.to_track_quat('Z', 'Y').to_euler()
    s.collection.objects.link(o)
    c = bpy.data.cameras.new('c')
    c.lens = k['lens']
    c.clip_start = 0.001
    o = bpy.data.objects.new('c', c)
    o.location = eye
    o.rotation_euler = (at - eye).to_track_quat('-Z', 'Y').to_euler()
    s.collection.objects.link(o)
    s.camera = o
    if k['night']:  # keep the limb level and in the upper part of the frame
        z = (eye - at).normalized()
        up = (at.normalized() * 1.0 + on(80, 100)).normalized()
        x = up.cross(z).normalized()
        y = z.cross(x)
        from mathutils import Matrix

        o.rotation_euler = Matrix((x, y, z)).transposed().to_euler()

    # land and sea
    e = ball('earth', 1.0, 512)
    m, nt = tree(e, 'earth')
    uv = lonlat(nt)
    col = picture(nt, uv, 'Albedo.jpg', False).outputs[0]
    sea = picture(nt, uv, 'Ocean.png').outputs[0]
    hgt = picture(nt, uv, 'Bump.jpg').outputs[0]
    cloud = picture(nt, uv, 'Clouds.png').outputs[0]
    seaV = nt.math('GREATER_THAN', nt.n('ShaderNodeSeparateColor', {0: sea}).outputs[0], 0.5)
    land = nt.mix(1.0, col, (1.22, 1.17, 1.10), 'MULTIPLY')
    water = nt.mix(0.55, col, (0.008, 0.030, 0.075))
    base = nt.mix(seaV, land, water)
    wav = nt.n(
        'ShaderNodeTexNoise',
        {'Vector': nt.n('ShaderNodeTexCoord').outputs['Object'], 'Scale': 260.0, 'Detail': 4.0},
    ).outputs[0]
    b1 = nt.n('ShaderNodeBump', {'Strength': 0.75, 'Distance': 0.011, 'Height': hgt})
    b2 = nt.n('ShaderNodeBump', {'Strength': 0.05, 'Distance': 0.002, 'Height': wav, 'Normal': b1.outputs[0]})
    P = nt.n(
        'ShaderNodeBsdfPrincipled',
        {
            'Base Color': base,
            'Roughness': nt.math('SUBTRACT', 0.95, nt.math('MULTIPLY', seaV, 0.62)),
            'Specular IOR Level': nt.math('ADD', 0.05, nt.math('MULTIPLY', seaV, 0.22)),
            'Normal': b2.outputs[0],
        },
    )
    N = nt.n('ShaderNodeNewGeometry').outputs['Normal']
    dark = nt.math('SUBTRACT', 1.0, smooth(nt, dot(nt, N, sun), -0.13, 0.03))
    li = nt.n(
        'ShaderNodeSeparateColor', {0: picture(nt, uv, 'night_lights_modified.png').outputs[0]}
    ).outputs[0]
    cl = nt.math('SUBTRACT', 1.0, nt.math('MULTIPLY', cloud, 0.75))
    glow = nt.math('MULTIPLY', nt.math('MULTIPLY', nt.math('POWER', li, 1.7), dark), cl)
    E = nt.n(
        'ShaderNodeEmission',
        {
            0: nt.mix(smooth(nt, li, 0.25, 0.95), (1.0, 0.50, 0.17), (1.0, 0.86, 0.66)),
            1: nt.math('MULTIPLY', glow, 7.5),
        },
    )
    moon = nt.n(
        'ShaderNodeEmission',
        {
            0: nt.mix(1.0, base, (0.10, 0.15, 0.30), 'MULTIPLY'),
            1: nt.math('MULTIPLY', dark, 0.16 if k['night'] else 0.02),
        },
    )
    nt.n(
        'ShaderNodeOutputMaterial',
        {
            0: nt.n(
                'ShaderNodeAddShader',
                {
                    0: nt.n('ShaderNodeAddShader', {0: P.outputs[0], 1: E.outputs[0]}).outputs[0],
                    1: moon.outputs[0],
                },
            ).outputs[0]
        },
    )

    # clouds: a thin shell that casts real shadows on the ground
    e = ball('clouds', 1.0042, 512)
    m, nt = tree(e, 'clouds')
    uv = lonlat(nt)
    cv = nt.n('ShaderNodeSeparateColor', {0: picture(nt, uv, 'Clouds.png').outputs[0]}).outputs[0]
    fac = nt.math('POWER', smooth(nt, cv, 0.03, 0.92), 0.95)
    D = nt.n(
        'ShaderNodeBsdfDiffuse',
        {
            0: (0.93, 0.945, 0.96, 1),
            2: nt.n('ShaderNodeBump', {'Strength': 0.55, 'Distance': 0.006, 'Height': cv}).outputs[0],
        },
    )
    N = nt.n('ShaderNodeNewGeometry').outputs['Normal']
    dark = nt.math('SUBTRACT', 1.0, smooth(nt, dot(nt, N, sun), -0.13, 0.03))
    G = nt.n(
        'ShaderNodeEmission',
        {0: (0.10, 0.14, 0.26, 1), 1: nt.math('MULTIPLY', dark, 0.050 if k['night'] else 0.004)},
    )
    nt.n(
        'ShaderNodeOutputMaterial',
        {
            0: nt.n(
                'ShaderNodeMixShader',
                {
                    0: fac,
                    1: nt.n('ShaderNodeBsdfTransparent').outputs[0],
                    2: nt.n('ShaderNodeAddShader', {0: D.outputs[0], 1: G.outputs[0]}).outputs[0],
                },
            ).outputs[0]
        },
    )

    # air: brightness from how close each line of sight passes to the ground, coloured by the sun's height there
    R = 1.034
    e = ball('air', R, 256)
    m, nt = tree(e, 'air')
    g = nt.n('ShaderNodeNewGeometry')
    I = g.outputs['Incoming']
    Pp = g.outputs['Position']
    t = dot(nt, Pp, I)
    foot = nt.n(
        'ShaderNodeVectorMath',
        {0: Pp, 1: nt.n('ShaderNodeVectorMath', {0: I, 'Scale': t}, operation='SCALE').outputs[0]},
        operation='SUBTRACT',
    ).outputs[0]
    h = nt.n('ShaderNodeVectorMath', {0: foot}, operation='LENGTH').outputs['Value']
    over = nt.math('LESS_THAN', h, 1.0)
    mu = dot(
        nt,
        nt.n(
            'ShaderNodeVectorMath',
            {0: nt.n('ShaderNodeMix', {0: over, 4: foot, 5: Pp}, data_type='VECTOR').outputs[1]},
            operation='NORMALIZE',
        ).outputs[0],
        sun,
    )
    out = nt.math(
        'MULTIPLY',
        nt.math('EXPONENT', nt.math('MULTIPLY', nt.math('SUBTRACT', h, 1.0), -165.0)),
        smooth(nt, h, R, R - 0.018),
    )
    inn = nt.math('ADD', nt.math('MULTIPLY', nt.math('POWER', nt.math('MINIMUM', h, 1.0), 13.0), 0.44), 0.012)
    dens = nt.n('ShaderNodeMix', {0: over, 2: out, 3: inn}).outputs[0]
    lit = nt.n(
        'ShaderNodeMix', {0: over, 2: smooth(nt, mu, -0.20, 0.20), 3: smooth(nt, mu, -0.09, 0.24)}
    ).outputs[0]
    tint = nt.mix(smooth(nt, mu, -0.10, 0.20), (1.0, 0.34, 0.10), (0.20, 0.45, 1.0))
    air = nt.n('ShaderNodeEmission', {0: tint, 1: nt.math('MULTIPLY', nt.math('MULTIPLY', dens, lit), 1.15)})
    T = nt.n('ShaderNodeBsdfTransparent')
    if k['night']:
        ag = nt.n(
            'ShaderNodeEmission',
            {
                0: (0.30, 0.95, 0.45, 1),
                1: nt.math(
                    'MULTIPLY',
                    nt.math('MULTIPLY', smooth(nt, h, 1.004, 1.012), smooth(nt, h, 1.019, 1.013)),
                    0.016,
                ),
            },
        )
        air = nt.n('ShaderNodeAddShader', {0: air.outputs[0], 1: ag.outputs[0]})  # airglow
    cam = nt.math(
        'MULTIPLY',
        nt.n('ShaderNodeLightPath').outputs['Is Camera Ray'],
        nt.math('SUBTRACT', 1.0, g.outputs['Backfacing']),
    )
    nt.n(
        'ShaderNodeOutputMaterial',
        {
            0: nt.n(
                'ShaderNodeMixShader',
                {
                    0: cam,
                    1: T.outputs[0],
                    2: nt.n('ShaderNodeAddShader', {0: T.outputs[0], 1: air.outputs[0]}).outputs[0],
                },
            ).outputs[0]
        },
    )
    e.visible_shadow = False

    # stars: invented positions, not a sky chart
    r = random.Random(4)
    v, f = [], []
    q = (at - eye).normalized()
    for _ in range(5200):
        d = Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, 1))).normalized()
        if d.dot(q) < 0.55:
            continue
        x = d.orthogonal().normalized()
        y = d.cross(x)
        w = 0.018 * (0.5 + r.random() ** 5 * 2.2)
        p = eye + d * 60
        n = len(v)
        v += [tuple(p + x * w), tuple(p + y * w), tuple(p - x * w), tuple(p - y * w)]
        f.append((n, n + 1, n + 2, n + 3))
    me = bpy.data.meshes.new('stars')
    me.from_pydata(v, [], f)
    o = bpy.data.objects.new('stars', me)
    s.collection.objects.link(o)
    m, nt = tree(o, 'stars')
    nt.n(
        'ShaderNodeOutputMaterial', {0: nt.n('ShaderNodeEmission', {0: (0.85, 0.9, 1, 1), 1: 1.3}).outputs[0]}
    )
    s.cycles.transparent_max_bounces = 16
    s.cycles.max_bounces = 3
    s.view_settings.exposure = 0.55 if k['night'] else 0.45
    im = s.render.image_settings
    im.file_format = 'PNG'
    im.color_mode = 'RGB'
    s.render.filepath = os.path.join(A.out, f'earth_{shot}.png')
    bpy.ops.render.render(write_still=True)
    print(f'[earth] {shot} → {s.render.filepath}', flush=True)


for q in A.shots:
    build(q)
