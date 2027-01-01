"""Puts the movements that `sample` wrote (ozz-animation) onto our own people and packs them for the graphics card.

    python3 tools/people/retarget.py MOVES.json [--report]   → assets/photo/life/moves.bin

The library's figure stands like a T and is built a little differently. Each of our bones takes over how its counterpart has
turned since that T; the joints follow from our own lengths, and the height of the hips from the foot that is on the ground.
Sample 128 moments of each clip: the jog is slowed down in places.

File: "MOVE", length of a JSON head, the head, then half floats: a picture of 2 × bones by clips × (frames + 1) points. Two points
a bone: its turn (quaternion x y z w) and where it puts the middle of the world. The last row of a clip is its first again, so the
card can blend between rows all the way round."""

import json
import pathlib
import struct
import sys

import numpy as np
from bones import ANKLE, BALL, BONES, INDEX

CLIPS = ['idle', 'talk', 'walk', 'jog']  # in this order in the file: the shader counts on it
FRAMES = 32  # of a clip in the file; the samples may be finer
JOG_LATER = (
    7  # frames: then his left foot comes down when it does in the walk, so that one can turn into the other
)
STEP, SLOWER, STANCE = (
    0.60,
    0.38,
    3.4 / 32,
)  # of the jog: length of its steps, how much longer a foot stays down, and when that is
TO_OURS = np.array([[0, 0, -1], [0, 1, 0], [1, 0, 0]], float)  # theirs: x right, y up, z backward
OUT = pathlib.Path(__file__).resolve().parents[2] / 'assets/photo/life/moves.bin'


# ---------------------------------------------------------------- turns
def about(axis, angle):
    a = np.asarray(axis, float) / np.linalg.norm(axis)
    k = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * k @ k


def between(a, b):
    """the shortest turn from direction a to direction b"""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    axis, c = np.cross(a, b), np.clip(a @ b, -1, 1)
    return np.eye(3) if np.linalg.norm(axis) < 1e-9 else about(axis, np.arccos(c))


def quaternion(m):
    w, v = np.linalg.eigh(
        np.array(
            [
                [m[0, 0] - m[1, 1] - m[2, 2], 0, 0, 0],
                [m[0, 1] + m[1, 0], m[1, 1] - m[0, 0] - m[2, 2], 0, 0],
                [m[0, 2] + m[2, 0], m[1, 2] + m[2, 1], m[2, 2] - m[0, 0] - m[1, 1], 0],
                [m[2, 1] - m[1, 2], m[0, 2] - m[2, 0], m[1, 0] - m[0, 1], np.trace(m)],
            ]
        )
        / 3
    )
    return v[:, np.argmax(w)]


def part_of(m, k):
    """the same turn, but only k of it"""
    q = quaternion(m)
    if q[3] < 0:
        q = -q
    half = np.arccos(np.clip(q[3], -1, 1))
    return m if half < 1e-6 else about(q[:3], 2 * half * k)


# ---------------------------------------------------------------- one clip
class Figure:
    def __init__(self, src):
        self.ix = {b: i for i, b in enumerate(src['bones'])}
        rest = np.array(src['rest']).reshape(-1, 4, 3)
        self.rest = [TO_OURS @ m[:3].T @ TO_OURS.T for m in rest]
        self.place = rest[:, 3] @ TO_OURS.T
        ends = {
            'DEF-upper_arm': 'DEF-forearm',
            'DEF-forearm': 'DEF-hand',
            'DEF-thigh': 'DEF-shin',
            'DEF-shin': 'DEF-foot',
            'DEF-foot': 'DEF-toe',
        }
        self.fit = []
        for name, _, at, to, lead in BONES:
            stem = lead[:-2] if lead[-2:] in ('.L', '.R') else lead
            if stem not in ends:
                self.fit.append(np.eye(3))
                continue
            theirs = self.place[self.ix[ends[stem] + lead[-2:]]] - self.place[self.ix[lead]]
            self.fit.append(between(np.subtract(to, at), theirs))

    def turns(self, frame):
        m = np.array(frame).reshape(-1, 4, 3)
        return [
            TO_OURS @ m[self.ix[lead]][:3].T @ TO_OURS.T @ self.rest[self.ix[lead]].T @ self.fit[k]
            for k, (*_, lead) in enumerate(BONES)
        ], m[self.ix['DEF-hips'], 3] @ TO_OURS.T - self.place[self.ix['DEF-hips']]


