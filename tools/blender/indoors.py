"""Light indoors, worked out beforehand: daylight through the windows of buses and trains, and the lamps in their ceilings."""

import math
import multiprocessing

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

JOB = {}  # for the other processes: copies of this one, so it is there for them too


def job(some):
    return JOB['look'](some)


def light(obs, rays=320, clear=None, part='body', name='inside', lamps=0.0, times=5):
    """works out the daylight that comes in through the windows, once, into the colours of everything indoors. By hand: Blender's own
    bake left whole walls black. From each corner, rays go out over the half sphere, each worth the same; where one leaves through a
    window it brings the sky, where it meets a seat or a wall it brings what that gives back (five times round). lamps: how brightly
    faces shine whose tone is above 1"""
    clear = clear or dict(
        glass=0.80, screen=0.92
    )  # a little clearer than they look, as an eye gets used to the dark
    spots, through, gives = [], [], []
    for key, o in obs.items():
        whose, mat = key.split('_')
        if whose != part:
            continue
        co = np.empty(len(o.data.vertices) * 3, np.float32)
        o.data.vertices.foreach_get('co', co)
        k = len(co) // 9
        through.append(np.full(k, clear.get(mat, 0.0)))
        if mat == name:
            own, start = o.data, sum(len(q) for q in spots) // 3
            tone = np.empty(k * 12, np.float32)
            own.color_attributes['tone'].data.foreach_get('color', tone)
            gives.append(tone.reshape(-1, 3, 4)[:, 0, :3])
        else:
            gives.append(np.full((k, 3), 0.05))
        spots.append(co.reshape(-1, 3))
    spots, through, gives = np.vstack(spots), np.hstack(through), np.vstack(gives)
    shine = np.where(gives > 1, gives * lamps, 0)
    gives = np.minimum(gives, 1)
    tree = BVHTree.FromPolygons(
        spots.tolist(), np.arange(len(spots)).reshape(-1, 3).tolist(), all_triangles=True
    )
    n = len(own.loops)
    co, no = spots[start * 3 : start * 3 + n].reshape(-1, 3, 3), np.empty(n * 3, np.float32)
    own.corner_normals.foreach_get('vector', no)
    no = no.reshape(-1, 3)
    # corners lie in other things: ask a little way in, just above the face
    mid = co.mean(1, keepdims=True)
    away = np.minimum(0.45, 0.10 / np.maximum(1e-6, np.linalg.norm(co - mid, axis=2, keepdims=True)))
    at = (co + (mid - co) * away).reshape(-1, 3) + no * 0.006
    key = np.hstack([np.round(at * 250), np.round(no * 8)]).astype(np.int32)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    i = np.arange(rays) + 0.5
    r, t = np.sqrt(i / rays), i * math.pi * (3 - math.sqrt(5))
    local = np.stack([r * np.cos(t), r * np.sin(t), np.sqrt(1 - i / rays)], 1)

    def look(some):
        """where the rays from these corners end: the face, or −1 for the sky, and how much the panes on the way let through"""
        ends, left = np.empty((len(some), rays), np.int32), np.ones((len(some), rays), np.float32)
        for a, c in enumerate(some):
            z = no[c] / np.linalg.norm(no[c])
            x = np.cross((0, 0, 1) if abs(z[2]) < 0.9 else (1, 0, 0), z)
            x /= np.linalg.norm(x)
            for b, d in enumerate((local @ np.array([x, np.cross(z, x), z])).tolist()):
                p, d = Vector(at[c]), Vector(d)
                while True:
                    hit, _, f, _ = tree.ray_cast(p, d)
                    if hit is None:
                        ends[a, b] = -1
                        break
                    if not through[f]:
                        ends[a, b] = f
                        break
                    left[a, b] *= through[f]
                    p = hit + d * 0.0005
        return ends, left

    JOB['look'] = look
    with multiprocessing.get_context('fork').Pool() as pool:
        got = pool.map(job, np.array_split(first, 64))
    ends, left = np.vstack([g[0] for g in got]), np.vstack([g[1] for g in got])[..., None]
    full = np.zeros((len(through), 3), np.float32)
    for _ in range(times):
        e = (np.where(ends[..., None] < 0, 1.0, (full * gives + shine)[ends]) * left).mean(1)
        full[start : start + n // 3] = e[back.reshape(-1)].reshape(-1, 3, 3).mean(1)
    own.color_attributes.new('light', 'FLOAT_COLOR', 'CORNER').data.foreach_set(
        'color', np.hstack([e[back.reshape(-1)], np.ones((n, 1))]).astype(np.float32).ravel()
    )
