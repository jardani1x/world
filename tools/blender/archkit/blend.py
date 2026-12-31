"""From the kit's faces to Blender objects with physically based materials."""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]

import bpy
import numpy as np
from common import NT, ROOT
from parts import CLEAR, LAMP, PANE, SOLID, SPAN

NAMES = 'plaster concrete brick stone paint wood boards steel felt mosaic fabric iron floor goods clay slate'.split()
LIB = os.path.join(ROOT, 'library', 'materials')
GLASS = 7  # material index kit.py reads as "seen through a window"
CLOTH = [(0.42, 0.40, 0.36), (0.30, 0.29, 0.27), (0.20, 0.16, 0.12), (0.34, 0.33, 0.35), (0.38, 0.30, 0.22)]


def pane_colour(rgb):
    """what a pane shows from far off: a dim room, or the cloth in front of it"""
    return (0.030 + 0.030 * rgb[2], 0.038 + 0.032 * rgb[2], 0.046 + 0.032 * rgb[2])


def split_panes(faces):
    """for the baked picture: blinds and curtains as faces of their own (close up the shader hangs them behind the glass)"""
    out = []
    for m, p, n, uv, o in faces:
        out.append((m, p, n, uv, o))
        if m.kind != PANE or m.rgb[0] < 0.25 or abs(n[1]) < 0.9:
            continue
        c = CLOTH[int(m.rgb[1] * 4.999)]
        x0, x1, z0, z1, y = p[0][0], p[2][0], p[0][2], p[2][2], p[0][1] - 0.004
        k = m.rgb[0]
        parts = (
            [(x0, x1, z1 - (z1 - z0) * (0.15 + (k - 0.25) * 3.2), z1)]
            if k < 0.5
            else [
                (x0, x0 + (x1 - x0) * (0.1 + (k - 0.5) * 1.5), z0, z1),
                (x1 - (x1 - x0) * (0.1 + (k - 0.5) * 1.5), x1, z0, z1),
            ]
        )
        for a, b, u, v in parts:
            q = m.of(rgb=c, kind=100)
            out.append((q, [(a, y, u), (b, y, u), (b, y, v), (a, y, v)], n, [(0, 0)] * 4, o))
    return out


def _image(name, kind, colour):
    f = f'{LIB}/{name}/{name}_{kind}.jpg'
    im = bpy.data.images.load(f, check_existing=True)
    im.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
    return im


def material(layer, kind, bake=False):
    """one per surface and kind; the part's own colour is a colour attribute, so a whole building needs a dozen materials"""
    name = (
        f'ak_{NAMES[layer]}'
        + ('', '_pane', '_clear', '_lamp', '_inside')[kind if kind < 5 else 0]
        + ('_cloth' if kind == 100 else '')
        + ('_bake' if bake else '')
    )
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.pass_index = 0 if kind == SOLID else GLASS
    t = m.node_tree
    t.nodes.clear()
    nt = NT(t)
    b = nt.n('ShaderNodeBsdfPrincipled')
    nt.n('ShaderNodeOutputMaterial', {0: b.outputs[0]})
    col = nt.n('ShaderNodeAttribute', attribute_name='col').outputs['Color']
    if kind in (PANE, CLEAR, LAMP, 100):
        nt.link(col, b.inputs['Base Color'])
        b.inputs['Roughness'].default_value = 1.0 if bake else 0.05 if kind != LAMP else 0.4
        b.inputs['Specular IOR Level'].default_value = 0.0 if bake else 0.7
        if kind == CLEAR and not bake:
            b.inputs['Transmission Weight'].default_value = 1.0
            b.inputs['IOR'].default_value = 1.02
            b.inputs['Roughness'].default_value = 0.0
        if kind == LAMP and not bake:
            nt.link(col, b.inputs['Emission Color'])
            b.inputs['Emission Strength'].default_value = 6
        return m
    uv = nt.n('ShaderNodeUVMap', uv_map='uv').outputs[0]
    n = NAMES[layer]
    a = nt.n('ShaderNodeTexImage', {'Vector': uv}, image=_image(n, 'albedo', True))
    nt.link(
        nt.mix(1.0, nt.mix(1.0, a.outputs[0], col, 'MULTIPLY'), (2.0, 2.0, 2.0), 'MULTIPLY'),
        b.inputs['Base Color'],
    )
    if bake:
        b.inputs['Roughness'].default_value = 1.0
        b.inputs['Specular IOR Level'].default_value = 0.0
    else:
        o = nt.n(
            'ShaderNodeSeparateColor',
            {0: nt.n('ShaderNodeTexImage', {'Vector': uv}, image=_image(n, 'orm', False)).outputs[0]},
        )
        nt.link(o.outputs[1], b.inputs['Roughness'])
        nt.link(o.outputs[2], b.inputs['Metallic'])
    nm = nt.n(
        'ShaderNodeNormalMap',
        {'Color': nt.n('ShaderNodeTexImage', {'Vector': uv}, image=_image(n, 'normal', False)).outputs[0]},
        uv_map='uv',
    )
    nt.link(nm.outputs[0], b.inputs['Normal'])
    return m


