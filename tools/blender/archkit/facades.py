"""Façade families of the kit. Each one fills a patch of 4 bays × 4 storeys that repeats exactly; cell(B, i, j) builds bay i of storey j
with its lower left corner at the origin. The same cells are shown as geometry close by (modules.py) and baked to a picture for the
distance (../kit.py), so nothing moves when one takes over from the other. Sizes follow common building practice for each type:
storey heights, sill and door heights, window proportions, balcony rails of 1.05 m."""

from parts import *


def c(layer, rgb, tint=False):
    return Mat(layer, rgb, tint)


# ---------------------------------------------------------------- the families
def glass_tower(B, i, j, bw, sh):
    """unitised curtain wall: two lights to the bay, spandrel glass, a deep fin on every module line"""
    fin = c(PAINT, (0.46, 0.48, 0.50))
    y = 0.12
    for s in range(2):
        x0, x1 = s * bw / 2, (s + 1) * bw / 2
        glass(B, x0 + 0.025, x1 - 0.025, 0.98, sh - 0.035, y, ('g', i, j, s), 0.34)
        B.open = (x0, x1, 0, 0.9)
        B.wall(Mat(PAINT, (0.0, 0.0, 0.5 + 0.02 * s), False, PANE), x0 + 0.025, x1 - 0.025, 0.035, 0.92, y)
        B.open = (0, 0, 0, 0)
        B.box(ALU, x0 - 0.025, x0 + 0.025, -0.05 if s else 0.0, y, 0, sh, 'btu')
    # half a post and half a beam, for the last bay and the top floor: elsewhere those of the next one cover them
    B.wall(ALU, bw - 0.025, bw, 0, sh, 0.01)
    B.wall(ALU, 0, bw - 0.025, sh - 0.035, sh, 0.01)
    B.box(ALU, 0, bw, 0.0, y, 0.92, 0.98, 'blr')
    B.box(ALU, 0, bw, -0.02, y, -0.035, 0.035, 'blr')
    if B.lod == 0:
        for z in (0.035, 0.98):
            B.box(RUBBER, 0, bw, y - 0.02, y - 0.004, z, z + 0.012, 'blr')
        B.box(fin, -0.012, 0.012, -0.20, 0.0, 0.0, sh, 'btu')
        B.box(fin, -0.045, 0.045, -0.24, -0.20, 0.0, sh, 'tu')
    else:
        B.box(fin, -0.04, 0.04, -0.24, 0.0, 0, sh, 'btu')
    B.shade(-0.045, 0.045, -0.24, 0, -9, sh + 9)
    B.shade(bw - 0.045, bw + 0.045, -0.24, 0, -9, sh + 9)


def office(B, i, j, bw, sh):
    """precast concrete frames of the 1970s with bronze windows"""
    w = c(CONCRETE, (0.52, 0.505, 0.475), True)
    x0, x1, z0, z1 = 0.36, bw - 0.36, 0.92, sh - 0.42
    hole(B, w, 0.16, bw - 0.16, 0, sh, x0, x1, z0, z1, 0.40)
    window(B, BRONZE, x0, x1, z0, z1, 0.36, ('o', i, j), 3, (), 0.055, curtains=0.45)
    B.open = (0, 0, 0, 0)
    for x in (0, bw):  # half a column at each end of the bay
        a, b = (0, 0.16) if x == 0 else (bw - 0.16, bw)
        B.box(w, a, b, -0.16, 0.0, 0, sh, 'btu' + ('l' if x == 0 else 'r'))
    B.box(w, 0.16, bw - 0.16, -0.05, 0, sh - 0.30, sh - 0.06, 'blr')
    sill(B, w.of(rgb=(0.46, 0.45, 0.42)), x0, x1, z0, 0.09)
    B.shade(-0.16, 0.16, -0.16, 0, -9, 19)
    B.shade(bw - 0.16, bw + 0.16, -0.16, 0, -9, 19)
    if B.lod == 0:
        for z in (0.0, sh):  # the joint between two storeys' panels
            B.box(RUBBER, 0.16, bw - 0.16, -0.002, 0.0, z - 0.008, z + 0.008, 'blr')


def balcony(B, i, j, bw, sh):
    """flats with set-back balconies beside a windowed bay; washing, plants and chairs"""
    w = c(PLASTER, (0.60, 0.585, 0.555), True)
    sl = c(CONCRETE, (0.50, 0.495, 0.475))
    k = ('b', i, j)
    if i % 2 == 0:
        d = 1.45
        B.box(w, 0, 0.2, 0, d, 0, sh, 'bltu')
        B.quad(w, [(bw, d, 0.08), (bw, 0, 0.08), (bw, 0, sh), (bw, d, sh)])
        B.quad(w, [(0.2, d, sh - 0.126), (bw, d, sh - 0.126), (bw, 0, sh - 0.126), (0.2, 0, sh - 0.126)])
        hole_y(B, w, 0.2, bw, 0.08, sh - 0.12, 0.62, bw - 0.35, 0.1, sh - 0.55, d)
        window(B, DARK, 0.62, bw - 0.35, 0.1, sh - 0.55, d + 0.1, k, 3, (), 0.06, curtains=0.6, opens=False)
        B.box(sl, 0, bw, -0.36, d, -0.12, 0.08, 'blr')
        B.wall(
            w, 0.2, bw, sh - 0.126, sh
        )  # over the opening. The slab of the next floor hides it, but the top floor has none
        B.shade(-0.0, bw, -0.36, 1.45, sh - 0.12, sh + 0.08)
        if j % 2:
            glass_rail(B, ALU, 0.0, bw, -0.31, 0.08)
        else:
            bars_rail(B, DARK, 0.0, bw, -0.31, 0.08)
        q = rnd(*k, 'q')
        if q < 0.4:
            planter(B, 0.5, 1.5, -0.16, 0.08, k)
        elif q < 0.75:
            x = 1.1 + rnd(*k, 'x') * 1.4
            t = c(WOOD, (0.33, 0.20, 0.11))
            B.box(t, x - 0.25, x + 0.25, 0.35, 0.8, 0.46, 0.50, '')
            B.box(t, x - 0.25, x + 0.25, 0.8, 0.84, 0.5, 0.98, '')
            for a in (-0.23, 0.2):
                for b in (0.37, 0.78):
                    B.box(t, x + a, x + a + 0.03, b, b + 0.03, 0.08, 0.46, 'tu')
        if rnd(*k, 'ac') < 0.45:
            air_con(B, bw - 1.05, 0.36, d, False)
    else:
        x0, x1, z0, z1 = 0.75, bw - 1.15, 0.85, sh - 0.45
        hole(B, w, 0, bw, 0, sh, x0, x1, z0, z1, 0.24)
        window(B, DARK, x0, x1, z0, z1, 0.22, k, 2, (), 0.055, curtains=0.6)
        B.open = (0, 0, 0, 0)
        sill(B, sl, x0, x1, z0, 0.08, 0.06)
        B.box(sl, 0, bw, -0.04, 0, -0.10, 0.06, 'blr')
        if rnd(*k, 'a') < 0.6:
            air_con(B, bw - 0.98, 0.34)


def hole_y(B, m, X0, X1, Z0, Z1, x0, x1, z0, z1, y):
    """a wall with an opening that stands y metres back"""
    B.open = (0, 0, 0, 0)
    for a, b, u, v in ((X0, x0, Z0, Z1), (x1, X1, Z0, Z1), (x0, x1, Z0, z0), (x0, x1, z1, Z1)):
        B.wall(m, a, b, u, v, y)
    d = y + 0.1
    B.quad(m, [(x0, y, z0), (x0, d, z0), (x0, d, z1), (x0, y, z1)])
    B.quad(m, [(x1, d, z0), (x1, y, z0), (x1, y, z1), (x1, d, z1)])
    B.quad(m, [(x0, d, z1), (x1, d, z1), (x1, y, z1), (x0, y, z1)])


