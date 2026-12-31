"""The building materials of the architecture kit, as physically based maps that repeat without a seam.

   python3 tools/blender/archkit/surfaces.py            → assets/photo/arch/{1024,512}/ for the map, library/materials/ for other engines

Every surface has albedo, normal, roughness, metallic and ambient occlusion. Albedo is stored as shades around a middle grey: the kit
colours each part itself, so one plaster serves every painted house. For the map they are packed two to a layer:
   pbr_a_NN  RGB = shade, A = ambient occlusion
   pbr_b_NN  four grey pictures, one under the other: normal across, normal up, roughness, metallic
and wear.webp, four grey pictures too, holds what age does to a wall: water streaks, cracks, blotches of dirt, chips and lichen.
Grey, because WebP blurs colours: normals kept as red and green came back with errors as large as themselves. And no such map is kept
in a see-through channel: browsers and picture libraries forget the RGB of a dot whose A is 0.

Made here from noise and geometry. photo_materials.py swaps in Poly Haven scans (CC0) where they can be downloaded."""

import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'assets', 'photo', 'arch')
LIB = os.path.join(ROOT, 'library', 'materials')
N = 1024
Y, X = np.mgrid[0:N, 0:N] / N


def rng(k):
    return np.random.default_rng(k)


def noise(seed, lo, hi, slope=1.0, stretch=1.0):
    """smooth noise that repeats, with features between 1/hi and 1/lo of the tile; stretch > 1 draws it out vertically. Mean 0, spread 1"""
    f = np.fft.fft2(rng(seed).normal(size=(N, N)))
    ky, kx = np.meshgrid(np.fft.fftfreq(N) * N, np.fft.fftfreq(N) * N, indexing='ij')
    k = np.hypot(kx, ky * stretch)
    k[0, 0] = 1
    g = np.where((k >= lo * 0.7) & (k <= hi * 1.4), k**-slope, 0) * np.exp(-((k / hi) ** 4))
    g[0, 0] = 0
    v = np.real(np.fft.ifft2(f * g))
    return v / v.std()


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cells(seed, n, warp=0.0):
    """distance to the nearest edge between n × n scattered cells (repeating), and each dot's cell number"""
    r = rng(seed)
    px, py = r.random((n, n)), r.random((n, n))
    x, y = X * n, Y * n
    if warp:
        x = x + noise(seed + 1, 2, 40, 1.2) * warp
        y = y + noise(seed + 2, 2, 40, 1.2) * warp
    d1, d2, who = np.full((N, N), 9.0), np.full((N, N), 9.0), np.zeros((N, N))
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            cx, cy = ix + dx, iy + dy
            mx, my = cx % n, cy % n
            d = np.hypot(cx + px[my, mx] - x, cy + py[my, mx] - y)
            near = d < d1
            d2 = np.where(near, d1, np.minimum(d2, d))
            who = np.where(near, my * n + mx, who)
            d1 = np.where(near, d, d1)
    return d2 - d1, who


def blur(a, r):
    ky, kx = np.meshgrid(np.fft.fftfreq(N), np.fft.fftfreq(N), indexing='ij')
    return np.real(np.fft.ifft2(np.fft.fft2(a) * np.exp(-2 * (np.pi * r) ** 2 * (kx**2 + ky**2))))


def maps(shade, height, span, rough, metal=0.0, depth=1.0, tint=None):
    """shade: brightness around 1; height in metres; span: metres the tile covers. → dict of maps"""
    px = span / N
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * px) * depth
    gy = (
        (np.roll(height, 1, 0) - np.roll(height, -1, 0)) / (2 * px) * depth
    )  # up in the picture = up the wall
    n = np.dstack([-gx, -gy, np.ones((N, N))])
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    ao = np.ones((N, N))
    for r, k in ((3, 0.5), (10, 0.35), (30, 0.25)):
        ao -= np.clip((blur(height, r) - height) / (r * px) * k * depth * 1.4, 0, 0.6)
    col = np.dstack([shade] * 3) if tint is None else shade[..., None] * tint
    col = col / col.mean((0, 1)).mean()
    return {
        'shade': col,
        'normal': n,
        'ao': np.clip(ao, 0.25, 1),
        'rough': np.clip(rough * np.ones((N, N)), 0.04, 1),
        'metal': np.clip(metal * np.ones((N, N)), 0, 1),
        'span': span,
    }


