"""Renders of every part of the kit, to look at before anything is exported.
python3 tools/blender/archkit/preview.py OUT [family …|roof|entry] [--lod 1] [--close]"""

import os
import sys

sys.path[:0] = [
    os.path.dirname(os.path.abspath(__file__)),
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
]
from blend import camera, daylight, mesh
from common import reset
from facades import *


def shift(faces, dx, dy, dz):
    return [(m, [(p[0] + dx, p[1] + dy, p[2] + dz) for p in q], n, uv, o) for m, q, n, uv, o in faces]


def patch(name, lod, rows=3, cols=4):
    _, fn, bw, sh, _ = next(f for f in FAMILIES if f[0] == name)
    out = []
    for j in range(rows):
        for i in range(cols):
            B = Kit(lod)
            fn(B, i, j, bw, sh)
            out += shift(B.faces, i * bw, 0, j * sh)
    return out, bw * cols, sh * rows


def main(out, what, lod, close):
    for name in what:
        s = reset(20, (720, 560))
        daylight(s, 42, 215)
        if name == 'roof':
            f = []
            for q, fn in enumerate(ROOF):
                B = Kit(lod)
                fn(B)
                f += shift(B.faces, (q % 5) * 5, (q // 5) * 5, 0)
            W, H = 20, 2
            at, to = (10, -13, 9), (10, 2, 0.6)
        elif name == 'entry':
            f = []
            for q, (fn, bw, sh, w) in enumerate(
                (
                    (entry_flats, 4.0, 3.1, Mat(PLASTER, (0.6, 0.57, 0.5))),
                    (entry_house, 4.0, 2.9, Mat(BRICK, (0.315, 0.128, 0.082))),
                )
            ):
                B = Kit(lod)
                fn(B, bw, sh, w)
                f += shift(B.faces, q * 4, 0, 0)
            at, to = (2.4, -6.5, 1.8), (4, 0, 1.3)
        else:
            f, W, H = patch(name, lod, 1 if name == 'shop' else 3)
            at, to = (
                ((W * 0.22, -H * 0.95 - 2, 1.7), (W * 0.5, 0, H * 0.47))
                if not close
                else ((W * 0.18, -3.6, H * 0.40), (W * 0.42, 0, H * 0.50))
            )
            if name == 'shop':
                at, to = (3, -8, 1.7), (8, 0, 2)
        mesh(f, name)
        g = Mat(
            FLOOR if name != 'roof' else FELT, (0.30, 0.29, 0.28) if name != 'roof' else (0.16, 0.16, 0.165)
        )
        mesh(
            [
                (
                    g,
                    [
                        (-60, -60, 0),
                        (80, -60, 0),
                        (80, 0 if name != 'roof' else 60, 0),
                        (-60, 0 if name != 'roof' else 60, 0),
                    ],
                    [0, 0, 1],
                    [(-60, -60), (80, -60), (80, 0), (-60, 0)],
                    (0, 0, 0, 0),
                )
            ],
            'ground',
        )
        camera(s, at, to, 30)
        s.render.filepath = f'{out}/{name}{lod or ""}{"c" if close else ""}.png'
        s.render.image_settings.file_format = 'PNG'
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    import bpy

    a = sys.argv[1:]
    lod = int(a.pop(a.index('--lod') + 1)) if '--lod' in a else 0
    a = [q for q in a if q != '--lod']
    close = '--close' in a
    a = [q for q in a if q != '--close']
    os.makedirs(a[0], exist_ok=True)
    main(a[0], a[1:] or [f[0] for f in FAMILIES] + ['roof', 'entry'], lod, close)
