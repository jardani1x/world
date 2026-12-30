#!/usr/bin/env python3
"""Every sound of the driving mode, synthesised from nothing: no recordings, so nothing to license.
  pip install numpy pedalboard soundfile
  python3 tools/sound/make_sounds.py            writes assets/drive/sound/*.wav and sounds.json
numpy makes the raw signal, pedalboard (Spotify's Python audio library) shapes it, soundfile writes it.
Loops are built as whole numbers of cycles and filtered round the loop (in the frequency domain, or with run-in and run-out
thrown away), so they repeat without a click. The browser cross-fades the engine loops by speed and load (src/drive/sound.js)."""

import json, os
import numpy as np, soundfile as sf
from pedalboard import (
    Pedalboard,
    Compressor,
    Distortion,
    HighShelfFilter,
    HighpassFilter,
    LowShelfFilter,
    LowpassFilter,
    PeakFilter,
    Reverb,
)

SR = 24000
OUT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'assets', 'drive', 'sound'
)
os.makedirs(OUT, exist_ok=True)
INFO = {}
rng = np.random.default_rng(23)


def ring(x, fn):  # filter a loop as if it had been playing for ever
    n = len(x)
    f = np.fft.rfftfreq(n, 1 / SR)
    return np.fft.irfft(np.fft.rfft(x) * fn(f), n)


def band(lo, hi, s=2):
    return lambda f: 1 / np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** (2 * s)) / np.sqrt(1 + (f / hi) ** (2 * s))


def peaks(*ps):
    return lambda f: 1 + sum(g / np.sqrt(1 + ((f - c) / (c / q)) ** 2) for c, q, g in ps)


def board(x, *fx, loop=True):  # pedalboard, with run-in and run-out for loops
    y = np.tile(x, 5) if loop else x
    o = Pedalboard(list(fx))(y.astype(np.float32), SR)
    return o[2 * len(x) : 3 * len(x)] if loop else o


def save(name, x, level=-16.0, loop=True, **info):
    x = x - x.mean()
    rms = np.sqrt((x[np.abs(x) > 0.02 * np.abs(x).max()] ** 2).mean())
    x = x / rms * 10 ** (level / 20)
    pk = np.abs(x).max()
    if pk > 0.97:
        x = np.tanh(x / pk * 1.35) / np.tanh(1.35) * 0.97
    sf.write(os.path.join(OUT, f'{name}.wav'), x.astype(np.float32), SR, subtype='PCM_16')
    INFO[name] = {'loop': loop, **info}
    print(
        f'[sound] {name:14s} {len(x) / SR:5.2f} s  peak {np.abs(x).max():.2f}  rms {20 * np.log10(np.sqrt((x**2).mean())):.1f} dB'
    )


def engine(rpm, load):
    """a four-cylinder engine: each firing sends a pressure pulse down the exhaust; the pipes ring, the intake breathes, the valves tick"""
    cyc = 120 / rpm
    n_c = max(4, round(1.25 / cyc))
    n = round(n_c * cyc * SR)
    t = np.arange(n) / SR
    T = n / SR
    x = np.zeros(n)
    noise = rng.standard_normal(n)
    breath = np.zeros(n)
    even = np.array([1.0, 0.90, 1.05, 0.94])
    late = np.array(
        [0, 0.011, -0.007, 0.005]
    )  # no two cylinders are quite alike: this is what makes it growl
    for c in range(n_c):
        for k in range(4):
            t0 = (c + (k + late[k]) / 4) * cyc + rng.normal(0, 0.004) * cyc
            a = even[k] * (1 + rng.normal(0, 0.05))
            d = (t - t0) % T
            w = 0.0011 + 0.0016 * (1000 / rpm) ** 0.6
            x += a * (d / w) * np.exp(1 - d / w) * (d < 0.05)
            breath += a * np.exp(-d / (0.10 * cyc)) * (d < cyc / 3)
    deep = ring(x, peaks((92, 2.2, 1.4), (185, 3, 1.0), (410, 4, 0.55), (760, 5, 0.35), (1350, 5, 0.22)))
    hiss = ring(noise * breath, band(250, 3200, 1)) * (0.10 + 0.34 * load)
    tick = ring(
        noise * (np.sin(2 * np.pi * np.round(T * rpm / 60 * 4) / T * t) > 0.93), band(2600, 7000, 1)
    ) * (0.05 + 0.03 * rpm / 6000)
    whine = 0.035 * (rpm / 6000) * np.sin(2 * np.pi * np.round(T * rpm / 60 * 21) / T * t) + 0.02 * np.sin(
        2 * np.pi * np.round(T * rpm / 60 * 33) / T * t
    )
    y = deep / np.abs(deep).max() + hiss + tick + whine
    y = np.tanh(y * (0.7 + 0.6 * load))
    y = ring(y, band(38, (900 + rpm * 0.62) * (0.55 + 0.75 * load), 1))
    return board(
        y,
        Distortion(drive_db=1 + 2.5 * load),
        LowShelfFilter(140, 4.0),
        PeakFilter(480, 2.5 * load, 0.8),
        HighShelfFilter(3500, -5 + 4 * load),
        Compressor(-14, 1.6, 8, 90),
    )


