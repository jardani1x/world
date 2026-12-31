"""Writes the Material Maker graphs (*.ptex) of the street surfaces next to this file. Open them in Material Maker to look or tinker;
make.py exports them. Every noise and pattern repeats a whole number of times, so the surfaces tile.

Each graph ends in a Material node: colour, normal, the shade of its own hollows, and height.
"""

import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
BLEND = 'normal dissolve multiply screen overlay hard soft burn dodge lighten darken difference add'.split()
MATH = 'add sub mul div log log2 pow abs round floor ceil trunc fract min max'.split()


class Graph:
    def __init__(self, name):
        self.name, self.nodes, self.links = name, [], []

    def node(self, kind, inputs=(), seed=None, **params):
        n = len(self.nodes)
        d = {
            'name': f'{kind}_{n}',
            'type': kind,
            'parameters': params,
            'node_position': {'x': (n // 5) * 320, 'y': (n % 5) * 260},
        }
        if seed is not None:
            d['seed_int'] = seed
        self.nodes.append(d)
        for port, src in enumerate(inputs):
            if src is not None:
                name, out = src if isinstance(src, tuple) else (src, 0)
                self.links.append({'from': name, 'from_port': out, 'to': d['name'], 'to_port': port})
        return d['name']

    # ---- the nodes used here, by what they are for
    def noise(self, scale, octaves=4, rough=0.55, seed=1, y=None):
        return self.node(
            'perlin', seed=seed, scale_x=scale, scale_y=y or scale, iterations=octaves, persistence=rough
        )

    def cells(self, scale, seed=1, y=None):
        """port 0: distance to the middle of the cell, 1: to its edge, 2: a colour for each cell"""
        return self.node(
            'voronoi',
            seed=seed,
            scale_x=scale,
            scale_y=y or scale,
            stretch_x=1.0,
            stretch_y=1.0,
            intensity=1.0,
            randomness=1.0,
        )

    def ramp(self, src, *stops):
        """stops: (position, grey) or (position, '#rrggbb')"""
        pts = []
        for pos, c in stops:
            rgb = [int(c[i : i + 2], 16) / 255 for i in (1, 3, 5)] if isinstance(c, str) else [c] * 3
            pts.append({'pos': pos, 'a': 1, 'r': rgb[0], 'g': rgb[1], 'b': rgb[2]})
        return self.node('colorize', [src], gradient={'type': 'Gradient', 'interpolation': 1, 'points': pts})

    def mix(self, top, under, amount=1.0, mask=None, mode='normal'):
        return self.node('blend', [top, under, mask], blend_type=BLEND.index(mode), amount=amount)

    def math(self, op, a, b=None, k=0.0):
        return self.node('math', [a, b], op=MATH.index(op), default_in1=0.0, default_in2=k, clamp=False)

    def warp(self, src, scale, move, seed):
        """bend a pattern by a smooth noise; move: how far, as a part of the picture's width"""
        return self.node('warp2', [src, self.noise(scale, 2, 0.4, seed)], mode=0, amount=move / scale)

    def per_cell(self, cells, port=2, channel=0):
        """a random number for each cell or brick"""
        return (self.node('decompose', [(cells, port)]), channel)

    def flat(self, colour):
        return self.ramp(self.node('uniform_greyscale', color=0.5), (0, colour), (1, colour))

    def finish(self, colour, height, relief, shade, radius=8):
        ao = self.node('occlusion2', [height], param0=10, param1=radius, param2=shade, param3=1)
        n = self.node('normal_map2', [height], buffer=1, param2=0, size=10, strength=relief)
        self.node(
            'material',
            [colour, None, None, None, n, ao, height],
            albedo_color={'a': 1, 'b': 1, 'g': 1, 'r': 1, 'type': 'Color'},
            ao=1,
            depth_scale=0.2,
            emission_energy=1,
            metallic=0,
            normal=1,
            roughness=1,
            size=10,
            sss=0,
        )
        doc = {
            'name': self.name,
            'label': 'Graph',
            'type': 'graph',
            'node_position': {'x': 0, 'y': 0},
            'parameters': {},
            'nodes': self.nodes,
            'connections': self.links,
        }
        with open(os.path.join(HERE, f'{self.name}.ptex'), 'w') as f:
            json.dump(doc, f, indent=1)
            f.write('\n')


def asphalt():  # 10 m: rolled stones of 2 to 4 cm in bitumen, worn patches, a few hair cracks
    g = Graph('asphalt')
    stones, small = g.cells(170, 3), g.cells(250, 8)
    tone = g.ramp(g.per_cell(stones), (0, '#626263'), (0.55, '#6b6a6a'), (0.85, '#777674'), (1, '#8b8884'))
    c = g.mix(
        g.ramp(g.per_cell(small), (0, '#5d5d5e'), (0.7, '#6a6969'), (1, '#7d7b78')),
        tone,
        1.0,
        g.ramp((stones, 0), (0.35, 0.0), (0.6, 1.0)),
    )
    patches = g.ramp(g.noise(3, 6, 0.6, 5), (0.3, '#6a6a6c'), (0.5, '#808080'), (0.72, '#97958f'))
    c = g.mix(patches, c, 0.3, mode='overlay')
    crack = g.ramp(
        g.warp(g.warp((g.cells(4, 21), 1), 9, 0.03, 14), 40, 0.004, 15),
        (0.0, 1.0),
        (0.006, 0.8),
        (0.014, 0.0),
    )
    crack = g.mix(crack, g.ramp(g.noise(4, 3, 0.5, 31), (0.47, 0.0), (0.6, 1.0)), 1.0, mode='multiply')
    c = g.mix(g.flat("#3a3a3c"), c, 0.22, crack)
    h = g.ramp((stones, 0), (0.0, 0.85), (0.5, 0.45), (0.8, 0.25))
    h = g.mix(g.ramp(crack, (0, 1.0), (1, 0.0)), h, 1.0, mode='multiply')
    g.finish(c, h, 0.55, 0.15, 5)


def bricks(g, rows, columns, offset, mortar, bevel, seed, rounded=0.0):
    """port 0: 1 on a brick, falling to 0 in the joint; port 1: a random colour for each"""
    return g.node(
        'bricks',
        seed=seed,
        pattern=0,
        repeat=1,
        rows=rows,
        columns=columns,
        row_offset=offset,
        mortar=mortar,
        bevel=bevel,
        round=rounded,
        corner=0.1,
    )


def paving():  # 6 m: slabs of 50 cm, sanded joints, dirt that gathers at the edges
    g = Graph('paving')
    b = bricks(g, 12, 12, 0.5, 0.028, 0.035, 4, 0.02)
    c = g.ramp(g.per_cell(b, 1), (0, '#96938c'), (0.35, '#a4a19a'), (0.7, '#aeaaa2'), (1, '#b9b3a8'))
    grit = g.noise(110, 3, 0.6, 9)
    c = g.mix(g.ramp(grit, (0.25, '#5c5c5c'), (0.5, '#808080'), (0.75, '#a8a8a8')), c, 0.6, mode='overlay')
    worn = g.ramp(g.noise(5, 6, 0.65, 2), (0.3, '#5e5a52'), (0.52, '#808080'), (0.75, '#8c8c8a'))
    c = g.mix(worn, c, 0.4, mode='overlay')
    c = g.mix(g.flat('#6f6b64'), c, 0.35, g.ramp((g.cells(110, 6), 0), (0.10, 1.0), (0.2, 0.0)))
    c = g.mix(g.flat('#7b766c'), c, 0.35, g.ramp(b, (0.55, 1.0), (1.0, 0.0)))
    sand = g.ramp(g.noise(120, 4, 0.75, 7), (0.3, '#6a655b'), (0.7, '#8f8778'))
    c = g.mix(sand, c, 1.0, g.ramp(b, (0.02, 1.0), (0.2, 0.0)))
    h = g.mix(g.ramp(grit, (0.2, 0.0), (0.8, 1.0)), g.ramp(b, (0.0, 0.0), (0.6, 0.9), (1, 1.0)), 0.10)
    g.finish(c, h, 0.8, 0.5, 6)


def grass():  # 18 m: a mown lawn: tufts of 10 to 20 cm, with dry patches
    g = Graph('grass')
    one, two = g.cells(96, 3), g.cells(170, 4)
    tufts = g.ramp(g.warp((one, 0), 60, 0.006, 8), (0.0, 1.0), (0.7, 0.1))
    tips = g.ramp(g.warp((two, 0), 90, 0.004, 9), (0.0, 1.0), (0.7, 0.0))
    h = g.mix(g.ramp(g.noise(200, 2, 0.6, 5), (0.2, 0.0), (0.8, 1.0)), g.mix(tufts, tips, 0.45), 0.35)
    c = g.ramp(h, (0.15, '#33431d'), (0.42, '#55682f'), (0.65, '#6c7f40'), (0.9, '#8f9c5e'))
    tint = g.ramp(g.per_cell(one), (0, '#727a6c'), (0.5, '#808080'), (1, '#928c78'))
    c = g.mix(tint, c, 0.6, mode='overlay')
    fields = g.ramp(g.noise(5, 6, 0.6, 12), (0.28, '#76807a'), (0.5, '#808080'), (0.72, '#8c8674'))
    c = g.mix(fields, c, 0.4, mode='overlay')
    dry = g.ramp(g.noise(9, 6, 0.7, 22), (0.60, 0.0), (0.78, 1.0))
    c = g.mix(g.ramp(h, (0.1, '#4e4a2c'), (1.0, '#9c9562')), c, 0.35, dry)
    g.finish(c, h, 0.7, 0.45, 6)


def scrub():  # 18 m: low bushes of 0.5 to 1.5 m, leafy, with dark gaps
    g = Graph('scrub')
    big, mid = g.warp((g.cells(15, 5), 0), 30, 0.010, 4), g.warp((g.cells(30, 9), 0), 50, 0.006, 6)
    leaf, leaves = g.cells(130, 2), g.cells(84, 13)
    dome = g.math(
        'max',
        g.ramp(big, (0.0, 1.0), (0.35, 0.72), (0.62, 0.0)),
        g.ramp(mid, (0.0, 0.7), (0.35, 0.45), (0.6, 0.0)),
    )
    tips = g.math('max', g.ramp((leaf, 0), (0.0, 1.0), (0.7, 0.0)), g.ramp((leaves, 0), (0, 0.9), (0.7, 0.0)))
    h = g.mix(tips, dome, 0.3)
    c = g.ramp(h, (0.08, '#141c0b'), (0.35, '#2a3b18'), (0.6, '#425627'), (0.85, '#5d7034'), (1, '#758347'))
    tint = g.ramp(g.per_cell(leaves), (0, '#6c746a'), (0.5, '#808080'), (1, '#928c74'))
    c = g.mix(tint, c, 0.6, mode='overlay')
    dead = g.ramp(g.noise(6, 6, 0.7, 18), (0.6, 0.0), (0.75, 1.0))
    c = g.mix(g.ramp(h, (0.1, '#2c2416'), (1.0, '#7d6c48')), c, 0.4, dead)
    g.finish(c, h, 1.1, 0.8, 12)


def soil():  # 14 m: trodden earth: grains, pebbles, crumbs, damp and dry patches
    g = Graph('soil')
    grain, lumps = g.noise(110, 3, 0.6, 3), g.noise(26, 6, 0.65, 8)
    c = g.ramp(lumps, (0.25, '#8f7d62'), (0.5, '#a99779'), (0.75, '#bfae8f'))
    c = g.mix(g.ramp(grain, (0.25, '#555555'), (0.5, '#808080'), (0.78, '#b4b4b4')), c, 0.65, mode='overlay')
    damp = g.ramp(g.noise(4, 6, 0.6, 11), (0.28, '#66594a'), (0.5, '#808080'), (0.72, '#99948c'))
    c = g.mix(damp, c, 0.35, mode='overlay')
    st = g.cells(84, 6)
    some = g.ramp(g.per_cell(st), (0.80, 0.0), (0.82, 1.0))
    pebble = g.mix(g.ramp((st, 0), (0.24, 1.0), (0.36, 0.0)), some, 1.0, mode='multiply')
    tone = g.ramp(g.per_cell(st, channel=1), (0, '#8b8272'), (0.5, '#ab9f8a'), (1, '#cdc3b0'))
    c = g.mix(tone, c, 0.9, pebble)
    h = g.mix(g.ramp(grain, (0.2, 0.0), (0.8, 1.0)), lumps, 0.3)
    h = g.mix(g.ramp((st, 0), (0.0, 1.0), (0.36, 0.55)), h, 1.0, pebble)
    g.finish(c, h, 0.8, 0.55, 7)


def ballast():  # 6 m: broken stones of 4 to 8 cm, each its own grey or brown, over smaller ones
    g = Graph('ballast')
    st, low = g.cells(72, 4), g.cells(110, 9)
    face = g.ramp((st, 1), (0.0, 0.0), (0.08, 0.5), (0.2, 0.85), (0.45, 1.0))
    h = g.mix(face, g.ramp(g.per_cell(st), (0, 0.45), (1, 1.0)), 1.0, mode='multiply')
    h = g.math('max', h, g.ramp((low, 1), (0.0, 0.0), (0.3, 0.38)))
    c = g.ramp(
        g.per_cell(st, channel=1),
        (0, '#6d655f'),
        (0.3, '#89827b'),
        (0.55, '#8d7a69'),
        (0.8, '#a09a93'),
        (1, '#bdb7ae'),
    )
    rough = g.ramp(g.noise(110, 3, 0.6, 6), (0.25, '#585858'), (0.5, '#808080'), (0.75, '#acacac'))
    c = g.mix(rough, c, 0.45, mode='overlay')
    c = g.mix(g.flat('#35302c'), c, 1.0, g.ramp(h, (0.04, 0.95), (0.36, 0.0)))
    g.finish(c, h, 1.0, 0.7, 7)


def clay():  # 4 m: 12 rows of 18 pantiles; each row lies over the one below it
    g = Graph('clay')
    tile = bricks(g, 12, 18, 0.0, 0.0, 0.02, 7)
    across = [(i / 12, 0.5 - 0.5 * math.cos(i / 6 * math.pi)) for i in range(13)]
    roll = g.ramp(g.node('gradient', repeat=18.0, rotate=0.0, mirror=False), *across)
    row = g.node('pattern', mix=0, x_wave=4, x_scale=18, y_wave=3, y_scale=12)
    c = g.ramp(g.per_cell(tile, 1), (0, '#8f4a35'), (0.4, '#a55a41'), (0.75, '#b46a4d'), (1, '#c07e5f'))
    grain = g.noise(100, 3, 0.6, 5)
    h = g.mix(g.ramp(grain, (0.2, 0.0), (0.8, 1.0)), g.mix(row, roll, 0.38), 0.04)
    c = g.mix(g.ramp(grain, (0.25, '#606060'), (0.5, '#808080'), (0.75, '#a4a4a4')), c, 0.6, mode='overlay')
    weather = g.ramp(g.noise(6, 6, 0.7, 3), (0.3, '#5b5a56'), (0.5, '#808080'), (0.75, '#94908a'))
    c = g.mix(weather, c, 0.4, mode='overlay')
    c = g.mix(g.flat('#6c6a4a'), c, 0.35, g.ramp(g.noise(22, 6, 0.75, 17), (0.60, 0.0), (0.74, 1.0)))
    c = g.mix(g.ramp(roll, (0.0, '#403c3a'), (0.3, '#7c7c7c'), (1, '#8c8c8c')), c, 0.6, mode='overlay')
    c = g.mix(g.ramp(row, (0.0, 0.42), (0.14, 0.92), (0.3, 1.0)), c, 1.0, mode='multiply')
    g.finish(c, h, 0.9, 0.35, 6)


def slate():  # 4 m: 20 rows of 14 slates, split along their grain
    g = Graph('slate')
    b = bricks(g, 20, 14, 0.5, 0.02, 0.015, 11)
    row = g.node('pattern', mix=0, x_wave=4, x_scale=14, y_wave=3, y_scale=20)
    c = g.ramp(g.per_cell(b, 1), (0, '#46484d'), (0.4, '#53565b'), (0.75, '#5e6063'), (1, '#6e6e6c'))
    split = g.noise(24, 6, 0.75, 6, y=90)
    c = g.mix(g.ramp(split, (0.25, '#5a5a5a'), (0.5, '#808080'), (0.75, '#aaaaaa')), c, 0.6, mode='overlay')
    c = g.mix(g.flat('#83857a'), c, 0.35, g.ramp(g.noise(40, 5, 0.75, 9), (0.66, 0.0), (0.76, 1.0)))
    c = g.mix(g.flat('#17181a'), c, 1.0, g.ramp(b, (0.05, 1.0), (0.4, 0.0)))
    c = g.mix(g.ramp(row, (0.0, 0.40), (0.16, 0.93), (0.3, 1.0)), c, 1.0, mode='multiply')
    h = g.mix(g.ramp(split, (0.2, 0.0), (0.8, 1.0)), row, 0.12)
    h = g.mix(g.ramp(b, (0.0, 0.0), (0.5, 1.0)), h, 1.0, mode='multiply')
    g.finish(c, h, 0.9, 0.35, 5)


def metal():  # 8 m: painted steel sheets, 40 ribs, rain streaks, screws in rows, joints every 2 m
    g = Graph('metal')
    wave = [(i / 12, 0.5 - 0.5 * math.cos(i / 6 * math.pi)) for i in range(13)]
    rib = g.ramp(g.node('gradient', repeat=40.0, rotate=0.0, mirror=False), *wave)
    streaks = g.noise(64, 5, 0.6, 4, y=3)
    c = g.ramp(streaks, (0.25, '#a3a8ac'), (0.5, '#b4b8bb'), (0.75, '#c2c5c7'))
    age = g.ramp(g.noise(5, 6, 0.6, 9), (0.3, '#767676'), (0.5, '#808080'), (0.72, '#8a8a8a'))
    c = g.mix(age, c, 0.6, mode='overlay')
    c = g.mix(g.ramp(rib, (0.0, 0.70), (0.35, 0.93), (0.8, 1.0)), c, 1.0, mode='multiply')
    joint = g.node('pattern', mix=0, x_wave=4, x_scale=4, y_wave=3, y_scale=4)
    c = g.mix(g.ramp(joint, (0.0, 0.62), (0.012, 0.95), (0.03, 1.0)), c, 1.0, mode='multiply')
    grain = g.ramp(g.noise(100, 3, 0.6, 5), (0.2, 0.0), (0.8, 1.0))
    h = g.mix(grain, g.mix(streaks, rib, 0.06), 0.03)
    g.finish(c, h, 0.8, 0.15, 6)


ALL = [asphalt, paving, grass, scrub, soil, ballast, clay, slate, metal]

if __name__ == '__main__':
    for f in ALL:
        f()
    print('wrote', ', '.join(f.__name__ for f in ALL))
