"""Buses for the drive, after photographs of two model buses. Blender 5.3 as a Python module (pip install bpy==5.3.1).

    python3 tools/blender/buses [bus2] [bus] [--out FOLDER] [--preview FOLDER] [--quick]

bus2: the green double-decker, bus: the silver city bus. Writes FOLDER/NAME_raw.glb and NAME.json (sizes, lamps, the driver's eye);
next: node tools/models/optimise.mjs bus FOLDER → assets/drive/NAME.glb. --preview renders pictures, --quick leaves out the light indoors."""

import json
import math
import multiprocessing
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]

import bpy
import livery
import models
import numpy as np
from common import NT, TMP, reset
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

LOOK = dict(  # colour (linear), metal, roughness; the site has its own, these are for the pictures here
    gloss=((0.010, 0.010, 0.012), 0, 0.08),
    trim=((0.018, 0.018, 0.020), 0, 0.6),
    seam=((0.004, 0.004, 0.005), 0, 0.9),
    chrome=((0.75, 0.76, 0.78), 1, 0.12),
    mirror=((0.90, 0.91, 0.92), 1, 0.02),
    metal=((0.55, 0.56, 0.58), 0.9, 0.35),
    tyre=((0.020, 0.020, 0.021), 0, 0.85),
    rim=((0.60, 0.61, 0.63), 0.9, 0.32),
    plate=((0.78, 0.78, 0.75), 0, 0.4),
    head=((0.80, 0.82, 0.85), 0, 0.08),
    tail=((0.42, 0.010, 0.012), 0, 0.12),
    turn=((0.75, 0.24, 0.015), 0, 0.15),
    strip=((0.9, 0.9, 0.88), 0, 0.5),
    needle=((0.9, 0.12, 0.04), 0, 0.5),
)


def material(name, sheet, sure=True):
    m = bpy.data.materials.new(name)
    t = m.node_tree
    t.nodes.clear()
    nt = NT(t)
    p = nt.n('ShaderNodeBsdfPrincipled')
    out = nt.n('ShaderNodeOutputMaterial', {0: p.outputs[0]})
    img = lambda kind, colour: bpy.data.images.load(f'{sheet}_{kind}.png', check_existing=True)
    if name in ('livery', 'led', 'dial', 'screenlit'):
        c = nt.n('ShaderNodeTexImage', image=img('colour', True))
        nt.link(c.outputs[0], p.inputs['Base Color'])
        if name == 'livery':
            o, n = img('orm', False), img('normal', False)
            o.colorspace_settings.name = n.colorspace_settings.name = 'Non-Color'
            s = nt.n('ShaderNodeSeparateColor', {0: nt.n('ShaderNodeTexImage', image=o).outputs[0]})
            nt.link(s.outputs[1], p.inputs['Roughness'])
            nt.link(s.outputs[2], p.inputs['Metallic'])
            nt.link(
                nt.n(
                    'ShaderNodeNormalMap', {'Color': nt.n('ShaderNodeTexImage', image=n).outputs[0]}
                ).outputs[0],
                p.inputs['Normal'],
            )
            p.inputs['Coat Weight'].default_value = 1
            p.inputs['Coat Roughness'].default_value = 0.04
        else:
            nt.link(c.outputs[0], p.inputs['Emission Color'])
            p.inputs['Emission Strength'].default_value = 2.5 if name == 'led' else 0.8
    elif name in ('glass', 'screen'):
        k = 0.45 if name == 'glass' else 0.86
        a = nt.n('ShaderNodeBsdfTransparent', {0: (k, k * 1.02, k * 1.01, 1)})
        g = nt.n('ShaderNodeBsdfGlossy', {'Roughness': 0.01})
        nt.link(
            nt.n(
                'ShaderNodeMixShader',
                {0: nt.n('ShaderNodeFresnel', {0: 1.5}).outputs[0], 1: a.outputs[0], 2: g.outputs[0]},
            ).outputs[0],
            out.inputs[0],
        )
    elif name == 'inside':
        c = nt.n('ShaderNodeVertexColor', layer_name='tone')
        nt.link(c.outputs[0], p.inputs['Base Color'])
        p.inputs['Roughness'].default_value = 0.6
    else:
        rgb, metal, rough = LOOK[name]
        p.inputs['Base Color'].default_value = (*rgb, 1)
        p.inputs['Metallic'].default_value = metal
        p.inputs['Roughness'].default_value = rough
        if name in ('head', 'tail', 'turn', 'plate', 'strip'):
            p.inputs['Emission Color'].default_value = (*rgb, 1)
            p.inputs['Emission Strength'].default_value = 0.35
    return m


