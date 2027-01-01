"""The pictures on the particles of the drive, drawn here with numpy: soft balls of smoke, glowing dots, streaks, splinters, rings.
White, or nearly: the effects (Effects.cs) give them their colours.    python3 tools/effects/textures.py [FOLDER]"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else 'assets/drive/fx')
RNG = np.random.default_rng(7)


def grid(n):
    a = (np.arange(n) + 0.5) / n * 2 - 1
    return np.meshgrid(a, -a)  # x to the right, y up


def noise(n, cells, octaves=5):
    """smooth noise, 0 … 1"""
    out, k, total = np.zeros((n, n)), 1.0, 0.0
    for _ in range(octaves):
        g = RNG.random((cells + 3, cells + 3))
        t = (np.arange(n) + 0.5) / n * cells
        i = t.astype(int)
        f = t - i
        f = f * f * (3 - 2 * f)
        a = g[i][:, i] * (1 - f) + g[i][:, i + 1] * f
        b = g[i + 1][:, i] * (1 - f) + g[i + 1][:, i + 1] * f
        out += k * (a * (1 - f[:, None]) + b * f[:, None])
        total += k
        cells, k = cells * 2, k * 0.52
    return out / total


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def save(name, rgb, alpha):
    c = np.dstack(
        [np.broadcast_to(q, alpha.shape) for q in (rgb if isinstance(rgb, tuple) else (rgb,) * 3)] + [alpha]
    )
    Image.fromarray((np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8)).save(OUT / name, optimize=True)
    print(f'[textures] {name}: {(OUT / name).stat().st_size // 1024} KB')


def sheet(make, n=128):
    """four different ones in a square of 2 × 2"""
    p = [make(n) for _ in range(4)]
    return [np.block([[p[0][k], p[1][k]], [p[2][k], p[3][k]]]) for k in range(len(p[0]))]


def puff(n):
    x, y = grid(n)
    # a heap of round lumps, each lit from above and darker below, torn at the rim
    height, shade = np.zeros((n, n)), np.zeros((n, n))
    for _ in range(26):
        a, r = RNG.uniform(0, 6.283), RNG.uniform(0, 0.42)
        cx, cy, s = r * np.cos(a), r * np.sin(a), RNG.uniform(0.2, 0.4)
        d = ((x - cx) ** 2 + (y - cy) ** 2) / s**2
        h = np.sqrt(np.clip(1 - d, 0, 1)) * s
        up = np.where(h > 0, (y - cy) / s * 0.75 + h / s * 0.5, 0)
        shade = np.where(h > height, up, shade)
        height = np.maximum(height, h)
    k = noise(n, 5)
    d = np.hypot(x, y) + (k - 0.5) * 0.75
    alpha = step(0.92, 0.12, d) * (0.55 + 0.45 * step(0.0, 0.3, height))
    soft = (
        np.array(
            Image.fromarray(((shade * 0.5 + 0.5).clip(0, 1) * 255).astype(np.uint8))
            .resize((n // 8, n // 8), Image.BOX)
            .resize((n, n), Image.BICUBIC)
        )
        / 255
    )
    light = 0.66 + 0.34 * step(0.3, 0.85, soft * 0.75 + k * 0.25 + y * 0.10)
    edge = step(1.0, 0.86, np.maximum(abs(x), abs(y)))  # nothing at the border of its square
    return light, alpha * edge


def shard(n):
    x, y = grid(n)
    a = np.sort(RNG.uniform(0, 6.283) + np.array([0, 2.0, 4.2]) + RNG.uniform(-0.5, 0.5, 3))
    d = np.max([x * np.cos(t) + y * np.sin(t) for t in a], axis=0) + 0.0
    alpha = step(0.47, 0.43, d)
    rim = step(0.30, 0.43, d)
    light = 0.55 + 0.45 * np.clip(rim + step(0.1, 0.0, abs(x * 0.8 + y * 0.6 - RNG.uniform(-0.2, 0.2))), 0, 1)
    return light, alpha * (0.42 + 0.58 * rim)


def chip(n):
    x, y = grid(n)
    r = np.hypot(x, y) + (noise(n, 4, 3) - 0.5) * 0.7
    return 0.6 + 0.4 * step(-0.5, 0.6, y * 0.8 + x * 0.4 + (noise(n, 9, 3) - 0.5)), step(0.66, 0.58, r)


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    save('puff.png', *sheet(puff))
    save('shard.png', *sheet(shard))
    save('chip.png', *sheet(chip))
    x, y = grid(128)
    r = np.hypot(x, y)
    save('glow.png', 1.0, np.clip(1 - r, 0, 1) ** 2.2 * 0.75 + np.clip(1 - r * 3, 0, 1) ** 1.5 * 0.25)
    x, y = grid(128)
    x, y = x[:, ::4], y[:, ::4]  # 32 × 128: bright at the head (up), a tail below
    save(
        'streak.png', 1.0, np.clip(1 - abs(x), 0, 1) ** 1.3 * step(1.0, 0.72, y) * step(-1.0, 0.75, y) ** 1.4
    )
    x, y = grid(128)
    r = np.hypot(x, y)
    save('ring.png', 1.0, np.exp(-(((r - 0.84) / 0.06) ** 2)) + 0.45 * np.exp(-(((r - 0.62) / 0.05) ** 2)))
