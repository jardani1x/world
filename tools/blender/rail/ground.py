"""The picture sheet of track, viaduct and stations: 2048 × 2048, colour, normal, and a third picture with ambient occlusion, roughness
and metal. The ballast is a photograph, so to speak, of real geometry: some thousand modelled stones seen straight from above, and the
whole track with its sleepers and rails once more for the copies that are seen from afar. The rest comes from the surfaces of archkit."""

import math
import os
import sys

import bpy
import numpy as np
from common import NT
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'archkit'))
import surfaces

N = 2048
# place on the sheet (dots from the top left), and the metres it covers: (x, y, wide, high, metres along u, metres along v)
AREA = dict(
    ballast=(0, 0, 1024, 1024, 2.5, 2.5),
    far=(1024, 0, 640, 1024, 3.4, 5.0),
    wall=(0, 1024, 1024, 512, 10.0, 5.0),
    face=(0, 1536, 1024, 256, 10.0, 2.5),
    floor=(1024, 1024, 512, 512, 2.4, 2.4),
    sheeting=(1536, 1024, 256, 256, 1.0, 1.0),
    louvre=(1792, 1024, 256, 256, 1.2, 1.2),
    tactile=(1536, 1280, 256, 128, 0.6, 0.3),
    mesh=(1664, 0, 384, 384, 1.0, 1.0),
)
GUT = 24  # dots round an area that repeat what lies on its other side, so that small copies of the sheet do not bleed
PATCH = {
    k: ((1664 + 64 * (i % 6), 400 + 64 * (i // 6)), *v)
    for i, (k, v) in enumerate(
        dict(
            plain=(1.0, 0.62, 0.0),
            paint=(1.0, 0.38, 0.0),
            steel=(1.0, 0.30, 0.90),
            zinc=(1.0, 0.46, 0.80),
            shiny=(1.0, 0.16, 1.0),
            rust=(1.0, 0.85, 0.10),
            glassy=(1.0, 0.05, 0.0),
            rubber=(1.0, 0.90, 0.0),
            lamp=(1.0, 0.50, 0.0),  # shines: its ambient occlusion is 0, which marks it
        ).items()
    )
}


def spot(name, u, v):
    """metres within an area → place on the sheet; u and v must stay within what it covers"""
    x, y, w, h, a, b = AREA[name]
    return (x + GUT + u / a * (w - 2 * GUT)) / N, 1 - (y + h - GUT - v / b * (h - 2 * GUT)) / N


def patch(name):
    (x, y), *_ = PATCH[name]
    return (x + 32) / N, 1 - (y + 32) / N


# ---------------------------------------------------------------- stones
def stones(wide, long, seed=3, size=0.052, keep=lambda x, y: 0.0):
    """modelled stones in three layers over wide × long metres, repeating at the edges; keep(x, y): how high the bed lies there"""
    r = np.random.default_rng(seed)
    shapes = []
    for i in range(14):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1)
        o = bpy.context.object
        me = o.data
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        for _ in range(9):  # cut off by planes, as broken rock is
            d = r.normal(size=3)
            d /= np.linalg.norm(d)
            over = np.maximum(0, co @ d - r.uniform(0.5, 0.86))
            co -= over[:, None] * d
        co *= r.uniform(0.7, 1.15, 3) * (1, 0.85, 0.72)
        me.vertices.foreach_set('co', co.ravel())
        me.update()
        o.hide_render = True
        shapes.append(me)
    made = []
    n = int(wide * long / size**2 * 3.2)
    for i in range(n):
        x, y, z = r.uniform(0, wide), r.uniform(0, long), r.uniform(-0.06, 0.0)
        s = size * r.uniform(0.34, 0.66)
        turn = r.uniform(0, 2 * math.pi, 3)
        me = shapes[r.integers(len(shapes))]
        shade = r.random()
        for dx in (0, wide) if x < 0.12 else (0, -wide) if x > wide - 0.12 else (0,):
            for dy in (0, long) if y < 0.12 else (0, -long) if y > long - 0.12 else (0,):
                o = bpy.data.objects.new('s', me)
                o.location = (x + dx, y + dy, z + keep((x + dx) % wide, (y + dy) % long))
                o.rotation_euler = turn
                o.scale = (s, s, s)
                o.color = (shade, r.random(), 0, 1)
                bpy.context.scene.collection.objects.link(o)
                made.append(o)
    return made


def passes(folder, name, mid, wide, long, w, h):
    """straight from above: colour, normal and how deep in the shade each dot lies"""
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.samples, s.cycles.use_denoising, s.cycles.max_bounces = 20, False, 0
    s.view_settings.view_transform = 'Raw'
    s.render.resolution_x, s.render.resolution_y = w, h
    cam = bpy.data.cameras.new('top')
    cam.type, cam.ortho_scale = 'ORTHO', max(wide, long)
    o = bpy.data.objects.new('top', cam)
    o.location = (*mid, 4)
    s.collection.objects.link(o)
    s.camera = o
    out = {}
    for kind in ('colour', 'normal', 'shade'):
        for m in bpy.data.materials:
            if 'kind' in m:
                sock = m.node_tree.nodes['E'].inputs[0]
                [m.node_tree.links.remove(link) for link in list(sock.links)]
                m.node_tree.links.new(m.node_tree.nodes[kind].outputs[0], sock)
        f = os.path.join(folder, f'{name}_{kind}.png')
        s.render.filepath = f
        s.render.image_settings.file_format, s.render.image_settings.color_mode = 'PNG', 'RGB'
        bpy.ops.render.render(write_still=True)
        out[kind] = np.asarray(Image.open(f).convert('RGB'), np.float32) / 255
    bpy.data.objects.remove(o)
    return out


def bare(name, rgb, vary=0.0, grain=0.0, rough=0.9, metal=0.0, tones=None):
    """a material for those pictures: shows its colour, its normal or its shade instead of light"""
    m = bpy.data.materials.new(name)
    m['kind'], m['rough'], m['metal'] = name, rough, metal
    t = m.node_tree
    t.nodes.clear()
    nt = NT(t)
    e = nt.n('ShaderNodeEmission')
    e.name = 'E'
    nt.n('ShaderNodeOutputMaterial', {0: e.outputs[0]})
    info = nt.n('ShaderNodeObjectInfo')
    if tones:
        ramp = nt.n('ShaderNodeValToRGB', {0: info.outputs['Random']})
        c = ramp.color_ramp
        c.interpolation = 'LINEAR'
        while len(c.elements) < len(tones):
            c.elements.new(0.5)
        for el, (at, col) in zip(c.elements, tones):
            el.position, el.color = at, (*col, 1)
        base = ramp.outputs[0]
    else:
        base = nt.n('ShaderNodeRGB')
        base.outputs[0].default_value = (*rgb, 1)
        base = base.outputs[0]
    geo = nt.n('ShaderNodeNewGeometry')
    noise = nt.n('ShaderNodeTexNoise', {'Vector': geo.outputs['Position'], 'Scale': 38.0, 'Detail': 6.0})
    k = nt.math('MULTIPLY_ADD', noise.outputs[0], grain * 2, 1 - grain)
    mul = nt.n('ShaderNodeVectorMath', {0: base}, operation='SCALE')
    nt.link(k, mul.inputs['Scale'])
    mul.name = 'colour'
    nor = nt.n('ShaderNodeVectorMath', {0: geo.outputs['Normal']}, operation='MULTIPLY_ADD')
    nor.inputs[1].default_value = nor.inputs[2].default_value = (0.5, 0.5, 0.5)
    nor.name = 'normal'
    ao = nt.n('ShaderNodeAmbientOcclusion', {'Distance': 0.10}, samples=12)
    ao.name = 'shade'
    return m


STONE = [
    (0.0, (0.21, 0.20, 0.185)),
    (0.25, (0.34, 0.325, 0.30)),
    (0.5, (0.46, 0.445, 0.42)),
    (0.72, (0.39, 0.35, 0.30)),
    (0.9, (0.56, 0.55, 0.53)),
    (1.0, (0.33, 0.27, 0.205)),
]


def beds(folder, track):
    """renders the two pictures of the bed. track: puts sleepers and rails into the scene (from track.py)"""
    from common import reset

    got = {}
    for name in ('ballast', 'far'):
        reset(16)
        for m in list(bpy.data.materials):
            bpy.data.materials.remove(m)
        rock = bare('rock', (0.5, 0.5, 0.5), grain=0.22, tones=STONE)
        x, y, w, h, a, b = AREA[name]
        pad = lambda metres, dots: metres * dots / (dots - 2 * GUT)
        W, L = pad(a, w), pad(b, h)
        if name == 'ballast':
            obs = stones(a, b)
            mid = (a / 2, b / 2)
        else:
            obs = stones(a, 2.5, 5)
            obs += [o.copy() for o in obs]
            for o in obs[len(obs) // 2 :]:
                o.location[1] += 2.5
                bpy.context.scene.collection.objects.link(o)
            mid = (a / 2, b / 2)
            track(a / 2)
        for o in obs:
            if not o.data.materials:
                o.data.materials.append(rock)
        bpy.ops.mesh.primitive_plane_add(size=20, location=(0, 0, -0.11))
        bpy.context.object.data.materials.append(rock)
        got[name] = passes(folder, name, mid, W, L, w, h)
    return got


# ---------------------------------------------------------------- the sheet
def tile(m, name, k=1.0, tint=(1, 1, 1), base=0.5, span=None):
    """a surface of archkit cut to an area. span: metres its picture covers"""
    x, y, w, h, a, b = AREA[name]
    span = span or m['span']
    u = ((np.arange(w) - GUT) / (w - 2 * GUT) * a / span) % 1
    v = ((np.arange(h) - GUT) / (h - 2 * GUT) * b / span) % 1
    j, i = np.meshgrid((v * surfaces.N).astype(int), (u * surfaces.N).astype(int), indexing='ij')
    col = m['shade'][j, i] * base * np.array(tint)
    nor = m['normal'][j, i] * (k, k, 1)
    nor = nor / np.linalg.norm(nor, axis=-1, keepdims=True)
    return dict(colour=col, normal=nor, ao=m['ao'][j, i], rough=m['rough'][j, i], metal=m['metal'][j, i])


def grid(name):
    x, y, w, h, a, b = AREA[name]
    return np.meshgrid((np.arange(w) - GUT) / (w - 2 * GUT) * a, (h - GUT - np.arange(h)) / (h - 2 * GUT) * b)


def relief(t, height, a, w):
    """adds a drawn relief (metres) to a tile's normals"""
    px = a / w
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * px)
    gy = (np.roll(height, 1, 0) - np.roll(height, -1, 0)) / (2 * px)
    n = t['normal'] + np.dstack([-gx, -gy, np.zeros_like(gx)])
    t['normal'] = n / np.linalg.norm(n, axis=-1, keepdims=True)
    return t


def streaks(w, h, seed, n=3.0):
    """water that ran down from the top edge: 0 … 1"""
    r = np.random.default_rng(seed)
    k = np.convolve(r.normal(size=w + 64), np.hanning(7), 'same')[32:-32]
    big = np.convolve(r.normal(size=w + 256), np.hanning(65), 'same')[128:-128]
    k = np.clip((k / k.std() + big / big.std() * 1.1) / 2.2, 0, 2.2)
    reach = 0.25 + 0.75 * np.clip(big / big.std() * 0.5 + 0.5, 0, 1)
    v = np.arange(h)[:, None] / h
    return np.clip(k[None] * np.exp(-(v / reach[None]) * n / 1.6), 0, 1)


def build(folder, track):
    col, nor = np.full((N, N, 3), 0.5, np.float32), np.zeros((N, N, 3), np.float32)
    nor[..., 2] = 1
    orm = np.zeros((N, N, 3), np.float32) + (1, 0.8, 0)

    def put(name, t):
        x, y, w, h, *_ = AREA[name]
        col[y : y + h, x : x + w] = np.clip(t['colour'], 0, 1)
        nor[y : y + h, x : x + w] = t['normal']
        orm[y : y + h, x : x + w] = np.dstack([t['ao'], t['rough'], t['metal']])

    for name, t in beds(folder, track).items():
        n = t['normal'] * 2 - 1
        n /= np.maximum(1e-3, np.linalg.norm(n, axis=-1, keepdims=True))
        lum = t['colour'].mean(-1)
        ao = np.clip(t['shade'].mean(-1) * 1.1, 0.12, 1)
        rough, metal = np.full(lum.shape, 0.92), np.zeros(lum.shape)
        if name == 'far':  # the worn tops of the rails
            X, _ = grid('far')
            top = np.abs(np.abs(X - 1.7) - 0.7525) < 0.026
            rough, metal = np.where(top, 0.28, rough), np.where(top, 1.0, metal)
        put(name, dict(colour=t['colour'], normal=n, ao=ao, rough=rough, metal=metal))

    con = surfaces.concrete()
    t = tile(con, 'wall', 0.9, (1.0, 0.985, 0.955), 0.43)
    X, Y = grid('wall')
    dirt = surfaces.noise(501, 1, 9, 1.3)[::2, :][:512]
    t['colour'] *= (1 - 0.10 * np.clip(dirt, -1, 2))[..., None]
    put('wall', t)
    t = tile(con, 'face', 0.9, (1.0, 0.985, 0.955), 0.45)
    X, Y = grid('face')
    w, h = AREA['face'][2:4]
    joint = np.exp(-((((X + 1.25) % 2.5 - 1.25) / 0.012) ** 2))
    run = streaks(w, h, 7)
    t['colour'] *= ((1 - 0.55 * run) * (1 - 0.6 * joint))[..., None] * (1, 1, 1)
    t = relief(t, -0.012 * joint, AREA['face'][4], w)
    put('face', t)

    t = tile(surfaces.floor(), 'floor', 1, (1.0, 0.98, 0.95), 0.50)
    put('floor', t)
    X, Y = grid('sheeting')
    rib = np.clip(np.cos(X * 2 * math.pi * 5) * 1.6, -1, 1)
    t = tile(surfaces.steel(), 'sheeting', 1, base=0.78)
    t['metal'] = t['metal'] * 0.1
    t['ao'] = t['ao'] * (0.86 + 0.14 * rib)
    put('sheeting', relief(t, rib * 0.016, 1.0, 256 - 2 * GUT))
    X, Y = grid('louvre')
    f = (Y * 10) % 1
    t = tile(surfaces.steel(), 'louvre', 1, base=0.62)
    t['colour'] *= (0.25 + 0.75 * np.clip(f * 2.2, 0, 1))[..., None]
    t['ao'] = 0.35 + 0.65 * f
    t['normal'] = np.dstack([np.zeros_like(f), np.where(f > 0.12, 0.55, -0.4), np.where(f > 0.12, 0.83, 0.9)])
    put('louvre', t)
    X, Y = grid('tactile')
    d = np.hypot((X % 0.06) - 0.03, (Y % 0.06) - 0.03)
    dome = np.clip(1 - (d / 0.018) ** 2, 0, 1) ** 0.5
    t = dict(
        colour=np.ones((128, 256, 3)) * (0.86, 0.62, 0.06),
        normal=np.dstack([0 * X, 0 * X, 0 * X + 1]),
        ao=0.8 + 0.2 * dome,
        rough=0 * X + 0.6,
        metal=0 * X,
    )
    put('tactile', relief(t, dome * 0.005, 0.6, 256 - 2 * GUT))
    X, Y = grid('mesh')
    f = np.maximum(np.abs((X * 20) % 1 - 0.5), np.abs((Y * 20) % 1 - 0.5)) * 2
    t = tile(surfaces.steel(), 'mesh', 1, base=0.55)
    t['colour'] *= np.where(f > 0.7, 1, 0.16)[..., None]
    t['ao'] = np.where(f > 0.7, 1, 0.4)
    put('mesh', t)
    for name, ((x, y), shade, rough, metal) in PATCH.items():
        col[y : y + 64, x : x + 64] = shade
        orm[y : y + 64, x : x + 64] = (name != 'lamp', rough, metal)
    srgb = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.maximum(col, 1e-6) ** (1 / 2.4) - 0.055)
    for a, k in ((srgb, 'colour'), (orm, 'orm'), (nor * 0.5 + 0.5, 'normal')):
        Image.fromarray(np.round(np.clip(a, 0, 1) * 255).astype(np.uint8)).save(
            os.path.join(folder, f'line_{k}.png')
        )