# ---------------------------------------------------------------- the surfaces
def plaster():
    """float-finished render: trowel sweeps, fine sand, a few hairline cracks"""
    grain, sweep, big = noise(1, 80, 420, 0.4), noise(2, 4, 26, 1.3), noise(3, 1, 5, 1.4)
    e, _ = cells(4, 5, 0.10)
    crack = (1 - smooth(0.004, 0.018, e)) * smooth(0.5, 1.4, noise(5, 1, 4, 1))
    h = grain * 0.00032 + sweep * 0.0009 - crack * 0.0016
    return maps(1 + grain * 0.018 + sweep * 0.022 + big * 0.03 - crack * 0.32, h, 4.0, 0.88 + grain * 0.02)


def concrete():
    """cast against boards: faint panel joints, tie holes, air bubbles, clouds of cement"""
    cloud, fine = noise(11, 1, 14, 1.3), noise(12, 60, 400, 0.5)
    e, w = cells(13, 60)
    holes = np.clip(1 - np.hypot(((X * 60) % 1) - 0.5, ((Y * 60) % 1) - 0.5) / 0.3, 0, 1) * (
        rng(14).random((60, 60))[(Y * 60).astype(int) % 60, (X * 60).astype(int) % 60] > 0.93
    )
    joint = (
        1 - smooth(0.0008, 0.0022, np.minimum(np.abs(((X + 0.5) % 1) - 0.5), np.abs(((X) % 1) - 0.5)))
    ) + (1 - smooth(0.0008, 0.0022, np.abs(((Y * 2 + 0.5) % 1) - 0.5) / 2))
    ties = sum(
        1 - smooth(0.0032, 0.0046, np.hypot(X - a, Y - b))
        for a in (0.125, 0.375, 0.625, 0.875)
        for b in (0.125, 0.375, 0.625, 0.875)
    )
    h = fine * 0.0002 + cloud * 0.0004 - holes * 0.003 - joint * 0.004 - ties * 0.012
    return maps(
        1 + cloud * 0.055 + fine * 0.014 - holes * 0.3 - joint * 0.22 - ties * 0.4, h, 4.0, 0.8 + cloud * 0.03
    )


def brick():
    """stretcher bond, 215 × 65 mm bricks and 10 mm joints: 2.025 m wide and 1.95 m high to the tile, every brick a little different"""
    nx, ny = 9, 26
    row = np.floor(Y * ny).astype(int)
    u = X * nx + (row % 2) * 0.5
    bx, by = u % 1, (Y * ny) % 1
    ex, ey = 0.010 / 0.225 / 2, 0.010 / 0.075 / 2
    wob = noise(21, 20, 160, 0.9) * 0.012
    d = np.minimum(np.minimum(bx, 1 - bx) - ex, (np.minimum(by, 1 - by) - ey) / 3) + wob * 0.4
    face = smooth(0.0, 0.022, d)
    who = (np.floor(u).astype(int) % nx) + row * nx
    r = rng(22)
    tone, hue, out = (
        r.normal(1, 0.13, nx * ny)[who],
        r.normal(0, 1, nx * ny)[who],
        r.normal(0, 1, nx * ny)[who],
    )
    burnt = (r.random(nx * ny) > 0.93)[who]
    fine, pit = noise(23, 60, 420, 0.5), np.clip(noise(24, 30, 150, 0.6) - 1.5, 0, 2)
    h = face * (0.007 + out * 0.0009) + fine * 0.00035 - pit * face * 0.0022
    col = tone * (1 + fine * 0.045 - pit * 0.15) * np.where(burnt, 0.62, 1)
    c = np.dstack([col * (1 + hue * 0.03), col * (1 - hue * 0.015), col * (1 - hue * 0.03)])
    mortar = 1.55 + noise(25, 40, 300, 0.6) * 0.09
    m = np.dstack(
        [mortar * 0.86, mortar * 1.75, mortar * 2.45]
    )  # grey beside red, once the wall's colour is laid over it
    f = face[..., None]
    out_ = maps(np.ones((N, N)), h, 2.0, np.where(face > 0.5, 0.82, 0.94) + fine * 0.02)
    k = c * f + m * (1 - f)
    out_['shade'] = k / k.mean((0, 1)).mean()
    return out_


def stone():
    """fine-grained limestone, bush-hammered and weathered"""
    bed, pit, fine = (
        noise(31, 2, 40, 1.1, 0.35),
        np.clip(noise(32, 24, 120, 0.7) - 1.1, 0, 2),
        noise(33, 90, 420, 0.4),
    )
    h = bed * 0.0006 + fine * 0.0004 - pit * 0.0016
    return maps(1 + bed * 0.05 + fine * 0.03 - pit * 0.10, h, 2.0, 0.84 + fine * 0.02)


