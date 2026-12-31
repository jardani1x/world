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


def pane_mats(night=False):
    """what is behind the glass: dark rooms, blinds, curtains (first-hit colour, flagged as glass)"""
    cols = [
        (0.035, 0.045, 0.055),
        (0.05, 0.06, 0.07),
        (0.028, 0.035, 0.045),
        (0.10, 0.105, 0.10),
        (0.30, 0.29, 0.26),
        (0.42, 0.40, 0.36),
        (0.20, 0.16, 0.12),
    ]
    return [material(f'pane{i}', c, GLASS) for i, c in enumerate(cols)]


def window(B, frame, panes, x0, x1, z0, z1, y=0.18, key=(), mull=1, trans=0, fr=0.06, curtains=0.45, d=0.05):
    """a window set back y metres: frame, glass split into (mull+1) lights, sometimes blinds or curtains"""
    B.box(frame, x0, x1, y - d, y + d, z0, z0 + fr)
    B.box(frame, x0, x1, y - d, y + d, z1 - fr, z1)
    n = mull + 1
    for i in range(n + 1):
        x = x0 + (x1 - x0 - fr) * i / n
        B.box(frame, x, x + fr, y - d, y + d, z0, z1)
    for t in range(trans):
        z = z0 + (z1 - z0) * (t + 1) / (trans + 1)
        B.box(frame, x0, x1, y - d * 0.8, y + d * 0.8, z - fr / 2, z + fr / 2)
    base = panes[int(rnd(*key, 'p') * 4)]
    B.quad(base, [(x0, y + 0.03, z0), (x1, y + 0.03, z0), (x1, y + 0.03, z1), (x0, y + 0.03, z1)])
    r = rnd(*key, 'c')
    if r < curtains:  # a blind pulled part-way, or curtains at the sides
        m = panes[4 + int(rnd(*key, 'cm') * 3)]
        if rnd(*key, 'k') < 0.55:
            h = (z1 - z0) * (0.2 + 0.65 * rnd(*key, 'h'))
            B.quad(
                m, [(x0, y + 0.02, z1 - h), (x1, y + 0.02, z1 - h), (x1, y + 0.02, z1), (x0, y + 0.02, z1)]
            )
        else:
            w = (x1 - x0) * (0.12 + 0.2 * rnd(*key, 'w'))
            B.quad(
                m, [(x0, y + 0.02, z0), (x0 + w, y + 0.02, z0), (x0 + w, y + 0.02, z1), (x0, y + 0.02, z1)]
            )
            B.quad(
                m, [(x1 - w, y + 0.02, z0), (x1, y + 0.02, z0), (x1, y + 0.02, z1), (x1 - w, y + 0.02, z1)]
            )


def wall_with_hole(B, m, X0, X1, Z0, Z1, x0, x1, z0, z1, depth=0.3, front=0.0):
    B.box(m, X0, x0, front, front + depth, Z0, Z1)
    B.box(m, x1, X1, front, front + depth, Z0, Z1)
    B.box(m, x0, x1, front, front + depth, Z0, z0)
    B.box(m, x0, x1, front, front + depth, z1, Z1)


def ac_unit(B, body, dark, x, z, y=-0.32):
    B.box(body, x, x + 0.82, y, y + 0.3, z, z + 0.56)
    B.box(dark, x + 0.08, x + 0.5, y - 0.01, y, z + 0.07, z + 0.49)


# ---------------------------------------------------------------- facades: f(B, mats..., i, j, x, z) draws bay i of storey j
def F_glass(bw, sh):
    W, H = 4 * bw, 4 * sh
    al = material('alu', (0.42, 0.44, 0.46), 1)
    sp = material('spandrel', (0.10, 0.125, 0.145), GLASS)
    P = pane_mats()
    fin = material('fin', (0.62, 0.64, 0.66), 1)

    def f(B, i, j, x, z):
        k = ('g', i % 4, j % 4)
        for s in range(2):
            x0 = x + s * bw / 2
            x1 = x0 + bw / 2
            t = rnd(*k, s, 't')
            B.quad(
                P[int(t * 4)],
                [(x0, 0.12, z + 0.95), (x1, 0.12, z + 0.95), (x1, 0.12, z + sh), (x0, 0.12, z + sh)],
            )
            if rnd(*k, s, 'b') < 0.32:
                h = (sh - 0.95) * (0.25 + 0.7 * rnd(*k, s, 'h'))
                m = P[3 + int(rnd(*k, s, 'm') * 3)]
                B.quad(
                    m,
                    [
                        (x0, 0.115, z + sh - h),
                        (x1, 0.115, z + sh - h),
                        (x1, 0.115, z + sh),
                        (x0, 0.115, z + sh),
                    ],
                )
            B.quad(sp, [(x0, 0.11, z), (x1, 0.11, z), (x1, 0.11, z + 0.95), (x0, 0.11, z + 0.95)])
            B.box(al, x0 - 0.03, x0 + 0.03, -0.06, 0.14, z, z + sh)
        B.box(al, x, x + bw, 0.0, 0.14, z + 0.92, z + 0.98)
        B.box(al, x, x + bw, -0.02, 0.14, z - 0.035, z + 0.035)
        B.box(fin, x - 0.045, x + 0.045, -0.22, 0.02, z, z + sh)

    return f, W, H


