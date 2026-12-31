"""Skies for the live map: Blender's physical sky (day) and a dusk-lit city sky (night) as small HDR panoramas.
North is the middle of the picture; the lower half is hazy ground. The sun disc is left out: the map has its own sun."""

from common import *


def shoot(name, build, strength):
    s = reset(48, (512, 256))
    s.render.film_transparent = False
    nt = NT(s.world.node_tree)
    s.world.node_tree.nodes.clear()
    out = nt.n('ShaderNodeOutputWorld')
    bg = nt.n('ShaderNodeBackground', {0: build(nt), 1: strength})
    nt.link(bg.outputs[0], out.inputs[0])
    c = bpy.data.cameras.new('p')
    c.type = 'PANO'
    try:
        c.panorama_type = 'EQUIRECTANGULAR'
    except Exception:
        c.cycles.panorama_type = 'EQUIRECTANGULAR'
    o = bpy.data.objects.new('p', c)
    o.rotation_euler = (math.pi / 2, 0, 0)
    s.collection.objects.link(o)
    s.camera = o
    im = s.render.image_settings
    im.file_format = 'HDR'
    p = f'{OUT}/sky/{name}.hdr'
    os.makedirs(os.path.dirname(p), exist_ok=True)
    s.render.filepath = p
    bpy.ops.render.render(write_still=True)
    import cv2

    a = cv2.imread(p, cv2.IMREAD_UNCHANGED)
    h = a.shape[0]
    lat = (0.5 - (np.arange(h) + 0.5) / h) * math.pi
    w = np.where(lat > 0, np.sin(lat) * np.cos(lat), 0)[:, None, None]
    irr = (a * w).sum((0, 1)) * (math.pi / h) * (2 * math.pi / a.shape[1])
    print(
        f'[sky] {name}: light from above (irradiance / pi, rgb) {(irr[::-1] / math.pi).round(3)}  {os.path.getsize(p) // 1024} KB',
        flush=True,
    )


def ground_mix(nt, sky, ground, haze):
    d = nt.n('ShaderNodeNewGeometry').outputs['Incoming']
    z = nt.math('MULTIPLY', nt.n('ShaderNodeSeparateXYZ', {0: d}).outputs[2], -1.0)
    h = nt.mix(
        nt.ramp(nt.math('ADD', nt.math('MULTIPLY', z, 4.0), 0.5), [(0.18, 0.0), (0.49, 1.0)]), ground, haze
    )
    return nt.mix(
        nt.ramp(nt.math('ADD', nt.math('MULTIPLY', z, 25.0), 0.5), [(0.3, 0.0), (0.7, 1.0)]), h, sky
    )


def day(nt):
    k = nt.t.nodes.new('ShaderNodeTexSky')
    types = [e.identifier for e in k.bl_rna.properties['sky_type'].enum_items]
    k.sky_type = 'MULTIPLE_SCATTERING' if 'MULTIPLE_SCATTERING' in types else types[-1]
    for a, v in (
        ('sun_disc', False),
        ('sun_elevation', math.radians(41)),
        ('sun_rotation', math.radians(228)),
        ('altitude', 30.0),
        ('air_density', 1.0),
        ('aerosol_density', 1.1),
        ('dust_density', 1.1),
        ('ozone_density', 1.0),
    ):
        if hasattr(k, a):
            setattr(k, a, v)
    scale = nt.mix(1.0, k.outputs[0], (0.115, 0.115, 0.115), 'MULTIPLY')
    d = nt.n('ShaderNodeNewGeometry').outputs['Incoming']
    sp = nt.n('ShaderNodeSeparateXYZ', {0: d})
    z = nt.math('MAXIMUM', nt.math('MULTIPLY', sp.outputs[2], -1.0), 0.04)  # cumulus on a flat layer above
    v = nt.n(
        'ShaderNodeCombineXYZ',
        {0: nt.math('DIVIDE', sp.outputs[0], z), 1: nt.math('DIVIDE', sp.outputs[1], z), 2: 3.7},
    )
    n = nt.n(
        'ShaderNodeTexNoise', {'Vector': v.outputs[0], 'Scale': 0.55, 'Detail': 9.0, 'Roughness': 0.56}
    ).outputs[0]
    cl = nt.math('MULTIPLY', nt.ramp(n, [(0.52, 0.0), (0.66, 1.0)]), nt.ramp(z, [(0.05, 0.25), (0.35, 0.9)]))
    sky = nt.mix(cl, scale, (1.05, 1.08, 1.12))
    return ground_mix(nt, sky, (0.115, 0.118, 0.105), (0.50, 0.58, 0.68))


def night(nt):
    d = nt.n('ShaderNodeNewGeometry').outputs['Incoming']
    z = nt.math('MULTIPLY', nt.n('ShaderNodeSeparateXYZ', {0: d}).outputs[2], -1.0)
    sky = nt.mix(
        nt.ramp(z, [(0.0, 1.0), (0.22, 0.30), (0.8, 0.0)]), (0.0050, 0.0078, 0.0165), (0.060, 0.048, 0.052)
    )
    return ground_mix(nt, sky, (0.030, 0.022, 0.015), (0.085, 0.060, 0.040))


if __name__ == '__main__':
    shoot('day', day, 1.0)
    shoot('night', night, 1.0)
