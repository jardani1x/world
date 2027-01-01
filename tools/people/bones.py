"""The skeleton of the people on the street: life.py hangs their skin on it, retarget.py moves it.

Frame: x forward, y up, z right, metres, standing upright with the arms down. L is the left side (z < 0).
Each bone: name, parent, where it turns, the next joint along it, and which bone of the sampled movements leads it."""

HIP, KNEE, ANKLE, BALL = (
    (0.0, 0.930, 0.090),
    (0.010, 0.510, 0.092),
    (-0.022, 0.085, 0.094),
    (0.085, 0.022, 0.098),
)
SHOULDER, ELBOW, WRIST = (-0.005, 1.405, 0.182), (-0.012, 1.135, 0.215), (0.022, 0.885, 0.228)


def sides(joint):
    return {'L': (joint[0], joint[1], -joint[2]), 'R': joint}


BONES = [
    ('pelvis', None, (0.0, 0.955, 0.0), (0.0, 1.10, 0.0), 'DEF-hips'),
    ('chest', 'pelvis', (-0.005, 1.10, 0.0), (0.0, 1.46, 0.0), 'DEF-spine.003'),
    ('head', 'chest', (0.0, 1.475, 0.0), (0.005, 1.56, 0.0), 'DEF-head'),
]
for name, parent, at, to, lead in (
    ('arm', 'chest', SHOULDER, ELBOW, 'DEF-upper_arm'),
    ('forearm', 'arm', ELBOW, WRIST, 'DEF-forearm'),
    ('thigh', 'pelvis', HIP, KNEE, 'DEF-thigh'),
    ('shin', 'thigh', KNEE, ANKLE, 'DEF-shin'),
    ('foot', 'shin', ANKLE, BALL, 'DEF-foot'),
    ('toe', 'foot', BALL, (0.16, 0.022, 0.10), 'DEF-toe'),
):
    for s in 'LR':
        BONES.append(
            (
                f'{name}.{s}',
                parent if parent in ('chest', 'pelvis') else f'{parent}.{s}',
                sides(at)[s],
                sides(to)[s],
                f'{lead}.{s}',
            )
        )
INDEX = {b[0]: i for i, b in enumerate(BONES)}