def joints(turn, hips):
    at = [None] * len(BONES)
    for k, (_, parent, here, *_) in enumerate(BONES):
        if parent is None:
            at[k] = np.array(here) + hips
        else:
            p = INDEX[parent]
            at[k] = at[p] + turn[p] @ np.subtract(here, BONES[p][2])
    return np.array(at)


SOLE = {'foot': [(-0.085, 0.0, 0.0), (0.085, 0.0, 0.0)], 'toe': [(0.085, 0.0, 0.0), (0.165, 0.004, 0.0)]}


def soles(turn, at):
    """heel, ball and tip of the left and the right shoe"""
    out = []
    for s, z in (('L', -0.096), ('R', 0.096)):
        out.append(
            [
                turn[k] @ np.subtract((x, y, z), BONES[k][2]) + at[k]
                for part in SOLE
                for k in [INDEX[f'{part}.{s}']]
                for x, y, _ in SOLE[part]
            ]
        )
    return np.array(out)


def relax_arms(turn, inward):
    """his arms stand off a broad chest; ours may hang"""
    for s, sign in (('L', -1), ('R', 1)):
        fix = about((1, 0, 0), sign * np.radians(inward))
        for b in ('arm', 'forearm'):
            turn[INDEX[f'{b}.{s}']] = fix @ turn[INDEX[f'{b}.{s}']]


def bend(turn, at, leg, ankle):
    """turns thigh and shin so that the ankle comes to lie at a place: the knee goes forward, as knees do"""
    T, S = INDEX[f'thigh.{leg}'], INDEX[f'shin.{leg}']
    thigh, shin = (np.subtract(BONES[k][3], BONES[k][2]) for k in (T, S))
    a, b, way = np.linalg.norm(thigh), np.linalg.norm(shin), ankle - at[T]
    far = min(np.linalg.norm(way), (a + b) * 0.999)
    way = way / np.linalg.norm(way)
    c = (a * a + far * far - b * b) / (2 * a * far)
    ahead = np.array([1.0, 0, 0]) - way[0] * way
    knee = at[T] + a * (c * way + np.sqrt(1 - c * c) * ahead / np.linalg.norm(ahead))
    end = at[T] + far * way
    turn[T] = between(turn[T] @ thigh, knee - at[T]) @ turn[T]
    turn[S] = between(turn[S] @ shin, end - knee) @ turn[S]


