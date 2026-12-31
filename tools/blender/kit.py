"""The city kit: facades, roofs and ground modelled in Blender and baked to texture layers for the live map.

Every tile repeats exactly: facades cover 4 bays x 4 storeys, roofs and ground a square patch. Each layer becomes
  a_NN.webp  colour x ambient occlusion (sRGB)
  b_NN.webp  R,G = surface normal, B = glass (1) or solid (0)
in 1024 px (computers) and 512 px (phones). Facades are generic building types, not photos of real buildings.
   python3 tools/blender/kit.py [layer ...]
"""

from common import *

GLASS = 7  # material index of anything seen through a window
R = random.Random


def rnd(*k):
    return R(hash(k) & 0xFFFFFFFF).random()


# ---------------------------------------------------------------- materials
def noisy(base, W, H, amt=0.25, scale=1.2, stains=0.0, axes='xz', fine=0.12):
    def b(nt):
        n1 = tile_noise(nt, W, H, scale, 7, 0.6, 3.1, axes)
        n2 = tile_noise(nt, W, H, scale * 9, 3, 0.6, 9.7, axes)
        c = nt.mix(
            nt.ramp(n1, [(0.3, 0.0), (0.7, 1.0)]),
            [x * (1 - amt) for x in base],
            [min(1, x * (1 + amt * 0.5)) for x in base],
        )
        c = nt.mix(
            nt.math('MULTIPLY', nt.ramp(n2, [(0.35, 1.0), (0.6, 0.0)]), fine), c, [x * 0.6 for x in base]
        )
        if stains:
            # rain streaks: noise stretched vertically
            n3 = tile_noise(nt, W, H * 6, 2.4, 5, 0.7, 5.5, axes)
            c = nt.mix(
                nt.math('MULTIPLY', nt.ramp(n3, [(0.5, 0.0), (0.72, 1.0)]), stains),
                c,
                [x * 0.45 for x in base],
            )
        return c

    return b


# ---------------------------------------------------------------- facades
# modelled in archkit/facades.py; close by, the map shows that very geometry (archkit/modules.py)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'archkit'))
from blend import mesh as kit_mesh  # noqa: E402
from facades import FAMILIES  # noqa: E402
from parts import Kit  # noqa: E402

FACADES = [(name, fn, bw, sh) for name, fn, bw, sh, _ in FAMILIES]
LAYER_OF = {name: layer for name, *_, layer in FAMILIES}


def bake_facade(n, res=1024, samples=16):
    name, fn, bw, sh = next(f for f in FACADES if LAYER_OF[f[0]] == n)
    s = reset(samples, (res, res))
    world_flat(s)
    W, H = 4 * bw, 4 * sh
    faces = []
    for i in range(-1, 5):
        for j in range(-1, 5):
            B = Kit(0)
            fn(B, i % 4, j % 4, bw, sh)
            faces += [
                (m, [(p[0] + i * bw, p[1], p[2] + j * sh) for p in q], nn, uv, o)
                for m, q, nn, uv, o in B.faces
            ]
    kit_mesh(faces, name, bake=True)
    # the tile is not square in metres: render W wide and let the pixel aspect squeeze H into the same number of pixels
    s.render.pixel_aspect_x = 1.0
    s.render.pixel_aspect_y = 1.0
    if W >= H:
        s.render.pixel_aspect_x = W / H
    else:
        s.render.pixel_aspect_y = H / W
    ortho_camera(s, (W / 2, -30, H / 2), (math.pi / 2, 0, 0), max(W, H))
    s.world.light_settings.distance = 1.6
    p = render_passes(s, f'f_{name}')
    nrm = p['normal']  # world: x right, z up, facade faces -y
    return p, np.dstack([nrm[..., 0], nrm[..., 2], -nrm[..., 1]]), name


def top_scene(size, res, samples, dist=2.0):
    s = reset(samples, (res, res))
    world_flat(s)
    s.world.light_settings.distance = dist
    ortho_camera(s, (size / 2, size / 2, 60), (0, 0, 0), size)
    return s


def wrapped(B, m, size, x0, x1, y0, y1, z0, z1):
    for dx in (-size, 0, size):
        for dy in (-size, 0, size):
            if x1 + dx > -2 and x0 + dx < size + 2 and y1 + dy > -2 and y0 + dy < size + 2:
                B.box(m, x0 + dx, x1 + dx, y0 + dy, y1 + dy, z0, z1)


