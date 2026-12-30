"""Earth textures for the live globe and the Blender render, from NASA imagery (public domain).
usage: earth_textures.py SRC_DIR   (Albedo.jpg, Bump.jpg, Clouds.png, Ocean.png, night_lights_modified.png: see README)"""

import os
import sys

import cv2
import numpy as np

os.environ['OPENCV_IO_MAX_IMAGE_PIXELS'] = str(2**40)
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SRC, OUT = sys.argv[1], os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'photo', 'earth')
os.makedirs(OUT, exist_ok=True)


def put(a, name, q):
    Image.fromarray(a).save(f'{OUT}/{name}.webp', quality=q, method=6)
    print(name, a.shape, os.path.getsize(f'{OUT}/{name}.webp') // 1024, 'KB', flush=True)


R = lambda a, w: cv2.resize(a, (w, w // 2), interpolation=cv2.INTER_AREA)
day = np.asarray(Image.open(f'{SRC}/Albedo.jpg').convert('RGB'))
put(R(day, 8192) if day.shape[1] != 8192 else day, 'day_8k', 76)
put(R(day, 4096), 'day_4k', 76)
n = np.asarray(Image.open(f'{SRC}/night_lights_modified.png').convert('L'))
put(R(n, 4096), 'night_4k', 72)
put(R(n, 2048), 'night_2k', 74)
c = np.asarray(Image.open(f'{SRC}/Clouds.png').convert('L'))
put(R(c, 4096), 'clouds_4k', 70)
put(R(c, 2048), 'clouds_2k', 72)
b = cv2.GaussianBlur(np.asarray(Image.open(f'{SRC}/Bump.jpg').convert('L')).astype(np.float32), (0, 0), 1.0)
oc = Image.open(f'{SRC}/Ocean.png').convert('RGBA')
oa = np.asarray(oc)
print('ocean channel means', oa.reshape(-1, 4).mean(0))
sea = oa[..., 0] if oa[..., 3].min() > 250 else oa[..., 3]
if sea[1024, 0] < 128:
    sea = 255 - sea  # mid-Pacific must be sea
for w, tag in ((4096, '4k'), (2048, '2k')):
    h = cv2.resize(b, (w, w // 2), interpolation=cv2.INTER_AREA)
    gx = cv2.Sobel(h, cv2.CV_32F, 1, 0, scale=1 / 8, borderType=cv2.BORDER_REPLICATE)
    gy = cv2.Sobel(h, cv2.CV_32F, 0, 1, scale=1 / 8, borderType=cv2.BORDER_REPLICATE)
    k = 0.055 * w / 4096
    nx, ny = np.tanh(-gx * k * 1.6), np.tanh(gy * k * 1.6)
    put(
        np.dstack(
            [
                (nx * 0.5 + 0.5) * 255,
                (ny * 0.5 + 0.5) * 255,
                cv2.resize(sea, (w, w // 2), interpolation=cv2.INTER_AREA),
            ]
        )
        .clip(0, 255)
        .astype(np.uint8),
        f'relief_{tag}',
        80,
    )