def paint():
    """powder-coated aluminium: orange peel and dust in the corners"""
    peel, dust = noise(41, 90, 300, 0.7), noise(42, 1, 12, 1.3)
    return maps(1 + dust * 0.03, peel * 0.00003, 2.0, 0.42 + dust * 0.05, 0.0)


def wood():
    """planed boards, 125 mm wide, upright, oiled and greying"""
    n = 16
    b = np.floor(X * n).astype(int)
    r = rng(51)
    tone, shift = r.normal(1, 0.10, n)[b], r.random(n)[b]
    grain = np.zeros((N, N))
    for k in range(4):
        q = noise(52 + k, 6, 260, 0.75, 30)
        grain = np.where(b % 4 == k, np.roll(q, int(shift.flat[k] * N), 0), grain)
    e = np.minimum((X * n) % 1, 1 - (X * n) % 1)
    gap = 1 - smooth(0.012, 0.04, e)
    h = grain * 0.0003 - gap * 0.006
    c = tone * (1 + grain * 0.10 - gap * 0.6)
    return maps(
        np.ones((N, N)), h, 2.0, 0.62 + grain * 0.04, tint=np.dstack([c * 1.03, c, c * (0.96 + 0.05 * shift)])
    )


def boards():
    """painted timber, brush marks and hairline flaking"""
    brush, flake = noise(61, 8, 300, 0.7, 14), np.clip(noise(62, 10, 120, 0.9) - 2.0, 0, 1)
    return maps(1 + brush * 0.02 - flake * 0.25, brush * 0.00012 - flake * 0.0005, 2.0, 0.6 + flake * 0.3)


def steel():
    """galvanised sheet: spangle, scratches"""
    e, w = cells(71, 34, 0.2)
    sp = rng(72).normal(0, 1, 34 * 34)[w.astype(int)]
    scr = np.clip(noise(73, 60, 420, 0.4, 0.02) - 2.2, 0, 1)
    dust = noise(74, 1, 8, 1.3)
    return maps(
        1 + sp * 0.035 + dust * 0.04 - scr * 0.1,
        sp * 0.00002 - scr * 0.0001,
        2.0,
        0.44 + sp * 0.03 + dust * 0.05,
        0.85,
    )


def felt():
    """bitumen roofing: slate chips, overlapping sheets, dried puddles"""
    grit, pud = noise(81, 150, 480, 0.1), noise(82, 1, 6, 1.4)
    lap = smooth(0, 0.004, (Y * 4) % 1) * (1 - smooth(0.996, 1.0, (Y * 4) % 1))
    ring = np.exp(-(((pud - 0.8) / 0.10) ** 2))
    h = grit * 0.0005 + ((Y * 4) % 1) * 0.003 * lap
    return maps(
        1 + grit * 0.10 + pud * 0.05 - (1 - lap) * 0.35 + ring * 0.035, h, 4.0, 0.93 - (pud > 0.8) * 0.1
    )


def mosaic():
    """glazed wall tiles, 45 × 95 mm, as on many Asian towers"""
    nx, ny = 40, 20
    u, v = (X * nx) % 1, (Y * ny) % 1
    who = np.floor(X * nx).astype(int) + np.floor(Y * ny).astype(int) * nx
    e = np.minimum(np.minimum(u, 1 - u), np.minimum(v, 1 - v) * 2)
    f = smooth(0.05, 0.12, e)
    t = rng(91).normal(0, 1, nx * ny)[who]
    tilt = rng(92).normal(0, 1, nx * ny)[who] * (u - 0.5) + rng(93).normal(0, 1, nx * ny)[who] * (v - 0.5)
    return maps((1 + t * 0.045) * (0.62 + 0.38 * f), f * 0.0018 + tilt * 0.00035, 2.0, 0.22 + (1 - f) * 0.65)


def fabric():
    """woven awning cloth"""
    w = np.sin(X * 2 * np.pi * 200) * np.sin(Y * 2 * np.pi * 200)
    fold = noise(101, 1, 7, 1.2, 0.2)
    return maps(1 + w * 0.05 + fold * 0.05, w * 0.00012 + fold * 0.002, 2.0, 0.9)