def slab(B, i, j, bw, sh):
    """public housing: painted panels, a band under the wide windows, a ledge for the air conditioners, poles for the washing"""
    w = c(PLASTER, (0.66, 0.65, 0.62), True)
    band = c(PLASTER, (0.36, 0.38, 0.40), True)
    led = c(CONCRETE, (0.50, 0.49, 0.465))
    fr = c(PAINT, (0.40, 0.41, 0.41))
    k = ('s', i, j)
    wide = i % 2 == 0
    x0, x1 = (0.4, bw - 0.35) if wide else (0.85, bw - 0.8)
    z0, z1 = 0.92, sh - 0.40
    hole(B, w, 0, bw, 0, sh, x0, x1, z0, z1, 0.18)
    window(B, fr, x0, x1, z0, z1, 0.165, k, 4 if wide else 2, (), 0.045, 0.06, 0.6)
    B.open = (0, 0, 0, 0)
    if wide:
        B.box(band, 0, bw, -0.018, 0, 0.14, 0.82, 'blr')
    B.box(led, 0.08, bw - 0.08, -0.46, 0, 0.02, 0.10, '')
    B.shade(0.08, bw - 0.08, -0.46, 0, 0.02 + sh, 0.10 + sh)
    B.shade(0.08, bw - 0.08, -0.46, 0, 0.02, 0.10)
    B.box(led, x0 - 0.05, x1 + 0.05, -0.34, 0, z1 + 0.04, z1 + 0.10, '')  # a hood against rain and sun
    B.shade(x0 - 0.05, x1 + 0.05, -0.34, 0, z1 + 0.04, z1 + 0.10)
    if rnd(*k, 'a') < 0.7:
        air_con(B, 0.45 + rnd(*k, 'ax') * (bw - 1.8), 0.11, -0.06)
    if wide and rnd(*k, 'p') < 0.5:
        cloth = [(0.60, 0.60, 0.58), (0.10, 0.17, 0.33), (0.42, 0.09, 0.08), (0.62, 0.48, 0.16)]
        for q in range(3):
            x = 0.8 + q * 0.62
            B.tube(GALV, (x, 0, 0.78), (x, -1.5, 0.95), 0.014, 5)
            for t in range(3):
                y = -0.45 - t * 0.36
                m = c(FABRIC, cloth[int(rnd(*k, q, t) * 4)])
                h = 0.4 + 0.3 * rnd(*k, q, t, 'h')
                top = 0.78 - y * 0.113
                for s in (1, -1):
                    B.quad(
                        m,
                        [
                            (x + 0.004 * s, y + 0.15 * s, top - h),
                            (x + 0.004 * s, y - 0.15 * s, top - h),
                            (x + 0.004 * s, y - 0.15 * s, top),
                            (x + 0.004 * s, y + 0.15 * s, top),
                        ],
                    )
    if i % 4 == 0:
        B.box(band, -0.12, 0.12, -0.18, 0, 0, sh, 'btu')
        down_pipe(B, 0.24, 0, sh, c(PAINT, (0.45, 0.45, 0.43)))


def brick_flats(B, i, j, bw, sh):
    """red-brick walk-up: stone sills and lintels, sash windows, a fire escape in one bay"""
    w = c(BRICK, (0.315, 0.128, 0.082), True)
    st = c(STONE, (0.50, 0.46, 0.39))
    k = ('br', i, j)
    x0, x1, z0, z1 = 0.92, bw - 0.92, 0.80, sh - 0.50
    hole(B, w, 0, bw, 0, sh, x0, x1, z0, z1, 0.20)
    window(B, WHITE, x0, x1, z0, z1, 0.19, k, 1, (), 0.06, 0.06, 0.6, sash=True)
    B.open = (0, 0, 0, 0)
    sill(B, st, x0, x1, z0, 0.07, 0.09)
    lintel(B, st, x0, x1, z1, 0.22, 0.025)
    if B.lod == 0:  # the keystone
        B.box(st, (x0 + x1) / 2 - 0.09, (x0 + x1) / 2 + 0.09, -0.05, -0.025, z1 - 0.02, z1 + 0.26, 'b')
    if j == 3:
        run(B, st, 0, bw, sh - 0.14, STRING, 1.2)
    if rnd(*k, 'ac') < 0.22:  # a window unit
        B.box(CREAM, x0 + 0.18, x1 - 0.18, -0.26, 0.14, z0 + 0.02, z0 + 0.40, '')
        B.shade(x0 + 0.18, x1 - 0.18, -0.26, 0, z0 + 0.02, z0 + 0.4)
        if B.lod == 0:
            for q in range(6):
                B.box(DARK, x0 + 0.24, x1 - 0.24, -0.264, -0.26, z0 + 0.08 + q * 0.05, z0 + 0.10 + q * 0.05)
    if i == 2:
        a, b, f = x0 - 0.35, x1 + 0.35, -0.95
        n = 12 if B.lod == 0 else 3
        for q in range(n + 1):
            y = f + (0 - f) * q / n
            B.box(BLACK, a, b, y - 0.012, y + 0.012, 0.50, 0.54, '')
        bars_rail(B, BLACK, a, b, f, 0.52, 0.95)
        for x in (a, b):
            end_rail(B, BLACK, x, f, 0, 0.52, 0.95, 0.16)
        for x in (a + 0.1, b - 0.1):
            B.tube(BLACK, (x, 0, 0.0), (x, f + 0.05, 0.5), 0.02, 5)
        B.shade(a, b, f, 0, 0.5, 0.54)
        s = 10 if B.lod == 0 else 4
        for q in range(s):  # the stair up to the next landing
            t = (q + 0.5) / s
            x, z = a + 0.15 + (b - a - 0.5) * t, 0.54 + (sh - 0.04) * t
            B.box(BLACK, x - 0.09, x + 0.09, f + 0.05, f + 0.50, z, z + 0.02, '')
        for y in (f + 0.05, f + 0.50):
            B.tube(BLACK, (a + 0.05, y, 0.54), (b - 0.25, y, 0.5 + sh), 0.022, 5)
    if i == 0:
        down_pipe(B, 0.12, 0, sh, BLACK)


def euro(B, i, j, bw, sh):
    """nineteenth-century city house: tall casements, stone surrounds, shutters, wrought-iron rails, cornices"""
    w = c(PLASTER, (0.62, 0.565, 0.47), True)
    st = c(STONE, (0.58, 0.535, 0.455), True)
    k = ('e', i, j)
    x0, x1, z0, z1 = 0.97, bw - 0.97, 0.28, sh - 0.62
    hole(B, w, 0, bw, 0 if j == 1 else 0.08, sh, x0, x1, z0, z1, 0.30)
    window(B, WHITE, x0, x1, z0, z1, 0.28, k, 2, (0.27, 0.52, 0.76), 0.05, 0.06, 0.65)
    B.open = (0, 0, 0, 0)
    for a, b in ((x0 - 0.17, x0), (x1, x1 + 0.17)):  # the surround, stepped
        B.box(st, a, b, -0.05, 0, z0, z1, 'b')
        if B.lod == 0:
            t = (a, a + 0.05) if a < x0 else (b - 0.05, b)
            B.box(st, *t, -0.075, -0.05, z0, z1 + 0.17, 'b')
    B.box(st, x0, x1, -0.05, 0, z1, z1 + 0.17, 'blr')
    if j in (0, 1):  # the best floors have a hood on brackets
        B.mould(st, x0 - 0.30, x1 + 0.30, [(y * 0.95, z1 + 0.19 + z * 0.8) for y, z in CORNICE])
        B.shade(x0 - 0.30, x1 + 0.30, -0.23, 0, z1 + 0.25, z1 + 0.38)
        for x in (x0 - 0.19, x1 + 0.05):
            B.box(st, x, x + 0.14, -0.13, 0, z1 - 0.10, z1 + 0.19, 'b')
            if B.lod == 0:
                B.box(st, x + 0.02, x + 0.12, -0.17, -0.13, z1 + 0.05, z1 + 0.19, 'b')
    if rnd(*k, 's') < 0.55:
        m = c(BOARDS, ((0.11, 0.18, 0.16), (0.20, 0.23, 0.26))[int(rnd('e', j) * 2)])
        shutter(B, m, x0 - 0.70, x0 - 0.19, z0, z1)
        shutter(B, m, x1 + 0.19, x1 + 0.70, z0, z1)
    if j == 1:  # the long balcony of the second floor
        B.mould(
            st,
            0,
            bw,
            [
                (-0.72 * a, 0.09 + 0.14 * b)
                for a, b in ((0, 1), (1, 1), (1.03, 0.75), (1.0, 0.45), (0.94, 0.0), (0, 0))
            ],
            ends=False,
        )
        B.shade(-3, bw + 3, -0.74, 0, 0.09, 0.23)
        bars_rail(B, BLACK, 0, bw, -0.66, 0.22, 0.95, 0.125, 0.009, 0.07)
        for x in (0.35, bw - 0.47):
            B.box(st, x, x + 0.12, -0.5, 0, -0.14, 0.09, 'b')
        if rnd(*k, 'f') < 0.7:
            planter(B, 0.4, 1.1, -0.5, 0.23, k)
    else:
        bars_rail(B, BLACK, x0 - 0.02, x1 + 0.02, -0.09, z0, 0.92, 0.105, 0.008, 0.05)
        run(B, st, 0, bw, 0.0, STRING, 0.95)
    if j == 3:
        run(B, st, 0, bw, sh - 0.24, CORNICE, 1.1)
        if B.lod == 0:
            for q in range(8):
                x = (q + 0.5) * bw / 8
                B.box(st, x - 0.05, x + 0.05, -0.10, 0, sh - 0.33, sh - 0.24, 'b')
    if i == 0:
        down_pipe(B, 0.1, 0, sh, c(PAINT, (0.30, 0.29, 0.27)))


