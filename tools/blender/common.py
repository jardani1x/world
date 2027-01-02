"""Shared helpers for the Blender scripts (Blender 5.x as a Python module: pip install bpy)."""

# math, random and sys also serve the scripts that import * from here
import math  # noqa: F401
import os
import random  # noqa: F401
import sys  # noqa: F401

import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'assets', 'photo')
TMP = os.environ.get('BLENDER_TMP', '/tmp/world-blender')
os.makedirs(TMP, exist_ok=True)


def reset(samples=32, res=(1024, 1024), denoise=True):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = samples
    s.cycles.use_adaptive_sampling = True
    s.cycles.adaptive_threshold = 0.03
    s.cycles.use_denoising = denoise
    s.render.threads_mode = 'AUTO'
    s.render.resolution_x, s.render.resolution_y = res
    s.render.resolution_percentage = 100
    s.render.film_transparent = False
    s.view_settings.view_transform = 'Standard'
    s.world = bpy.data.worlds.new('W')
    return s


def world_flat(scene, value=1.0, color=(1, 1, 1)):
    nt = scene.world.node_tree
    bg = nt.nodes.get('Background') or nt.nodes.new('ShaderNodeBackground')
    out = nt.nodes.get('World Output') or nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(bg.outputs[0], out.inputs[0])
    bg.inputs[0].default_value = (*color, 1)
    bg.inputs[1].default_value = value


class NT:
    """a tiny builder for shader node trees"""

    def __init__(self, tree):
        self.t = tree

    def n(self, kind, inputs=None, **attrs):
        node = self.t.nodes.new(kind)
        for k, v in attrs.items():
            setattr(node, k, v)
        for k, v in (inputs or {}).items():
            sock = node.inputs[k]
            if hasattr(v, 'is_output'):
                self.t.links.new(v, sock)
            else:
                sock.default_value = v
        return node

    def link(self, a, b):
        self.t.links.new(a, b)

    def math(self, op, a, b=0.0, c=None):
        node = self.t.nodes.new('ShaderNodeMath')
        node.operation = op
        for i, v in enumerate([a, b] + ([c] if c is not None else [])):
            if hasattr(v, 'is_output'):
                self.t.links.new(v, node.inputs[i])
            else:
                node.inputs[i].default_value = v
        return node.outputs[0]

    def mix(self, f, a, b, mode='MIX'):
        node = self.t.nodes.new('ShaderNodeMix')
        node.data_type = 'RGBA'
        node.blend_type = mode
        node.clamp_factor = True
        for sock, v in ((node.inputs[0], f), (node.inputs[6], a), (node.inputs[7], b)):
            if hasattr(v, 'is_output'):
                self.t.links.new(v, sock)
            elif isinstance(v, (int, float)):
                sock.default_value = v
            else:
                sock.default_value = (*v[:3], 1)
        return node.outputs[2]

    def ramp(self, fac, stops):
        node = self.t.nodes.new('ShaderNodeValToRGB')
        self.t.links.new(fac, node.inputs[0])
        cr = node.color_ramp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for e, (p, c) in zip(cr.elements, stops):
            e.position = p
            e.color = (c, c, c, 1) if isinstance(c, (int, float)) else (*c[:3], 1)
        return node.outputs[0]


def tile_noise(nt, size_u, size_v, scale=1.0, detail=6.0, rough=0.55, seed=0.0, axes='xz'):
    """fractal noise that repeats exactly every size_u x size_v metres (4D noise on a torus)"""
    pos = nt.n('ShaderNodeNewGeometry').outputs['Position']
    sep = nt.n('ShaderNodeSeparateXYZ', {0: pos})
    u = sep.outputs['XYZ'.index(axes[0].upper())]
    v = sep.outputs['XYZ'.index(axes[1].upper())]
    au = nt.math('MULTIPLY', u, 2 * math.pi / size_u)
    av = nt.math('MULTIPLY', v, 2 * math.pi / size_v)
    ru = size_u / (2 * math.pi) * scale
    rv = size_v / (2 * math.pi) * scale
    c = nt.n(
        'ShaderNodeCombineXYZ',
        {
            0: nt.math('ADD', nt.math('MULTIPLY', nt.math('COSINE', au), ru), seed),
            1: nt.math('MULTIPLY', nt.math('SINE', au), ru),
            2: nt.math('MULTIPLY', nt.math('COSINE', av), rv),
        },
    )
    w = nt.math('MULTIPLY', nt.math('SINE', av), rv)
    node = nt.n(
        'ShaderNodeTexNoise',
        {'Vector': c.outputs[0], 'W': w, 'Scale': 1.0, 'Detail': detail, 'Roughness': rough},
        noise_dimensions='4D',
    )
    return node.outputs[0]


