"""The ground of the streets, seen from a car or on foot: asphalt, pavement and what years of use do to them. Generated, not photographed.

    python3 tools/street/surfaces.py assets/photo/street [PREVIEW.png]

Three square pictures that repeat without a seam, 1024 dots wide and 512 for phones, each in two files:
  a_N.webp  colour (the wear sheet: cracks and tar · shade, grey = as it was · how low the ground lies, for puddles)
  b_N.webp  normal right · normal down · roughness, as three grey squares under each other, so that no codec mixes them
N: 0 asphalt (2.4 m across), 1 pavement (3.6 m), 2 wear (17 m)"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

N = 1024
rng = np.random.default_rng(7)
yy, xx = np.mgrid[0:N, 0:N] / N


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(beta, seed, low=1):
    """a field with a slope of beta in its spectrum, mean 0, spread 1, repeating"""
    r = np.random.default_rng(seed)
    f = np.hypot(np.fft.fftfreq(N)[:, None], np.fft.rfftfreq(N)[None]) * N
    f[0, 0] = 1e9
    s = np.fft.rfft2(r.standard_normal((N, N))) * np.where(f < low, 0, f ** (-beta / 2))
    a = np.fft.irfft2(s, (N, N))
    return (a - a.mean()) / a.std()


def grains(n, seed):
    """stones: for every dot the nearest stone, how near it is, and how much nearer than the next one"""
    p = np.random.default_rng(seed).random((n, 2))
    d, i = cKDTree(p, boxsize=1).query(np.stack([yy, xx], -1).reshape(-1, 2), k=2, workers=-1)
    return (
        i[:, 0].reshape(N, N),
        d[:, 0].reshape(N, N) * np.sqrt(n),
        (d[:, 1] - d[:, 0]).reshape(N, N) * np.sqrt(n),
    )


def normal(h, mm):
    """h in millimetres, mm: size of a dot → slopes as 0…1"""
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * mm)
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * mm)
    k = 1 / np.sqrt(1 + gx**2 + gy**2)
    return -gx * k * 0.5 + 0.5, -gy * k * 0.5 + 0.5


def asphalt():
    mm = 2400 / N
    i, d, gap = grains(52000, 1)  # stones of about 10 mm
    j, e, gap2 = grains(230000, 2)
    r = np.random.default_rng(3)
    tone = r.normal(0, 1, 52000)[i]
    fine = r.normal(0, 1, 230000)[j]
    high = r.random(52000)[i]  # some stones stand out, others are buried in tar
    stone = smooth(0.06, 0.30, gap) * smooth(0.25, 0.6, high)
    worn = noise(2.4, 11)
    grey = 0.082 + 0.030 * stone * (1 + 0.45 * tone) + 0.010 * fine * (1 - stone) + 0.006 * worn
    pale = (high > 0.965) * smooth(0.1, 0.35, gap)  # a few white pebbles, polished by tyres
    grey = np.clip(grey + 0.11 * pale * np.clip(1 + 0.4 * tone, 0.3, 2), 0.02, 0.5)
    warm = gaussian_filter(r.normal(0, 1, 52000)[i], 1, mode='wrap') * 0.03
    rgb = np.stack([grey * (1.02 + warm), grey, grey * (0.985 - warm)], -1)
    h = 1.9 * stone * (1 - 0.5 * np.clip(d, 0, 1) ** 2) + 0.35 * smooth(0, 0.4, gap2)
    rough = np.clip(0.86 - 0.16 * stone * smooth(0.5, 1, high) + 0.02 * worn, 0.3, 1)
    return rgb, normal(gaussian_filter(h, 0.7, mode='wrap'), mm), rough


def pavement():
    """concrete slabs of 60 x 40 cm in running bond, a little uneven, with dirt in the joints and old chewing gum"""
    mm = 3600 / N
    rows, cols = 9, 6
    v = yy * rows
    row = np.floor(v).astype(int)
    u = xx * cols + 0.5 * (row % 2) + 0.17 * ((row * 7) % 3)  # not a strict bond: every row a little shifted
    u += 0
    col = np.floor(u).astype(int) % cols
    fu, fv = (u % 1) * 600, (v % 1) * 400  # millimetres within a slab
    wob = noise(2.2, 21) * 1.1
    edge = np.minimum(np.minimum(fu, 600 - fu), np.minimum(fv, 400 - fv)) + wob
    r = np.random.default_rng(5)
    tone = r.normal(0, 1, (rows, cols))[row % rows, col]
    hue = r.normal(0, 1, (rows, cols))[row % rows, col]
    tilt = r.normal(0, 1, (2, rows, cols))
    i, d, gap = grains(160000, 6)
    speck = r.normal(0, 1, 160000)[i]
    cloud, big = noise(2.6, 22), noise(3.2, 23)
    joint = 1 - smooth(1.5, 5, edge)
    rim = np.exp(-np.clip(edge, 0, None) / 26)
    g = 0.335 * (1 + 0.085 * tone + 0.055 * cloud + 0.05 * big + 0.06 * speck) * (1 - 0.20 * rim)
    gum = np.zeros((N, N))
    for x, y, s in zip(r.random(46), r.random(46), r.uniform(9, 20, 46)):
        dx = (xx - x + 0.5) % 1 - 0.5
        dy = (yy - y + 0.5) % 1 - 0.5
        gum = np.maximum(gum, 1 - smooth(0.7, 1.05, np.hypot(dx, dy * 1.15) * 3600 / s + 0.12 * cloud))
    g = g * (1 - 0.48 * gum)
    g = g * (1 - joint) + 0.10 * joint * (1 + 0.3 * speck)
    rgb = np.stack([g * (1.035 + 0.018 * hue), g * 1.0, g * (0.935 - 0.02 * hue)], -1)
    lift = (
        tilt[0][row % rows, col] * (fu / 600 - 0.5) * 1.6 + tilt[1][row % rows, col] * (fv / 400 - 0.5) * 1.6
    )
    h = (lift + 3.2 * smooth(0, 9, edge)) * (1 - joint) + 0.35 * smooth(0, 0.4, gap) + 0.5 * gum
    rough = np.clip(0.80 + 0.03 * cloud - 0.14 * gum + 0.1 * joint, 0.3, 1)
    return rgb, normal(gaussian_filter(h, 0.6, mode='wrap'), mm), rough


def wander(n, steps, seed, stray, fork=0.0):
    """lines that lose their way, as cracks do: a list of points for each"""
    r = np.random.default_rng(seed)
    out, todo = [], [(r.random(2), r.random() * 6.3, steps) for _ in range(n)]
    while todo:
        p, a, m = todo.pop()
        line = []
        for _ in range(int(m)):
            a += r.normal(0, stray)
            p = p + np.array([np.cos(a), np.sin(a)]) * 1.6 / N
            line.append(p)
            if fork and r.random() < fork and len(todo) < 200:
                todo.append((p, a + r.choice([-1, 1]) * r.uniform(0.6, 1.3), m * r.uniform(0.15, 0.5)))
        out.append(np.array(line))
    return out


def near(lines):
    p = np.concatenate(lines) % 1
    return cKDTree(p, boxsize=1).query(np.stack([yy, xx], -1).reshape(-1, 2), workers=-1)[0].reshape(N, N) * N


def wear():
    mm = 17000 / N
    bend = noise(2.0, 31) * 1.2
    c = near(wander(9, 360, 32, 0.16, 0.006))
    thin = 1 - smooth(0.35, 1.35, c + 0.25 * bend)
    # where the road is tired the cracks join into a net, like the skin of a crocodile
    _, _, gap = grains(5200, 33)
    tired = smooth(1.25, 2.1, noise(3.4, 34, 2))
    net = (1 - smooth(0.02, 0.10, gap)) * tired * 0.8
    tar = near(wander(3, 560, 35, 0.045))
    sealed = (1 - smooth(2.2, 3.4, tar + 0.7 * bend)) * 0.62
    crack = np.clip(np.maximum(np.maximum(thin, net), sealed), 0, 1)
    shade = 0.5 + 0.050 * noise(2.8, 36) + 0.030 * noise(1.6, 37)
    r = np.random.default_rng(8)
    for k in range(5):  # holes dug for pipes and filled again
        x, y, w, t = r.random(), r.random(), r.uniform(0.05, 0.13), r.uniform(0.05, 0.22)
        dx = np.abs((xx - x + 0.5) % 1 - 0.5) + 0.0012 * bend
        dy = np.abs((yy - y + 0.5) % 1 - 0.5) + 0.0012 * bend
        inside = (1 - smooth(w / 2, w / 2 + 0.002, dx)) * (1 - smooth(t / 2, t / 2 + 0.002, dy))
        shade = shade * (1 - inside) + inside * (shade + [-0.15, 0.07, -0.11, -0.13, 0.05][k])
        rim = np.maximum(dx - w / 2, dy - t / 2) * N
        crack = np.maximum(crack, 0.75 * np.exp(-((rim - 0.5) ** 2) / 1.3) * (np.abs(rim) < 5))
    for x, y, s in zip(r.random(70), r.random(70), r.uniform(1.5, 9, 70)):  # drops of oil
        q = np.hypot((xx - x + 0.5) % 1 - 0.5, (yy - y + 0.5) % 1 - 0.5) * N / s
        shade = shade - 0.13 * np.exp(-(q**2)) * (0.5 + 0.5 * np.clip(bend, 0, 1))
    low = noise(3.0, 38, 2) * 0.75 + noise(2.2, 39, 6) * 0.25
    low = np.clip(0.5 + 0.2 * low, 0, 1)
    h = -5.0 * thin - 2.5 * net + 1.5 * sealed
    return (
        np.stack([crack, np.clip(shade, 0, 1), low], -1),
        normal(gaussian_filter(h, 0.6, mode='wrap'), mm),
        np.clip(0.5 - 0.35 * sealed, 0, 1),
    )


def main():
    out = Path(sys.argv[1])
    see = []
    for k, make in enumerate((asphalt, pavement, wear)):
        rgb, (nx, ny), rough = make()
        pic = rgb if k == 2 else np.clip(rgb, 0, 1) ** (1 / 2.2)
        im = Image.fromarray((np.clip(pic, 0, 1) * 255 + 0.5).astype('u1'))
        g = Image.fromarray((np.clip(np.concatenate([nx, ny, rough]), 0, 1) * 255 + 0.5).astype('u1'))
        if k == 2:  # three separate masks: grey and stacked as well
            im = Image.fromarray(
                (np.clip(np.concatenate([rgb[..., c] for c in range(3)]), 0, 1) * 255 + 0.5).astype('u1')
            )
        for n in (
            N,
            N // 2,
        ):  # each of the stacked squares is made smaller by itself, or their edges would mix
            (out / str(n)).mkdir(parents=True, exist_ok=True)
            for name, full, quality in ((f'a_{k}', im, 88), (f'b_{k}', g, 82)):
                small = Image.new(full.mode, (n, full.height * n // N))
                for q in range(full.height // N):
                    small.paste(full.crop((0, q * N, N, q * N + N)).resize((n, n), Image.BOX), (0, q * n))
                small.convert('RGB').save(out / str(n) / f'{name}.webp', quality=quality, method=6)
        print(
            k,
            im.size,
            *[(out / str(n) / f'{c}_{k}.webp').stat().st_size // 1024 for n in (N, N // 2) for c in 'ab'],
            'KB',
            'mean',
            rgb.mean((0, 1)).round(3),
        )
        lit = np.clip((nx * 2 - 1) * 0.5 + (ny * 2 - 1) * 0.35 + 0.8, 0, 2)[..., None]
        see.append(np.clip(rgb * lit * 1.3 if k < 2 else rgb, 0, 1) ** (1 / 2.2 if k < 2 else 1))
    if len(sys.argv) > 2:
        Image.fromarray((np.hstack(see) * 255).astype('u1')).save(sys.argv[2])


main()