def iron():
    """painted cast iron with rust breaking through"""
    r = smooth(1.0, 1.9, noise(111, 3, 60, 1.0))
    p = noise(112, 40, 300, 0.7)
    a = np.dstack([np.ones((N, N))] * 3) * (1 + p[..., None] * 0.04)
    rust = np.dstack([3.2 + p * 0.5, 1.35 + p * 0.3, 0.6 + p * 0.1])
    o = maps(np.ones((N, N)), p * 0.00015 + r * 0.0004, 2.0, 0.5 + r * 0.42, 0.55 * (1 - r))
    o['shade'] = a * (1 - r[..., None]) + rust * r[..., None]
    return o


def floor():
    """terrazzo in 600 mm slabs"""
    e, w = cells(121, 110, 0.2)
    c = rng(122).normal(0, 1, 110 * 110)[w.astype(int)] * (e > 0.12)
    s = np.minimum(np.abs(((X * 4 + 0.5) % 1) - 0.5), np.abs(((Y * 4 + 0.5) % 1) - 0.5))
    j = 1 - smooth(0.006, 0.012, s)
    return maps(1 + c * 0.09 - j * 0.35, -j * 0.001, 2.4, 0.28 + j * 0.5)


def goods():
    """what stands on a shop's shelves, from a few steps away: rows of boxes and bottles"""
    ny = 8
    row = np.floor(Y * ny).astype(int)
    img = np.zeros((N, N, 3)) + 0.25
    h = np.zeros((N, N))
    r = rng(131)
    pal = np.array(
        [
            [0.75, 0.16, 0.12],
            [0.9, 0.62, 0.15],
            [0.16, 0.38, 0.62],
            [0.2, 0.5, 0.26],
            [0.86, 0.84, 0.78],
            [0.45, 0.3, 0.2],
            [0.65, 0.7, 0.72],
        ]
    )
    for q in range(ny):
        x = 0
        while x < N:
            w = int(r.integers(22, 64))
            c = pal[r.integers(7)] * r.uniform(0.7, 1.15)
            for _ in range(int(r.integers(1, 4))):
                if x + w > N:
                    break
                top = r.uniform(0.1, 0.4)
                m = (
                    (row == q)
                    & (X * N >= x + 2)
                    & (X * N < x + w - 1)
                    & ((Y * ny) % 1 > top)
                    & ((Y * ny) % 1 < 0.95)
                )
                img[m] = c
                lab = (
                    m
                    & ((Y * ny) % 1 > top + 0.2)
                    & ((Y * ny) % 1 < 0.75)
                    & (X * N > x + w * 0.2)
                    & (X * N < x + w * 0.8)
                )
                img[lab] = np.clip(c * 0.4 + 0.5, 0, 1)
                h[m] = 0.02
                x += w
            x += int(r.integers(2, 14))
    img[(Y * ny) % 1 >= 0.95] = 0.5
    o = maps(np.ones((N, N)), blur(h, 2), 2.4, 0.5)
    o['shade'] = img * 2
    return o


def clay():
    """interlocking clay pantiles, 200 mm wide, 333 mm to the course"""
    nx, ny = 10, 6
    row = np.floor(Y * ny).astype(int)
    u, v = (X * nx) % 1, (Y * ny) % 1
    who = np.floor(X * nx).astype(int) + row * nx
    t = rng(141).normal(0, 1, nx * ny)[who]
    wave = np.where(u < 0.62, np.sin(u / 0.62 * np.pi), -0.35 * np.sin((u - 0.62) / 0.38 * np.pi))
    lich, fine = np.clip(noise(142, 4, 60, 0.9) - 1.2, 0, 1), noise(143, 60, 400, 0.5)
    h = wave * 0.035 + v * 0.022 + fine * 0.0003
    c = 1 + t * 0.11 + fine * 0.03 - smooth(0.10, 0.0, v) * 0.5
    o = maps(c, h, 2.0, 0.85, depth=0.8)
    o['shade'] = (
        o['shade'] * (1 - lich[..., None] * 0.5) + np.array([0.75, 1.15, 1.2]) * lich[..., None] * 0.5
    )
    return o


def slate():
    """riven slates, 250 mm wide, 200 mm showing"""
    nx, ny = 8, 10
    row = np.floor(Y * ny).astype(int)
    u = X * nx + (row % 2) * 0.5
    who = (np.floor(u).astype(int) % nx) + row * nx
    a, v = u % 1, (Y * ny) % 1
    t = rng(151).normal(0, 1, nx * ny)[who]
    riv = noise(152, 6, 120, 0.9, 0.6)
    gap = 1 - smooth(0.012, 0.035, np.minimum(a, 1 - a))
    h = v * 0.008 + riv * 0.0006 - gap * 0.008
    return maps(1 + t * 0.12 + riv * 0.04 - gap * 0.45 - smooth(0.06, 0, v) * 0.45, h, 2.0, 0.6 + riv * 0.03)