def material(name, color, index=0, build=None):
    """a plain diffuse-ish material; build(nt) may return a colour socket; index marks what the live map does with it"""
    m = bpy.data.materials.new(name)
    m.pass_index = index
    if hasattr(m, 'use_nodes') and not m.node_tree:
        m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    nt = NT(t)
    b = nt.n('ShaderNodeBsdfPrincipled', {'Roughness': 1.0, 'Specular IOR Level': 0.0, 'Metallic': 0.0})
    nt.n('ShaderNodeOutputMaterial', {0: b.outputs[0]})
    col = build(nt) if build else None
    if col is not None:
        nt.link(col, b.inputs['Base Color'])
    else:
        b.inputs['Base Color'].default_value = (*color, 1)
    return m


class Boxes:
    """collects boxes / quads per material and makes one mesh object per material"""

    def __init__(self):
        self.d = {}

    def box(self, m, x0, x1, y0, y1, z0, z1):
        v, f = self.d.setdefault(m, ([], []))
        o = len(v)
        v += [
            (x0, y0, z0),
            (x1, y0, z0),
            (x1, y1, z0),
            (x0, y1, z0),
            (x0, y0, z1),
            (x1, y0, z1),
            (x1, y1, z1),
            (x0, y1, z1),
        ]
        f += [
            (o, o + 3, o + 2, o + 1),
            (o + 4, o + 5, o + 6, o + 7),
            (o, o + 1, o + 5, o + 4),
            (o + 1, o + 2, o + 6, o + 5),
            (o + 2, o + 3, o + 7, o + 6),
            (o + 3, o, o + 4, o + 7),
        ]

    def quad(self, m, pts):
        v, f = self.d.setdefault(m, ([], []))
        o = len(v)
        v += [tuple(p) for p in pts]
        f.append(tuple(range(o, o + len(pts))))

    def build(self, bevel=0.0):
        for m, (v, f) in self.d.items():
            me = bpy.data.meshes.new(m.name)
            me.from_pydata(v, [], f)
            me.update()
            me.materials.append(m)
            ob = bpy.data.objects.new(m.name, me)
            bpy.context.scene.collection.objects.link(ob)
            if bevel:
                b = ob.modifiers.new('b', 'BEVEL')
                b.width = bevel
                b.segments = 1
                b.limit_method = 'ANGLE'


def ortho_camera(scene, loc, rot, width):
    c = bpy.data.cameras.new('C')
    c.type = 'ORTHO'
    c.ortho_scale = width
    c.clip_end = 500
    o = bpy.data.objects.new('C', c)
    o.location = loc
    o.rotation_euler = rot
    scene.collection.objects.link(o)
    scene.camera = o
    return o


def render_passes(scene, tag):
    """render and return {'color','ao','normal','index','alpha','combined'} as float arrays, top row first"""
    import OpenEXR

    vl = scene.view_layers[0]
    vl.use_pass_diffuse_color = True
    vl.use_pass_ambient_occlusion = True
    vl.use_pass_normal = True
    vl.use_pass_material_index = True
    vl.use_pass_combined = True
    im = scene.render.image_settings
    try:
        im.media_type = 'MULTI_LAYER_IMAGE'
    except Exception:
        pass
    im.file_format = 'OPEN_EXR_MULTILAYER'
    im.color_depth = '32'
    p = os.path.join(TMP, tag + '.exr')
    scene.render.filepath = p
    bpy.ops.render.render(write_still=True)
    chans = {}
    with OpenEXR.File(p) as f:
        for part in f.parts:
            for name, c in part.channels.items():
                chans[name.split('.', 1)[-1]] = np.array(c.pixels)  # drop the view-layer name

    def get(key):
        if key in chans:
            return chans[key]
        parts = [chans[f'{key}.{c}'] for c in ('X', 'Y', 'Z') if f'{key}.{c}' in chans] or [
            chans[f'{key}.{c}'] for c in 'RGB' if f'{key}.{c}' in chans
        ]
        return np.dstack(parts) if len(parts) > 1 else parts[0] if parts else None

    comb = get('Combined')
    return {
        'color': get('Diffuse Color')[..., :3],
        'ao': get('Ambient Occlusion')[..., :3],
        'normal': get('Normal'),
        'index': get('Material Index'),
        'combined': comb,
        'alpha': comb[..., 3] if comb.shape[-1] == 4 else None,
    }


def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def lin(x):
    return np.where(x <= 0.04045, x / 12.92, np.power((x + 0.055) / 1.055, 2.4))


def to8(x):
    return (np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8)


def save(img8, path, quality=84, sizes=None, alpha=100):
    from PIL import Image

    im = Image.fromarray(img8)
    for size, p in (sizes or {None: path}).items():
        i = (
            im
            if size is None or im.width == size
            else im.resize((size, round(size * im.height / im.width)), Image.LANCZOS)
        )
        os.makedirs(os.path.dirname(p), exist_ok=True)
        i.save(p, quality=quality, method=6, alpha_quality=alpha)