def jogging(fig, frames):
    """The library's jog is close to a sprint (5.9 m/s). Ours: shorter steps, longer on the ground, less up and down. The balls of
    the feet follow the library's path, drawn closer together, and the legs follow the feet."""
    n, out = len(frames), ([], [], [])
    src = [fig.turns(f) for f in frames]
    lean_less([t for t, _ in src], 5, 11, 4)
    path = np.array([np.array(f).reshape(-1, 4, 3)[:, 3] @ TO_OURS.T for f in frames])
    hips = path[:, fig.ix['DEF-hips']]
    ball = {s: path[:, fig.ix[f'DEF-toe.{s}']] for s in 'LR'}
    ground = min(b[:, 1].min() for b in ball.values())
    for f in range(FRAMES):
        u = f / FRAMES
        u -= (
            SLOWER / (4 * np.pi) * np.sin(4 * np.pi * (u - STANCE))
        )  # time runs slower while a foot is down, twice a round
        g = int(round(u * n)) % n
        turn = list(src[g][0])
        relax_arms(turn, 4)
        sway = np.array([0, -0.035 + 0.40 * (hips[g, 1] - hips[:, 1].mean()), 0.6 * hips[g, 2]])
        at = joints(turn, sway)
        for s in 'LR':
            F, O = INDEX[f'foot.{s}'], INDEX[f'toe.{s}']
            turn[F], turn[O] = part_of(turn[F], 0.8), part_of(turn[O], 0.8)
            want = np.array(
                [
                    0.03 + STEP * (ball[s][g, 0] - hips[g, 0]),
                    BALL[1] + 0.72 * max(0, ball[s][g, 1] - ground - 0.012),
                    0.75 * ball[s][g, 2],
                ]
            )
            for _ in range(2):  # no part of the shoe under the street
                ankle = want - turn[F] @ np.subtract(BONES[O][2], BONES[F][2])
                bend(turn, at, s, ankle)
                at = joints(turn, sway)
                want[1] -= min(0, soles(turn, at)['LR'.index(s), :, 1].min())
        out[0].append(turn)
        out[1].append(at)
        out[2].append(soles(turn, at))
    return out[0], np.array(out[1]), np.array(out[2])


def smooth_round(v):
    return (np.roll(v, 1) + 2 * v + np.roll(v, -1)) / 4


def lean_less(turns, pelvis, chest, head):
    """the library's figure bends forward like someone in a hurry: about the same movements, leaning these degrees on average"""
    for bones, want in (
        (('pelvis',), pelvis),
        (('chest', 'arm.L', 'arm.R', 'forearm.L', 'forearm.R'), chest),
        (('head',), head),
    ):
        x, y, _ = np.mean([t[INDEX[bones[0]]][:, 1] for t in turns], 0)
        fix = about((0, 0, 1), np.arctan2(x, y) - np.radians(want))
        for t in turns:
            for b in bones:
                t[INDEX[b]] = fix @ t[INDEX[b]]


def mean_turn(turns):
    u, _, v = np.linalg.svd(np.sum(turns, 0))
    return u @ np.diag([1, 1, np.linalg.det(u @ v)]) @ v


def standing(fig, frames, inward):
    """The library's figure waits like a boxer, legs apart and bent forward. Ours stands at ease: its small movements and gestures
    about an upright mean, both feet still on the ground under the hips."""
    every = [fig.turns(f) for f in frames]
    turns, hips = [list(t) for t, _ in every], np.array([h for _, h in every])
    hips -= hips.mean(0)
    ease = {b: about((0, 0, 1), np.radians(lean)) for b, lean in (('pelvis', 0), ('chest', -2), ('head', -4))}
    fix = {b: ease[b] @ mean_turn([t[INDEX[b]] for t in turns]).T for b in ease}
    out = []
    for t, h in zip(turns, hips):
        for k, (name, *_) in enumerate(BONES):
            t[k] = (fix['chest'] if 'arm' in name else fix.get(name, np.eye(3))) @ t[k]
        relax_arms(t, inward)
        sway = np.array([0.6 * h[0], -0.016 + min(0.006, h[1]), 0.8 * h[2] + 0.012])
        at = joints(t, sway)
        for s, sign in (('L', -1), ('R', 1)):
            out_toed = about((0, 1, 0), -sign * np.radians(9 if s == 'L' else 13))
            t[INDEX[f'foot.{s}']] = t[INDEX[f'toe.{s}']] = out_toed
            bend(
                t,
                at,
                s,
                np.array([ANKLE[0] + (0.035 if s == 'L' else -0.02), ANKLE[1], sign * (ANKLE[2] + 0.012)]),
            )
        out.append((t, joints(t, sway)))
    return [t for t, _ in out], np.array([a for _, a in out]), np.array([soles(t, a) for t, a in out])


