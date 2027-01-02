"""The paint of the three trains as picture sheets, after photographs of 1:120 models: colour, gloss and metal, seams as a normal map.
One sheet of 3072 × 1536 holds a train: both sides of the car with the cab, the side of a car in the middle (the same on both sides, since
turning such a car round changes nothing), the front, and small patches of plain material for everything else.

In the picture of gloss and metal the red channel says what shines at night: 0 for windows, 255 for the rest. Signs and marks are drawn
here from scratch. Left out on purpose: the numbers of real cars."""

import math
import os
import random
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'buses'))
from livery import Sheet
from PIL import Image, ImageDraw, ImageFilter

W, H, Q = 3072, 1536, 2
SIDE, FRONT, LOW, TOP = (
    130,
    190,
    0.86,
    3.12,
)  # dots a metre on the sides and the front; lowest and highest z of a side
Z0, Z1, HALF = 0.60, 3.45, 2.15  # the front: heights, and how far it unrolls to either side
CAB, MID = 23.1, 22.2  # how long the bodies are
ROWS = dict(left=0, right=300, mid=600)
FACE = (8, 910)
LED = (900, 920, 256, 96)
PATCH = {  # plain stuff: place on the sheet, colour, roughness, metal
    k: ((1200 + 84 * (i % 8), 930 + 84 * (i // 8)), *v)
    for i, (k, v) in enumerate(
        dict(
            roof=((226, 228, 228), 105, 0),
            trim=((20, 21, 22), 150, 0),
            under=((38, 38, 39), 190, 40),
            bogie=((30, 30, 31), 170, 60),
            steel=((172, 174, 178), 80, 235),
            tread=((200, 202, 205), 45, 245),
            coupler=((138, 143, 150), 110, 180),
            rubber=((16, 16, 17), 215, 0),
            grille=((70, 72, 74), 200, 40),
            shoe=((120, 62, 36), 190, 60),
            valance=((214, 216, 214), 90, 0),
            lens=((232, 236, 240), 25, 0),
            unit=((205, 208, 209), 120, 20),
            dark=((46, 48, 51), 140, 0),
        ).items()
    )
}
WHITE, BLACK, RED, GREY = (232, 234, 234), (27, 28, 31), (206, 26, 28), (190, 193, 190)


def dot(where, a, z):
    """metres → dots. a: from the nose backwards on the sides, from the middle to the train's left on the front"""
    if where == 'front':
        return FACE[0] + (HALF + a) * FRONT, FACE[1] + (Z1 - z) * FRONT
    n = MID if where == 'mid' else CAB
    a = min(n + 0.1, max(-0.1, a))
    x = 20 + (n - a if where == 'right' else a) * SIDE
    return x, ROWS[where] + 4 + (TOP - min(TOP, max(LOW, z))) * SIDE


def uv(where):
    def f(a, z, *_):
        x, y = dot(where, a, z)
        return x / W, 1 - y / H

    return f


def worn(col, orm):
    """what a year on the line does to paint: brake dust on the lower edge, marks of rain under every seam, a duller film in patches"""
    r = np.random.default_rng(9)
    c, o = np.asarray(col, np.float32) / 255, np.array(orm, np.float32)

    def soft(w, h, sx, sy, seed):
        a = np.random.default_rng(seed).normal(size=(h, w)).astype(np.float32)
        f = np.exp(-((np.fft.fftfreq(h)[:, None] * sy * 4) ** 2 + (np.fft.rfftfreq(w)[None] * sx * 4) ** 2))
        a = np.fft.irfft2(np.fft.rfft2(a) * f, (h, w))
        return a / a.std()

    tall = int((TOP - LOW) * SIDE) + 4
    dirt = np.zeros((H, W), np.float32)
    z = TOP - (np.arange(tall) - 4) / SIDE
    for i, row in enumerate(ROWS.values()):
        streak = np.clip(soft(W, tall, 1.4, 90, 20 + i) * 0.5 + soft(W, tall, 30, 60, 30 + i) * 0.5, 0, 3)
        low = np.exp(-np.maximum(0, z - LOW) / 0.22)[:, None] * (0.75 + 0.25 * soft(W, tall, 50, 12, 40 + i))
        film = np.clip(0.5 + 0.35 * soft(W, tall, 70, 40, 50 + i), 0, 1)
        dirt[row : row + tall] = 0.065 * streak + 0.36 * np.clip(low, 0, 1.3) + 0.07 * film
    fy, fx = FACE[1], FACE[0]
    h, w = H - fy, int(2 * HALF * FRONT)
    z = Z1 - np.arange(h) / FRONT
    low = np.exp(-np.maximum(0, z - 0.72) / 0.28)[:, None]
    dirt[fy:, fx : fx + w] = (
        0.035 * np.clip(soft(w, h, 3, 40, 61), 0, 3)
        + 0.20 * low
        + 0.05 * np.clip(soft(w, h, 2, 2, 62) - 1.2, 0, 2)
    )
    dust = np.array((0.235, 0.200, 0.165), np.float32)
    k = np.clip(dirt, 0, 0.75)[..., None] * (0.35 + 0.65 * c.mean(-1, keepdims=True))  # shows most on white
    c = c * (1 - k) + dust * k + r.normal(size=(H, W, 1)).astype(np.float32) * 0.004
    o[..., 1] = np.clip(o[..., 1] + dirt[::2, ::2] * 150, 0, 255)
    return (Image.fromarray(np.round(np.clip(a, 0, 255)).astype(np.uint8)) for a in (c * 255, o))


def patch(name):
    (x, y), *_ = PATCH[name]
    return (x + 40) / W, 1 - (y + 40) / H


class Train(Sheet):
    def __init__(self, base=WHITE, rough=70):
        s = (W * Q, H * Q)
        self.col, self.orm = Image.new('RGB', s, base), Image.new('RGB', s, (255, rough, 0))
        self.high = Image.new('L', s, 128)
        self.c, self.o, self.h = (ImageDraw.Draw(i) for i in (self.col, self.orm, self.high))
        self.base, self.at = (base, rough, 0), 'left'
        for (x, y), rgb, r, m in PATCH.values():
            self.c.rectangle([v * Q for v in (x, y, x + 80, y + 80)], rgb)
            self.o.rectangle([v * Q for v in (x, y, x + 80, y + 80)], (255, r, m))

    def px(self, a, z):
        x, y = dot(self.at, a, z)
        return x * Q, y * Q

    def scale(self):
        return (FRONT if self.at == 'front' else SIDE) * Q

    def across(self, a, d):
        return a - d if self.at == 'right' else a + d

    def pane(self, pts, tone=(54, 62, 68)):
        """a window, for the copies that are seen from afar: dark glass with a hint of what is behind it"""
        self.poly(pts, tone, 26, 0)
        self.o.polygon([self.px(*q) for q in pts], (0, 26, 0))

    def round_rect(self, a0, a1, z0, z1, r, rgb=None, rough=None, high=None, glow=False):
        x0, y0 = self.px(min(a0, a1) if self.at != 'right' else max(a0, a1), z1)
        x1, y1 = self.px(max(a0, a1) if self.at != 'right' else min(a0, a1), z0)
        k = r * self.scale()
        if rgb is not None:
            self.c.rounded_rectangle((x0, y0, x1, y1), k, rgb)
        if rough is not None:
            self.o.rounded_rectangle((x0, y0, x1, y1), k, (0 if glow else 255, rough, 0))
        if high is not None:
            self.h.rounded_rectangle((x0, y0, x1, y1), k, high)

    def ring(self, a, z, tall, rgb):
        """the operator's round mark"""
        k = self.scale()
        x, y = self.px(a, z)
        size = round(tall * k * 1.5)
        m = Image.new('L', (size * 4, size * 4), 0)
        d = ImageDraw.Draw(m)
        c, R = size * 2, tall * k * 2
        d.ellipse((c - R, c - R, c + R, c + R), 255)
        d.ellipse((c - R * 0.72, c - R * 0.72, c + R * 0.72, c + R * 0.72), 0)
        p = [(c + u * R, c - v * R) for u, v in [(-1.28, -0.22), (-0.34, -0.22), (0.02, 0.22), (1.28, 0.22)]]
        d.line(p, 0, round(R * 0.62), 'curve')
        d.line(p, 255, round(R * 0.27), 'curve')
        m = m.resize((size, size), Image.Resampling.LANCZOS)
        at = (round(x - size / 2), round(y - size / 2))
        self.col.paste(rgb, (*at, at[0] + size, at[1] + size), m)

    def smrt(self, a, z, tall, rgb=(208, 34, 36)):
        """mark and name; a: the left edge as you read"""
        r = tall / 2
        self.ring(self.across(a, r), z, tall, rgb)
        t = self.across(a, r * 2.45)
        w = self.text('SMRT', t, z - r * 0.42, r * 1.05, rgb, 'InterDisplay-Black', 0.24, wide=tall * 2.3)
        self.line([(t, z - r * 0.68), (self.across(t, w), z - r * 0.68)], r * 0.07, rgb)

    def lta(self, a, z, wide):
        """the authority's name with its looped ribbon in the middle; a: the left edge"""
        h = wide * 0.062
        green, blue = (70, 150, 120), (30, 62, 150)
        self.text(
            'Land Transport',
            a,
            z - h / 2,
            h,
            green,
            'InterDisplay-SemiBoldItalic',
            wide=wide * 0.42,
            rough=70,
        )
        m = self.across(a, wide * 0.5)
        loop = [
            (
                self.across(m, wide * 0.05 * math.sin(2 * t) * 1.1),
                z + wide * (0.085 * math.cos(t) + 0.01),
            )
            for t in np.linspace(0.45, 2 * math.pi - 0.45, 40)
        ]
        self.line(loop, wide * 0.022, blue)
        self.text(
            'Authority',
            self.across(a, wide * 0.6),
            z - h / 2,
            h,
            green,
            'InterDisplay-SemiBoldItalic',
            wide=wide * 0.28,
        )

    def doors(self, xs, half=0.72):
        """what a pair of sliding doors looks like: the gap in the middle, the edges, the panes with their stickers"""
        for m in xs:
            for s in (-1, 1):
                self.line([(m + s * half, 1.06), (m + s * half, 3.0)], 0.016, (18, 19, 20), 50, 200)
                lo, hi = m + s * 0.36 - 0.17, m + s * 0.36 + 0.17
                self.round_rect(lo - 0.045, hi + 0.045, 1.79, 2.805, 0.10, (16, 17, 18), 120, 105)
                self.round_rect(lo, hi, 1.835, 2.76, 0.07, (58, 66, 72), 26, glow=True)
                self.round_rect(lo + 0.05, hi - 0.05, 2.60, 2.68, 0.01, (196, 40, 52), 90)
                self.round_rect(lo + 0.09, hi - 0.09, 2.18, 2.34, 0.02, (236, 196, 40), 90)
            self.line([(m, 1.06), (m, 3.0)], 0.030, (14, 14, 15), 30, 230)
            self.line([(m - half, 3.0), (m + half, 3.0)], 0.014, (30, 31, 32), 60, 200)
            self.rect(m - half - 0.02, m + half + 0.02, 1.02, 1.055, (122, 126, 128), 90, 200, 150)

    def panes(self, xs, edge=(20, 21, 22)):
        for m in xs:
            for s in (-1, 1):
                a, b = m + s * 0.62 - 0.565, m + s * 0.62 + 0.565
                self.round_rect(a - 0.04, b + 0.04, 1.97, 2.80, 0.10, edge, 110, 110)
                self.round_rect(a, b, 2.01, 2.76, 0.075, (60, 68, 74), 26, glow=True)

    def seams(self, n, tone):
        """welds and covers"""
        for a in np.arange(5.7, n - 1, 5.7):
            self.line([(a, 0.9), (a, 3.05)], 0.008, tone, 105)
        self.line([(0.2, 1.045), (n, 1.045)], 0.010, tone, 90)

    def write(self, name):
        col = self.col.resize((W, H), Image.Resampling.LANCZOS)
        orm = self.orm.resize((W // 2, H // 2), Image.Resampling.BOX)
        col, orm = worn(col, orm)

        h = np.asarray(
            self.high.filter(ImageFilter.GaussianBlur(1.6)).resize((W // 2, H // 2), Image.Resampling.BOX),
            np.float32,
        )
        gx, gy = ((np.roll(h, -1, i) - np.roll(h, 1, i)) / 255 for i in (1, 0))
        n = np.stack([-gx * 1.6, gy * 1.6, np.ones_like(h)], 2)
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        for im, k in (
            (col, 'colour'),
            (orm, 'orm'),
            (Image.fromarray(np.round(n * 127.5 + 127.5).astype(np.uint8)), 'normal'),
        ):
            im.save(f'{name}_{k}.png')


DOORS = dict(cab=(3.45, 9.15, 14.85, 20.55), mid=(2.55, 8.25, 13.95, 19.65))
PANES = dict(cab=(6.30, 12.00, 17.70), mid=(5.40, 11.10, 16.80))
CABDOOR = (0.95, 1.55)


def strips(t):
    for at in ('left', 'right', 'mid'):
        t.at = at
        kind = 'mid' if at == 'mid' else 'cab'
        yield at, kind, MID if kind == 'mid' else CAB


def cabdoor(t):
    a, b = CABDOOR
    for x in (a, b):
        t.line([(x, 1.06), (x, 3.0)], 0.014, (18, 19, 20), 50, 200)
    t.round_rect(a + 0.10, b - 0.10, 1.90, 2.86, 0.06, (16, 17, 18), 120, 105)
    t.round_rect(a + 0.135, b - 0.135, 1.935, 2.825, 0.04, (48, 56, 62), 26, glow=True)
    for x in (a - 0.07, b + 0.07):
        t.line([(x, 1.15), (x, 1.95)], 0.022, (188, 190, 192), 190, 60)


def mask(t, pts, rgb=(14, 15, 17), rough=28):
    t.poly(pts, rgb, rough, 0)


def arch(w0, w1, z0, z1, n=24, r=0.35):
    """the outline of a front: straight below, round above"""
    top = [
        (w1 * math.copysign(abs(math.cos(a)) ** r, math.cos(a)), z1 - 0.42 + 0.42 * math.sin(a) ** 0.7)
        for a in np.linspace(0, math.pi, n)
    ]
    return [(-w0, z0), (w0, z0), *top]


def wing(s, a0, a1, a2, a3, z0, z1):
    """a pane beside the door in the middle of the front: its edge outside leans inwards towards the top"""
    return [(s * a, z) for a, z in ((a0, z0), (a1, z0 + 0.03), (a3, z1 - 0.06), (a2, z1))]


WING = (0.60, 1.36, 0.60, 1.24, 1.72, 2.70)  # the same on all three, as they share one shape


def bar(t, rgb):
    x, y = PATCH['valance'][0]
    t.c.rectangle([v * Q for v in (x, y, x + 80, y + 80)], rgb)


def signs(t, n='101'):
    """the small orange number on the front, and the green line light"""
    t.leds(LED, [(n, 14, 8, 18)])


def c151a():
    t = Train()
    for at, kind, n in strips(t):
        a0 = 0.62 if kind == 'cab' else -0.1
        t.rect(a0, n + 0.1, 0.8, 1.36, GREY, 95)
        t.rect(a0, n + 0.1, 1.36, 1.93, RED, 60)
        t.rect(a0, n + 0.1, 1.93, 3.2, BLACK, 75)
        t.seams(n, (60, 60, 62))
        t.doors(DOORS[kind])
        t.panes(PANES[kind])
        if kind == 'cab':
            cabdoor(t)
            t.ring(2.16, 2.42, 0.44, RED)
        t.ring(n - 0.95, 2.42, 0.44, RED)
    t.at = 'front'
    t.rect(-2.2, 2.2, 0.5, 1.22, GREY, 95)
    t.line([(-2.2, 1.22), (2.2, 1.22)], 0.014, (52, 30, 44), 90)
    mask(t, arch(1.42, 1.34, 1.62, 3.06))
    # the door in the middle: dark, with a white board on top
    t.round_rect(-0.54, 0.54, 1.50, 2.62, 0.08, (22, 23, 26), 24, 140)
    t.poly([(-0.50, 2.44), (0.50, 2.44), (0.46, 2.84), (-0.46, 2.84)], (238, 238, 236), 80)
    t.smrt(-0.33, 2.64, 0.20)
    for s in (-1, 1):
        t.pane(wing(s, *WING))
        t.round_rect(s * 1.16 - 0.17, s * 1.16 + 0.17, 1.33, 1.56, 0.06, (20, 21, 22), 110, 90)
        t.round_rect(s * 1.16 - 0.14, s * 1.16 + 0.14, 1.355, 1.535, 0.05, (224, 230, 236), 20, glow=True)
    t.round_rect(-0.11, 0.11, 2.90, 2.97, 0.02, (30, 190, 80), 60, glow=True)
    number(t)
    bar(t, (206, 208, 204))
    signs(t)
    return t


def number(t):
    t.round_rect(0.80, 1.14, 2.765, 2.925, 0.03, (12, 12, 13), 60)
    t.text('101', 0.845, 2.80, 0.095, (255, 128, 20), 'InterDisplay-Bold', wide=0.25)


def confetti(t, a, b, seed):
    """squares that blow away from the stripe"""
    r = random.Random(seed)
    for _ in range(64):
        u = r.random() ** 1.5
        x, z = a + (b - a) * u, 1.20 + 0.55 * r.random()
        s = (0.11 - 0.055 * u) * (0.6 + 0.6 * r.random())
        t.round_rect(
            x - s / 2,
            x + s / 2,
            z - s / 2,
            z + s / 2,
            0.012,
            r.choice([(224, 62, 44), (244, 160, 40), (34, 34, 36)]),
            70,
        )


def c151b():
    t = Train()
    gold, red = (240, 158, 34), (214, 52, 40)
    for at, kind, n in strips(t):
        a0 = CABDOOR[0] - 0.12 if kind == 'cab' else -0.1
        d = DOORS[kind]
        for s, x, y in ((1, a0, d[1] + 0.35), (-1, n + 0.1, d[2] - 0.35)):
            t.poly([(x, 1.60), (y - s * 0.55, 1.60), (y - s * 0.68, 1.73), (x, 1.73)], gold, 65)
            t.poly([(x, 1.17), (y - s * 0.05, 1.17), (y - s * 0.55, 1.60), (x, 1.60)], red, 60)
            t.poly([(x, 1.10), (y, 1.10), (y - s * 0.05, 1.17), (x, 1.17)], BLACK, 75)
            confetti(t, y - s * 0.25, y + s * 1.25, at + str(s))
        t.seams(n, (150, 152, 154))
        t.doors(d)
        t.panes(PANES[kind], (120, 124, 128))
        m = PANES[kind][1]
        t.smrt(t.across(m, -0.55), 1.47, 0.34, (214, 44, 38))
        if kind == 'cab':
            cabdoor(t)
    t.at = 'front'
    for s in (-1, 1):
        w = wing(s, *WING)
        c = np.mean(w, 0)
        t.poly([tuple(c + (np.array(p) - c) * 1.10) for p in w], (16, 17, 18), 110, 0, 110)
        t.pane(w)
        for a, r in ((0.98, 0.10), (1.25, 0.10)):
            t.round(s * a, 1.40, r + 0.018, (120, 124, 128), 60, 200, 100)
            o = t.px(s * a, 1.40)
            k = r * t.scale()
            t.c.ellipse((o[0] - k, o[1] - k, o[0] + k, o[1] + k), (226, 232, 238))
            t.o.ellipse((o[0] - k, o[1] - k, o[0] + k, o[1] + k), (0, 20, 0))
    t.seam(
        (-0.56, 0.98),
        (-0.56, 2.72),
        (-0.46, 2.84),
        (0.46, 2.84),
        (0.56, 2.72),
        (0.56, 0.98),
        wide=0.016,
        dark=0.6,
    )
    t.smrt(-0.33, 2.60, 0.20, (214, 44, 38))
    t.round_rect(-0.13, 0.13, 2.90, 2.975, 0.025, (196, 200, 204), 60, glow=True)
    number(t)
    bar(t, WHITE)
    signs(t)
    return t


def c151c():
    t = Train()
    green, red, sky = (30, 136, 66), (212, 36, 40), (176, 196, 212)
    for at, kind, n in strips(t):
        a0 = 0.5 if kind == 'cab' else -0.1
        t.rect(a0, n + 0.1, 1.86, 3.2, (38, 39, 42), 75)
        lo = 2.0 if kind == 'cab' else -0.1
        cut_ = 0.3 if kind == 'cab' else 0
        t.poly([(lo + cut_ * 0.55, 1.77), (n + 0.1, 1.77), (n + 0.1, 1.835), (lo + cut_, 1.835)], red, 65)
        t.poly([(lo, 1.65), (n + 0.1, 1.65), (n + 0.1, 1.76), (lo + cut_ * 0.5, 1.76)], green, 65)
        t.rect(-0.1, n + 0.1, 0.8, 1.10, sky, 90)
        t.seams(n, (120, 124, 128))
        t.doors(DOORS[kind])
        t.panes(PANES[kind])
        t.lta(t.across(PANES[kind][1], -0.95), 1.38, 1.9)
        if kind == 'cab':
            t.poly(
                [(0.5, 1.55), (CABDOOR[0] - 0.02, 1.80), (CABDOOR[0] - 0.02, 3.1), (0.5, 3.1)],
                (38, 39, 42),
                75,
            )
            cabdoor(t)
            t.ring(2.16, 2.42, 0.40, red)
    t.at = 'front'
    t.rect(-2.2, 2.2, 1.60, 1.70, sky, 90)
    t.rect(-2.2, 2.2, 0.5, 1.06, sky, 90)
    mask(t, arch(1.50, 1.40, 1.68, 3.06), (30, 31, 34), 40)
    t.round_rect(-0.54, 0.54, 1.72, 2.62, 0.06, (24, 25, 28), 24, 140)
    t.poly(
        [(-0.52, 2.50), (-0.28, 2.44), (0.28, 2.44), (0.52, 2.50), (0.52, 2.80), (-0.52, 2.80)],
        (238, 239, 238),
        80,
    )
    t.lta(-0.44, 2.63, 0.88)
    for s in (-1, 1):
        t.pane(wing(s, *WING))
        for a, r in ((0.98, 0.10), (1.25, 0.10)):
            t.round(s * a, 1.40, r + 0.016, (150, 154, 158), 60, 200, 100)
            o = t.px(s * a, 1.40)
            k = r * t.scale()
            t.c.ellipse((o[0] - k, o[1] - k, o[0] + k, o[1] + k), (226, 232, 238))
            t.o.ellipse((o[0] - k, o[1] - k, o[0] + k, o[1] + k), (0, 20, 0))
    t.round_rect(-0.11, 0.11, 2.90, 2.965, 0.02, (214, 220, 224), 60, glow=True)
    number(t)
    bar(t, sky)
    signs(t)
    return t


ALL = dict(a=c151a, b=c151b, c=c151c)
if __name__ == '__main__':
    for k in sys.argv[2:] or ALL:
        ALL[k]().write(f'{sys.argv[1]}/train_{k}')
