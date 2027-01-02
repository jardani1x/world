"""Singapore's railway for the site: three trains, track, viaduct and stations. Blender 5.3 as a Python module (pip install bpy==5.3.1).

    python3 tools/blender/rail trains [--out FOLDER] [--preview FOLDER] [--only VIEW,…] [--quick]
    python3 tools/blender/rail track  …
    python3 tools/blender/rail station …

Writes FOLDER/NAME_raw.glb and the picture sheets; next: node tools/models/optimise.mjs rail FOLDER → assets/photo/rail/.
Sizes are metres, +Y is up in the files, all transforms are applied. --preview renders pictures, --quick leaves out the light indoors."""

import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE), os.path.join(os.path.dirname(HERE), 'buses')]

import bpy
import ground
import numpy as np
import paint
import station
import track
import trains
from common import NT, TMP, reset
from indoors import light
from mathutils import Vector


def merge(kit):
    """plain materials become patches on the picture sheet, so that a car is three things to draw: sheet, inside, glass"""
    out = {}
    for (part, mat), tris in kit.data.items():
        if mat in paint.PATCH:
            uv = (paint.patch(mat),) * 3
            tris = [(p, n, uv, c) for p, n, _, c in tris]
            mat = 'sheet'
        elif mat == 'livery':
            mat = 'sheet'
        out.setdefault(f'{part}_{mat}', []).extend(tris)
    return out