def stucco(B, i, j, bw, sh):
    """hot, dry cities: thick rendered walls, small deep windows with grilles, air conditioners, washing lines"""
    w = c(PLASTER, (0.60, 0.50, 0.37), True)
    tr = c(PLASTER, (0.54, 0.455, 0.345), True)
    k = ('st', i, j)
    h = 0.62 if i % 2 else 0.47
    x0, x1, z0, z1 = bw / 2 - h, bw / 2 + h, 1.0, sh - 0.62
    hole(B, w, 0, bw, 0, sh, x0, x1, z0, z1, 0.30)
    window(B, c(WOOD, (0.17, 0.10, 0.06)), x0, x1, z0, z1, 0.28, k, 2, (), 0.055, 0.06, 0.5)
    B.open = (0, 0, 0, 0)
    B.box(tr, x0 - 0.14, x1 + 0.14, -0.05, 0, z1, z1 + 0.15, 'b')
    sill(B, tr, x0, x1, z0, 0.10, 0.09)
    if i % 2 and rnd(*k, 'g') < 0.6:  # a grille
        n = round((x1 - x0) / (0.12 if B.lod == 0 else 0.3))
        for q in range(n + 1):
            x = x0 + (x1 - x0) * q / n
            B.tube(BLACK, (x, 0.03, z0), (x, 0.03, z1), 0.008, 4)
        for t in (0.2, 0.5, 0.8):
            B.box(BLACK, x0, x1, 0.024, 0.036, z0 + (z1 - z0) * t - 0.008, z0 + (z1 - z0) * t + 0.008, '')
    if rnd(*k, 'a') < 0.6:
        air_con(B, 0.22 if rnd(*k, 'l') < 0.5 else bw - 1.05, 0.95)
    if rnd(*k, 'c') < 0.35:
        for q in range(4):
            m = c(
                FABRIC,
                [(0.55, 0.55, 0.53), (0.10, 0.17, 0.33), (0.42, 0.09, 0.08), (0.52, 0.40, 0.12)][
                    int(rnd(*k, q) * 4)
                ],
            )
            a = x0 - 0.25 + q * 0.42
            for s in (0, 1):
                B.quad(
                    m,
                    [
                        (a, -0.42 - 0.008 * (1 - s), 0.3),
                        (a + 0.34, -0.42 - 0.008 * (1 - s), 0.3),
                        (a + 0.34, -0.42 - 0.008 * (1 - s), 0.86),
                        (a, -0.42 - 0.008 * (1 - s), 0.86),
                    ][:: 1 if s == 0 else -1],
                )
        B.tube(GALV, (x0 - 0.35, -0.42 - 0.008 * (1 - s), 0.87), (x1 + 0.45, -0.42, 0.87), 0.005, 4)
        for x in (x0 - 0.35, x1 + 0.45):
            B.box(GALV, x - 0.01, x + 0.01, -0.44, 0, 0.86, 0.88, '')
    if j == 0:
        B.box(tr, 0, bw, -0.05, 0, -0.08, 0.08, 'blr')
    if i == 3:
        down_pipe(B, bw - 0.15, 0, sh, c(PAINT, (0.40, 0.35, 0.28)), 0.04)


def shed(B, i, j, bw, sh):
    """industry: trapezoidal steel sheet, strip windows, roller doors at the foot"""
    w = c(PAINT, (0.40, 0.43, 0.45), True)
    tr = c(PAINT, (0.17, 0.19, 0.22))
    strip = j in (1, 3)
    z1 = sh - 1.5 if strip else sh
    door = j == 0 and i in (0, 2)
    n = round(bw / 0.3)
    f = bw / n
    wave = (
        [(0, 0.04), (0.35, 0.04), (0.5, 0.0), (0.85, 0.0), (1, 0.04)]
        if B.lod == 0
        else [(0, 0.04), (0.6, 0), (1, 0.04)]
    )
    for q in range(n):
        a = q * f
        for (xa, ya), (xb, yb) in zip(wave, wave[1:]):
            u, v = a + xa * f, a + xb * f
            if door and u > 0.99 and v < bw - 0.99:
                if sh > 3.7:
                    B.quad(w, [(u, ya, 3.7), (v, yb, 3.7), (v, yb, sh), (u, ya, sh)])
                continue
            B.quad(w, [(u, ya, 0), (v, yb, 0), (v, yb, z1), (u, ya, z1)])
            if strip:
                B.quad(w, [(u, ya, sh - 0.35), (v, yb, sh - 0.35), (v, yb, sh), (u, ya, sh)])
    if strip:
        window(B, tr, 0, bw, z1, sh - 0.35, 0.06, ('m', i, j), 5, (), 0.05, 0.06, 0.1, opens=False)
        B.box(tr, 0, bw, -0.06, 0.05, z1 - 0.05, z1, 'blr')
    B.box(tr, 0, bw, -0.03, 0.04, -0.06, 0.06, 'blr')
    if door:
        d = c(STEEL, (0.33, 0.35, 0.37))
        m = 26 if B.lod == 0 else 6
        for q in range(m):
            z = q * 3.6 / m
            B.quad(
                d,
                [
                    (1.0, 0.07, z),
                    (bw - 1.0, 0.07, z),
                    (bw - 1.0, 0.045, z + 3.6 / m),
                    (1.0, 0.045, z + 3.6 / m),
                ],
            )
        for x in (0.88, bw - 1.0):
            B.box(tr, x, x + 0.12, -0.05, 0.08, 0, 3.75, 'b')
        B.box(tr, 0.88, bw - 0.88, -0.30, 0.05, 3.6, 4.0, '')
        B.shade(0.88, bw - 0.88, -0.3, 0, 3.6, 4.0)
        for x in (0.6, bw - 0.6):  # bollards
            B.tube(c(PAINT, (0.62, 0.44, 0.04)), (x, -0.45, 0), (x, -0.45, 0.9), 0.07, 8, True)
    if j == 0 and i == 1:  # a small door and its lamp
        B.box(tr, 2.4, 3.5, -0.03, 0.05, 0, 2.2, 'b')
        B.wall(c(PAINT, (0.12, 0.22, 0.32)), 2.46, 3.44, 0.02, 2.14, -0.035)
        B.box(GALV, 3.30, 3.38, -0.09, -0.035, 1.0, 1.04, '')
        lantern(B, 2.95, 2.4)
    if i == 3:
        down_pipe(B, bw - 0.2, 0, sh, tr, 0.06)


def house(B, i, j, bw, sh):
    """timber house: lap siding, painted trim, sash windows with shutters on some"""
    w = c(BOARDS, (0.63, 0.615, 0.575), True)
    k = ('h', i, j)
    x0, x1 = (1.25, bw - 1.25) if i % 2 else (0.85, bw - 0.85)
    z0, z1 = 0.90, sh - 0.50
    B.open = (x0 - 0.1, x1 + 0.1, z0 - 0.1, z1 + 0.1)
    n = 16 if B.lod == 0 else 1
    for q in range(n):
        a, b = sh * q / n, sh * (q + 1) / n
        for u, v in ((0, bw),) if B.lod == 0 and (b <= z0 or a >= z1) else ((0, x0), (x1, bw)):
            if B.lod == 0:
                e = b - 0.016 if B.width else b  # close by: the thin shade under the next board
                B.quad(w, [(u, -0.02, a), (v, -0.02, a), (v, 0.0, e), (u, 0.0, e)])
                if B.width:
                    B.wall(w.of(rgb=[0.4 * q for q in w.rgb]), u, v, e, b)
                B.quad(w, [(u, 0.0, a), (v, 0.0, a), (v, -0.02, a), (u, -0.02, a)])
            else:
                B.wall(w, u, v, a, b, -0.01)
    if B.lod:
        B.wall(w, x0, x1, 0, z0, -0.01)
        B.wall(w, x0, x1, z1, sh, -0.01)
    B.open = (0, 0, 0, 0)
    window(B, WHITE, x0, x1, z0, z1, 0.06, k, 1 if i % 2 else 2, (0.5,), 0.05, 0.05, 0.7, sash=True)
    for a, b in ((x0 - 0.12, x0), (x1, x1 + 0.12)):
        B.box(WHITE, a, b, -0.05, 0.02, z0 - 0.1, z1 + 0.02, 'b')
    B.box(WHITE, x0 - 0.15, x1 + 0.15, -0.055, 0.02, z1, z1 + 0.13, 'b')
    B.box(WHITE, x0 - 0.18, x1 + 0.18, -0.085, 0.0, z1 + 0.13, z1 + 0.155, 'b')
    sill(B, WHITE, x0 - 0.08, x1 + 0.08, z0, 0.09, 0.05)
    if i % 2 and j % 2 == 0:
        m = c(BOARDS, (0.07, 0.11, 0.15))
        shutter(B, m, x0 - 0.60, x0 - 0.14, z0, z1)
        shutter(B, m, x1 + 0.14, x1 + 0.60, z0, z1)
    if i == 3:
        down_pipe(B, bw - 0.1, 0, sh, WHITE, 0.035)