def F_office(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('conc', (0, 0, 0), 0, noisy((0.72, 0.70, 0.67), W, H, 0.14, 0.7, 0.45))
    fr = material('frame', (0.11, 0.115, 0.12), 1)
    P = pane_mats()
    sill = material('sill', (0, 0, 0), 0, noisy((0.62, 0.60, 0.57), W, H, 0.1, 1))

    def f(B, i, j, x, z):
        wall_with_hole(B, c, x, x + bw, z, z + sh, x + 0.28, x + bw - 0.28, z + 0.95, z + sh - 0.42, 0.42)
        window(B, fr, P, x + 0.28, x + bw - 0.28, z + 0.95, z + sh - 0.42, 0.34, ('o', i % 4, j % 4), 2, 0)
        B.box(sill, x + 0.2, x + bw - 0.2, -0.10, 0.1, z + 0.86, z + 0.96)
        B.box(c, x - 0.16, x + 0.16, -0.12, 0.05, z, z + sh)

    return f, W, H


def F_balcony(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('render', (0, 0, 0), 0, noisy((0.78, 0.765, 0.74), W, H, 0.10, 0.6, 0.28))
    slab = material('slab', (0, 0, 0), 0, noisy((0.70, 0.69, 0.67), W, H, 0.1, 1, 0.3))
    fr = material('frame', (0.20, 0.20, 0.205), 1)
    P = pane_mats()
    rail = material('rail', (0.30, 0.36, 0.38), GLASS)
    top = material('railtop', (0.35, 0.35, 0.36), 1)
    ac = material('ac', (0.72, 0.72, 0.70), 0)
    dk = material('dk', (0.09, 0.09, 0.09), 0)
    pots = [
        material('plant', (0.07, 0.14, 0.035), 0),
        material('chair', (0.28, 0.17, 0.10), 0),
        material('cloth', (0.45, 0.20, 0.16), 0),
    ]

    def f(B, i, j, x, z):
        k = ('b', i % 4, j % 4)
        if i % 2 == 0:  # recessed balcony with glass rail
            B.box(c, x, x + 0.22, 0, 1.6, z, z + sh)
            window(B, fr, P, x + 0.22, x + bw, z + 0.08, z + sh - 0.32, 1.35, k, 2, 0, curtains=0.6)
            B.box(c, x + 0.22, x + bw, 1.4, 1.6, z, z + sh)
            B.box(slab, x - 0.05, x + bw + 0.05, -0.35, 1.5, z - 0.12, z + 0.08)
            B.box(rail, x + 0.02, x + bw - 0.02, -0.30, -0.28, z + 0.12, z + 1.05)
            B.box(top, x, x + bw, -0.33, -0.25, z + 1.05, z + 1.1)
            if rnd(*k, 'q') < 0.6:
                q = x + 0.5 + rnd(*k, 'x') * (bw - 1.5)
                B.box(
                    pots[int(rnd(*k, 'y') * 3)], q, q + 0.45, 0.3, 0.7, z + 0.08, z + 0.6 + rnd(*k, 'z') * 0.6
                )
        else:
            wall_with_hole(B, c, x, x + bw, z, z + sh, x + 0.7, x + bw - 0.95, z + 0.85, z + sh - 0.45, 0.3)
            window(B, fr, P, x + 0.7, x + bw - 0.95, z + 0.85, z + sh - 0.45, 0.24, k, 1, 0, curtains=0.6)
            B.box(slab, x, x + bw, -0.06, 0.02, z - 0.10, z + 0.06)
            if rnd(*k, 'a') < 0.55:
                ac_unit(B, ac, dk, x + bw - 0.9, z + 0.25)

    return f, W, H


def F_slab(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('paint', (0, 0, 0), 0, noisy((0.84, 0.83, 0.80), W, H, 0.07, 0.5, 0.34))
    band = material('band', (0, 0, 0), 0, noisy((0.60, 0.60, 0.585), W, H, 0.08, 0.7, 0.3))
    fr = material('frame', (0.46, 0.47, 0.47), 1)
    P = pane_mats()
    ac = material('ac', (0.76, 0.76, 0.74), 0)
    dk = material('dk', (0.08, 0.08, 0.08), 0)
    led = material('ledge', (0, 0, 0), 0, noisy((0.70, 0.69, 0.67), W, H, 0.1, 1, 0.3))

    def f(B, i, j, x, z):
        k = ('s', i % 4, j % 4)
        wide = i % 2 == 0
        x0, x1 = (x + 0.4, x + bw - 0.35) if wide else (x + 0.85, x + bw - 0.8)
        wall_with_hole(B, c, x, x + bw, z, z + sh, x0, x1, z + 0.9, z + sh - 0.4, 0.22)
        window(B, fr, P, x0, x1, z + 0.9, z + sh - 0.4, 0.17, k, 3 if wide else 1, 0, fr=0.045, curtains=0.6)
        if wide:
            B.box(band, x, x + bw, -0.02, 0.02, z + 0.12, z + 0.82)
        B.box(led, x + 0.1, x + bw - 0.1, -0.42, 0.04, z + 0.02, z + 0.10)
        if rnd(*k, 'a') < 0.7:
            ac_unit(B, ac, dk, x + 0.5 + rnd(*k, 'ax') * (bw - 1.9), z + 0.10, -0.40)
        if i % 4 == 0:
            B.box(band, x - 0.12, x + 0.12, -0.18, 0.05, z, z + sh)

    return f, W, H


def brick_color(W, H, a=(0.36, 0.145, 0.095), b=(0.24, 0.095, 0.065), mortar=(0.42, 0.38, 0.34)):
    def f(nt):
        pos = nt.n('ShaderNodeNewGeometry').outputs['Position']
        sp = nt.n('ShaderNodeSeparateXYZ', {0: pos})
        v = nt.n('ShaderNodeCombineXYZ', {0: nt.math('ADD', sp.outputs[0], sp.outputs[1]), 1: sp.outputs[2]})
        n = nt.n(
            'ShaderNodeTexBrick',
            {
                'Vector': v.outputs[0],
                'Color1': (*a, 1),
                'Color2': (*b, 1),
                'Mortar': (*mortar, 1),
                'Scale': 1.0,
                'Mortar Size': 0.008,
                'Brick Width': 0.25,
                'Row Height': 0.08,
                'Bias': -0.1,
            },
        )
        big = tile_noise(nt, W, H, 0.7, 6, 0.6, 1.3)
        return nt.mix(
            nt.math('MULTIPLY', nt.ramp(big, [(0.35, 1.0), (0.65, 0.0)]), 0.35),
            n.outputs[0],
            (0.13, 0.07, 0.05),
        )

    return f


def F_brick(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('brick', (0, 0, 0), 0, brick_color(W, H))
    st = material('stone', (0, 0, 0), 0, noisy((0.60, 0.56, 0.49), W, H, 0.12, 1.2, 0.3))
    fr = material('white', (0.74, 0.73, 0.70), 1)
    P = pane_mats()
    dk = material('dk', (0.05, 0.05, 0.055), 0)

    def f(B, i, j, x, z):
        k = ('br', i % 4, j % 4)
        x0, x1 = x + 0.88, x + bw - 0.88
        wall_with_hole(B, c, x, x + bw, z, z + sh, x0, x1, z + 0.8, z + sh - 0.5, 0.32)
        window(B, fr, P, x0, x1, z + 0.8, z + sh - 0.5, 0.2, k, 0, 1, fr=0.07, curtains=0.6)
        B.box(st, x0 - 0.12, x1 + 0.12, -0.07, 0.1, z + 0.68, z + 0.80)
        B.box(st, x0 - 0.15, x1 + 0.15, -0.04, 0.1, z + sh - 0.5, z + sh - 0.26)
        if j % 4 == 3:
            B.box(st, x, x + bw, -0.08, 0.05, z + sh - 0.12, z + sh)
        if i % 4 == 2 and rnd(*k, 'esc') < 1:  # fire escape landing
            B.box(dk, x0 - 0.3, x1 + 0.3, -0.75, 0.0, z + 0.55, z + 0.59)
            for q in range(9):
                B.box(
                    dk,
                    x0 - 0.3 + q * (x1 - x0 + 0.6) / 8 - 0.012,
                    x0 - 0.3 + q * (x1 - x0 + 0.6) / 8 + 0.012,
                    -0.76,
                    -0.73,
                    z + 0.59,
                    z + 1.45,
                )
            B.box(dk, x0 - 0.3, x1 + 0.3, -0.77, -0.72, z + 1.45, z + 1.49)

    return f, W, H


def F_euro(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('plaster', (0, 0, 0), 0, noisy((0.80, 0.755, 0.665), W, H, 0.12, 0.6, 0.36))
    st = material('stone', (0, 0, 0), 0, noisy((0.78, 0.745, 0.68), W, H, 0.1, 1.4, 0.3))
    fr = material('white', (0.72, 0.70, 0.66), 1)
    P = pane_mats()
    sh_m = [material('shut0', (0.25, 0.32, 0.30), 0), material('shut1', (0.36, 0.38, 0.40), 0)]
    iron = material('iron', (0.035, 0.035, 0.04), 0)

    def f(B, i, j, x, z):
        k = ('e', i % 4, j % 4)
        x0, x1 = x + 0.95, x + bw - 0.95
        zt = z + sh - 0.55
        zb = z + 0.28
        wall_with_hole(B, c, x, x + bw, z, z + sh, x0, x1, zb, zt, 0.38)
        window(B, fr, P, x0, x1, zb, zt, 0.26, k, 1, 2, fr=0.055, curtains=0.65)
        for a, b_, y in ((x0 - 0.16, x0, 0), (x1, x1 + 0.16, 0)):
            B.box(st, a, b_, -0.05, 0.05, zb, zt)
        B.box(st, x0 - 0.22, x1 + 0.22, -0.12, 0.05, zt, zt + 0.16)
        if rnd(*k, 's') < 0.55:
            m = sh_m[(i % 4) % 2 if rnd('row', j % 4) < 0.5 else 0]
            for a, b_ in ((x0 - 0.60, x0 - 0.06), (x1 + 0.06, x1 + 0.60)):
                for q in range(16):
                    B.box(
                        m,
                        a,
                        b_,
                        -0.075,
                        -0.045 if q % 2 else -0.06,
                        zb + (zt - zb) * q / 16,
                        zb + (zt - zb) * (q + 1) / 16,
                    )
        # iron balustrade
        for q in range(12):
            B.box(
                iron,
                x0 + (x1 - x0) * q / 11 - 0.01,
                x0 + (x1 - x0) * q / 11 + 0.01,
                -0.12,
                -0.10,
                zb,
                zb + 0.95,
            )
        B.box(iron, x0 - 0.05, x1 + 0.05, -0.13, -0.09, zb + 0.95, zb + 0.99)
        B.box(st, x, x + bw, -0.10, 0.05, z - 0.09, z + 0.09)
        if j % 4 == 3:
            B.box(st, x, x + bw, -0.24, 0.05, z + sh - 0.2, z + sh - 0.06)

    return f, W, H


def F_stucco(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('stucco', (0, 0, 0), 0, noisy((0.78, 0.68, 0.54), W, H, 0.16, 0.8, 0.42))
    fr = material('frame', (0.17, 0.13, 0.10), 1)
    P = pane_mats()
    ac = material('ac', (0.72, 0.71, 0.68), 0)
    dk = material('dk', (0.08, 0.08, 0.08), 0)
    tr = material('trim', (0, 0, 0), 0, noisy((0.70, 0.61, 0.49), W, H, 0.1, 1.5, 0.4))
    cloth = [
        material(f'cl{q}', col, 0)
        for q, col in enumerate([(0.62, 0.62, 0.60), (0.16, 0.24, 0.38), (0.45, 0.13, 0.11)])
    ]

    def f(B, i, j, x, z):
        k = ('st', i % 4, j % 4)
        w = 0.62 if i % 2 else 0.45
        x0, x1 = x + bw / 2 - w, x + bw / 2 + w
        wall_with_hole(B, c, x, x + bw, z, z + sh, x0, x1, z + 1.0, z + sh - 0.6, 0.35)
        window(B, fr, P, x0, x1, z + 1.0, z + sh - 0.6, 0.28, k, 1, 0, curtains=0.5)
        B.box(tr, x0 - 0.14, x1 + 0.14, -0.05, 0.05, z + sh - 0.6, z + sh - 0.44)
        B.box(tr, x0 - 0.1, x1 + 0.1, -0.09, 0.05, z + 0.92, z + 1.0)
        if rnd(*k, 'a') < 0.6:
            ac_unit(B, ac, dk, x + 0.2 + (bw - 1.3) * (0 if rnd(*k, 'l') < 0.5 else 1), z + 0.9)
        if rnd(*k, 'c') < 0.3:
            for q in range(3):
                B.box(cloth[q], x0 - 0.1 + q * 0.42, x0 + 0.22 + q * 0.42, -0.35, -0.33, z + 0.35, z + 0.9)
            B.box(dk, x0 - 0.2, x1 + 0.3, -0.35, -0.33, z + 0.9, z + 0.92)
        if j % 4 == 0:
            B.box(tr, x, x + bw, -0.05, 0.05, z - 0.08, z + 0.08)

    return f, W, H


def F_metal(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('sheet', (0, 0, 0), 0, noisy((0.60, 0.63, 0.65), W, H, 0.10, 0.5, 0.45))
    P = pane_mats()
    fr = material('frame', (0.25, 0.26, 0.27), 1)
    trim = material('trim', (0.30, 0.33, 0.36), 0)
    door = material('door', (0.35, 0.37, 0.40), 0)

    def f(B, i, j, x, z):
        n = round(bw / 0.3)
        for q in range(n):  # trapezoidal cladding
            a = x + q * bw / n
            w = bw / n
            pts = [(a, 0.0), (a + w * 0.35, 0.0), (a + w * 0.5, 0.05), (a + w * 0.85, 0.05), (a + w, 0.0)]
            for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
                B.quad(c, [(xa, ya, z), (xb, yb, z), (xb, yb, z + sh), (xa, ya, z + sh)])
        if j % 4 in (1, 3):
            window(
                B,
                fr,
                P,
                x + 0.02,
                x + bw - 0.02,
                z + sh - 1.5,
                z + sh - 0.4,
                -0.06,
                ('m', i % 4, j % 4),
                4,
                0,
                curtains=0.1,
            )
        B.box(trim, x, x + bw, -0.05, 0.02, z - 0.06, z + 0.06)
        if j % 4 == 0 and i % 4 in (0, 2):
            for q in range(14):
                B.box(
                    door,
                    x + 1.0,
                    x + bw - 1.0,
                    -0.05 - 0.02 * (q % 2),
                    0.0,
                    z + 0.05 + q * 0.25,
                    z + 0.05 + (q + 1) * 0.25,
                )

    return f, W, H


def F_house(bw, sh):
    W, H = 4 * bw, 4 * sh
    P = pane_mats()
    fr = material('white', (0.80, 0.79, 0.77), 1)
    trim = material('trim', (0.82, 0.81, 0.79), 0)
    c = material('siding', (0, 0, 0), 0, noisy((0.80, 0.785, 0.75), W, H, 0.07, 0.7, 0.2))

    def f(B, i, j, x, z):
        k = ('h', i % 4, j % 4)
        n = 14
        x0, x1 = (x + 1.15, x + bw - 1.15) if i % 2 else (x + 0.8, x + bw - 0.8)
        for q in range(n):  # lap siding
            a, b_ = z + sh * q / n, z + sh * (q + 1) / n
            for xa, xb in ((x, x + bw),) if b_ <= z + 0.9 or a >= z + sh - 0.5 else ((x, x0), (x1, x + bw)):
                B.quad(c, [(xa, -0.022, a), (xb, -0.022, a), (xb, 0.0, b_), (xa, 0.0, b_)])
                B.quad(c, [(xa, 0.0, a), (xb, 0.0, a), (xb, -0.022, a), (xa, -0.022, a)])
        window(B, fr, P, x0, x1, z + 0.9, z + sh - 0.5, 0.05, k, 1 if i % 2 else 2, 1, fr=0.06, curtains=0.7)
        for a, b_ in ((x0 - 0.11, x0), (x1, x1 + 0.11)):
            B.box(trim, a, b_, -0.05, 0.02, z + 0.8, z + sh - 0.4)
        B.box(trim, x0 - 0.13, x1 + 0.13, -0.06, 0.02, z + sh - 0.5, z + sh - 0.38)
        B.box(trim, x0 - 0.13, x1 + 0.13, -0.08, 0.02, z + 0.8, z + 0.9)

    return f, W, H


def F_shop(bw, sh):
    W, H = 4 * bw, 4 * sh
    c = material('shopwall', (0, 0, 0), 0, noisy((0.55, 0.53, 0.50), W, H, 0.12, 0.8, 0.2))
    fr = material('frame', (0.07, 0.07, 0.075), 1)
    P = pane_mats()
    goods = [
        material(f'goods{q}', col, GLASS)
        for q, col in enumerate(
            [(0.32, 0.27, 0.20), (0.20, 0.23, 0.25), (0.36, 0.33, 0.30), (0.15, 0.20, 0.15)]
        )
    ]
    signs = [
        material(f'sign{q}', col, 0)
        for q, col in enumerate(
            [
                (0.12, 0.13, 0.15),
                (0.42, 0.10, 0.08),
                (0.10, 0.22, 0.33),
                (0.16, 0.27, 0.18),
                (0.62, 0.60, 0.55),
                (0.50, 0.33, 0.09),
            ]
        )
    ]
    aw = [
        material(f'awn{q}', col, 0)
        for q, col in enumerate(
            [(0.40, 0.09, 0.08), (0.11, 0.25, 0.17), (0.14, 0.20, 0.32), (0.55, 0.50, 0.42)]
        )
    ]

    def f(B, i, j, x, z):
        k = ('sh', i % 4, j % 4)
        wall_with_hole(B, c, x, x + bw, z, z + sh, x + 0.25, x + bw - 0.25, z + 0.35, z + sh - 0.95, 0.35)
        window(B, fr, P, x + 0.25, x + bw - 0.25, z + 0.35, z + sh - 0.95, 0.28, k, 2, 0, curtains=0)
        for q in range(4):
            a = x + 0.4 + q * (bw - 0.8) / 4
            h = 0.5 + rnd(*k, q) * 1.1
            B.quad(
                goods[int(rnd(*k, q, 'm') * 4)],
                [
                    (a, 0.30, z + 0.35),
                    (a + 0.7, 0.30, z + 0.35),
                    (a + 0.7, 0.30, z + 0.35 + h),
                    (a, 0.30, z + 0.35 + h),
                ],
            )
        B.box(
            signs[int(rnd(*k, 'sg') * 6)], x + 0.15, x + bw - 0.15, -0.14, 0.02, z + sh - 0.85, z + sh - 0.28
        )
        if rnd(*k, 'aw') < 0.55:
            m = aw[int(rnd(*k, 'am') * 4)]
            B.quad(
                m,
                [
                    (x + 0.2, -1.1, z + sh - 1.45),
                    (x + bw - 0.2, -1.1, z + sh - 1.45),
                    (x + bw - 0.2, -0.05, z + sh - 0.92),
                    (x + 0.2, -0.05, z + sh - 0.92),
                ],
            )
            B.box(m, x + 0.2, x + bw - 0.2, -1.12, -1.09, z + sh - 1.62, z + sh - 1.44)

    return f, W, H


FACADES = [
    ('glass', F_glass, 3.0, 3.9),
    ('office', F_office, 3.6, 3.7),
    ('balcony', F_balcony, 4.0, 3.1),
    ('slab', F_slab, 3.4, 2.8),
    ('brick', F_brick, 3.0, 3.2),
    ('euro', F_euro, 3.0, 3.4),
    ('stucco', F_stucco, 3.6, 3.2),
    ('metal', F_metal, 6.0, 4.5),
    ('house', F_house, 4.0, 2.8),
    ('shop', F_shop, 4.0, 4.2),
]


def bake_facade(n, res=1024, samples=24):
    name, fn, bw, sh = FACADES[n]
    s = reset(samples, (res, res))
    world_flat(s)
    f, W, H = fn(bw, sh)
    B = Boxes()
    for i in range(-1, 5):
        for j in range(-1, 5):
            f(B, i, j, i * bw, j * sh)
    B.build()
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


# ---------------------------------------------------------------- roofs and ground, seen from above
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
    want = [int(x) for x in sys.argv[1:]] or [*range(12), 15, 22]
    for n in want:
        if n < len(FACADES):
            p, nrm, name = bake_facade(n)
        else:
            name, go = TOPS[n - len(FACADES)]
            p = go(1024, 24)
            w = p['normal']
            nrm = np.dstack([w[..., 0], w[..., 1], w[..., 2]])
        write(n, p, nrm, name)