LAYERS = [
    plaster,
    concrete,
    brick,
    stone,
    paint,
    wood,
    boards,
    steel,
    felt,
    mosaic,
    fabric,
    iron,
    floor,
    goods,
    clay,
    slate,
]
SPAN = [4, 4, 2, 2, 2, 2, 2, 2, 4, 2, 2, 2, 2.4, 2.4, 2, 2]


def wear():
    """streaks, cracks, blotches, chips: 4 m to the tile"""
    st = noise(201, 5, 200, 0.9, 30) + noise(202, 3, 30, 1.0, 9) * 0.7
    streak = smooth(0.2, 2.6, st)
    e, _ = cells(203, 4, 0.16)
    f, _ = cells(204, 9, 0.12)
    mask = smooth(0.0, 1.0, noise(205, 1, 4, 1.0))
    crack = np.maximum(
        (1 - smooth(0.0, 0.016, e)) * mask,
        (1 - smooth(0.0, 0.012, f)) * smooth(0.9, 1.6, noise(206, 1, 5, 1.0)) * 0.7,
    )
    blot = smooth(-0.8, 2.2, noise(207, 1, 40, 1.35))
    chip = smooth(1.55, 1.75, noise(208, 6, 90, 1.05))
    return np.dstack([streak, crack, blot, chip])


def u8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def pack(m):
    a = np.dstack(
        [np.sqrt(np.clip(m['shade'] * 0.25, 0, 1)), m['ao']]
    )  # square root of a quarter: shades up to 4 times the middle
    n = m['normal'] * 0.5 + 0.5
    return u8(a), u8(np.dstack([n[..., 0], n[..., 1], m['rough'], m['metal']]))


def sizes(img):
    """for the map, at two sizes: 5 to 8 mm to a dot is enough beside the geometry that carries the big shapes. Each channel is made
    smaller on its own: Pillow would weigh the RGB of a picture with its A"""
    for size in (1024, 512):
        os.makedirs(f'{OUT}/{size}', exist_ok=True)
        half = (size // 2, size // 2)
        yield size, [Image.fromarray(img[..., k]).resize(half, Image.LANCZOS) for k in range(4)]


def save_stack(img, name, quality):
    for size, c in sizes(img):
        Image.fromarray(np.concatenate([np.asarray(q) for q in c])).save(
            f'{OUT}/{size}/{name}.webp', quality=quality, method=6
        )


def save_map(n, m):
    a, b = pack(m)
    for size, c in sizes(a):
        Image.merge('RGBA', c).save(
            f'{OUT}/{size}/pbr_a_{n:02d}.webp', quality=80, alpha_quality=80, method=6, exact=True
        )
    save_stack(b, f'pbr_b_{n:02d}', 82)


def save_library(name, m):
    d = f'{LIB}/{name}'
    os.makedirs(d, exist_ok=True)
    srgb = lambda x: np.where(x <= 0.0031308, x * 12.92, 1.055 * np.clip(x, 1e-9, None) ** (1 / 2.4) - 0.055)
    orm = np.dstack([m['ao'], m['rough'], m['metal']])
    for k, img in (
        ('albedo', u8(srgb(np.clip(m['shade'] * 0.5, 0, 1)))),
        ('normal', u8(m['normal'] * 0.5 + 0.5)),
        ('orm', u8(orm)),
    ):
        Image.fromarray(img).save(f'{d}/{name}_{k}.jpg', quality=90)


def main(names):
    for n, fn in enumerate(LAYERS):
        if names and fn.__name__ not in names:
            continue
        m = fn()
        assert m['span'] == SPAN[n], fn.__name__
        save_map(n, m)
        save_library(fn.__name__, m)
        print(
            f'[surfaces] {n:02d} {fn.__name__}: rough {m["rough"].mean():.2f} metal {m["metal"].mean():.2f} ao {m["ao"].mean():.2f}',
            flush=True,
        )
    if not names or 'wear' in names:
        w = u8(wear())
        save_stack(w, 'wear', 75)
        os.makedirs(f'{LIB}/wear', exist_ok=True)
        Image.fromarray(w, 'RGBA').save(f'{LIB}/wear/wear_streaks_cracks_dirt_chips.png')


if __name__ == '__main__':
    main(sys.argv[1:])