def objects(kit, sheet):
    mats, out = {}, {}
    for (part, mat), tris in kit.data.items():
        n = len(tris)
        co = np.array([p for t in tris for p in t[0]], np.float32)
        no = np.array([p for t in tris for p in t[1]], np.float32)
        uv = np.array([p for t in tris for p in t[2]], np.float32)
        me = bpy.data.meshes.new(f'{part}_{mat}')
        me.vertices.add(n * 3)
        me.vertices.foreach_set('co', co.ravel())
        me.loops.add(n * 3)
        me.loops.foreach_set('vertex_index', np.arange(n * 3, dtype=np.int32))
        me.polygons.add(n)
        me.polygons.foreach_set('loop_start', np.arange(n, dtype=np.int32) * 3)
        if mat in ('livery', 'led', 'dial', 'screenlit'):
            me.uv_layers.new(name='UVMap').data.foreach_set('uv', uv.ravel())
        if mat == 'inside':
            tone = np.repeat(np.array([t[3] for t in tris], np.float32), 3, 0)
            a = me.color_attributes.new('tone', 'FLOAT_COLOR', 'POINT')
            a.data.foreach_set('color', np.hstack([tone, np.ones((n * 3, 1), np.float32)]).ravel())
        me.update()
        bad = me.validate()
        assert not bad, (part, mat, 'faces that Blender repaired')
        me.polygons.foreach_set('use_smooth', np.ones(n, bool))
        me.normals_split_custom_set(no / np.maximum(1e-9, np.linalg.norm(no, axis=1, keepdims=True)))
        if mat not in mats and part != 'cast':
            mats[mat] = material(mat, sheet)
        if part != 'cast':
            me.materials.append(mats[mat])
        o = bpy.data.objects.new(f'{part}_{mat}', me)
        bpy.context.scene.collection.objects.link(o)
        out[o.name] = o
    return out


def place(obs, bus):
    """wheels, steering wheel and needles where they belong, for the pictures and the light indoors. Gives copies to throw away"""
    made = []

    def copy(name, m):
        o = bpy.data.objects.new('p', obs[name].data)
        o.matrix_world = m
        bpy.context.scene.collection.objects.link(o)
        made.append(o)

    for i, y in enumerate(bus.axles):
        for sg in (1, -1):
            for n in obs:
                if n.split('_')[0] == ('rear' if i else 'front'):
                    copy(
                        n,
                        Matrix.Translation((sg * 1.10, y, 0.48))
                        @ Matrix.Rotation(0 if sg > 0 else math.pi, 4, 'Z'),
                    )
    up = Vector(bus.axis())
    side = Vector((-1, 0, 0))
    m = Matrix((side, up.cross(side), up)).transposed().to_4x4()
    copy('steer_inside', Matrix.Translation(bus.steer) @ m)
    for (p, R), n in zip(bus.needles, ('speed_needle', 'revs_needle')):
        r = np.array([R @ (-1, 0, 0), R @ (0, 0, 1), R @ (0, 1, 0)]).T
        copy(
            n,
            Matrix.Translation(Vector(p))
            @ Matrix(r.tolist()).to_4x4()
            @ Matrix.Rotation(math.radians(190), 4, 'Z'),
        )
    for n, o in obs.items():
        o.hide_render = n.split('_')[0] != 'body'
    return made


JOB = {}  # for the other processes: copies of this one, so it is there for them too


def job(some):
    return JOB['look'](some)