SHOPS = [
    ((0.05, 0.055, 0.07), 'market'),
    ((0.36, 0.05, 0.04), 'cafe'),
    ((0.05, 0.15, 0.27), 'clothes'),
    ((0.07, 0.17, 0.10), 'books'),
]


def shop(B, i, j, bw, sh):
    """a shop: glazed front you can look into, with a floor, shelves, a counter, tables, clothes; fascia, awning, lamps"""
    # upper rows are only for the far picture: they show the same shops shifted along
    t = (i + j) % 4
    sign, sort = SHOPS[t]
    st = c(STONE, (0.40, 0.375, 0.335), True)
    fr = [DARK, c(BOARDS, (0.07, 0.13, 0.10)), DARK, c(BOARDS, (0.10, 0.06, 0.04))][t]
    base, top = 0.42, sh - 1.02
    x0, x1 = 0.22, bw - 0.22
    door = (x1 - 1.05, x1) if t % 2 else (x0, x0 + 1.05)
    win = (x0, door[0]) if t % 2 else (door[1], x1)
    B.open = (0, 0, 0, 0)
    for a, b in ((0, x0), (x1, bw)):
        B.box(st, a, b, -0.06, 0.25, 0, sh, 'btu' + ('l' if a == 0 else 'r'))
        if B.lod == 0:
            B.box(st, a, b, -0.09, -0.06, 0, 0.35, 'bu')
            B.box(st, a, b, -0.09, -0.06, top - 0.05, top + 0.12, 'b')
    B.box(fr, win[0], win[1], -0.02, 0.2, 0, base, 'b')
    if B.lod == 0:
        n = 3
        for q in range(n):
            a = win[0] + (win[1] - win[0]) * q / n
            b = win[0] + (win[1] - win[0]) * (q + 1) / n
            B.box(fr, a + 0.08, b - 0.08, -0.035, -0.02, 0.09, base - 0.08, 'b')
    pane = Mat(PAINT, (0.02, 0.03, 0.03), False, CLEAR)
    for q in range(2):
        a = win[0] + (win[1] - win[0]) * q / 2
        b = win[0] + (win[1] - win[0]) * (q + 1) / 2
        B.box(fr, a, a + 0.05, 0.02, 0.12, base, top, 'btu')
        B.wall(pane, a + 0.05, b, base + 0.05, top - 0.05, 0.08)
    B.box(fr, win[1] - 0.05, win[1], 0.02, 0.12, base, top, 'btu')
    B.box(fr, win[0], win[1], 0.0, 0.12, base, base + 0.05, 'blr')
    B.box(fr, win[0], win[1], 0.02, 0.12, top - 0.05, top, 'blr')
    a, b = door  # a glass door in a frame, with a bar to pull and a light above
    dt = 2.25
    for u, v, p, q in (
        (a, a + 0.07, 0, top),
        (b - 0.07, b, 0, top),
        (a + 0.07, b - 0.07, dt, dt + 0.07),
        (a + 0.07, b - 0.07, top - 0.05, top),
        (a + 0.07, b - 0.07, 0, 0.14),
    ):
        B.box(fr, u, v, 0.04, 0.12, p, q, 'b')
    B.wall(pane, a + 0.07, b - 0.07, 0.14, dt, 0.08)
    B.wall(pane, a + 0.07, b - 0.07, dt + 0.07, top - 0.05, 0.08)
    if B.lod == 0:
        hx = a + 0.13 if t % 2 else b - 0.13
        B.tube(GALV, (hx, 0.02, 0.85), (hx, 0.02, 1.45), 0.014, 8)
        for z in (0.9, 1.4):
            B.tube(GALV, (hx, 0.08, z), (hx, 0.02, z), 0.009, 5)
        B.box(c(IRON, (0.10, 0.10, 0.10)), a, b, -0.02, 0.1, -0.01, 0.015, 'bu')
    # fascia with a cornice, letters, and lamps on swan necks
    B.box(c(BOARDS, sign), 0.12, bw - 0.12, -0.12, 0.05, top + 0.06, sh - 0.36, 'b')
    B.mould(st, 0, bw, [(y * 0.9, sh - 0.36 + z * 0.7) for y, z in CORNICE], ends=False)
    B.wall(st, 0, bw, sh - 0.36, sh)  # behind it, up to the floor above
    B.shade(-1, bw + 1, -0.22, 0, sh - 0.3, sh - 0.2)
    ink = c(PAINT, (0.68, 0.60, 0.42))
    x = 0.75
    for q in range(7):  # raised letters: strokes, no words
        w = 0.13 + 0.12 * rnd('l', t, q)
        for s in range(2 + int(rnd('s', t, q) * 2)):
            y = top + 0.20 + s * 0.13
            if rnd('b', t, q, s) < 0.7:
                B.box(ink, x, x + w, -0.14, -0.12, y, y + 0.045, 'b')
        B.box(
            ink,
            x + w * rnd('v', t, q) * 0.8,
            x + w * rnd('v', t, q) * 0.8 + 0.045,
            -0.14,
            -0.12,
            top + 0.20,
            top + 0.50,
            'b',
        )
        x += w + 0.10
    if t in (1, 3):
        awning(
            B,
            c(FABRIC, (0.30, 0.045, 0.04) if t == 1 else (0.05, 0.15, 0.09)),
            0.25,
            bw - 0.25,
            top + 0.05,
            1.15,
            0.45,
        )
    elif B.lod == 0:
        for q in (0.8, bw / 2, bw - 0.8):
            B.tube(BLACK, (q, -0.05, sh - 0.40), (q, -0.42, sh - 0.34), 0.012, 5)
            B.tube(BLACK, (q, -0.42, sh - 0.34), (q, -0.42, sh - 0.45), 0.012, 5)
            B.box(
                Mat(PAINT, (1.0, 0.80, 0.50), False, LAMP),
                q - 0.06,
                q + 0.06,
                -0.48,
                -0.36,
                sh - 0.50,
                sh - 0.47,
                '',
            )
            B.box(BLACK, q - 0.08, q + 0.08, -0.50, -0.34, sh - 0.47, sh - 0.44, '')
    # inside
    d = 4.2
    zc = sh - 0.8
    paint = [(0.62, 0.61, 0.58), (0.30, 0.17, 0.10), (0.66, 0.63, 0.58), (0.34, 0.30, 0.24)][t]
    room(B, 0.02, bw - 0.02, 0.13, d, 0.01, zc, paint, (0.36, 0.33, 0.29), BRICK if t == 1 else PLASTER)
    ceiling_lights(B, 0.2, bw - 0.2, 0.4, d, zc, 2 if B.lod == 0 else 1)
    wd = Mat(WOOD, (0.30, 0.18, 0.10), False, INSIDE)
    if sort in ('market', 'books'):
        g = (
            Mat(GOODS, (0.42, 0.42, 0.42), False, INSIDE)
            if sort == 'market'
            else Mat(GOODS, (0.30, 0.22, 0.16), False, INSIDE)
        )
        B.box(g, 0.05, bw - 0.05, d - 0.35, d, 0.1, 2.2, 'blr')
        shelves(B, win[0] + 0.1, win[1] - 0.2, 0.35, 0.75, 0.01, 1.05)
        if B.lod == 0:
            shelves(B, win[0] + 0.1, win[1] - 0.3, 1.9, 2.5, 0.01, 1.6)
    elif sort == 'cafe':
        B.box(wd, 0.4, bw - 0.9, d - 1.2, d - 0.7, 0, 1.08, '')
        B.box(Mat(GOODS, (0.35, 0.28, 0.2), False, INSIDE), 0.4, bw - 0.5, d - 0.3, d, 1.2, 2.2, 'blr')
        table(B, win[0] + 0.75, 0.75, 0.01, stools=B.lod == 0)
        if B.lod == 0:
            table(B, win[0] + 1.9, 1.5, 0.01)
            for q in range(3):
                x = 0.9 + q * 0.9
                B.box(BLACK, x - 0.006, x + 0.006, d - 1.0, d - 0.988, 2.0, zc, '')
                B.box(
                    Mat(PAINT, (1.0, 0.75, 0.42), False, LAMP),
                    x - 0.09,
                    x + 0.09,
                    d - 1.08,
                    d - 0.9,
                    1.86,
                    2.0,
                    '',
                )
    else:
        rail = Mat(PAINT, (0.35, 0.33, 0.30), False, INSIDE)
        for y, n in ((0.7, 14), (2.2, 18)):
            if B.lod and y > 1:
                continue
            B.box(rail, win[0] + 0.3, win[1] - 0.3, y - 0.01, y + 0.01, 1.42, 1.44, '')
            for q in range(n if B.lod == 0 else 5):
                x = win[0] + 0.4 + q * (win[1] - win[0] - 0.8) / (n if B.lod == 0 else 5)
                m = Mat(
                    FABRIC,
                    [
                        (0.45, 0.43, 0.40),
                        (0.07, 0.09, 0.16),
                        (0.34, 0.08, 0.07),
                        (0.38, 0.29, 0.18),
                        (0.10, 0.17, 0.13),
                    ][int(rnd('cl', t, y, q) * 5)],
                    False,
                    INSIDE,
                )
                B.box(
                    m,
                    x,
                    x + (0.05 if B.lod == 0 else 0.2),
                    y - 0.24,
                    y + 0.24,
                    0.62 + 0.2 * rnd('ch', q),
                    1.41,
                    'b',
                )