def clip(fig, name, src):
    if name == 'jog':
        return jogging(fig, src['frames'])
    frames = src['frames'][:: len(src['frames']) // FRAMES]
    if name != 'walk':
        return standing(fig, frames, {'idle': 14, 'talk': 6}[name])
    frames = [fig.turns(f) for f in frames]
    turns, hips = [list(f[0]) for f in frames], np.array([f[1] for f in frames])
    hips[:, 0] = 0
    lean_less(turns, 1, 3, 2)
    for t in turns:
        relax_arms(t, 9)
    at = np.array([joints(t, h) for t, h in zip(turns, hips)])
    foot = np.array([soles(t, a) for t, a in zip(turns, at)])  # frame, side, point, xyz
    lift = smooth_round(-foot[..., 1].min((1, 2)))
    at[..., 1] += lift[:, None]
    foot[..., 1] += lift[:, None, None]
    return turns, at, foot


def stride(foot):
    """how far one round carries: what the ball of a foot runs backwards while it bears the weight"""
    n = len(foot)
    speed = []
    for s in (0, 1):
        x, y = foot[:, s, 1, 0], foot[:, s, 1, 1]
        back = np.roll(x, -1) - x
        on = (y < 0.012) & (np.roll(y, -1) < 0.012) & (back < 0)
        speed += list(-back[on])
    return float(np.median(speed) * n)


def main():
    src = json.loads(pathlib.Path(sys.argv[1]).read_text())
    fig, rows, head, ref = Figure(src), [], [], None
    for name in CLIPS:
        turns, at, foot = clip(fig, name, src['clips'][name])
        n = len(turns)
        if name == 'jog':
            turns = turns[-JOG_LATER:] + turns[:-JOG_LATER]
            at, foot = np.roll(at, JOG_LATER, 0), np.roll(foot, JOG_LATER, 0)
        pic = np.zeros((n + 1, len(BONES), 2, 4))
        for f in range(n):
            for k, b in enumerate(BONES):
                q = quaternion(turns[f][k])
                near = pic[f - 1, k, 0] if f else ref[k] if ref is not None else np.array([0, 0, 0, 1])
                pic[f, k, 0] = (
                    q if q @ near >= 0 else -q
                )  # the short way from row to row and from clip to clip
                pic[f, k, 1, :3] = at[f, k] - turns[f][k] @ np.array(b[2])
        pic[n] = pic[0]
        assert (np.einsum('fbc,fbc->fb', pic[1:, :, 0], pic[:-1, :, 0]) > 0.7).all(), f'{name}: a bone jumps'
        ref = pic[0, :, 0] if ref is None else ref
        rows.append(pic.reshape(n + 1, -1))
        head.append({'name': name, 'seconds': src['clips'][name]['seconds']})
        if name in ('walk', 'jog'):
            head[-1]['stride'] = round(stride(foot), 3)
        if '--report' in sys.argv:
            hand = [np.round(at[:, INDEX[f'forearm.{s}'], 2], 2) for s in 'LR']
            print(
                name,
                head[-1],
                'hips',
                at[:, 0, 1].min().round(3),
                at[:, 0, 1].max().round(3),
                'lowest',
                foot[..., 1].min().round(3),
                'elbows',
                hand[0].min(),
                hand[1].max(),
            )
            print('   left ball x', np.round(foot[:, 0, 1, 0], 2).tolist())
            print('   left sole y', np.round(foot[:, 0, :, 1].min(1), 3).tolist())
            print('   right sole y', np.round(foot[:, 1, :, 1].min(1), 3).tolist())
    data = np.concatenate(rows).astype('<f2')
    j = json.dumps(
        {'bones': len(BONES), 'frames': data.shape[0] // len(CLIPS) - 1, 'clips': head}, separators=(',', ':')
    ).encode()
    j += b' ' * (-len(j) % 4)
    OUT.write_bytes(b'MOVE' + struct.pack('<I', len(j)) + j + data.tobytes())
    print(f'{OUT.name}: {OUT.stat().st_size / 1024:.0f} KB, {data.shape}, {j.decode().strip()}')


if __name__ == '__main__':
    main()