def roof_flat(mech, base, seed, size=24.0, solar=False, white=False):
    def go(res, samples):
        s = top_scene(size, res, samples)
        B = Boxes()
        r = R(seed)
        deck = material('deck', (0, 0, 0), 0, noisy(base, size, size, 0.22, 0.35, 0, 'xy', 0.2))
        seam = material('seam', tuple(x * 0.62 for x in base), 0)
        metal = material('metal', (0.55, 0.56, 0.57), 0)
        dark = material('dark', (0.07, 0.07, 0.075), 0)
        duct = material('duct', (0.66, 0.67, 0.68), 0)
        B.box(deck, -4, size + 4, -4, size + 4, -0.2, 0)
        for q in range(8):
            B.box(seam, q * 3 - 0.04, q * 3 + 0.04, -4, size + 4, 0, 0.015)
        for q in range(4):
            B.box(seam, -4, size + 4, q * 6 - 0.04, q * 6 + 0.04, 0, 0.015)
        used = []

        def place(w, h, pad=0.6):
            for _ in range(60):
                x, y = r.uniform(0, size), r.uniform(0, size)
                if all(
                    min(abs(x + w / 2 - a - dx * size) for dx in (-1, 0, 1)) > (w + c) / 2 + pad
                    or min(abs(y + h / 2 - b - dy * size) for dy in (-1, 0, 1)) > (h + d) / 2 + pad
                    for a, b, c, d in used
                ):
                    used.append((x + w / 2, y + h / 2, w, h))
                    return x, y
            return None

        for _ in range(mech):
            w, h = r.choice([(2.4, 1.6), (3.2, 2.0), (1.8, 1.8), (4.4, 2.2)])
            p = place(w, h)
            if not p:
                continue
            x, y = p
            z = r.uniform(1.1, 1.9)
            wrapped(B, metal, size, x, x + w, y, y + h, 0.2, z)
            nf = max(1, round(w / 1.4))
            for q in range(nf):  # fans
                cx = x + w * (q + 0.5) / nf
                a = 0.36 * min(w / nf, h)
                wrapped(B, dark, size, cx - a, cx + a, y + h / 2 - a, y + h / 2 + a, z, z + 0.04)
                wrapped(
                    B,
                    metal,
                    size,
                    cx - a * 0.3,
                    cx + a * 0.3,
                    y + h / 2 - a * 0.3,
                    y + h / 2 + a * 0.3,
                    z + 0.04,
                    z + 0.08,
                )
        for _ in range(mech // 2):
            L = r.uniform(4, 9)
            horiz = r.random() < 0.5
            p = place(L if horiz else 0.7, 0.7 if horiz else L, 0.2)
            if p:
                wrapped(
                    B,
                    duct,
                    size,
                    p[0],
                    p[0] + (L if horiz else 0.7),
                    p[1],
                    p[1] + (0.7 if horiz else L),
                    0.3,
                    0.9,
                )
        for _ in range(10):
            p = place(0.35, 0.35, 0.3)
            if p:
                wrapped(B, metal, size, p[0], p[0] + 0.35, p[1], p[1] + 0.35, 0, 0.5)
        if solar:
            pan = material('solar', (0.02, 0.035, 0.08), 0)
            fr = material('sf', (0.5, 0.51, 0.53), 0)
            for ry in range(5):
                for q in range(18):
                    x, y = 1.2 + q * 1.15, 1.4 + ry * 3.6
                    if r.random() < 0.06:
                        continue
                    B.box(fr, x, x + 1.08, y, y + 2.0, 0.35, 0.40)
                    B.box(pan, x + 0.04, x + 1.04, y + 0.04, y + 1.96, 0.40, 0.41)
        B.build()
        return render_passes(s, f'roof{seed}')

    return go


def roof_tiles(colors, size=4.0, rows=12, cols=16, name='tiles', bar=True):
    def go(res, samples):
        s = top_scene(size, res, samples, 0.25)
        B = Boxes()
        r = R(5)
        ms = [
            material(f'{name}{i}', (0, 0, 0), 0, noisy(c, size, size, 0.2, 2.5, 0, 'xy', 0.25))
            for i, c in enumerate(colors)
        ]
        rh, cw = size / rows, size / cols
        pick = [[r.choice(ms) for _ in range(cols)] for _ in range(rows)]
        for j in range(-1, rows + 1):
            for i in range(-1, cols + 1):
                m = pick[j % rows][i % cols]
                y0 = j * rh
                x0 = i * cw + (0 if bar or j % 2 == 0 else cw / 2)
                if (
                    bar
                ):  # curved clay tiles: a half-round over a channel, stepped down the slope (+y is up-slope)
                    n = 7
                    for q in range(n):
                        a, b_ = math.pi * q / n, math.pi * (q + 1) / n
                        ra = cw * 0.36
                        cx = x0 + cw / 2
                        B.quad(
                            m,
                            [
                                (cx - ra * math.cos(a), y0, ra * math.sin(a) + 0.045),
                                (cx - ra * math.cos(b_), y0, ra * math.sin(b_) + 0.045),
                                (cx - ra * math.cos(b_), y0 + rh, ra * math.sin(b_)),
                                (cx - ra * math.cos(a), y0 + rh, ra * math.sin(a)),
                            ],
                        )
                    B.quad(
                        m,
                        [
                            (x0, y0, 0.01),
                            (x0 + cw, y0, 0.01),
                            (x0 + cw, y0 + rh, -0.02),
                            (x0, y0 + rh, -0.02),
                        ],
                    )
                else:
                    g = cw * 0.03
                    t = r.uniform(0, 0.008)
                    B.quad(
                        m,
                        [
                            (x0 + g, y0, 0.03 + t),
                            (x0 + cw - g, y0, 0.03 + t),
                            (x0 + cw - g, y0 + rh, 0.0),
                            (x0 + g, y0 + rh, 0.0),
                        ],
                    )
                    B.quad(
                        m,
                        [
                            (x0 + g, y0, 0),
                            (x0 + cw - g, y0, 0),
                            (x0 + cw - g, y0, 0.03 + t),
                            (x0 + g, y0, 0.03 + t),
                        ],
                    )
        dk = material('under', (0.03, 0.028, 0.026), 0)
        B.box(dk, -1, size + 1, -1, size + 1, -0.2, -0.05)
        B.build()
        return render_passes(s, name)

    return go


def roof_metal(res, samples, size=8.0):
    s = top_scene(size, res, samples, 0.4)
    B = Boxes()
    c = material('sheet', (0, 0, 0), 0, noisy((0.58, 0.60, 0.61), size, size, 0.16, 0.6, 0, 'xy', 0.25))
    clear = material('clear', (0.62, 0.66, 0.66), 0)
    n = 40
    for q in range(-2, n + 2):
        a, w = q * size / n, size / n
        pts = [(a, 0.0), (a + w * 0.4, 0.0), (a + w * 0.55, 0.05), (a + w * 0.85, 0.05), (a + w, 0.0)]
        m = clear if q % n in (12, 13, 14, 15) else c
        for (xa, za), (xb, zb) in zip(pts, pts[1:]):
            B.quad(m, [(xa, -1, za), (xb, -1, zb), (xb, size + 1, zb), (xa, size + 1, za)])
    B.build()
    return render_passes(s, 'roofmetal')


def ground(name, size, colfn, disp=0.0, disp_scale=3.0, grid=None):
    """a displaced plane with a procedural colour; everything tiles"""

    def go(res, samples):
        s = top_scene(size, res, samples, 0.3)
        n = 420
        xs = np.linspace(-0.5, size + 0.5, n)
        me = bpy.data.meshes.new(name)
        gx, gy = np.meshgrid(xs, xs)
        z = np.zeros_like(gx)
        if disp:
            rg = np.random.default_rng(4)
            for _ in range(160):  # sum of tiling sines: exact repeat
                kx, ky = rg.integers(-60, 61, 2) * 1.0
                k = math.hypot(kx, ky)
                if k < disp_scale or k == 0:
                    continue
                z += np.sin(2 * math.pi * (kx * gx + ky * gy) / size + rg.uniform(0, 6.283)) * disp / k**0.8
        if grid:
            z += grid(gx, gy)
        v = np.stack([gx.ravel(), gy.ravel(), z.ravel()], 1)
        idx = np.arange(n * n).reshape(n, n)
        f = np.stack(
            [idx[:-1, :-1].ravel(), idx[:-1, 1:].ravel(), idx[1:, 1:].ravel(), idx[1:, :-1].ravel()], 1
        )
        me.from_pydata(v.tolist(), [], f.tolist())
        me.shade_smooth()
        me.materials.append(material(name, (0, 0, 0), 0, colfn(size)))
        s.collection.objects.link(bpy.data.objects.new(name, me))
        return render_passes(s, 'g_' + name)

    return go


def c_asphalt(S):
    def f(nt):
        big = tile_noise(nt, S, S, 0.5, 7, 0.62, 2, 'xy')
        fine = tile_noise(nt, S, S, 26, 3, 0.7, 6, 'xy')
        crack = tile_noise(nt, S, S, 1.6, 8, 0.75, 11, 'xy')
        c = nt.mix(nt.ramp(big, [(0.3, 0.0), (0.7, 1.0)]), (0.105, 0.105, 0.108), (0.165, 0.163, 0.16))
        c = nt.mix(nt.math('MULTIPLY', nt.ramp(fine, [(0.4, 0.0), (0.66, 1.0)]), 0.5), c, (0.26, 0.255, 0.25))
        return nt.mix(
            nt.math('MULTIPLY', nt.ramp(crack, [(0.488, 0.0), (0.5, 1.0), (0.512, 0.0)]), 0.35),
            c,
            (0.05, 0.05, 0.05),
        )

    return f


def c_paving(S):
    def f(nt):
        pos = nt.n('ShaderNodeNewGeometry').outputs['Position']
        b = nt.n(
            'ShaderNodeTexBrick',
            {
                'Vector': pos,
                'Color1': (0.44, 0.425, 0.40, 1),
                'Color2': (0.36, 0.35, 0.335, 1),
                'Mortar': (0.17, 0.16, 0.15, 1),
                'Scale': 1.0,
                'Mortar Size': 0.012,
                'Brick Width': 0.5,
                'Row Height': 0.5,
            },
            offset=0.5,
        )
        n = tile_noise(nt, S, S, 0.6, 7, 0.6, 3, 'xy')
        return nt.mix(
            nt.math('MULTIPLY', nt.ramp(n, [(0.42, 1.0), (0.6, 0.0)]), 0.4), b.outputs[0], (0.20, 0.19, 0.175)
        )

    return f


def c_grass(lo, hi, dry, amt):
    def g(S):
        def f(nt):
            big = tile_noise(nt, S, S, 0.32, 6, 0.6, 1, 'xy')
            mid = tile_noise(nt, S, S, 2.6, 6, 0.7, 5, 'xy')
            fine = tile_noise(nt, S, S, 22, 4, 0.75, 9, 'xy')
            c = nt.mix(nt.ramp(mid, [(0.32, 0.0), (0.68, 1.0)]), lo, hi)
            c = nt.mix(nt.math('MULTIPLY', nt.ramp(big, [(0.5, 0.0), (0.72, 1.0)]), amt), c, dry)
            return nt.mix(
                nt.math('MULTIPLY', nt.ramp(fine, [(0.35, 1.0), (0.58, 0.0)]), 0.55),
                c,
                tuple(x * 0.38 for x in lo),
            )

        return f

    return g


def c_soil(S):
    def f(nt):
        big = tile_noise(nt, S, S, 0.4, 7, 0.6, 1, 'xy')
        fine = tile_noise(nt, S, S, 12, 5, 0.7, 5, 'xy')
        c = nt.mix(nt.ramp(big, [(0.3, 0.0), (0.7, 1.0)]), (0.40, 0.33, 0.24), (0.55, 0.47, 0.35))
        return nt.mix(
            nt.math('MULTIPLY', nt.ramp(fine, [(0.4, 1.0), (0.6, 0.0)]), 0.4), c, (0.24, 0.19, 0.13)
        )

    return f


def c_ballast(S):
    def f(nt):
        v = tile_noise(nt, S, S, 16, 4, 0.8, 4, 'xy')
        return nt.mix(nt.ramp(v, [(0.35, 0.0), (0.65, 1.0)]), (0.12, 0.105, 0.095), (0.36, 0.33, 0.30))

    return f


def c_water(S):
    return lambda nt: nt.mix(0.0, (0.5, 0.5, 0.5), (0.5, 0.5, 0.5))


TOPS = [
    ('roof_grey', roof_flat(3, (0.34, 0.34, 0.335), 11)),
    ('roof_mech', roof_flat(15, (0.42, 0.41, 0.395), 23)),
    (
        'roof_clay',
        roof_tiles([(0.42, 0.17, 0.095), (0.36, 0.14, 0.08), (0.47, 0.21, 0.12)], 4.0, 12, 18, 'clay'),
    ),
    (
        'roof_slate',
        roof_tiles(
            [(0.085, 0.09, 0.10), (0.12, 0.122, 0.13), (0.07, 0.072, 0.08)], 4.0, 20, 14, 'slate', False
        ),
    ),
    ('roof_metal', roof_metal),
    ('roof_solar', roof_flat(3, (0.62, 0.615, 0.60), 41, solar=True)),
    ('asphalt', ground('asphalt', 10.0, c_asphalt, 0.004, 14)),
    (
        'paving',
        ground(
            'paving',
            6.0,
            c_paving,
            0.002,
            6,
            lambda x, y: -0.008 * ((np.abs((x % 0.5) - 0.25) > 0.238) | (np.abs((y % 0.5) - 0.25) > 0.238)),
        ),
    ),
    (
        'grass',
        ground(
            'grass',
            18.0,
            c_grass((0.075, 0.125, 0.028), (0.17, 0.225, 0.06), (0.30, 0.28, 0.11), 0.45),
            0.05,
            8,
        ),
    ),
    (
        'scrub',
        ground(
            'scrub',
            18.0,
            c_grass((0.035, 0.065, 0.018), (0.085, 0.125, 0.035), (0.15, 0.125, 0.065), 0.55),
            0.22,
            6,
        ),
    ),
    ('soil', ground('soil', 14.0, c_soil, 0.05, 5)),
    ('ballast', ground('ballast', 6.0, c_ballast, 0.06, 26)),
    ('water', ground('water', 24.0, c_water, 0.055, 5)),
]


def write(n, p, nrm, name):
    ao = np.clip(p['ao'].mean(-1, keepdims=True), 0, 1)
    col = np.clip(p['color'], 0, 1)
    glass = (
        (np.abs(p['index'] - GLASS) < 0.5).astype(np.float32)
        if name in [f[0] for f in FACADES]
        else np.zeros(p['index'].shape, np.float32)
    )
    ln = np.linalg.norm(nrm, axis=-1, keepdims=True)
    nrm = np.where(ln > 0.2, nrm / np.maximum(ln, 1e-6), [0, 0, 1])
    a = to8(srgb(col * (0.18 + 0.82 * ao**1.15)))
    b = to8(np.dstack([nrm[..., 0] * 0.5 + 0.5, nrm[..., 1] * 0.5 + 0.5, glass]))
    save(a, '', 82, {1024: f'{OUT}/kit/1024/a_{n:02d}.webp', 512: f'{OUT}/kit/512/a_{n:02d}.webp'})
    save(b, '', 88, {512: f'{OUT}/kit/1024/b_{n:02d}.webp', 256: f'{OUT}/kit/512/b_{n:02d}.webp'})
    print(
        f'[kit] {n:02d} {name}: colour mean {a.mean((0, 1)).round()} glass {glass.mean():.2f} ao {ao.mean():.2f}',
        flush=True,
    )


if __name__ == '__main__':
    os.environ.setdefault('PYTHONHASHSEED', '0')
    if os.environ.get('_KIT') != '1':  # hash() must be stable between runs
        os.environ['_KIT'] = '1'
        os.environ['PYTHONHASHSEED'] = '0'
        os.execv(sys.executable, [sys.executable] + sys.argv)
    # 12 to 14 and 16 to 21 come from Material Maker now (tools/materials); ask for them by number to get the Blender versions back
    want = [int(x) for x in sys.argv[1:]] or [*range(12), 15, 22, 24, 25, 26]
    for n in want:
        if n in LAYER_OF.values():
            p, nrm, name = bake_facade(n)
        else:
            name, go = TOPS[n - 10]
            p = go(1024, 24)
            w = p['normal']
            nrm = np.dstack([w[..., 0], w[..., 1], w[..., 2]])
        write(n, p, nrm, name)
