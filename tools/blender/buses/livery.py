"""The paint of the two buses, drawn as pictures: colour, roughness and metal, and the seams, hatches and grilles as a normal map.
One sheet of 2048 × 2048 holds a bus: both sides, the front, the back, the dials and a patch of plain paint for everything else.

The signs of the operators are drawn here from scratch. Left out on purpose: line numbers, destinations and number plates of real buses."""

import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

N, Q = 2048, 2  # the sheet, and how much larger it is drawn
SIDE, END, TALL, LONG, HALF = 160, 135, 4.5, 12.0, 1.6  # dots a metre on the sides and the ends; metres
PLACE = dict(left=(0, 0), right=(0, 720), front=(0, 1440), back=(440, 1440))
PLAIN, DIAL = (900, 1460, 100, 100), (1020, 1450, 640, 320)
SIGN, BACK, MAP = (
    (1020, 1800, 896, 128),
    (1020, 1940, 256, 96),
    (1690, 1450, 320, 208),
)  # the destination signs: on the front and sides, and at the back; the driver's route screen
INTER = '/usr/share/fonts/opentype/inter/'
BLACK, INK = (12, 13, 15), (38, 42, 46)


def dot(where, a, z):
    """metres on a wall → dots on the sheet. a: from the nose backwards on the sides; on the ends from the middle to the bus's left"""
    x0, y0 = PLACE[where]
    if where in ('left', 'right'):
        a = min(LONG, max(0, a))
        return x0 + (a if where == 'left' else LONG - a) * SIDE, y0 + (TALL - z) * SIDE
    a = min(HALF - 0.01, max(0.01 - HALF, a if where == 'front' else -a))
    return x0 + (HALF + a) * END, y0 + (TALL - z) * END


def uv(where):
    def f(a, z, *_):
        x, y = dot(where, a, z)
        return x / N, 1 - y / N

    return f


def patch(box):
    """(0 … 1, 0 … 1) from the lower left of a picture on the sheet"""
    return lambda a, b: ((box[0] + a * box[2]) / N, 1 - (box[1] + (1 - b) * box[3]) / N)


def plain(*_):
    return (PLAIN[0] + 50) / N, 1 - (PLAIN[1] + 50) / N


