"""Street surfaces made with Material Maker (https://github.com/RodZill4/material-maker): graph -> pictures -> the live map's kit layers.

   MM=/path/to/material_maker_1_8_linux python3 tools/materials/make.py [name ...]
   python3 tools/materials/make.py --pack-only DIR [name ...]     # use pictures that were exported before

Works without a screen or a graphics card (apt install xvfb mesa-vulkan-drivers). The average colour of every layer is kept at COLOUR,
because the shaders and the satellite's own colours are tuned to it.
"""

import os
import signal
import subprocess
import sys
import tempfile
import time

import graphs
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
KIT = os.path.join(HERE, '..', '..', 'assets', 'photo', 'kit')
# name: layer, average colour (sRGB, 0 to 255), strength of the relief (spread of the normals, same scale)
COLOUR = {
    'clay': (12, (144, 95, 72), 58),
    'slate': (13, (75, 77, 79), 12),
    'metal': (14, (179, 182, 183), 45),
    'asphalt': (16, (109, 109, 109), 9),
    'paving': (17, (157, 155, 151), 13),
    'grass': (18, (92, 108, 55), 19),
    'scrub': (19, (58, 72, 37), 46),
    'soil': (20, (171, 158, 137), 22),
    'ballast': (21, (119, 113, 108), 46),
}


def export(name, out):
    """Material Maker in a process of its own per graph: now and then it crashes at the start, and it does not end by itself"""
    mm = os.environ.get('MM') or sys.exit('set MM to the folder of Material Maker 1.8')
    cmd = ['./material_maker.x86_64', '--audio-driver', 'Dummy', '--export-material', '--size', '1024']
    want = [os.path.join(out, f'{name}_{k}.png') for k in ('albedo', 'normal', 'orm', 'heightmap')]
    log = os.path.join(out, f'{name}.txt')
    for _ in range(8):
        with open(log, 'w') as f:
            p = subprocess.Popen(
                ['xvfb-run', '-a', *cmd, '-o', out, os.path.join(HERE, f'{name}.ptex')],
                cwd=mm,
                stdout=f,
                stderr=f,
                start_new_session=True,
            )
            end = time.time() + 180
            while p.poll() is None and time.time() < end and not all(map(os.path.exists, want)):
                time.sleep(0.3)
            time.sleep(1.5)
            if p.poll() is None:
                os.killpg(p.pid, signal.SIGTERM)
                p.wait()
        if all(map(os.path.exists, want)):
            return
    sys.exit(f'Material Maker did not export {name}; see {log}')


def linear(c):
    c = np.asarray(c, np.float64) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055) * 255


def pack(name, src):
    n, want, relief = COLOUR[name]
    read = lambda k: np.array(Image.open(os.path.join(src, f'{name}_{k}.png')).convert('RGB'))
    colour, b, shade = read('albedo'), read('normal'), read('orm')[..., :1] / 255
    if min(colour.std(), b.std(), shade.std()) < 1e-3:
        sys.exit(f'{name}: a picture is empty')
    h = read('heightmap')[..., 0].astype(float)
    slope = [
        np.corrcoef(b[..., k].ravel(), (np.roll(h, -1, ax) - np.roll(h, 1, ax)).ravel())[0, 1]
        for k, ax in ((0, 1), (1, 0))
    ]
    print(name, 'normals against the height map (left-right, up-down):', np.round(slope, 2))
    lin = linear(colour) * shade
    for _ in range(6):  # a gain per channel until the average is right
        lin *= linear(want) / linear(srgb(lin).mean((0, 1)))
    a = Image.fromarray(np.round(srgb(lin)).astype(np.uint8))
    d = b[..., :2] - b[..., :2].mean((0, 1))  # lying flat on the whole: rows of slates must not tilt the roof
    d *= relief / d.std((0, 1)).max()
    b[..., :2] = np.clip(np.round(128 + d), 0, 255)
    b[..., 2] = 0  # blue marks glass, and there is none here
    b = Image.fromarray(b)
    for size, qa in ((1024, 68), (512, 76)):
        a.resize((size, size), Image.BOX).save(f'{KIT}/{size}/a_{n:02d}.webp', quality=qa, method=6)
        b.resize((size // 2,) * 2, Image.BOX).save(f'{KIT}/{size}/b_{n:02d}.webp', quality=74, method=6)
    print(name, n, 'average', np.asarray(a).mean((0, 1)).round(), 'wanted', want)


if __name__ == '__main__':
    args = sys.argv[1:]
    src = None
    if args[:1] == ['--pack-only']:
        src, args = args[1], args[2:]
    names = args or list(COLOUR)
    for f in graphs.ALL:
        f()
    if not src:
        src = tempfile.mkdtemp(prefix='materials-')
        for name in names:
            export(name, src)
        print('pictures in', src)
    for name in names:
        pack(name, src)