def mesh(name, tris):
    n = len(tris)
    co = np.array([p for t in tris for p in t[0]], np.float32)
    no = np.array([p for t in tris for p in t[1]], np.float32)
    uv = np.array([p for t in tris for p in t[2]], np.float32)
    me = bpy.data.meshes.new(name)
    me.vertices.add(n * 3)
    me.vertices.foreach_set('co', co.ravel())
    me.loops.add(n * 3)
    me.loops.foreach_set('vertex_index', np.arange(n * 3, dtype=np.int32))
    me.polygons.add(n)
    me.polygons.foreach_set('loop_start', np.arange(n, dtype=np.int32) * 3)
    if name.endswith(('sheet', 'kit', 'sign')):
        me.uv_layers.new(name='UVMap').data.foreach_set('uv', uv.ravel())
    if name.endswith(('kit', 'clear')):
        tone = np.repeat(np.clip(np.array([t[3] for t in tris], np.float32) / 1.3, 0, 1), 3, 0)
        a = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('color', np.hstack([tone, np.ones((n * 3, 1), np.float32)]).ravel())
        me.color_attributes.active_color = a
        me.color_attributes.render_color_index = 0
    if name.endswith('inside'):
        tone = np.repeat(np.array([t[3] for t in tris], np.float32), 3, 0)
        a = me.color_attributes.new('tone', 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('color', np.hstack([tone, np.ones((n * 3, 1), np.float32)]).ravel())
    me.update()
    assert not me.validate(), (name, 'faces that Blender repaired')
    me.polygons.foreach_set('use_smooth', np.ones(n, bool))
    me.normals_split_custom_set(no / np.maximum(1e-9, np.linalg.norm(no, axis=1, keepdims=True)))
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def sheet_material(sheet, tint=False):
    m = bpy.data.materials.new(os.path.basename(sheet))
    t = m.node_tree
    t.nodes.clear()
    nt = NT(t)
    p = nt.n('ShaderNodeBsdfPrincipled')
    nt.n('ShaderNodeOutputMaterial', {0: p.outputs[0]})
    im = {
        k: bpy.data.images.load(f'{sheet}_{k}.png', check_existing=True) for k in ('colour', 'orm', 'normal')
    }
    im['orm'].colorspace_settings.name = im['normal'].colorspace_settings.name = 'Non-Color'
    tex = {k: nt.n('ShaderNodeTexImage', image=i).outputs[0] for k, i in im.items()}
    if tint:  # the colour of each part comes with its corners (stored ÷ 1.3)
        v = nt.n('ShaderNodeVertexColor', layer_name='Color').outputs[0]
        k = nt.n('ShaderNodeVectorMath', {0: v}, operation='SCALE')
        k.inputs['Scale'].default_value = 1.3
        col = nt.n('ShaderNodeVectorMath', {0: tex['colour'], 1: k.outputs[0]}, operation='MULTIPLY').outputs[
            0
        ]
    else:
        col = tex['colour']
    nt.link(col, p.inputs['Base Color'])
    s = nt.n('ShaderNodeSeparateColor', {0: tex['orm']})
    nt.link(s.outputs[1], p.inputs['Roughness'])
    nt.link(s.outputs[2], p.inputs['Metallic'])
    nt.link(nt.n('ShaderNodeNormalMap', {'Color': tex['normal']}).outputs[0], p.inputs['Normal'])
    p.inputs['Coat Weight'].default_value = 0 if tint else 0.6
    p.inputs['Coat Roughness'].default_value = 0.05
    return m


def indoors_material():
    m = bpy.data.materials.new('inside')
    t = m.node_tree
    t.nodes.clear()
    nt = NT(t)
    c = nt.n('ShaderNodeVertexColor', layer_name='tone')
    e = nt.n('ShaderNodeEmission', {0: c.outputs[0], 1: 0.0})
    p = nt.n('ShaderNodeBsdfPrincipled', {'Base Color': c.outputs[0], 'Roughness': 0.5})
    nt.n(
        'ShaderNodeOutputMaterial',
        {0: nt.n('ShaderNodeAddShader', {0: p.outputs[0], 1: e.outputs[0]}).outputs[0]},
    )
    return m


def glass_material(k=0.62):
    m = bpy.data.materials.new('glass')
    t = m.node_tree
    t.nodes.clear()
    nt = NT(t)
    a = nt.n('ShaderNodeBsdfTransparent', {0: (k, k * 1.03, k * 1.02, 1)})
    g = nt.n('ShaderNodeBsdfGlossy', {'Roughness': 0.01})
    f = nt.n('ShaderNodeFresnel', {0: 1.5})
    nt.n(
        'ShaderNodeOutputMaterial',
        {0: nt.n('ShaderNodeMixShader', {0: f.outputs[0], 1: a.outputs[0], 2: g.outputs[0]}).outputs[0]},
    )
    return m


def scene_light(elevation=40, turn=215, strength=0.14):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.samples, s.cycles.use_denoising = 32, True
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = 'AgX - Medium High Contrast'
    w = s.world.node_tree
    w.nodes.clear()
    nt = NT(w)
    sky = nt.n(
        'ShaderNodeTexSky',
        sky_type='MULTIPLE_SCATTERING',
        sun_elevation=math.radians(elevation),
        sun_rotation=math.radians(turn),
        sun_intensity=0.5,
    )
    nt.n(
        'ShaderNodeOutputWorld',
        {0: nt.n('ShaderNodeBackground', {0: sky.outputs[0], 1: strength}).outputs[0]},
    )


def shoot(shots, folder, name, only=None):
    s = bpy.context.scene
    cam = bpy.data.cameras.new('c')
    o = bpy.data.objects.new('c', cam)
    s.collection.objects.link(o)
    s.camera = o
    cam.clip_start = 0.03
    for n, (loc, at, lens, res) in shots.items():
        if only and n not in only:
            continue
        o.location = loc
        o.rotation_euler = (Vector(at) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        cam.lens = lens
        s.render.resolution_x, s.render.resolution_y = res
        s.render.image_settings.file_format = 'PNG'
        s.render.filepath = os.path.join(folder, f'{name}_{n}.png')
        bpy.ops.render.render(write_still=True)


def ground_plane(rgb=(0.17, 0.165, 0.155)):
    bpy.ops.mesh.primitive_plane_add(size=300)
    m = bpy.data.materials.new('ground')
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*rgb, 1)
    bpy.context.object.data.materials.append(m)
    return bpy.context.object


def export(obs, file):
    for o in bpy.context.scene.collection.objects:
        o.select_set(o in obs)
    bpy.ops.export_scene.gltf(
        filepath=file,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials='NONE',
        export_texcoords=True,
        export_normals=True,
        export_vertex_color='ACTIVE',
    )
    print('[rail]', file, os.path.getsize(file) // 1024, 'KB', flush=True)


def colours(o):
    """tone × light → what the site shows indoors, as square roots: eight bits are too coarse for dark tones otherwise"""
    me = o.data
    n = len(me.loops)
    tone, L = np.empty(n * 4, np.float32), np.empty(n * 4, np.float32)
    me.color_attributes['tone'].data.foreach_get('color', tone)
    me.color_attributes['light'].data.foreach_get('color', L)
    tone, L = tone.reshape(-1, 4)[:, :3], L.reshape(-1, 4)[:, :3].mean(1)
    co, no = np.empty(n * 3, np.float32), np.empty(n * 3, np.float32)
    me.vertices.foreach_get('co', co)
    me.corner_normals.foreach_get('vector', no)
    key = np.hstack([np.round(co.reshape(-1, 3) * 500), np.round(no.reshape(-1, 3) * 4)]).astype(np.int32)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    L = (np.bincount(inv, L) / np.bincount(inv))[inv][:, None]
    print(
        '[rail] light indoors, by tenths:', np.round(np.percentile(L, np.arange(0, 101, 10)), 2), flush=True
    )
    c = np.sqrt(np.clip(np.where(tone > 1, 1, tone * (1 - np.exp(-3.2 * L))), 0, 1))
    for a in [a.name for a in me.color_attributes]:
        me.color_attributes.remove(me.color_attributes[a])
    a = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    a.data.foreach_set('color', np.hstack([c, np.ones((n, 1), np.float32)]).ravel())
    me.color_attributes.active_color = a
    me.color_attributes.render_color_index = 0


def do_trains(out, preview, only, quick):
    for k, f in paint.ALL.items():
        f().write(os.path.join(out, f'train_{k}'))
    reset(32)
    obs = {}
    for kind in ('cab', 'mid'):
        for name, tris in merge(trains.car(kind)).items():
            o = mesh(f'{kind}{name}', tris)
            obs[o.name] = o
    print('[rail] triangles:', ', '.join(f'{n} {len(o.data.polygons)}' for n, o in obs.items()), flush=True)
    if preview:
        scene_light()
        mats = {k: sheet_material(os.path.join(out, f'train_{k}')) for k in 'abc'}
        rest = dict(inside=indoors_material(), glass=glass_material())
        made = [ground_plane()]
        for i, k in enumerate('abc'):
            for n, o in obs.items():
                part, mat = n.split('_')
                if part not in ('cabbody', 'midbody') and not (i == 2 and part in ('cabfar', 'cabspeck')):
                    continue
                c = bpy.data.objects.new('p', o.data.copy())
                c.data.materials.append(mats[k] if mat == 'sheet' else rest[mat])
                y = 0 if part.startswith('cab') else trains.paint.CAB + 0.6
                c.location = (-i * 6 - (6 if part == 'cabfar' else 12 if part == 'cabspeck' else 0), y, 0)
                bpy.context.scene.collection.objects.link(c)
                made.append(c)
        shots = dict(
            near=((8.5, -7.5, 2.6), (0.6, 4.6, 1.9), 40, (1400, 760)),
            three=((9, -15, 6.0), (-5, 4, 1.6), 38, (1400, 760)),
            nose=((-6.0, -7.6, 2.2), (-6, 0, 1.95), 50, (900, 800)),
            side=((15, 9, 2.2), (0, 9.5, 1.9), 30, (1500, 560)),
            bogie=((4.6, 2.2, 1.0), (1.2, 4.1, 0.75), 45, (1000, 660)),
            inside=((0.0, 21.8, 2.55), (0, 8, 1.8), 17, (1200, 800)),
            end=((5, 30, 3.0), (0, 23.4, 2.0), 40, (1000, 760)),
        )
        for o in obs.values():
            o.hide_render = True
        shoot(shots, preview, 'train', only)
        for o in made:
            bpy.data.objects.remove(o)
    if quick:
        return
    for kind in ('cab', 'mid'):
        light(obs, 256, dict(glass=0.75), f'{kind}body', 'inside', lamps=1.1, times=4)
        colours(obs[f'{kind}body_inside'])
    for o in obs.values():
        o.hide_render = False
    export(list(obs.values()), os.path.join(out, 'trains_raw.glb'))


def do_track(out, preview, only, quick):
    if not quick:
        ground.build(out, track.rig)
    reset(32)
    obs = {}
    for (part, mat), tris in track.build().data.items():
        o = mesh(f'{part}_{mat}', tris)
        obs[o.name] = o
    print('[rail] triangles:', ', '.join(f'{n} {len(o.data.polygons)}' for n, o in obs.items()), flush=True)
    if preview:
        scene_light(46, 150)
        m = sheet_material(os.path.join(out, 'line'), tint=True)
        made = [ground_plane()]

        def put(name, at, turn=0.0, flip=1, pick=None):
            c = bpy.data.objects.new('p', obs[name].data.copy())
            c.data.materials.append(m)
            c.location, c.rotation_euler, c.scale = at, (0, 0, turn), (flip, 1, 1)
            bpy.context.scene.collection.objects.link(c)
            made.append(c)
            return c

        for j in range(-1, 7):
            far = 'far' if j > 3 else ''
            for x, s in ((0, 1), (-5.0, -1)):
                p = (x, j * 10, 9.5)
                put('farbed_kit' if far else 'track_kit', p)
                if not far:
                    put('third_kit', p, 0, -s)
                put(f'{far}edge_kit', p, 0, s)
                put(f'{far}join_kit', p, 0, -s)
        for j in (0, 3, 6):
            put('pier2_kit', (-2.5, j * 10 - 1, 9.5 + track.SOFFIT - 0.13))
        for o in obs.values():
            o.hide_render = True
        shots = dict(
            bed=((1.9, -2.2, 11.1), (-0.6, 3.2, 9.3), 30, (1400, 800)),
            under=((13, -14, 1.7), (-2.5, 12, 6.5), 26, (1400, 800)),
            along=((-2.5, -7, 12.6), (-2.5, 12, 9.3), 28, (1400, 800)),
        )
        shoot(shots, preview, 'track', only)
        for o in made:
            bpy.data.objects.remove(o)
    for o in obs.values():
        o.hide_render = False
    export(list(obs.values()), os.path.join(out, 'line_raw.glb'))


def hall_scene(obs, mats, offset=0.0, bays=(-1, 0, 1), gap=station.GAP, high=0.0):
    """three bays of a station as they stand: two tracks, an edge beside each, platform, roof"""
    made = {}

    def put(name, at, flip=1, turn=0.0):
        for mat in ('kit', 'clear', 'sign'):
            src = obs.get(f'{name}_{mat}')
            if src is None:
                continue
            c = bpy.data.objects.new('p', src.data if flip > 0 else src.data.copy())
            if not c.data.materials:
                c.data.materials.append(mats[mat])
            c.location, c.rotation_euler, c.scale = (
                (at[0], at[1] + offset, at[2] + high),
                (0, 0, turn),
                (flip, 1, 1),
            )
            bpy.context.scene.collection.objects.link(c)
            made.setdefault(name, []).append(c)

    for b in bays:
        y = b * station.BAY
        put('edge', (-gap / 2, y, 0))
        put('edge', (gap / 2, y, 0), -1)
        put('mid' if b % 2 == 0 else 'stairs', (0, y, 0))
        put('roof', (0, y, 0))
    for y in np.arange(bays[0] * station.BAY - 20, (bays[-1] + 1) * station.BAY + 20, 10):
        for s in (-1, 1):
            put('track', (s * gap / 2, y, 0))
            put('third', (s * gap / 2, y, 0), -s)
            put('edge2', (s * gap / 2, y, 0), s)
            put('join', (s * gap / 2, y, 0), -s)
    return made


def do_station(out, preview, only, quick):
    reset(32)
    obs = {}
    line = {k: v for k, v in track.build().data.items() if k[0] in ('track', 'third', 'edge', 'join')}
    rows = [*station.build().data.items()]
    rows += [((f'{p}2' if p == 'edge' else p, mat), t) for (p, mat), t in line.items()]
    for (part, mat), tris in rows:
        o = mesh(f'{part}_{mat}', tris)
        obs[o.name] = o
    print('[rail] triangles:', ', '.join(f'{n} {len(o.data.polygons)}' for n, o in obs.items()), flush=True)
    sign = bpy.data.materials.new('sign')
    sign.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.6, 0.6, 0.6, 1)
    mats = dict(
        kit=sheet_material(os.path.join(out, 'line'), tint=True), clear=glass_material(0.85), sign=sign
    )
    own = [o for n, o in obs.items() if n.split('_')[0] not in ('edge2', 'track', 'third', 'join')]
    if not quick:
        bake_hall(obs, mats, out)
    for o in obs.values():
        o.hide_render = True
    if preview:
        scene_light(50, 120)
        hall_scene(obs, mats, high=9.5, bays=(-3, -2, -1, 0, 1, 2))
        ground_plane()
        for name, at, turn, flip in [
            ('gable', (0, -3 * 11.4, 9.5), 0, 1),
            ('endwall', (0, -3 * 11.4, 9.5), 0, 1),
            ('hallend', (0, -2 * 11.4, 9.5), 0, 1),
            *[('hall', (0, b * 11.4, 9.5), 0, 1) for b in (-2, -1, 0, 1)],
            ('board', (0, -11.4, 9.5), 0, 1),
            ('pier2', (0, -3 * 11.4 - 10, 9.5 + track.SOFFIT - 0.13), 0, 1),
        ]:
            for mat in ('kit', 'sign'):
                if f'{name}_{mat}' in obs:
                    c = bpy.data.objects.new('p', obs[f'{name}_{mat}'].data)
                    if not c.data.materials:
                        c.data.materials.append(mats[mat])
                    c.location = at
                    bpy.context.scene.collection.objects.link(c)
        shots = dict(
            platform=((-2.0, -24, 12.35), (0.9, -4, 12.1), 20, (1400, 800)),
            street=((27, -52, 1.7), (1, -10, 8.5), 24, (1400, 800)),
            above=((34, -52, 30), (0, -6, 10), 28, (1400, 800)),
            edge=((-3.4, -14.5, 12.6), (-6.2, -10.8, 10.6), 24, (900, 560)),
        )
        shoot(shots, preview, 'station', only)
    for o in own:
        o.hide_render = False
        o.data.materials.clear()
    export(own, os.path.join(out, 'station_raw.glb'))


SPOT = dict(
    edge=(0, 0, 0.5, 0.5), roof=(0.5, 0, 0.5, 0.5), mid=(0, 0.5, 0.5, 0.5), stairs=(0.5, 0.5, 0.5, 0.5)
)


def bake_hall(obs, mats, out, n=1024):
    """the light under the roof, worked out once by Cycles and laid on a second set of texture places: red = from the sky, green = from
    the lamps. The sun is left out, because on the site it moves"""
    s = bpy.context.scene
    for name, (u, v, w, h) in SPOT.items():
        o = obs[f'{name}_kit']
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        o.data.uv_layers.new(name='light')
        o.data.uv_layers.active = o.data.uv_layers['light']
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.remove_doubles(threshold=0.0002, use_sharp_edge_from_normals=True)
        bpy.ops.uv.smart_project(
            angle_limit=math.radians(50), island_margin=0.004, area_weight=0.2, scale_to_bounds=False
        )
        bpy.ops.object.mode_set(mode='OBJECT')
        lay = o.data.uv_layers['light'].data
        a = np.empty(len(lay) * 2, np.float32)
        lay.foreach_get('uv', a)
        a = np.clip(a.reshape(-1, 2), 0, 1) * (w - 0.008, h - 0.008) + (u + 0.004, v + 0.004)
        lay.foreach_set('uv', a.astype(np.float32).ravel())
        o.data.uv_layers['UVMap'].active_render = True
    img = bpy.data.images.new('light', n, n, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    t = mats['kit'].node_tree
    node = t.nodes.new('ShaderNodeTexImage')
    node.image = img
    uv = t.nodes.new('ShaderNodeUVMap')
    uv.uv_map = 'light'
    t.links.new(uv.outputs[0], node.inputs[0])
    t.nodes.active = node
    made = hall_scene(obs, mats)
    for o in obs.values():
        o.hide_render = True
    floor = ground_plane((0.3, 0.3, 0.28))
    floor.location[2] = -9.5
    targets = []
    for name in SPOT:  # of the copies, the ones in the middle carry the light
        c = [o for o in made[name] if o.data == obs[f'{name}_kit'].data]
        targets.append(min(c, key=lambda o: abs(o.location[1])))
    s.render.engine = 'CYCLES'
    s.cycles.use_denoising = False
    s.render.bake.margin = 6
    p = mats['kit'].node_tree.nodes['Principled BSDF']
    metal = [link for link in t.links if link.to_socket == p.inputs['Metallic']]
    for link in metal:  # metal gives no diffuse light: bake it as if it were painted
        t.links.remove(link)
    p.inputs['Metallic'].default_value = 0
    sheet = {}
    for what in ('sky', 'lamps'):
        w = s.world.node_tree
        w.nodes.clear()
        nt = NT(w)
        geo = nt.n('ShaderNodeTexCoord')
        z = nt.n('ShaderNodeSeparateXYZ', {0: geo.outputs['Generated']})
        up = nt.math('GREATER_THAN', z.outputs[2], 0.0)
        k = nt.math('MULTIPLY_ADD', up, 0.85 if what == 'sky' else 0.0, 0.15 if what == 'sky' else 0.0)
        nt.n('ShaderNodeOutputWorld', {0: nt.n('ShaderNodeBackground', {0: (1, 1, 1, 1), 1: k}).outputs[0]})
        glow(mats['kit'], 9.0 if what == 'lamps' else 0.0)
        s.cycles.samples = 64
        img.pixels.foreach_set(np.zeros(n * n * 4, np.float32))
        for i, o in enumerate(targets):
            bpy.ops.object.select_all(action='DESELECT')
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, use_clear=False)
        a = np.empty(n * n * 4, np.float32)
        img.pixels.foreach_get(a)
        sheet[what] = a.reshape(n, n, 4)[..., :3].mean(-1)
        print(
            '[rail] light in the hall,',
            what,
            np.round(np.percentile(sheet[what][sheet[what] > 0], (5, 25, 50, 75, 95)), 2),
            flush=True,
        )
    from scipy.ndimage import median_filter

    both = [median_filter(v, 3) for v in sheet.values()]
    px = np.dstack([*both, np.zeros((n, n)), np.ones((n, n))]).astype(np.float32)
    low = bpy.data.images.new('out', n // 2, n // 2, float_buffer=True)
    low.colorspace_settings.name = 'Non-Color'
    low.pixels.foreach_set(px.reshape(n // 2, 2, n // 2, 2, 4).mean((1, 3)).ravel())
    low.filepath_raw, low.file_format = os.path.join(out, 'hall.hdr'), 'HDR'
    low.save()
    for c in [o for o in s.collection.objects if o.name.startswith('p') or o == floor]:
        bpy.data.objects.remove(c)
    for link in ('Metallic',):
        sep = next(x for x in t.nodes if x.bl_idname == 'ShaderNodeSeparateColor')
        t.links.new(sep.outputs[2], p.inputs[link])
    glow(mats['kit'], 0.0)
    t.nodes.remove(node)


def glow(m, strength):
    """the patch for lamps shines: it is marked by an ambient occlusion of 0"""
    t = m.node_tree
    p = t.nodes['Principled BSDF']
    if 'lampmask' not in t.nodes:
        sep = next(x for x in t.nodes if x.bl_idname == 'ShaderNodeSeparateColor')
        q = t.nodes.new('ShaderNodeMath')
        q.name, q.operation = 'lampmask', 'LESS_THAN'
        q.inputs[1].default_value = 0.02
        t.links.new(sep.outputs[0], q.inputs[0])
        r = t.nodes.new('ShaderNodeMath')
        r.name, r.operation = 'lamppower', 'MULTIPLY'
        t.links.new(q.outputs[0], r.inputs[0])
        t.links.new(r.outputs[0], p.inputs['Emission Strength'])
        p.inputs['Emission Color'].default_value = (1, 0.95, 0.86, 1)
    t.nodes['lamppower'].inputs[1].default_value = strength


def main(argv):
    val = lambda k, d=None: argv[argv.index(k) + 1] if k in argv else d
    out = val('--out', TMP)
    os.makedirs(out, exist_ok=True)
    jobs = dict(trains=do_trains, track=do_track, station=do_station)
    only = val('--only', '').split(',') if '--only' in argv else None
    for name in [n for n in jobs if n in argv] or jobs:
        jobs[name](out, val('--preview'), only, '--quick' in argv)


main(sys.argv[1:])