class Sheet:
    def __init__(self, base, rough, metal):
        s = (N * Q, N * Q)
        self.col, self.orm = Image.new('RGB', s, base), Image.new('RGB', s, (255, rough, metal))
        self.high = Image.new('L', s, 128)
        self.c, self.o, self.h = (ImageDraw.Draw(i) for i in (self.col, self.orm, self.high))
        self.base = (base, rough, metal)
        self.at = 'left'

    def px(self, a, z):
        x, y = dot(self.at, a, z)
        return x * Q, y * Q

    def scale(self):
        return (SIDE if self.at in ('left', 'right') else END) * Q

    def poly(self, pts, rgb=None, rough=None, metal=0, high=None):
        p = [self.px(*q) for q in pts]
        if rgb is not None:
            self.c.polygon(p, rgb)
        if rough is not None:
            self.o.polygon(p, (255, rough, metal))
        if high is not None:
            self.h.polygon(p, high)

    def rect(self, a0, a1, z0, z1, *k, **w):
        self.poly([(a0, z0), (a1, z0), (a1, z1), (a0, z1)], *k, **w)

    def round(self, a, z, r, *k, **w):
        self.poly(
            [(a + r * math.cos(t), z + r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 40)], *k, **w
        )

    def line(self, pts, wide, rgb=None, high=None, rough=None):
        p, w = [self.px(*q) for q in pts], max(1, round(wide * self.scale()))
        if rgb is not None:
            self.c.line(p, rgb, w, 'curve')
        if rough is not None:
            self.o.line(p, (255, rough, 0), w, 'curve')
        if high is not None:
            self.h.line(p, high, w, 'curve')

    def seam(self, *pts, wide=0.012, dark=0.55):
        """the gap between two panels"""
        self.line(pts, wide, tuple(int(v * dark) for v in self.base[0]), 60)

    def hatch(self, a0, a1, z0, z1, hinge=True):
        self.seam((a0, z0), (a1, z0), (a1, z1), (a0, z1), (a0, z0))
        if hinge:
            self.round(a1 - 0.05, (z0 + z1) / 2, 0.018, (150, 152, 155), 90, 220, 190)

    def grille(self, a0, a1, z0, z1, n, share=0.55, frame=True):
        if frame:
            self.seam(
                (a0 - 0.03, z0 - 0.03),
                (a1 + 0.03, z0 - 0.03),
                (a1 + 0.03, z1 + 0.03),
                (a0 - 0.03, z1 + 0.03),
                (a0 - 0.03, z0 - 0.03),
            )
        d = (z1 - z0) / n
        for i in range(n):
            self.rect(a0, a1, z0 + d * i, z0 + d * (i + share), BLACK, 200, 0, 70)
            self.rect(a0, a1, z0 + d * (i + share), z0 + d * (i + share) + d * 0.2, high=190)

    def text(self, t, a, z, tall, rgb, font='InterDisplay-Bold', shear=0.0, wide=None, high=None, rough=70):
        """capitals `tall` metres high, standing on z; a: their left edge as you read them. Gives the width"""
        k = self.scale()
        f = ImageFont.truetype(INTER + font + '.otf', max(8, round(tall * k / 0.727)))
        l, _, r, _ = f.getbbox(t)
        h = round(tall * k * 1.9)
        m = Image.new('L', (r - l + 8, h), 0)
        ImageDraw.Draw(m).text((4 - l, round(h * 0.68)), t, 255, f, anchor='ls')
        if shear:
            m = m.transform(
                (m.width + round(h * shear), h),
                Image.Transform.AFFINE,
                (1, shear, -h * shear, 0, 1, 0),
                Image.Resampling.BICUBIC,
            )
        if wide:
            m = m.resize((round(wide * k), h), Image.Resampling.LANCZOS)
        x, y = self.px(a, z)
        at = (round(x), round(y - h * 0.68))
        self.col.paste(rgb, (*at, at[0] + m.width, at[1] + h), m)
        self.orm.paste((255, rough, 0), (*at, at[0] + m.width, at[1] + h), m)
        return m.width / k

    def across(self, a, d):
        """d metres further on as you read"""
        return a + d if self.at in ('left', 'front') else a - d

    def dials(self):
        """the instruments: speed up to 100 km/h, revs, and the small ones between them"""
        x0, y0, w, h = (v * Q for v in DIAL)
        self.c.rectangle((x0, y0, x0 + w, y0 + h), (9, 10, 12))
        self.o.rectangle((x0, y0, x0 + w, y0 + h), (255, 120, 0))
        small, big = (
            ImageFont.truetype(INTER + 'InterDisplay-Medium.otf', round(h * s)) for s in (0.052, 0.085)
        )
        for cx, top, step, every, unit in ((0.27, 100, 5, 20, 'km/h'), (0.73, 30, 1, 5, 'rpm ×100')):
            X, Y, R = x0 + w * cx, y0 + h * 0.5, h * 0.43
            self.c.ellipse((X - R, Y - R, X + R, Y + R), (15, 16, 19), (105, 110, 118), round(h * 0.008))
            for i in range(0, top + 1, step):
                t = math.radians(225 - 270 * i / top)
                long = i % every == 0
                red = unit != 'km/h' and i >= 24
                c, s = math.cos(t), -math.sin(t)
                self.c.line(
                    (
                        X + c * R * 0.93,
                        Y + s * R * 0.93,
                        X + c * R * (0.78 if long else 0.85),
                        Y + s * R * (0.78 if long else 0.85),
                    ),
                    (235, 60, 40) if red else (235, 238, 242),
                    round(h * (0.011 if long else 0.006)),
                )
                if long:
                    self.c.text((X + c * R * 0.62, Y + s * R * 0.62), str(i), (235, 238, 242), big, 'mm')
            self.c.text((X, Y + R * 0.55), unit, (170, 175, 182), small, 'mm')
        for i, rgb in enumerate(((70, 200, 90), (70, 130, 240), (240, 160, 40), (230, 60, 50))):
            self.c.ellipse(
                [
                    x0 + w * 0.5 - h * 0.022,
                    y0 + h * (0.22 + i * 0.1),
                    x0 + w * 0.5 + h * 0.022,
                    y0 + h * (0.264 + i * 0.1),
                ],
                rgb,
            )

    def leds(self, box, words):
        """a sign of amber dots. words: (text, rows high, column, row) on a grid of eight sheet dots each"""
        x0, y0, w, h = (v * Q for v in box)
        self.c.rectangle((x0, y0, x0 + w, y0 + h), (7, 6, 6))
        g = 4 * Q
        cols, rows = w // g, h // g
        m = Image.new('L', (cols * 4, rows * 4), 0)
        d = ImageDraw.Draw(m)
        for t, tall, col, row in words:
            f = ImageFont.truetype(INTER + 'InterDisplay-Bold.otf', round(tall * 4 / 0.727))
            d.text((col * 4, row * 4), t, 255, f, 'ls')
        a = np.asarray(m.resize((cols, rows), Image.Resampling.BOX))
        for j in range(rows):
            for i in range(cols):
                on = a[j, i] > 110
                X, Y, r = x0 + (i + 0.5) * g, y0 + (j + 0.5) * g, g * (0.42 if on else 0.2)
                self.c.ellipse((X - r, Y - r, X + r, Y + r), (255, 138, 22) if on else (26, 20, 15))

    def route(self):
        """what the driver's small screen shows: a drawn street plan, not a real place"""
        x0, y0, w, h = (v * Q for v in MAP)
        P = lambda a, b: (x0 + a * w, y0 + b * h)
        self.c.rectangle((*P(0, 0), *P(1, 1)), (18, 26, 38))
        for a, b in (
            ((0, 0.25), (1, 0.18)),
            ((0, 0.72), (1, 0.62)),
            ((0.2, 0), (0.26, 1)),
            ((0.72, 0), (0.80, 1)),
            ((0.26, 0.45), (0.76, 0.42)),
        ):
            self.c.line((*P(*a), *P(*b)), (62, 78, 98), round(h * 0.035))
        self.c.line(
            [
                P(*q)
                for q in ((0.49, 1.0), (0.49, 0.66), (0.245, 0.69), (0.225, 0.235), (0.74, 0.20), (0.73, 0))
            ],
            (40, 150, 255),
            round(h * 0.055),
            'curve',
        )
        self.c.polygon([P(0.49, 0.74), P(0.525, 0.86), P(0.49, 0.83), P(0.455, 0.86)], (255, 255, 255))

    def signs(self):
        self.route()
        self.leds(SIGN, [('WORLD', 20, 12, 26), ('3D', 24, 176, 28)])
        self.leds(BACK, [('3D', 18, 15, 21)])

    def write(self, name):
        col = self.col.resize((N, N), Image.Resampling.LANCZOS)
        orm = self.orm.resize((N // 2, N // 2), Image.Resampling.BOX)
        h = np.asarray(
            self.high.filter(ImageFilter.GaussianBlur(1.6)).resize((N, N), Image.Resampling.BOX), np.float32
        )
        gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 255
        gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 255
        n = np.stack([-gx * 1.6, gy * 1.6, np.ones_like(h)], 2)
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        nor = Image.fromarray(np.round(n * 127.5 + 127.5).astype(np.uint8))
        out = []
        for im, k in ((col, 'colour'), (orm, 'orm'), (nor, 'normal')):
            im.save(f'{name}_{k}.png')
            out.append(f'{name}_{k}.png')
        return out


def heart(s, a, z, size, rgb, tilt=0.12):
    """a: its middle; size: how wide it is"""
    k = s.scale()
    x, y = s.px(a, z)
    pts = []
    for t in np.linspace(0, 2 * math.pi, 80):
        u = 16 * math.sin(t) ** 3
        v = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        u, v = u / 32, v / 32
        pts.append(
            (
                x + (u * math.cos(tilt) - v * math.sin(tilt)) * size * k,
                y - (v * math.cos(tilt) + u * math.sin(tilt)) * size * k,
            )
        )
    s.c.polygon(pts, rgb)


def sg_bus(s, a, z, wide):
    """SG, a heart, BUS, and the line under it. a: the left edge as you read"""
    h = wide * 0.198
    b = s.text('SG', a, z, h, INK, wide=wide * 0.325)
    heart(s, s.across(a, wide * 0.432), z + h * 0.44, wide * 0.222, (186, 24, 44))
    s.text('BUS', s.across(a, wide * 0.535), z, h, INK, wide=wide * 0.465)
    s.text(
        'Moving Ahead Together',
        s.across(a, wide * 0.53),
        z - h * 0.42,
        h * 0.155,
        INK,
        'InterDisplay-SemiBoldItalic',
        wide=wide * 0.475,
    )
    return b


def smrt(s, a, z, tall, rgb=(200, 32, 40), word='BUSES'):
    """the operator's sign: a ring with a wave through it, then the name. a: the left edge, z: the middle; tall: of the ring"""
    k = s.scale()
    r = tall / 2
    x, y = s.px(s.across(a, r * 1.25), z)
    size = round(tall * k * 1.5)
    m = Image.new('L', (size * 4, size * 4), 0)
    d = ImageDraw.Draw(m)
    c, R = size * 2, tall * k * 2
    d.ellipse((c - R, c - R, c + R, c + R), 255)
    d.ellipse((c - R * 0.72, c - R * 0.72, c + R * 0.72, c + R * 0.72), 0)
    wave = [(-1.28, -0.22), (-0.34, -0.22), (0.02, 0.22), (1.28, 0.22)]
    p = [(c + u * R, c - v * R) for u, v in wave]
    d.line(p, 0, round(R * 0.62), 'curve')
    d.line(p, 255, round(R * 0.27), 'curve')
    m = m.resize((size, size), Image.Resampling.LANCZOS)
    at = (round(x - size / 2), round(y - size / 2))
    s.col.paste(rgb, (*at, at[0] + size, at[1] + size), m)
    s.orm.paste((255, 80, 0), (*at, at[0] + size, at[1] + size), m)
    t = s.across(a, r * 2.75)
    w = s.text('SMRT', t, z - r * 0.28, r * 1.12, rgb, 'InterDisplay-Black', 0.24, wide=tall * 2.45)
    s.line([(t, z - r * 0.48), (s.across(t, w), z - r * 0.48)], r * 0.05, rgb)
    s.text(word, s.across(t, w * 0.58), z - r * 0.98, r * 0.34, INK, 'InterDisplay-Bold', wide=w * 0.42)


def sticker(s, a, z, size, kind):
    """a: the left edge as you read"""
    b = s.across(a, size)
    if kind == 'chair':  # wheelchairs welcome
        s.rect(a, b, z, z + size, (28, 104, 178), 90, 0)
        m = lambda u, v: (s.across(a, u * size), z + v * size)
        s.round(s.across(a, size * 0.49), z + size * 0.79, size * 0.075, (255, 255, 255))
        s.line([m(0.47, 0.70), m(0.50, 0.44), m(0.72, 0.44), m(0.80, 0.18)], size * 0.07, (255, 255, 255))
        s.line(
            [
                (s.across(a, size * (0.47 + 0.24 * math.cos(t))), z + size * (0.34 + 0.24 * math.sin(t)))
                for t in np.linspace(2.2, 5.9, 16)
            ],
            size * 0.06,
            (255, 255, 255),
        )
    elif kind == 'sixty':  # may go 60
        s.round(s.across(a, size / 2), z + size / 2, size / 2, (245, 245, 245), 90, 0)
        s.round(s.across(a, size / 2), z + size / 2, size * 0.42, (20, 22, 26), 90, 0)
        s.text('60', s.across(a, size * 0.2), z + size * 0.32, size * 0.36, (245, 245, 245), wide=size * 0.6)
    elif kind == 'thanks':
        s.rect(a, s.across(a, size * 1.35), z, z + size, (170, 22, 40), 90, 0)
        for i, t in enumerate(('THANK YOU', 'FOR', 'GIVING WAY')):
            w = {0: 1.15, 1: 0.42, 2: 1.15}[i]
            s.text(
                t,
                s.across(a, (1.35 - w) / 2 * size),
                z + size * (0.70 - 0.29 * i),
                size * 0.17,
                (250, 245, 240),
                wide=w * size,
            )


# ---------------------------------------------------------------- the green double-decker
def green():
    G, W = (119, 184, 24), (206, 212, 210)
    s = Sheet(G, 82, 20)
    for w in ('left', 'right'):
        s.at = w
        for z in (2.86, 1.085):  # silver lines under both rows of windows
            s.rect(0.42 if z > 2 else 0, 11.82 if z > 2 else 10.98, z - 0.028, z + 0.028, W, 90, 120, 150)
        sg_bus(s, 4.96 if w == 'left' else 7.0, 2.37, 1.94)
        for a in (3.0, 6.1 if w == 'left' else 5.2, 8.05):
            s.seam((a, 2.13), (a, 2.82), dark=0.72)
        s.seam((0.3, 0.36), (11.6, 0.36), dark=0.7)
        s.seam((11.05, 0.3), (11.05, 2.82), dark=0.65)
        s.grille(11.22, 11.68, 2.06, 2.68, 15)
        s.grille(11.22, 11.70, 0.42, 1.38, 22) if w == 'right' else s.grille(11.45, 11.68, 1.72, 1.9, 5)
        seams = (
            (3.02, 4.45, 6.2, 7.1, 8.64, 10.25) if w == 'left' else (1.6, 3.1, 4.6, 6.1, 7.05, 8.64, 10.25)
        )
        for a in seams:
            s.seam((a, 0.30), (a, 1.05), dark=0.7)
        s.seam((3.02 if w == 'left' else 1.6, 0.88), (7.05, 0.88), dark=0.7)
        s.seam((8.9, 0.96), (11.05, 0.96), dark=0.7)
    s.at = 'left'
    smrt(s, 3.06, 0.93, 0.13)
    s.hatch(4.2, 4.38, 0.42, 0.64)
    s.hatch(6.78, 7.0, 0.62, 0.84)
    sticker(s, 1.70, 0.86, 0.17, 'chair')
    s.text('ENTRANCE', 0.78, 2.2, 0.045, INK)
    s.text('EXIT', 5.25, 2.2, 0.045, INK)
    s.rect(11.44, 11.6, 1.5, 1.66, BLACK, 200, 0, 70)
    s.at = 'right'
    smrt(s, 3.60, 0.92, 0.13)
    s.hatch(6.6, 6.82, 0.62, 0.84)
    s.hatch(6.28, 6.46, 0.56, 0.78)
    s.at = 'front'
    s.line([(u, 0.84 + 0.50 * abs(u / 1.2) ** 3.2) for u in np.linspace(-1.58, 1.58, 60)], 0.055, W, 150, 90)
    s.seam((-0.66, 0.28), (-0.62, 0.60), (0.62, 0.60), (0.66, 0.28))
    s.seam((-0.64, 0.58), (-1.3, 0.66), dark=0.6)
    s.seam((0.64, 0.58), (1.3, 0.66), dark=0.6)
    for sg in (-1, 1):
        s.poly(
            [(sg * 0.82, 0.56), (sg * 1.22, 0.62), (sg * 1.2, 0.40), (sg * 0.92, 0.36)],
            tuple(int(v * 0.86) for v in G),
            high=96,
        )
    smrt(s, -0.16, 0.50, 0.075)
    s.at = 'back'
    s.seam((-1.06, 2.98), (1.06, 2.98))
    for z in (2.33, 1.72, 0.86):
        s.seam((-1.06, z), (1.06, z))
    for u in (-1.06, 1.06):
        s.seam((u, 0.30), (u, 4.0))
    sg_bus(s, 0.36, 2.52, 0.78)
    sticker(s, -0.56, 2.42, 0.32, 'thanks')
    for i in range(3):
        s.grille(-1.0 + 0.69 * i, -0.36 + 0.69 * i, 1.83, 2.27, 12)
    s.line([(-1.0, 1.58), (1.0, 1.58)], 0.03, BLACK, 70)
    s.line([(u, 1.41 + 0.09 * u * u) for u in np.linspace(-1.0, 1.0, 24)], 0.03, BLACK, 70)
    smrt(s, 0.34, 1.16, 0.17)
    s.seam((-1.0, 0.44), (1.0, 0.44), (1.0, 0.84), (-1.0, 0.84), (-1.0, 0.44))
    s.round(0.78, 0.60, 0.075, BLACK, 180, 0, 80)
    sticker(s, 1.22, 1.42, 0.13, 'sixty')
    for z in (2.9, 1.68):
        for u in (-0.65, 0, 0.65):
            s.rect(u - 0.06, u + 0.06, z - 0.02, z + 0.02, high=176)
    s.dials()
    s.signs()
    return s


# ---------------------------------------------------------------- the silver single-decker
def squares(rows, a, z):
    """the little squares that fly over the silver, read off the photographs: x, y, size in dots of the picture, colour"""
    return [(a(x), z(y), n * 0.0065, c) for x, y, n, c in rows]


NEAR = [
    (303, 428, 18, 'r'), (309, 449, 18, 'r'), (321, 420, 20, 'o'), (334, 404, 18, 'k'), (338, 438, 16, 'r'), (367, 411, 16, 'r'),
    (391, 402, 22, 'o'), (418, 399, 14, 'r'), (452, 402, 26, 'k'), (516, 453, 16, 'o'), (527, 492, 16, 'o'), (534, 475, 22, 'r'),
    (548, 492, 14, 'k'), (932, 398, 16, 'k'), (950, 408, 22, 'o'), (911, 436, 24, 'r'), (940, 428, 14, 'k'), (890, 455, 16, 'o'),
    (905, 467, 16, 'k'), (943, 464, 28, 'o'), (928, 481, 22, 'k'), (902, 484, 16, 'o'), (865, 489, 20, 'o'), (831, 494, 26, 'r'),
    (942, 503, 14, 'r'), (1199, 398, 20, 'o'), (1212, 408, 22, 'k'), (1248, 405, 16, 'k'), (1197, 441, 18, 'k'), (1210, 455, 28, 'r'),
    (1215, 495, 28, 'o'), (1215, 478, 18, 'r'), (1231, 438, 22, 'o'), (1258, 417, 24, 'r'), (1276, 401, 16, 'o'), (1299, 407, 16, 'k'),
    (1329, 397, 16, 'r'), (1378, 403, 24, 'r'), (1390, 413, 14, 'k'), (1411, 400, 14, 'o'), (1423, 411, 28, 'r'), (1408, 444, 18, 'o'),
    (1424, 458, 20, 'k'), (1443, 440, 14, 'r'), (1432, 490, 18, 'r'), (1430, 498, 26, 'o'), (1460, 467, 16, 'k'), (1485, 414, 26, 'o'),
    (1517, 424, 20, 'k'), (1545, 427, 16, 'o'), (1553, 419, 16, 'r'),
]  # fmt: skip
OFF = [
    (538, 362, 14, 'r'), (566, 357, 16, 'o'), (588, 372, 14, 'k'), (617, 374, 26, 'r'), (628, 366, 20, 'o'), (640, 398, 14, 'r'),
    (655, 367, 18, 'r'), (667, 412, 14, 'k'), (683, 378, 26, 'k'), (684, 400, 16, 'o'), (708, 367, 14, 'k'), (711, 396, 16, 'r'),
    (737, 414, 22, 'k'), (746, 374, 26, 'o'), (754, 367, 14, 'k'), (784, 372, 24, 'r'), (778, 404, 20, 'r'), (795, 428, 28, 'k'),
    (816, 387, 22, 'k'), (829, 365, 14, 'r'), (826, 402, 16, 'r'), (846, 382, 14, 'o'), (830, 448, 24, 'o'), (863, 462, 24, 'r'),
    (1281, 408, 20, 'k'), (1299, 398, 24, 'o'), (1299, 423, 16, 'r'), (1299, 445, 14, 'k'), (1318, 376, 14, 'r'), (1326, 440, 18, 'k'),
    (1269, 462, 24, 'o'), (1243, 479, 14, 'r'), (1330, 396, 14, 'o'), (1353, 367, 24, 'o'), (1362, 377, 20, 'k'), (1391, 371, 16, 'k'),
    (1408, 382, 18, 'r'), (1432, 367, 14, 'k'), (1455, 370, 16, 'o'), (1477, 374, 16, 'r'), (1522, 374, 24, 'r'), (1535, 387, 18, 'k'),
    (1567, 392, 20, 'o'), (1570, 418, 18, 'k'), (1596, 368, 20, 'r'), (1623, 380, 14, 'k'), (1638, 396, 14, 'r'), (1657, 374, 20, 'o'),
    (1682, 403, 26, 'k'), (1700, 373, 26, 'r'), (1708, 395, 18, 'o'), (1742, 374, 20, 'k'), (1755, 408, 24, 'r'), (1785, 382, 16, 'o'),
    (1797, 421, 14, 'k'), (1620, 404, 18, 'o'),
]  # fmt: skip


def silver():
    S, R, O = (176, 180, 184), (196, 30, 36), (240, 138, 36)
    s = Sheet(S, 92, 190)
    tone = dict(r=R, o=O, k=(26, 27, 30))

    def stripe(pts):
        """orange over red over black, cut slantwise where it ends: (from, to, slant at the start, slant at the end)"""
        for a0, a1, c0, c1 in pts:
            for z0, z1, rgb in ((0.28, 0.44, BLACK), (0.44, 0.66, R), (0.66, 0.735, O)):
                s.poly(
                    [(a0 + c0 * z0, z0), (a1 + c1 * z0, z0), (a1 + c1 * z1, z1), (a0 + c0 * z1, z1)],
                    rgb,
                    85,
                    0,
                )

    def flakes(rows):
        for a, z, n, c in rows:
            r, h = n * 0.28, n / 2
            p = []
            for cx, cy, t0 in ((h - r, h - r, 0), (r - h, h - r, 1), (r - h, r - h, 2), (h - r, r - h, 3)):
                p += [
                    (
                        a + cx + r * math.cos((t0 + k / 4) * math.pi / 2),
                        z + cy + r * math.sin((t0 + k / 4) * math.pi / 2),
                    )
                    for k in range(5)
                ]
            s.poly(p, tone[c], 85, 0)

    s.at = 'left'
    stripe([(0.0, 2.3, 0, 0), (9.0, 12.0, 0.9, 0)])
    flakes(squares(NEAR, lambda x: (x - 30) * 0.00654, lambda y: 0.33 + (515 - y) * 0.00674))
    smrt(s, 3.55, 0.90, 0.46)
    s.grille(9.52, 10.07, 0.52, 0.80, 7, frame=False)
    s.at = 'right'
    stripe([(0.0, 3.0, 0, 0.9), (6.9, 12.0, -0.9, 0)])
    flakes(squares(OFF, lambda x: (1870 - x) * 0.0065, lambda y: 0.33 + (485 - y) * 0.00645))
    smrt(s, 6.28, 0.90, 0.46)
    s.grille(10.52, 11.68, 0.50, 1.14, 13)
    for w, cut in (
        ('left', (3.36, 6.0, 7.55, 9.38, 10.6)),
        ('right', (1.66, 3.46, 5.0, 6.05, 7.62, 9.42, 10.46)),
    ):
        s.at = w
        for a in cut:
            s.seam((a, 0.30), (a, 1.2), dark=0.6)
        s.seam((0, 1.2), (12, 1.2), dark=0.7)
        s.seam((0.1, 2.80), (11.9, 2.80), dark=0.55)
    s.at = 'front'
    s.rect(-1.6, 1.6, 0.28, 0.44, (120, 123, 126), 95, 170)
    s.rect(-1.6, 1.6, 0.44, 0.68, R, 85, 0)
    s.rect(-1.6, 1.6, 0.68, 0.75, O, 85, 0)
    for sg in (-1, 1):
        s.poly(
            [(sg * 0.50, 0.40), (sg * 0.78, 0.50), (sg * 1.6, 0.50), (sg * 1.6, 0.28), (sg * 0.52, 0.28)],
            (150, 153, 157),
            92,
            180,
        )
        s.seam((sg * 0.50, 0.42), (sg * 0.78, 0.52), (sg * 1.3, 0.52))
    s.rect(-0.34, 0.34, 0.33, 0.40, BLACK, 160, 0, 80)
    s.seam((-1.3, 0.80), (1.3, 0.80))
    s.at = 'back'
    s.rect(-1.6, 1.6, 0.28, 0.40, BLACK, 110, 0)
    s.rect(-1.6, 1.6, 0.40, 0.63, R, 85, 0)
    s.rect(-1.6, 1.6, 0.63, 0.695, O, 85, 0)
    s.seam(
        (-1.0, 0.70),
        (-1.0, 1.56),
        (-0.90, 1.56),
        (-0.78, 1.46),
        (0.78, 1.46),
        (0.90, 1.56),
        (1.0, 1.56),
        (1.0, 0.70),
    )
    s.seam((-0.95, 2.66), (-0.93, 1.72), (-0.80, 1.52))
    s.seam((0.95, 2.66), (0.93, 1.72), (0.80, 1.52))
    smrt(s, 0.37, 1.22, 0.22)
    sticker(s, 0.98, 1.34, 0.14, 'sixty')
    s.dials()
    s.signs()
    return s


if __name__ == '__main__':
    import sys

    for n, f in (('bus2', green), ('bus', silver)):
        print(f().write(f'{sys.argv[1]}/{n}'))
