"""Writes the kit's parts for the live map: assets/photo/arch/<family>_raw.bin; then
     node tools/models/optimise.mjs arch assets/photo/arch      → <family>.bin, packed by meshoptimizer

A family has 16 cells (bay i + 4 × storey j) in two levels of detail; 'entry' holds the doors, 'roof' what stands on roofs, 'blank' a
piece of plain wall 1 × 1 m and a gable for each family (their file names what is in it, in order).
File: "ARCH", length of a JSON head, head, vertices, triangles. A vertex takes 28 bytes: position (1/4096 m) and a spare, normal,
colour (square root) with surface + 16 × takes the building's tint + 32 × kind, place on the surface (1/1024 m), opening (1/4096 m).
Frame: x right along the wall, y up, z out towards the street."""

import json
import os
import struct
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from facades import *

OUT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', 'assets', 'photo', 'arch'))
V = np.dtype([('p', '<i2', 4), ('n', 'i1', 4), ('c', 'u1', 4), ('t', '<i2', 2), ('o', '<i2', 4)])
WALLS = {
    'glass': Mat(PAINT, (0.30, 0.31, 0.32), True),
    'office': Mat(CONCRETE, (0.52, 0.505, 0.475), True),
    'balcony': Mat(PLASTER, (0.60, 0.585, 0.555), True),
    'slab': Mat(PLASTER, (0.66, 0.65, 0.62), True),
    'brick': Mat(BRICK, (0.315, 0.128, 0.082), True),
    'euro': Mat(PLASTER, (0.62, 0.565, 0.47), True),
    'stucco': Mat(PLASTER, (0.60, 0.50, 0.37), True),
    'house': Mat(BOARDS, (0.63, 0.615, 0.575), True),
    'shophouse': Mat(PLASTER, (0.62, 0.55, 0.42), True),
    'georgian': Mat(BRICK, (0.30, 0.225, 0.145), True),
    'modern': Mat(PLASTER, (0.68, 0.67, 0.64), True),
}
BLANK = {**WALLS, 'metal': Mat(PAINT, (0.40, 0.43, 0.45), True)}


def pack(faces):
    n = len(faces)
    r = np.zeros(n * 4, V)
    P = np.array([f[1] for f in faces], float).reshape(-1, 3)
    r['p'][:, 0] = np.round(np.clip(P[:, 0], -7.9, 7.9) * 4096)
    r['p'][:, 1] = np.round(np.clip(P[:, 2], -7.9, 7.9) * 4096)
    r['p'][:, 2] = np.round(np.clip(-P[:, 1], -7.9, 7.9) * 4096)
    N = np.repeat(np.array([f[2] for f in faces], float), 4, 0)
    r['n'][:, 0], r['n'][:, 1], r['n'][:, 2] = [
        np.round(np.clip(q, -1, 1) * 127) for q in (N[:, 0], N[:, 2], -N[:, 1])
    ]
    C = np.repeat(
        np.array(
            [
                (*np.sqrt(np.clip(f[0].rgb, 0, 1)) * 255, f[0].layer + 16 * f[0].tint + 32 * f[0].kind)
                for f in faces
            ]
        ),
        4,
        0,
    )
    r['c'] = np.round(C)
    r['t'] = np.round(np.clip(np.array([f[3] for f in faces], float).reshape(-1, 2), -31, 31) * 1024)
    r['o'] = np.repeat(np.round(np.clip(np.array([f[4] for f in faces], float), -7.9, 7.9) * 4096), 4, 0)
    u, inv = np.unique(r, return_inverse=True)
    inv = inv.reshape(-1, 4)
    tri = np.concatenate([inv[:, [0, 1, 2]], inv[:, [0, 2, 3]]], 1).reshape(-1, 3)
    good = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
    assert len(u) < 65536
    return u, tri[good]


def write(name, bw, sh, cells, names=None):
    head, vb, ib = [], bytearray(), bytearray()
    for make in cells:
        c = []
        room = 0  # how far it reaches into the house
        for lod in (0, 1):
            B = Kit(lod, bw)
            make(B)
            B.faces.sort(
                key=lambda f: f[0].kind == CLEAR
            )  # see-through panes last: they are drawn after the rest
            room = max([room] + [q[1] for f in B.faces for q in f[1]])
            u, t = pack(B.faces)
            see = 6 * sum(f[0].kind == CLEAR for f in B.faces)
            c.append(
                {'v': len(vb) // V.itemsize, 'n': len(u), 'i': len(ib) // 2, 'm': t.size - see, 'g': see}
            )
            vb += u.tobytes()
            ib += t.astype('<u2').tobytes()
            if lod == 0:
                # the four largest things that throw a shadow: x0, x1, y0, y1, z0, z1 in this file's frame
                size = lambda b: (
                    (min(b[1], bw) - max(b[0], 0)) * (b[3] - b[2]) * (min(b[5], sh) - max(b[4], 0) + 0.3)
                )
                boxes = [
                    [round(q, 3) for q in (b[0], b[1], b[4], b[5], -b[3], -b[2])]
                    for b in sorted(B.boxes, key=size, reverse=True)[:4]
                ]
                deep = max([-p[1] for f in B.faces for p in f[1]] + [0])
                # where the sun gets in to a room you can walk into: what its see-through panes cover together
                p = [q for f in B.faces if f[0].kind == CLEAR for q in f[1] if min(r[1] for r in f[1]) > 0.01]
        cell = {'lod': c, 'boxes': boxes, 'out': round(float(deep), 2), 'in': round(float(room), 2)}
        if p:
            cell['mouth'] = [round(fn(q[k] for q in p), 3) for k in (0, 2) for fn in (min, max)]
        head.append(cell)
    j = json.dumps(
        {
            'bw': bw,
            'sh': sh,
            **({'names': names} if names else {}),
            'cells': head,
            'verts': len(vb) // V.itemsize,
            'index': len(ib) // 2,
        },
        separators=(',', ':'),
    ).encode()
    j += b' ' * (-(len(j) + 8) % 4)
    os.makedirs(OUT, exist_ok=True)
    with open(f'{OUT}/{name}_raw.bin', 'wb') as f:
        f.write(b'ARCH' + struct.pack('<I', len(j)) + j + vb + ib)
    t = [sum(c['lod'][k]['m'] for c in head) // 3 // len(head) for k in (0, 1)]
    print(f'[modules] {name}: {len(head)} parts, {t[0]} and {t[1]} triangles each on average')


def rectangle(B, wall):
    B.wall(wall, 0, 1, 0, 1)


def gable(B, wall):
    B.quad(wall, [(0, 0, 0), (1, 0, 0), (0.5, 0, 1), (0.5, 0, 1)])


def main():
    for name, fn, bw, sh, _ in FAMILIES:
        write(name, bw, sh, [lambda B, i=i, j=j: fn(B, i, j, bw, sh) for j in range(4) for i in range(4)])
    doors = []
    for name in WALLS:
        fn = entry_house if name in ('house', 'georgian') else entry_flats
        doors.append(lambda B, fn=fn, w=WALLS[name]: fn(B, 3.6, 3.2, w))
    write('entry', 3.6, 3.2, doors, list(WALLS))
    write('roof', 1, 1, ROOF, [fn.__name__.removeprefix('roof_') for fn in ROOF])
    write(
        'blank',
        1,
        1,
        [lambda B, fn=fn, w=w: fn(B, w) for w in BLANK.values() for fn in (rectangle, gable)],
        [f'{name}{what}' for name in BLANK for what in ('', '_gable')],
    )


if __name__ == '__main__':
    main()
