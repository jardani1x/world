"""clouds.raw (see clouds.c) → one grey picture for the site: seven planes under each other, first row = horizon.
python3 tools/sky/pack.py IN.raw WIDTH HEIGHT OUTDIR [shrink]"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

SKY, SUN = 0.8, 0.36  # what white stands for; src/photo/clouds.js knows these numbers
raw, w, h, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), Path(sys.argv[4])
k = int(sys.argv[5]) if len(sys.argv) > 5 else 1
a = np.fromfile(raw, '<f4').reshape(h // k, k, w // k, k, 7).mean((1, 3))
planes = [a[..., 0], np.sqrt(a[..., 1] / SKY)] + [np.sqrt(a[..., 2 + i] / SUN) for i in range(5)]
tall = np.concatenate([np.clip(p, 0, 1) for p in planes])
im = Image.fromarray((tall * 255 + 0.5).astype('u1'))
for name, size in (('clouds.webp', im.size), ('clouds_s.webp', (im.width // 2, im.height // 2))):
    im.resize(size, Image.LANCZOS).convert('RGB').save(out / name, quality=82, method=6)
    print(name, size, (out / name).stat().st_size // 1024, 'KB')