def shophouse(B, i, j, bw, sh):
    """South-East Asian shophouse: louvred full-height windows, pilasters, glazed tiles and plaster swags in sugar colours"""
    w = c(PLASTER, (0.62, 0.55, 0.42), True)
    tr = c(PLASTER, (0.74, 0.72, 0.66))
    k = ('sh', i, j)
    # one house is two bays wide: a pilaster on every other line
    if i % 2 == 0:
        B.box(tr, 0, 0.24, -0.11, 0, 0, sh, 'bltu')
        if B.lod == 0:
            for a, b, y in ((0.0, 0.28, 0.14), (sh - 0.55, sh - 0.42, 0.14), (sh - 0.42, sh - 0.33, 0.17)):
                B.box(tr, 0, 0.27, -y, 0, a, b, 'bl')
        B.shade(0, 0.24, -0.11, 0, -9, 19)
    x0, x1, z0, z1 = (
        bw / 2 - 0.52 + (0.07 if i % 2 == 0 else -0.07),
        bw / 2 + 0.52 + (0.07 if i % 2 == 0 else -0.07),
        0.30,
        sh - 0.85,
    )
    hole(B, w, 0, bw, 0, sh, x0, x1, z0, z1 + 0.32, 0.22)
    m = c(
        BOARDS,
        [(0.06, 0.20, 0.17), (0.10, 0.17, 0.30), (0.32, 0.10, 0.07), (0.45, 0.33, 0.12)][(i // 2 + j) % 4],
    )
    B.open = (x0, x1, z0, z1 + 0.32)
    y = 0.10
    for a, b in ((x0, (x0 + x1) / 2), ((x0 + x1) / 2, x1)):
        fr = 0.055
        for u, v in ((a, a + fr), (b - fr, b)):
            B.box(m, u, v, y, y + 0.05, z0, z1, 'btu')
        for u in (z0, z0 + (z1 - z0) * 0.42, z1 - fr):
            B.box(m, a + fr, b - fr, y, y + 0.05, u, u + fr, 'blr')
        n = 30 if B.lod == 0 else 0
        for q in range(n):
            z = z0 + fr + (z1 - z0 - fr) * q / n
            B.quad(
                m,
                [
                    (a + fr, y + 0.004, z),
                    (b - fr, y + 0.004, z),
                    (b - fr, y + 0.036, z + 0.055),
                    (a + fr, y + 0.036, z + 0.055),
                ],
            )
        B.wall(m.of(rgb=[v * 0.65 for v in m.rgb]), a + fr, b - fr, z0 + fr, z1 - fr, y + 0.04)
    glass(B, x0, x1, z1 + 0.04, z1 + 0.30, 0.14, k, 0)  # the fanlight
    B.box(m, x0, x1, y, 0.16, z1, z1 + 0.04, 'blr')
    B.box(m, x0, x1, y, 0.16, z1 + 0.29, z1 + 0.32, 'blr')
    B.open = (0, 0, 0, 0)
    for a, b in ((x0 - 0.12, x0), (x1, x1 + 0.12)):
        B.box(tr, a, b, -0.05, 0, z0 - 0.02, z1 + 0.32, 'b')
    B.mould(tr, x0 - 0.2, x1 + 0.2, [(y_ * 0.7, z1 + 0.32 + z_ * 0.7) for y_, z_ in CORNICE])
    B.shade(x0 - 0.2, x1 + 0.2, -0.17, 0, z1 + 0.38, z1 + 0.47)
    B.box(
        c(MOSAIC, (0.10, 0.27, 0.25) if (i // 2) % 2 == 0 else (0.42, 0.20, 0.14)),
        x0 - 0.12,
        x1 + 0.12,
        -0.012,
        0,
        0.05,
        z0 - 0.03,
        'b',
    )  # tiles below the window
    if B.lod == 0:  # a swag of plaster above
        n = 12
        for q in range(n):
            a, b = q / n, (q + 1) / n
            f = lambda t: sh - 0.24 - 0.12 * math.sin(math.pi * t)
            B.tube(
                tr,
                (x0 + (x1 - x0) * a, -0.02, f(a)),
                (x0 + (x1 - x0) * b, -0.02, f(b)),
                0.022 + 0.018 * math.sin(math.pi * (a + b) / 2),
                5,
            )
        for x in (x0, x1):
            B.box(tr, x - 0.05, x + 0.05, -0.045, 0, sh - 0.29, sh - 0.19, 'b')
    run(B, tr, 0, bw, -0.02, STRING, 1.1)
    if j == 3:
        run(B, tr, 0, bw, sh - 0.22, CORNICE, 0.9)
    if rnd(*k, 'a') < 0.25:
        air_con(B, bw - 0.92 if i % 2 == 0 else 0.08, 0.5)


def georgian(B, i, j, bw, sh):
    """London stock brick: tall sashes with rubbed-brick arches, a stucco band, iron balconettes"""
    w = c(BRICK, (0.30, 0.225, 0.145), True)
    st = c(PLASTER, (0.66, 0.64, 0.585))
    k = ('ge', i, j)
    top = (0.62, 0.52, 0.72, 0.95)[j]
    x0, x1, z0, z1 = bw / 2 - 0.52, bw / 2 + 0.52, 0.72 if j else 0.62, sh - top
    hole(B, w, 0, bw, 0, sh, x0, x1, z0, z1, 0.115, st)
    window(B, WHITE, x0, x1, z0, z1, 0.105, k, 1, (0.5,), 0.045, 0.05, 0.6, sash=True)
    B.open = (0, 0, 0, 0)
    if B.lod == 0:  # the two uprights that make six panes over six
        for u in (1 / 3, 2 / 3):
            x = x0 + (x1 - x0) * u
            B.box(WHITE, x - 0.011, x + 0.011, 0.062, 0.075, z0 + 0.05, (z0 + z1) / 2, 'b')
            B.box(WHITE, x - 0.011, x + 0.011, 0.040, 0.053, (z0 + z1) / 2, z1 - 0.05, 'b')
        n = 11  # the flat arch
        for q in range(n):
            a, b = q / n - 0.5, (q + 1) / n - 0.5
            lo, hi = (x1 - x0) * 1.02, (x1 - x0) * 1.32
            m = c(BRICK, (0.36, 0.15, 0.08))
            g = 0.006
            B.quad(
                m,
                [
                    ((x0 + x1) / 2 + a * lo + g, -0.006, z1),
                    ((x0 + x1) / 2 + b * lo - g, -0.006, z1),
                    ((x0 + x1) / 2 + b * hi - g, -0.006, z1 + 0.30),
                    ((x0 + x1) / 2 + a * hi + g, -0.006, z1 + 0.30),
                ],
            )
    else:
        B.wall(c(BRICK, (0.33, 0.14, 0.08)), x0 - 0.08, x1 + 0.08, z1, z1 + 0.30, -0.006)
    sill(B, st, x0, x1, z0, 0.07, 0.08)
    if j == 0:
        run(B, st, 0, bw, -0.05, STRING, 1.6)
    if j == 1 and i % 2 == 0:
        B.box(st, x0 - 0.18, x1 + 0.18, -0.38, 0, z0 - 0.20, z0 - 0.09, '')
        B.shade(x0 - 0.18, x1 + 0.18, -0.38, 0, z0 - 0.2, z0 - 0.09)
        bars_rail(B, BLACK, x0 - 0.16, x1 + 0.16, -0.35, z0 - 0.09, 0.85, 0.10)
        for x in (x0 - 0.16, x1 + 0.16):
            end_rail(B, BLACK, x, -0.35, 0, z0 - 0.09, 0.85, 0.10)
        planter(B, x0 + 0.05, x1 - 0.05, -0.2, z0 - 0.09, k)
    if j == 3:
        run(B, st, 0, bw, sh - 0.42, CORNICE, 1.0)
    if i == 3:
        down_pipe(B, bw - 0.12, 0, sh, BLACK)
        if B.lod == 0 and j == 3:
            B.box(BLACK, bw - 0.25, bw + 0.0, -0.2, 0, sh - 0.62, sh - 0.42, '')


def modern(B, i, j, bw, sh):
    """flats of the 2010s: pale render and timber boards, floor-to-ceiling windows, balconies that hop from bay to bay"""
    w = c(PLASTER, (0.68, 0.67, 0.64), True)
    wd = c(WOOD, (0.33, 0.195, 0.105))
    sl = c(CONCRETE, (0.50, 0.495, 0.48))
    k = ('mo', i, j)
    x0, x1 = (0.45, bw - 1.35) if (i + j) % 2 else (1.35, bw - 0.45)
    z0, z1 = 0.12, sh - 0.42
    hole(B, w, 0, bw, 0, sh, x0, x1, z0, z1, 0.20, DARK)
    window(B, DARK, x0, x1, z0, z1, 0.19, k, 2, (), 0.06, 0.08, 0.55, opens=False)
    B.open = (0, 0, 0, 0)
    a, b = (x1 + 0.08, bw) if (i + j) % 2 else (0, x0 - 0.08)
    if B.lod == 0:
        n = round((b - a) / 0.09)
        for q in range(n):  # upright battens
            x = a + (b - a) * q / n
            B.box(wd, x + 0.012, x + 0.072, -0.045, 0, 0.05, sh - 0.05, 'b')
        B.wall(DARK, a, b, 0.05, sh - 0.05, -0.004)
    else:
        B.box(wd, a, b, -0.04, 0, 0.05, sh - 0.05, 'b')
    if (i + 2 * j) % 4 in (0, 1):
        d = 1.35
        B.box(sl, 0.1, bw - 0.1, -d, 0, -0.08, 0.10, 'b')
        B.shade(0.1, bw - 0.1, -d, 0, -0.08, 0.10)
        glass_rail(B, DARK, 0.14, bw - 0.14, -d + 0.05, 0.10)
        for x in (0.14, bw - 0.14):
            B.quad(
                Mat(PAINT, (0.30, 0.38, 0.38), False, CLEAR),
                [(x, -d + 0.05, 0.16), (x, 0, 0.16), (x, 0, 1.12), (x, -d + 0.05, 1.12)],
            )
            B.box(DARK, x - 0.02, x + 0.02, -d + 0.05, 0, 1.12, 1.16, 'b')
        if rnd(*k, 'p') < 0.6:
            planter(B, 0.35, 1.5, -d + 0.22, 0.10, k)
        else:
            B.box(wd, 1.6, 2.7, -0.75, -0.3, 0.42, 0.50, '')
            B.box(wd, 1.6, 2.7, -0.3, -0.24, 0.5, 0.95, '')
            for x in (1.65, 2.6):
                B.box(DARK, x, x + 0.04, -0.7, -0.3, 0.1, 0.42, 'tu')
    if (i + 2 * j) % 4 in (2, 3) or j != 0:
        # the slab of the balcony above throws its shade down here
        if (i + 2 * ((j + 1) % 4)) % 4 in (0, 1):
            B.shade(0.1, bw - 0.1, -1.35, 0, sh - 0.08, sh + 0.10)


# name, cell, bay width, storey height, and the layer it has in the map (citygen.js: L)
FAMILIES = [
    ('glass', glass_tower, 3.0, 3.9, 0),
    ('office', office, 3.6, 3.7, 1),
    ('balcony', balcony, 4.0, 3.1, 2),
    ('slab', slab, 3.4, 2.8, 3),
    ('brick', brick_flats, 3.0, 3.2, 4),
    ('euro', euro, 3.0, 3.4, 5),
    ('stucco', stucco, 3.6, 3.2, 6),
    ('metal', shed, 6.0, 4.5, 7),
    ('house', house, 4.0, 2.8, 8),
    ('shop', shop, 4.0, 4.2, 9),
    ('shophouse', shophouse, 2.7, 3.7, 24),
    ('georgian', georgian, 2.8, 3.3, 25),
    ('modern', modern, 4.2, 3.0, 26),
]


# ---------------------------------------------------------------- ground-floor entrances: they take the place of one cell
def entry_flats(B, bw, sh, wall):
    """a street door to flats: steps, canopy, glazed doors, bells, and the lobby behind"""
    x0, x1, z1 = bw / 2 - 0.85, bw / 2 + 0.85, min(2.6, sh - 0.4)
    hole(B, wall, 0, bw, 0, sh, x0, x1, 0.15, z1, 0.30)
    B.open = (0, 0, 0, 0)
    st = c(STONE, (0.46, 0.43, 0.38))
    B.box(st, x0 - 0.35, x1 + 0.35, -0.75, 0, 0, 0.075, 'bu')
    B.box(st, x0 - 0.15, x1 + 0.15, -0.42, 0.3, 0.075, 0.15, 'bu')
    fr = DARK
    pane = Mat(PAINT, (0.02, 0.03, 0.03), False, CLEAR)
    mid = (x0 + x1) / 2
    for a, b in ((x0, mid), (mid, x1)):
        for u, v, p, q in (
            (a, a + 0.07, 0.15, z1),
            (b - 0.07, b, 0.15, z1),
            (a + 0.07, b - 0.07, 0.15, 0.33),
            (a + 0.07, b - 0.07, z1 - 0.07, z1),
        ):
            B.box(fr, u, v, 0.20, 0.27, p, q, 'b')
        B.wall(pane, a + 0.07, b - 0.07, 0.33, z1 - 0.07, 0.235)
    if B.lod == 0:
        for x in (mid - 0.11, mid + 0.11):
            B.tube(GALV, (x, 0.16, 0.95), (x, 0.16, 1.6), 0.014, 8)
        B.box(GALV, x1 + 0.15, x1 + 0.33, -0.02, 0, 1.2, 1.6, 'b')
        for q in range(8):
            B.box(
                DARK,
                x1 + 0.17 + 0.075 * (q % 2),
                x1 + 0.225 + 0.075 * (q % 2),
                -0.026,
                -0.02,
                1.25 + 0.08 * (q // 2),
                1.285 + 0.08 * (q // 2),
                'b',
            )
    B.box(c(PAINT, (0.10, 0.105, 0.11)), x0 - 0.3, x1 + 0.3, -1.1, 0, z1 + 0.08, z1 + 0.18, 'b')
    B.shade(x0 - 0.3, x1 + 0.3, -1.1, 0, z1 + 0.08, z1 + 0.18)
    B.quad(
        Mat(PAINT, (1.0, 0.85, 0.62), False, LAMP),
        [
            (mid - 0.12, -0.4, z1 + 0.078),
            (mid + 0.12, -0.4, z1 + 0.078),
            (mid + 0.12, -0.64, z1 + 0.078),
            (mid - 0.12, -0.64, z1 + 0.078),
        ],
    )
    d = 3.6
    room(B, x0 - 0.3, x1 + 0.3, 0.31, d, 0.15, z1 + 0.05, (0.56, 0.52, 0.45), (0.40, 0.38, 0.34))
    ceiling_lights(B, x0 - 0.2, x1 + 0.2, 0.6, d, z1 + 0.05, 2)
    ins = lambda l, rgb: Mat(l, rgb, False, INSIDE)
    B.box(ins(STEEL, (0.40, 0.40, 0.42)), mid + 0.05, mid + 1.0, d - 0.03, d, 0.15, 2.3, 'b')  # the lift
    B.box(ins(PAINT, (0.05, 0.05, 0.05)), mid + 0.515, mid + 0.535, d - 0.035, d - 0.03, 0.15, 2.3, 'b')
    g = ins(PAINT, (0.30, 0.30, 0.30))
    for q in range(3):  # letter boxes
        for r in range(4):
            B.box(
                g, x0 - 0.3, x0 - 0.16, 1.0 + 0.36 * r, 1.33 + 0.36 * r, 1.0 + q * 0.28, 1.25 + q * 0.28, ''
            )
    if B.lod == 0:
        B.box(POT.of(kind=INSIDE), x0 - 0.1, x0 + 0.25, d - 0.6, d - 0.25, 0.15, 0.55, '')
        leaves(B, x0 - 0.15, x0 + 0.3, d - 0.42, 0.55, 0.9, ('lobby',))


def entry_house(B, bw, sh, wall):
    """a front door up two steps, with a small roof on brackets, a lamp and a house number"""
    x0, x1, z1 = bw / 2 - 0.52, bw / 2 + 0.52, 2.42
    hole(B, wall, 0, bw, 0, sh, x0, x1, 0.32, z1, 0.14)
    B.open = (0, 0, 0, 0)
    st = c(STONE, (0.44, 0.42, 0.38))
    B.box(st, x0 - 0.35, x1 + 0.35, -0.95, 0, 0, 0.16, 'bu')
    B.box(st, x0 - 0.2, x1 + 0.2, -0.60, 0.14, 0.16, 0.32, 'bu')
    panel_door(B, c(BOARDS, (0.30, 0.04, 0.035)), x0, x1, 0.32, z1, 0.13, True, ('door',))
    for a, b in ((x0 - 0.13, x0), (x1, x1 + 0.13)):
        B.box(WHITE, a, b, -0.05, 0, 0.32, z1 + 0.13, 'b')
    B.box(WHITE, x0, x1, -0.05, 0, z1, z1 + 0.13, 'blr')
    z = min(z1 + 0.22, sh - 0.3)
    B.box(WHITE, x0 - 0.35, x1 + 0.35, -0.75, 0, z, z + 0.09, 'b')
    B.quad(
        c(SLATE, (0.11, 0.115, 0.13)),
        [
            (x0 - 0.4, -0.80, z + 0.09),
            (x1 + 0.4, -0.80, z + 0.09),
            (x1 + 0.4, 0, z + 0.26),
            (x0 - 0.4, 0, z + 0.26),
        ],
    )
    B.shade(x0 - 0.35, x1 + 0.35, -0.75, 0, z, z + 0.09)
    for x in (x0 - 0.26, x1 + 0.18):
        B.tube(WHITE, (x + 0.04, 0, z - 0.45), (x + 0.04, -0.55, z), 0.03, 6)
        B.box(WHITE, x, x + 0.08, -0.05, 0, z - 0.5, z, 'b')
    lantern(B, x1 + 0.38, 1.85)
    if B.lod == 0:
        B.box(BRONZE, x1 + 0.30, x1 + 0.46, -0.012, 0, 1.5, 1.6, 'b')
        for x in (x0 - 0.3, x1 + 0.3):
            B.tube(POT, (x, -0.35, 0.16), (x, -0.35, 0.46), 0.14, 10, True)
            leaves(B, x - 0.12, x + 0.12, -0.35, 0.44, 0.5, ('pot', x))


# ---------------------------------------------------------------- on the roof: x and y from the thing's middle, z from the roof
def roof_chiller(B):
    """a packaged air-conditioning plant, 3.0 × 1.8 m, on rails, with two fans"""
    B.box(CREAM, -1.5, 1.5, -0.9, 0.9, 0.22, 1.75, '')
    for y in (-0.75, 0.65):
        B.box(GALV, -1.6, 1.6, y, y + 0.1, 0, 0.22, '')
    n = 11 if B.lod == 0 else 4
    for s in (-0.905, 0.9):
        for q in range(n):
            z = 0.40 + q * 1.2 / n
            B.box(DARK, -1.38, 0.2, s, s + 0.005, z, z + 0.6 / n, '')
    for x in (-0.75, 0.75):
        k = 16 if B.lod == 0 else 8
        for q in range(k):
            a, b = 2 * math.pi * q / k, 2 * math.pi * (q + 1) / k
            p, r = (x + 0.58 * math.cos(a), 0.58 * math.sin(a)), (x + 0.58 * math.cos(b), 0.58 * math.sin(b))
            B.quad(CREAM, [(*p, 1.75), (*r, 1.75), (*r, 1.98), (*p, 1.98)])
            B.quad(DARK, [(x, 0, 1.94), (*p, 1.94), (*r, 1.94), (x, 0, 1.94)][:3] + [(x, 0, 1.94)])
        for q in range(4):
            a = q * math.pi / 2 + x
            B.box(GALV, x - 0.58, x + 0.58, -0.012, 0.012, 1.97, 1.985, '') if q == 0 else None
            if B.lod == 0:
                B.tube(GALV, (x, 0, 1.96), (x + 0.57 * math.cos(a), 0.57 * math.sin(a), 1.96), 0.03, 4)
    B.tube(GALV, (1.5, 0.3, 0.7), (2.6, 0.3, 0.7), 0.09, 8)
    B.tube(GALV, (2.6, 0.3, 0.7), (2.6, 0.3, 0.0), 0.09, 8)


def roof_split(B):
    """three small outdoor units on a frame"""
    for q in range(3):
        k = Kit(B.lod)
        air_con(k, 0, 0.35, 0.34, False)
        B.faces += [
            (m, [(p[0] - 1.5 + q * 1.05, p[1], p[2]) for p in pts], n, uv, o) for m, pts, n, uv, o in k.faces
        ]
        B.box(CREAM, -1.5 + q * 1.05, -0.7 + q * 1.05, 0.27, 0.28, 0.35, 0.9, 'f')
    B.box(GALV, -1.6, 1.5, 0.0, 0.05, 0.28, 0.33, '')
    B.box(GALV, -1.6, 1.5, 0.22, 0.27, 0.28, 0.33, '')
    for x in (-1.55, 0, 1.45):
        B.box(GALV, x - 0.025, x + 0.025, 0.1, 0.15, 0, 0.3, 'tu')


def roof_vents(B):
    """a mushroom vent, a gooseneck and two soil pipes"""
    s = 14 if B.lod == 0 else 7
    B.box(c(FELT, (0.10, 0.10, 0.105)), -0.45, 0.45, -0.45, 0.45, 0, 0.18, 'u')
    B.tube(GALV, (0, 0, 0.18), (0, 0, 0.62), 0.24, s)
    for r0, r1, z0, z1 in ((0.42, 0.42, 0.62, 0.74), (0.42, 0.20, 0.74, 0.90), (0.20, 0.0, 0.90, 0.93)):
        for q in range(s):
            a, b = 2 * math.pi * q / s, 2 * math.pi * (q + 1) / s
            B.quad(
                GALV,
                [
                    (r0 * math.cos(a), r0 * math.sin(a), z0),
                    (r0 * math.cos(b), r0 * math.sin(b), z0),
                    (r1 * math.cos(b), r1 * math.sin(b), z1),
                    (r1 * math.cos(a) + 1e-4, r1 * math.sin(a), z1),
                ],
            )
    for x, h in ((1.1, 0.8), (1.4, 0.55)):
        B.tube(c(PAINT, (0.35, 0.35, 0.34)), (x, 0.2, 0), (x, 0.2, h), 0.055, 8, True)
    B.tube(GALV, (-1.1, 0, 0), (-1.1, 0, 0.8), 0.13, 8)
    B.tube(GALV, (-1.1, 0, 0.78), (-1.1, -0.35, 0.92), 0.13, 8)
    B.tube(GALV, (-1.1, -0.33, 0.95), (-1.1, -0.42, 0.62), 0.13, 8)


def roof_duct(B):
    """6 m of rectangular duct on trestles with a bend and a damper"""
    B.box(GALV, -3, 2.4, -0.35, 0.35, 0.45, 1.0, '')
    B.box(GALV, 2.4, 3.1, -0.35, 0.35, 0, 1.0, 'u')
    n = 6 if B.lod == 0 else 2
    for q in range(n + 1):
        x = -3 + 5.4 * q / n
        B.box(GALV, x - 0.02, x + 0.02, -0.39, 0.39, 0.41, 1.04, '')
    for x in (-2.2, 0.0, 1.8):
        for y in (-0.3, 0.26):
            B.box(BLACK, x, x + 0.05, y, y + 0.05, 0, 0.45, 'tu')
    B.box(CREAM, -0.5, 0.1, -0.52, -0.35, 0.6, 0.9, '')


def roof_tank(B):
    """a water tank 2.2 m across on a steel stand, with ladder and pipes"""
    s = 20 if B.lod == 0 else 9
    m = c(PAINT, (0.30, 0.32, 0.34))
    B.tube(m, (0, 0, 0.9), (0, 0, 2.7), 1.1, s, False)
    for r0, r1, z0, z1 in ((1.14, 0.25, 2.7, 3.05), (0.25, 0.0, 3.05, 3.08), (0.0, 1.1, 0.9, 0.901)):
        for q in range(s):
            a, b = 2 * math.pi * q / s, 2 * math.pi * (q + 1) / s
            p = [
                (r0 * math.cos(a) + 1e-4, r0 * math.sin(a), z0),
                (r0 * math.cos(b), r0 * math.sin(b), z0),
                (r1 * math.cos(b), r1 * math.sin(b), z1),
                (r1 * math.cos(a) + 1e-4, r1 * math.sin(a), z1),
            ]
            B.quad(
                m, p if r0 else p[2:] + p[:2]
            )  # begin where the side is not a point: that is where the normal comes from
    if B.lod == 0:
        for z in (1.2, 1.8, 2.4):
            B.tube(GALV, (0, 0, z), (0, 0, z + 0.05), 1.115, s)
    for x in (-0.75, 0.75):
        for y in (-0.75, 0.75):
            B.box(BLACK, x - 0.05, x + 0.05, y - 0.05, y + 0.05, 0, 0.9, 'tu')
        B.box(BLACK, x - 0.05, x + 0.05, -0.95, 0.95, 0.78, 0.9, '')
    for x in (-0.2, 0.2):
        B.box(GALV, x - 0.015, x + 0.015, -1.30, -1.27, 0, 3.2, '')
    for q in range(10 if B.lod == 0 else 0):
        B.box(GALV, -0.2, 0.2, -1.295, -1.275, 0.3 + q * 0.29, 0.32 + q * 0.29, '')
    B.tube(GALV, (1.0, 0.75, 0), (1.0, 0.75, 1.1), 0.05, 6)


def roof_stair(B):
    """the head of a staircase, 3.2 × 2.6 × 2.6 m, with a steel door, a lamp and a louvre"""
    w = c(PLASTER, (0.55, 0.54, 0.51), True)
    B.box(w, -1.6, 1.6, -1.3, 1.3, 0, 2.6, 'tu')
    B.box(c(CONCRETE, (0.44, 0.435, 0.42)), -1.75, 1.75, -1.45, 1.45, 2.6, 2.75, 'u')
    B.quad(
        c(CONCRETE, (0.35, 0.35, 0.34)),
        [(-1.75, 1.45, 2.6), (1.75, 1.45, 2.6), (1.75, -1.45, 2.6), (-1.75, -1.45, 2.6)],
    )
    B.box(DARK, -0.55, 0.55, -1.34, -1.3, 0.1, 2.25, 'b')
    B.wall(c(PAINT, (0.17, 0.24, 0.27)), -0.48, 0.48, 0.13, 2.18, -1.345)
    B.box(GALV, 0.33, 0.40, -1.40, -1.345, 1.05, 1.08, '')
    n = 8 if B.lod == 0 else 3
    for q in range(n):
        B.quad(
            DARK,
            [
                (1.602, -0.5, 1.4 + q * 0.7 / n),
                (1.602, 0.5, 1.4 + q * 0.7 / n),
                (1.66, 0.5, 1.4 + (q + 0.5) * 0.7 / n),
                (1.66, -0.5, 1.4 + (q + 0.5) * 0.7 / n),
            ],
        )
    B.box(Mat(PAINT, (1.0, 0.86, 0.62), False, LAMP), -0.12, 0.12, -1.38, -1.3, 2.32, 2.42, '')


def roof_solar(B):
    """a row of four solar panels tilted 12 degrees"""
    blue = c(PAINT, (0.010, 0.016, 0.040))
    for q in range(4):
        x = -2.15 + q * 1.08
        p = lambda u, v, d=0.0: (x + u * 1.04, -0.85 + v * 1.66 - d * 0.2, 0.25 + v * 0.36 + d)
        B.quad(blue, [p(0, 0), p(1, 0), p(1, 1), p(0, 1)])
        B.quad(GALV, [p(0, 1, -0.03), p(1, 1, -0.03), p(1, 0, -0.03), p(0, 0, -0.03)])
        for (a, b), (e, f) in (((0, 0), (1, 0)), ((1, 0), (1, 1)), ((1, 1), (0, 1)), ((0, 1), (0, 0))):
            B.quad(ALU, [p(a, b, -0.03), p(e, f, -0.03), p(e, f, 0.004), p(a, b, 0.004)])
        if B.lod == 0:
            for t in range(1, 6):
                B.quad(
                    ALU,
                    [
                        p(0.02, t / 6 - 0.002, 0.002),
                        p(0.98, t / 6 - 0.002, 0.002),
                        p(0.98, t / 6 + 0.002, 0.002),
                        p(0.02, t / 6 + 0.002, 0.002),
                    ],
                )
            B.quad(
                ALU,
                [p(0.498, 0.02, 0.002), p(0.502, 0.02, 0.002), p(0.502, 0.98, 0.002), p(0.498, 0.98, 0.002)],
            )
    for x in (-1.9, 0, 1.9):
        B.box(GALV, x, x + 0.04, 0.72, 0.76, 0, 0.6, 'tu')
        B.box(GALV, x, x + 0.04, -0.76, -0.72, 0, 0.26, 'tu')


def roof_dish(B):
    """a satellite dish and a television aerial"""
    s, r = (14, 5) if B.lod == 0 else (7, 2)
    m = c(PAINT, (0.50, 0.50, 0.49))
    P = lambda i, k: (
        0.45 * i / r * math.cos(2 * math.pi * k / s),
        -0.25 - 0.16 * (1 - (i / r) ** 2) * -1 + 0.45 * i / r * math.sin(2 * math.pi * k / s) * -0.35,
        0.95 + 0.45 * i / r * math.sin(2 * math.pi * k / s),
    )
    for i in range(r):
        for k in range(s):
            q = [P(i, k), P(i, k + 1), P(i + 1, k + 1), P(i + 1, k)]
            B.quad(m, q if i else [q[0], q[2], q[3], q[0]])
            B.quad(m, q[::-1] if i else [q[0], q[3], q[2], q[0]])
    B.tube(GALV, (0, 0, 0), (0, 0, 0.95), 0.03, 6)
    B.tube(GALV, (0, -0.1, 0.55), (0, -0.62, 0.9), 0.012, 5)
    B.tube(GALV, (0.9, 0.2, 0), (0.9, 0.2, 2.6), 0.02, 6)
    for q in range(7):
        w = 0.55 - q * 0.05
        B.box(GALV, 0.9 - w / 2, 0.9 + w / 2, -0.35 + q * 0.17, -0.34 + q * 0.17, 2.5, 2.512, '')
    B.box(GALV, 0.893, 0.907, -0.4, 0.75, 2.488, 2.502, '')


def roof_chimney(B):
    """a brick stack with a stone cap and three pots"""
    B.box(c(BRICK, (0.30, 0.125, 0.08)), -0.55, 0.55, -0.26, 0.26, -1.2, 1.15, 'tu')
    B.box(c(BRICK, (0.30, 0.125, 0.08)), -0.60, 0.60, -0.31, 0.31, 0.92, 1.05, '')
    B.box(c(STONE, (0.42, 0.40, 0.36)), -0.64, 0.64, -0.35, 0.35, 1.15, 1.25, '')
    for x in (-0.34, 0, 0.34):
        B.tube(POT, (x, 0, 1.25), (x, 0, 1.68), 0.115, 10 if B.lod == 0 else 5, False)
        B.tube(POT, (x, 0, 1.60), (x, 0, 1.68), 0.14, 10 if B.lod == 0 else 5, True)
    B.box(c(PAINT, (0.20, 0.20, 0.21)), -0.62, 0.62, -0.33, 0.33, 0.02, 0.05, '')


def roof_light(B):
    """a skylight with a pitched glass top, 2.4 × 1.2 m"""
    B.box(c(PLASTER, (0.55, 0.54, 0.52)), -1.2, 1.2, -0.6, 0.6, 0, 0.35, 'tu')
    g = Mat(PAINT, (0.0, 0.5, 0.31), False, PANE)
    B.quad(g, [(-1.2, -0.6, 0.35), (1.2, -0.6, 0.35), (1.2, 0, 0.75), (-1.2, 0, 0.75)])
    B.quad(g, [(1.2, 0.6, 0.35), (-1.2, 0.6, 0.35), (-1.2, 0, 0.75), (1.2, 0, 0.75)])
    for x in (-1.2, 1.2):
        B.quad(ALU, [(x, -0.6, 0.35), (x, 0.6, 0.35), (x, 0.0, 0.75), (x, 0.0, 0.75)][:: 1 if x > 0 else -1])
    for q in range(5):
        x = -1.2 + q * 0.6
        for s in (-1, 1):
            B.tube(ALU, (x, 0.6 * s, 0.35), (x, 0, 0.75), 0.02, 4)
    B.tube(ALU, (-1.2, 0, 0.76), (1.2, 0, 0.76), 0.03, 5)


def plinth(B):
    """the wall below the ground floor, 1 m wide, for houses on a slope"""
    B.wall(c(CONCRETE, (0.36, 0.355, 0.34)), 0, 1, -5, 0.02)


def coping(B):
    """the edge of a flat roof, 1 m wide: a capping stone with a lip over the street, a band under it, and the low wall behind it down to
    the roof. z = 0 is the underside of the stone; houses without a parapet get it a hand above their roof, so the wall is mostly hidden"""
    stone, wall = c(CONCRETE, (0.47, 0.46, 0.43)), c(CONCRETE, (0.30, 0.295, 0.28))
    B.quad(wall, [(1, 0.27, -0.92), (0, 0.27, -0.92), (0, 0.27, 0), (1, 0.27, 0)])
    B.quad(
        c(CONCRETE, (0.40, 0.39, 0.365)),
        [(0, -0.012, -0.24), (1, -0.012, -0.24), (1, -0.012, 0), (0, -0.012, 0)],
    )
    if B.lod:
        B.quad(stone, [(0, -0.05, 0), (1, -0.05, 0), (1, -0.05, 0.07), (0, -0.05, 0.07)])
        B.quad(stone, [(0, -0.05, 0.07), (1, -0.05, 0.07), (1, 0.30, 0.07), (0, 0.30, 0.07)])
        return
    B.box(stone, 0, 1, -0.05, 0.30, 0, 0.07, '')


ROOF = [
    roof_chiller,
    roof_split,
    roof_vents,
    roof_duct,
    roof_tank,
    roof_stair,
    roof_solar,
    roof_dish,
    roof_chimney,
    roof_light,
    plinth,
    coping,
]