for rpm in (900, 1800, 3000, 4500, 6300):
    save(f'engine_{rpm}', engine(rpm, 1.0 if rpm > 900 else 0.25), -15, rpm=rpm, load=1)
for rpm in (1600, 4000):
    save(f'coast_{rpm}', engine(rpm, 0.12), -19, rpm=rpm, load=0)

N = int(1.6 * SR)
T = N / SR
t = np.arange(N) / SR
whole = lambda f: round(f * T) / T  # frequencies that fit the loop
wander = ring(rng.standard_normal(N), band(0.5, 9, 2))
wander /= np.abs(wander).max()


def squeal(f0):
    ph = 2 * np.pi * (whole(f0) * t + np.cumsum(wander - wander.mean()) / SR * f0 * 0.05)
    return sum(np.sin(k * ph + k) / k**1.1 for k in range(1, 7))


grit = ring(rng.standard_normal(N), band(700, 3600, 1))
skid = squeal(610) * (0.75 + 0.25 * wander) + 0.75 * squeal(845) * (0.7 - 0.3 * wander) + 1.5 * grit
save(
    'skid',
    board(
        ring(skid, band(380, 4200, 1)),
        Distortion(drive_db=3),
        PeakFilter(1250, 5, 1.2),
        Compressor(-18, 3, 2, 50),
    ),
    -17,
)
save(
    'road',
    board(
        ring(rng.standard_normal(N), lambda f: band(35, 420, 1)(f) * peaks((95, 2, 2.2), (240, 3, 0.8))(f)),
        LowShelfFilter(120, 5),
    ),
    -18,
)
g = np.zeros(N)
for _ in range(2100):
    i = rng.integers(N)
    L = rng.integers(20, 130)
    s = rng.standard_normal(L) * np.exp(-np.arange(L) / (L / 5)) * rng.exponential(0.5)
    np.add.at(g, (i + np.arange(L)) % N, s)
save(
    'gravel',
    board(
        ring(g, band(160, 5200, 1)) + 0.8 * ring(rng.standard_normal(N), band(40, 260, 1)),
        Compressor(-20, 3, 1, 40),
    ),
    -17,
)
gust = 1 + 0.28 * wander
save(
    'wind',
    ring(rng.standard_normal(N), lambda f: band(160, 1500, 1)(f) / np.sqrt(np.maximum(f, 40) / 400)) * gust,
    -19,
)
scrape = squeal(1730) * 0.30 + ring(
    rng.standard_normal(N),
    lambda f: band(500, 6500, 1)(f) * peaks((1900, 9, 3), (3100, 12, 3), (4700, 14, 2))(f),
) * (0.8 + 0.4 * wander)
save('scrape', board(scrape, Distortion(drive_db=3)), -18)
NH = int(0.8 * SR)
th = np.arange(NH) / SR
fit = lambda f: round(f * NH / SR) * SR / NH
horn = sum(
    np.tanh(2.2 * np.sin(2 * np.pi * fit(f) * th) + 0.7 * np.sin(4 * np.pi * fit(f) * th + 0.6))
    for f in (415, 523)
)
save(
    'horn',
    board(
        ring(horn, lambda f: band(260, 4200, 1)(f) * peaks((1250, 3, 1.6), (2500, 4, 1.2))(f)),
        Compressor(-16, 3, 2, 60),
    ),
    -14,
)