def mesh(faces, name='part', bake=False, tint=(1, 1, 1), collection=None):
    """one object for all faces, a material slot for each surface"""
    if bake:
        faces = split_panes(faces)
    v = np.array([p for f in faces for p in f[1]], np.float32)
    n = len(faces)
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.ravel())
    me.loops.add(n * 4)
    me.loops.foreach_set('vertex_index', np.arange(n * 4))
    me.polygons.add(n)
    me.polygons.foreach_set('loop_start', np.arange(n) * 4)
    slots, which = [], []
    for m, *_ in faces:
        k = (m.layer, m.kind)
        if k not in slots:
            slots.append(k)
        which.append(slots.index(k))
    for k in slots:
        me.materials.append(material(*k, bake))
    me.polygons.foreach_set('material_index', which)
    me.update(calc_edges=True)
    uv = me.uv_layers.new(name='uv')
    uv.data.foreach_set(
        'uv',
        np.array(
            [[q[0] / SPAN[f[0].layer], q[1] / SPAN[f[0].layer]] for f in faces for q in f[3]], np.float32
        ).ravel(),
    )
    col = me.attributes.new('col', 'FLOAT_COLOR', 'CORNER')
    c = []
    for m, *_ in faces:
        rgb = (
            pane_colour(m.rgb)
            if m.kind == PANE
            else [a * b for a, b in zip(m.rgb, tint)]
            if m.tint
            else m.rgb
        )
        c += [(*rgb, 1)] * 4
    col.data.foreach_set('color', np.array(c, np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def daylight(scene, el=38, az=215, strength=1.0):
    """a clear sky with its sun; az clockwise from north (+y)"""
    import math

    nt = scene.world.node_tree
    nt.nodes.clear()
    sky = nt.nodes.new('ShaderNodeTexSky')
    for k in ('MULTIPLE_SCATTERING', 'NISHITA'):
        try:
            sky.sky_type = k
            break
        except TypeError:
            continue
    sky.sun_elevation = math.radians(el)
    sky.sun_rotation = math.radians(az)
    sky.sun_intensity = 0.6
    bg = nt.nodes.new('ShaderNodeBackground')
    out = nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(sky.outputs[0], bg.inputs[0])
    nt.links.new(bg.outputs[0], out.inputs[0])
    bg.inputs[1].default_value = 0.055 * strength
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'


def camera(scene, at, to, lens=35):
    from mathutils import Vector

    c = bpy.data.cameras.new('cam')
    c.lens = lens
    c.clip_end = 3000
    o = bpy.data.objects.new('cam', c)
    o.location = at
    o.rotation_euler = (Vector(to) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(o)
    scene.camera = o
    return o