def light(obs, rays=320):
    """works out the daylight that comes in through the windows, once, into the colours of everything indoors. By hand: Blender's own
    bake left whole walls black. From each corner, rays go out over the half sphere, each worth the same; where one leaves through a
    window it brings the sky, where it meets a seat or a wall it brings what that gives back (five times round)"""
    clear = dict(glass=0.80, screen=0.92)  # a little clearer than they look, as an eye gets used to the dark
    spots, through, gives = [], [], []
    for name, o in obs.items():
        part, mat = name.split('_')
        if part != 'body':
            continue
        co = np.empty(len(o.data.vertices) * 3, np.float32)
        o.data.vertices.foreach_get('co', co)
        k = len(co) // 9
        through.append(np.full(k, clear.get(mat, 0.0)))
        if mat == 'inside':
            own, start = o.data, sum(len(q) for q in spots) // 3
            tone = np.empty(k * 12, np.float32)
            own.color_attributes['tone'].data.foreach_get('color', tone)
            gives.append(tone.reshape(-1, 3, 4)[:, 0, :3])
        else:
            gives.append(np.full((k, 3), 0.05))
        spots.append(co.reshape(-1, 3))
    spots, through, gives = np.vstack(spots), np.hstack(through), np.vstack(gives)
    tree = BVHTree.FromPolygons(
        spots.tolist(), np.arange(len(spots)).reshape(-1, 3).tolist(), all_triangles=True
    )
    n = len(own.loops)
    co, no = spots[start * 3 : start * 3 + n].reshape(-1, 3, 3), np.empty(n * 3, np.float32)
    own.corner_normals.foreach_get('vector', no)
    no = no.reshape(-1, 3)
    # corners lie in other things: ask a little way in, just above the face
    mid = co.mean(1, keepdims=True)
    away = np.minimum(0.45, 0.10 / np.maximum(1e-6, np.linalg.norm(co - mid, axis=2, keepdims=True)))
    at = (co + (mid - co) * away).reshape(-1, 3) + no * 0.006
    key = np.hstack([np.round(at * 250), np.round(no * 8)]).astype(np.int32)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    i = np.arange(rays) + 0.5
    r, t = np.sqrt(i / rays), i * math.pi * (3 - math.sqrt(5))
    local = np.stack([r * np.cos(t), r * np.sin(t), np.sqrt(1 - i / rays)], 1)

    def look(some):
        """where the rays from these corners end: the face, or −1 for the sky, and how much the panes on the way let through"""
        ends, left = np.empty((len(some), rays), np.int32), np.ones((len(some), rays), np.float32)
        for a, c in enumerate(some):
            z = no[c] / np.linalg.norm(no[c])
            x = np.cross((0, 0, 1) if abs(z[2]) < 0.9 else (1, 0, 0), z)
            x /= np.linalg.norm(x)
            for b, d in enumerate((local @ np.array([x, np.cross(z, x), z])).tolist()):
                p, d = Vector(at[c]), Vector(d)
                while True:
                    hit, _, f, _ = tree.ray_cast(p, d)
                    if hit is None:
                        ends[a, b] = -1
                        break
                    if not through[f]:
                        ends[a, b] = f
                        break
                    left[a, b] *= through[f]
                    p = hit + d * 0.0005
        return ends, left

    JOB['look'] = look
    with multiprocessing.get_context('fork').Pool() as pool:
        got = pool.map(job, np.array_split(first, 64))
    ends, left = np.vstack([g[0] for g in got]), np.vstack([g[1] for g in got])[..., None]
    full = np.zeros((len(through), 3), np.float32)
    for _ in range(5):
        e = (np.where(ends[..., None] < 0, 1.0, (full * gives)[ends]) * left).mean(1)
        full[start : start + n // 3] = e[back.reshape(-1)].reshape(-1, 3, 3).mean(1)
    own.color_attributes.new('light', 'FLOAT_COLOR', 'CORNER').data.foreach_set(
        'color', np.hstack([e[back.reshape(-1)], np.ones((n, 1))]).astype(np.float32).ravel()
    )


def colours(obs):
    """tone × light → the colours the site draws; joins what belongs to one corner so that the light is smooth"""
    for name in ('body_inside', 'steer_inside'):
        me = obs[name].data
        n = len(me.loops)
        tone = np.empty(n * 4, np.float32)
        me.color_attributes['tone'].data.foreach_get('color', tone)
        tone = tone.reshape(-1, 4)[:, :3]
        L = np.full((n, 1), 0.60, np.float32)
        if 'light' in me.color_attributes:
            a = np.empty(n * 4, np.float32)
            me.color_attributes['light'].data.foreach_get('color', a)
            a = a.reshape(-1, 4)[:, :3].mean(1)
            co = np.empty(n * 3, np.float32)
            me.vertices.foreach_get('co', co)
            no = np.empty(n * 3, np.float32)
            me.corner_normals.foreach_get('vector', no)
            key = np.hstack([np.round(co.reshape(-1, 3) * 500), np.round(no.reshape(-1, 3) * 4)]).astype(
                np.int32
            )
            _, inv = np.unique(key, axis=0, return_inverse=True)
            inv = inv.reshape(-1)
            L = (np.bincount(inv, a) / np.bincount(inv))[inv][:, None]
            print(
                '[bus] light indoors, from the darkest to the brightest tenth:',
                np.round(np.percentile(L, np.arange(0, 101, 10)), 2),
                flush=True,
            )
            L = 0.05 + 0.95 * (
                1 - np.exp(-L * 9)
            )  # a bus is ten times darker inside than out; an eye that sits there does not see it so
        c = np.sqrt(
            np.clip(tone * L, 0, 1)
        )  # the root: eight bits are too coarse for the dark tones. The site squares it again
        for a in [a.name for a in me.color_attributes]:
            me.color_attributes.remove(me.color_attributes[a])
        a = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('color', np.hstack([c, np.ones((n, 1), np.float32)]).ravel())
        me.color_attributes.active_color = a
        me.color_attributes.render_color_index = 0


def pictures(name, bus, folder, only=None):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.samples, s.cycles.use_denoising = 40, True
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = 'AgX - Medium High Contrast'
    w = s.world.node_tree
    w.nodes.clear()
    nt = NT(w)
    sky = nt.n(
        'ShaderNodeTexSky',
        sky_type='MULTIPLE_SCATTERING',
        sun_elevation=math.radians(38),
        sun_rotation=math.radians(205),
        sun_intensity=0.5,
    )
    nt.n('ShaderNodeOutputWorld', {0: nt.n('ShaderNodeBackground', {0: sky.outputs[0], 1: 0.16}).outputs[0]})
    bpy.ops.mesh.primitive_plane_add(size=300)
    g = bpy.data.materials.new('road')
    t = g.node_tree
    t.nodes.clear()
    nt = NT(t)
    nt.n(
        'ShaderNodeOutputMaterial',
        {
            0: nt.n(
                'ShaderNodeBsdfPrincipled', {'Base Color': (0.13, 0.13, 0.135, 1), 'Roughness': 0.85}
            ).outputs[0]
        },
    )
    bpy.context.object.data.materials.append(g)
    cam = bpy.data.cameras.new('c')
    o = bpy.data.objects.new('c', cam)
    s.collection.objects.link(o)
    s.camera = o
    cam.clip_start = 0.03
    H = bus.s.high
    e = bus.eye
    shots = dict(
        near=((16.5, 1.6, 2.4), (0, 6.0, H * 0.45), 42, (1400, 640)),
        off=((-16.5, 9.5, 2.6), (0, 6.0, H * 0.45), 42, (1400, 640)),
        front=((5.2, -7.5, 2.2), (-0.1, 2.0, H * 0.47), 40, (1000, 900)),
        nose=((0, -8.5, 2.0), (0, 0, H * 0.49), 48, (760, 900)),
        rear=((-4.6, 19.0, 2.6), (0.2, 10.5, H * 0.47), 42, (1000, 900)),
        top=((7.5, -5.5, 7.5), (0, 4.5, H * 0.7), 34, (1200, 800)),
        driver=(e, (e[0] * 0.75, e[1] - 4, e[2] - 0.85), 17, (1200, 800)),
        cabin=((0.05, 1.9, 1.75), (0, 9, 1.35), 18, (1200, 800)),
        wheel=((2.9, 1.2, 0.8), (1.2, 2.5, 0.55), 50, (900, 700)),
    )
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


def main(argv):
    val = lambda k, d=None: argv[argv.index(k) + 1] if k in argv else d
    out = val('--out', TMP)
    os.makedirs(out, exist_ok=True)
    for name in [n for n in ('bus2', 'bus') if n in argv] or ['bus2', 'bus']:
        sheet = os.path.join(out, name)
        dict(bus2=livery.green, bus=livery.silver)[name]().write(sheet)
        s = reset(32)
        bus = dict(bus2=models.green, bus=models.silver)[name]()
        obs = objects(bus.k, sheet)
        print(
            f'[bus] {name}:',
            ', '.join(f'{n} {len(o.data.polygons)}' for n, o in obs.items()),
            '=',
            sum(len(o.data.polygons) for o in obs.values()),
            flush=True,
        )
        made = place(obs, bus)
        if '--preview' in argv:
            pictures(name, bus, val('--preview'), val('--only', '').split(',') if '--only' in argv else None)
            for o in [o for o in s.collection.objects if o.name not in obs and o not in made]:
                bpy.data.objects.remove(o)
        if '--quick' in argv:
            continue
        light(obs)
        [bpy.data.objects.remove(o) for o in made]
        colours(obs)
        for o in obs.values():
            o.hide_render = False
        bpy.ops.export_scene.gltf(
            filepath=os.path.join(out, f'{name}_raw.glb'),
            export_format='GLB',
            export_yup=True,
            export_apply=False,
            export_materials='NONE',
            export_texcoords=True,
            export_normals=True,
            export_vertex_color='ACTIVE',
        )
        facts = dict(
            length=bus.s.long,
            height=bus.s.high,
            half=bus.s.half(1),
            axles=bus.axles,
            eye=[round(float(v), 4) for v in bus.eye],
            steer=[round(float(v), 4) for v in bus.steer],
            axis=[round(float(v), 4) for v in bus.axis()],
            needles=[
                dict(
                    at=[round(float(v), 4) for v in p],
                    up=[round(float(v), 4) for v in R @ (0, 0, 1)],
                    out=[round(float(v), 4) for v in R @ (0, 1, 0)],
                )
                for p, R in bus.needles
            ],
        )
        with open(os.path.join(out, f'{name}.json'), 'w') as f:
            json.dump(facts, f, indent=1)
        print(
            f'[bus] {name}_raw.glb',
            os.path.getsize(os.path.join(out, f'{name}_raw.glb')) // 1024,
            'KB',
            flush=True,
        )


main(sys.argv[1:])