def shot(sec):
    n = int(sec * SR)
    return n, np.arange(n) / SR


def modes(t, fs, decay, seed):
    r = np.random.default_rng(seed)
    return sum(
        np.sin(2 * np.pi * f * (1 + r.normal(0, 0.01)) * t + r.uniform(0, 6))
        * np.exp(-t / (decay * r.uniform(0.5, 1.4) * (400 / f) ** 0.35))
        * r.uniform(0.4, 1)
        for f in fs
    )


def thud(t, f, d):
    return np.sin(2 * np.pi * (f * t + f * 0.02 * (1 - np.exp(-t / 0.02)))) * np.exp(-t / d)


n, tt = shot(0.7)
x = (
    1.5 * thud(tt, 68, 0.09)
    + 0.55 * modes(tt, (190, 310, 470, 690, 980, 1450), 0.09, 1)
    + rng.standard_normal(n) * np.exp(-tt / 0.025) * 0.7
)
save(
    'bump',
    board(x, LowpassFilter(3800), Reverb(room_size=0.12, wet_level=0.10, dry_level=0.95), loop=False),
    -13,
    False,
)
n, tt = shot(1.5)
glass = sum(
    np.where(tt > d, np.sin(2 * np.pi * f * (tt - d)) * np.exp(-np.maximum(tt - d, 0) / e), 0) * a
    for d, f, e, a in zip(
        rng.uniform(0.04, 0.55, 46),
        rng.uniform(2600, 7800, 46),
        rng.uniform(0.012, 0.06, 46),
        rng.uniform(0.04, 0.20, 46),
    )
)
x = (
    2.0 * thud(tt, 52, 0.16)
    + 0.9 * modes(tt, (120, 175, 260, 390, 540, 760, 1100, 1650, 2300), 0.16, 2)
    + rng.standard_normal(n) * (np.exp(-tt / 0.05) + 0.25 * np.exp(-tt / 0.28))
    + glass
)
save(
    'crash',
    board(
        x,
        Distortion(drive_db=8),
        LowShelfFilter(110, 4),
        Reverb(room_size=0.25, wet_level=0.16, dry_level=0.9),
        loop=False,
    ),
    -12,
    False,
)
n, tt = shot(0.16)
save(
    'shift',
    board(
        0.9 * thud(tt, 130, 0.022)
        + 0.35 * modes(tt, (620, 1150, 1900), 0.02, 3)
        + rng.standard_normal(n) * np.exp(-tt / 0.006) * 0.5,
        LowpassFilter(4200),
        loop=False,
    ),
    -20,
    False,
)
n, tt = shot(0.06)
save(
    'tick',
    modes(tt, (1900, 2900, 4300), 0.006, 4) + 0.4 * rng.standard_normal(n) * np.exp(-tt / 0.0015),
    -24,
    False,
)
n, tt = shot(1.7)
crank = np.clip(1 - np.maximum(tt - 0.62, 0) / 0.12, 0, 1)
beat = 0.55 + 0.45 * np.sin(2 * np.pi * 9.5 * tt) ** 2
starter = (
    (
        np.sign(np.sin(2 * np.pi * (172 * tt + 3 * np.sin(2 * np.pi * 9.5 * tt)))) * 0.25
        + np.sin(2 * np.pi * 860 * tt) * 0.12
        + rng.standard_normal(n) * 0.12
    )
    * beat
    * crank
)
rev = 900 + 1500 * np.exp(-np.maximum(tt - 0.95, 0) / 0.28) * (tt > 0.62) * np.clip((tt - 0.62) / 0.33, 0, 1)
ph = np.cumsum(rev / 30 / SR)
fire = (
    (np.maximum(0, np.cos(2 * np.pi * ph)) ** 5 - 0.25)
    * np.clip((tt - 0.6) / 0.15, 0, 1)
    * np.clip((1.7 - tt) / 0.5, 0, 1)
)
save(
    'start',
    board(
        starter * 0.8 + fire * 2.0 + rng.standard_normal(n) * np.maximum(0, fire) * 0.5,
        Distortion(drive_db=6),
        LowpassFilter(3600),
        LowShelfFilter(130, 5),
        loop=False,
    ),
    -16,
    False,
)
json.dump(INFO, open(os.path.join(OUT, 'sounds.json'), 'w'), indent=1)
print('[sound] total', sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB')
