"""Everything the site needs to build the railway: python3 pack.py seg.parquet tracks.pkl OUTDIR → singapore.json and singapore.bin

For every sample of track (ten metres apart): where it is, how high, whether it runs on a viaduct, on the ground or in a tunnel, and how
far its half of the deck reaches to either side: to the middle between two tracks that share a deck, or to the parapet. Then the piers,
which keep off the roads as real ones do, and the platforms, which lie where the tracks leave room for them."""

import json
import pickle
import sys

import numpy as np
import pyarrow.parquet as pq
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
from tracks import LAT0, LON0, STEP, along, wkb

EDGE, JOIN = 2.6, 6.4  # from the middle of a track to the parapet; two tracks closer than JOIN share one deck
BAY = 11.4  # one bay of a station: two doors of a train
SPAN, LEN = 30.0, 142.0  # from pier to pier; a platform for six cars of 23 m
HALF = {
    'motorway': 7.5,
    'trunk': 7.0,
    'primary': 6.0,
    'secondary': 5.5,
    'tertiary': 4.5,
    'unclassified': 3.5,
    'residential': 3.5,
    'living_street': 3.0,
    'service': 2.3,
}
LINES = {
    'NS': {'name': 'North South Line', 'colour': '#d42e12'},
    'EW': {'name': 'East West Line', 'colour': '#009645'},
    'CG': {'name': 'East West Line, airport branch', 'colour': '#009645'},
}


def roads(seg, near):
    P, W = [], []
    f = [('subtype', '=', 'road'), ('class', 'in', list(HALF))]
    for r in pq.read_table(seg, columns=['geometry', 'class', 'level_rules', 'bbox'], filters=f).to_pylist():
        if any(q['value'] for q in r['level_rules'] or []):
            continue
        p = wkb(r['geometry'])
        if near.query(p[len(p) // 2])[0] > 700:
            continue
        d = along(p)
        s = np.arange(0, d[-1], 2.5)
        P.append(np.stack([np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1])], 1))
        W += [HALF[r['class']]] * len(s)
    return np.concatenate(P), np.array(W)


def main(seg, src, out):
    D = pickle.load(open(src, 'rb'))
    C = D['chains']
    X = np.concatenate([c['pts'] for c in C])
    H = np.concatenate([c['h'] for c in C])
    K = np.concatenate([c['kind'] for c in C])
    own = np.concatenate([c['own'] for c in C])
    who = np.concatenate([[i] * c['m'] for i, c in enumerate(C)])
    way = np.concatenate([np.gradient(c['pts'], axis=0) for c in C])
    way /= np.maximum(1e-9, np.hypot(*way.T))[:, None]
    side = np.stack([-way[:, 1], way[:, 0]], 1)  # to the right of the way the samples go (x east, z south)
    drawn = own & (K != 'T')
    idx = np.where(drawn)[0]
    tree = cKDTree(X[idx])
    reach = np.full((len(X), 2), EDGE)
    joint = np.zeros((len(X), 2), bool)
    for i in idx:
        for j in idx[tree.query_ball_point(X[i], 9)]:
            if who[j] == who[i] or abs(way[i] @ way[j]) < 0.96 or abs(H[i] - H[j]) > 1.2:
                continue
            v = X[j] - X[i]
            o, a = v @ side[i], v @ way[i]
            if abs(a) > STEP * 0.6 or not 0.5 < abs(o) < JOIN:
                continue
            k = int(o > 0)
            if not joint[i, k] or abs(o) / 2 < reach[i, k]:
                reach[i, k], joint[i, k] = abs(o) / 2, True
    for i, c in enumerate(C):
        m = who == i
        if c['m'] > 5:
            reach[m] = gaussian_filter1d(reach[m], 1.0, axis=0, mode='nearest')
    stations = halls(C, D['stations'])
    piers = stand(seg, C, X, H, K, idx, way, side, reach, joint, who, stations)
    save(out, C, X, H, K, own, reach, joint, piers, stations)


def halls(C, names):
    """stations above ground: platforms between tracks that stand far enough apart, or else outside them"""
    out, seen = [], {}
    for ci, c in enumerate(C):
        for code, s in zip(c['codes'], c['halts']):
            i = min(c['m'] - 1, round(s * c['ratio'] / STEP))
            if c['kind'][i] != 'T':
                seen.setdefault(names[code]['name'], []).append((code, ci, i, s * c['ratio']))
    for name, hs in seen.items():
        code, ci, i, s0 = hs[0]
        c = C[ci]
        p = np.array([np.interp(s0, c['s'], c['pts'][:, k]) for k in (0, 1)])
        d = c['pts'][min(c['m'] - 1, i + 3)] - c['pts'][max(0, i - 3)]
        d /= np.hypot(*d)
        r = np.array([-d[1], d[0]])
        rows = []
        for k, o in enumerate(C):
            q = o['pts'] - p
            along_, off = q @ d, q @ r
            ok = (abs(along_) < 62) & (abs(off) < 60) & (o['kind'] != 'T')
            if ok.sum() < 8 or not (along_[ok].min() < -40 and along_[ok].max() > 40):
                continue
            j = np.where(ok)[0][np.abs(along_[ok]).argmin()]
            if all(abs(off[j] - x['off']) > 1 for x in rows):
                rows.append({'off': float(off[j]), 'chain': k, 'h': float(o['h'][j])})
        rows.sort(key=lambda x: x['off'])
        for x in rows:  # the map gives a stop on each track; trains halt where the platform is
            o = C[x['chain']]
            if not len(o['halts']):
                continue
            t = p + r * x['off']
            j = min(o['m'] - 2, np.hypot(*(o['pts'] - t).T).argmin())
            w = (o['pts'][j + 1] - o['pts'][j]) / np.hypot(*(o['pts'][j + 1] - o['pts'][j]))
            s1 = (o['s'][j] + (t - o['pts'][j]) @ w) / o['ratio']
            n = np.abs(np.array(o['halts']) - s1).argmin()
            if abs(o['halts'][n] - s1) < 200:
                o['halts'][n] = s1
        levels = sorted({round(x['h'] / 2) for x in rows})
        plats = []
        for lv in levels:
            row = [x for x in rows if round(x['h'] / 2) == lv]
            beside = set()
            for a, b in zip(row, row[1:]):
                if b['off'] - a['off'] > 8.5:
                    plats.append([a['chain'], 1, b['chain']])
                    beside |= {a['chain'], b['chain']}
            outer = ((row[0], -1), (row[-1], 1))
            for x, k in outer if len(row) > 1 else outer[1:]:
                if x['chain'] not in beside:
                    plats.append([x['chain'], k, -1])
        refs = sorted({h[0] for h in hs}, key=lambda q: (q[:2] != code[:2], q))
        out.append(
            {
                'name': name,
                'codes': refs,
                'at': [round(float(v), 2) for v in p],
                'dir': [round(float(v), 5) for v in d],
                'h': round(float(c['h'][i]), 2),
                'len': LEN,
                'tracks': [[x['chain'], round(x['off'], 2)] for x in rows],
                'platforms': plats,
            }
        )
    return out


def stand(seg, C, X, H, K, idx, way, side, reach, joint, who, stations):
    """one pier every thirty metres or so, moved up to half as far again along the track where a road is in the way"""
    R, W = roads(seg, cKDTree(X[idx]))
    road, tracks = cKDTree(R), cKDTree(X[idx])
    taken, out, bad = [], [], 0

    def free(p, half):
        js = road.query_ball_point(p, 9.5 + half)
        return min([np.hypot(*(R[j] - p)) - W[j] - half for j in js] or [9.0])

    at = np.array([s['at'] for s in stations])
    for c_i, c in enumerate(C):
        first = np.where(who == c_i)[0][0]
        last = -1e9
        s = c['s']
        q = 0.0
        while q < s[-1]:
            i = first + min(c['m'] - 1, round(q / STEP))
            if not (K[i] == 'B' and c['own'][i - first]) or q - last < SPAN * 0.7:
                q += STEP / 2
                continue
            best = None
            for o in (0, 2, -2, 4, -4, 6, -6, 8, -8, 10, -10, 12, -12):
                t = np.clip(q + o, 0, s[-1])
                i = first + min(c['m'] - 1, int(t // STEP))
                j = min(i + 1, first + c['m'] - 1)
                f = (t - s[i - first]) / STEP
                p = X[i] * (1 - f) + X[j] * f
                n = i if f < 0.5 else j
                two = joint[n].any()
                k = int(joint[n, 1])
                mid = p + side[n] * (reach[n, k] * (1 if k else -1) if two and not joint[n].all() else 0)
                below = [j for j in tracks.query_ball_point(mid, 3.2) if H[idx[j]] < H[n] - 3]
                room = free(mid, 0.9) - (20 if below else 0)
                if best is None or room > best[0] + 0.3:
                    best = (room, mid, n, two, t)
                if room > 0.6:
                    break
            room, mid, n, two, t = best
            if all(np.hypot(mid[0] - a[0], mid[1] - a[1]) > SPAN * 0.45 for a in taken[-400:]):
                taken.append(mid)
                twin = reach[n].sum() if two else 0
                gate = room < -10  # a track runs underneath: two legs, one on either side of it
                bad += room < 0 and not gate
                hall = bool(len(at) and np.hypot(*(at - mid).T).min() < LEN / 2)
                out.append((mid[0], mid[1], way[n], H[n], 2 if gate else int(two), twin, hall))
            last = t
            q = max(q, t) + SPAN
    for st in stations:  # the hall under the tracks: the longest run of bays where no road passes
        d, r = np.array(st['dir']), np.array([-st['dir'][1], st['dir'][0]])
        a, b = st['tracks'][0][1] - EDGE, st['tracks'][-1][1] + EDGE
        js = road.query_ball_point(st['at'], LEN)
        v = (R[js] - st['at']) if js else np.zeros((0, 2))
        u, o, w = v @ d, v @ r, W[js]
        beside = (o > a - w) & (o < b + w)
        free_ = [
            not (beside & (u > k * BAY - w - 1) & (u < (k + 1) * BAY + w + 1)).any() for k in range(-6, 6)
        ]
        best = (0, 0)
        for k in range(12):
            n = next((m for m in range(k, 12) if not free_[m]), 12) - k
            best = max(best, (min(n, 6), k - 6))
        st['hall'] = [best[1], best[0]] if best[0] > 1 and st['h'] > 5 else None
    print(
        sum(s['hall'] is not None for s in stations), 'halls', [s['name'] for s in stations if not s['hall']]
    )
    print(len(out), 'piers,', bad, 'of them still on a road,', sum(p[4] == 2 for p in out), 'gates')
    return out


def save(out, C, X, H, K, own, reach, joint, piers, stations):
    """singapore.bin, little-endian, one array after the other: x, z (Int16, cm: the change of the change from sample to sample, afresh
    for every chain, whose first point and first step are in the JSON), h (Uint16, cm), left and right (Uint8, 4 cm),
    kind (Uint8: 1 on the ground, 2 viaduct, 0 tunnel; +4 drawn, +8 left joined, +16 right joined); then the piers: x, z (Int32, cm),
    h (Uint16, cm), heading (Int16, 1/10000 rad), sort (Uint8: 0 one track, 1 two, 2 a gate; +4 in a station)"""
    n = len(X)
    drawn = own & (K != 'T')  # a tunnel shows nothing at street level
    kind = np.select([K == 'S', K == 'B'], [1, 2], 0) + 4 * drawn + 8 * joint[:, 0] + 16 * joint[:, 1]
    P = piers
    bend, starts = np.zeros((2, n), '<i2'), []
    first = 0
    for c in C:
        q = np.round(c['pts'] * 100).astype(int)
        step = np.diff(q, axis=0)
        bend[:, first + 2 : first + c['m']] = np.diff(step, axis=0).T
        starts.append([int(v) for v in (*q[0], *step[0])])
        first += c['m']
    turn = [np.arctan2(p[2][1], p[2][0]) for p in P]
    parts = [
        np.array([p[0] * 100 for p in P]).round().astype('<i4'),
        np.array([p[1] * 100 for p in P]).round().astype('<i4'),
        *bend,
        np.round(H * 100).astype('<u2'),
        np.array([p[3] * 100 for p in P]).round().astype('<u2'),
        (np.array(turn) * 1e4).round().astype('<i2'),
        np.clip(np.round(reach[:, 0] * 25), 0, 255).astype('u1'),
        np.clip(np.round(reach[:, 1] * 25), 0, 255).astype('u1'),
        kind.astype('u1'),
        np.array([p[4] + 4 * p[6] for p in P]).astype('u1'),
    ]
    with open(f'{out}/singapore.bin', 'wb') as f:
        for a in parts:
            f.write(a.tobytes())
    chains = []
    first = 0
    for c in C:
        o = {
            'name': c['name'],
            'first': first,
            'n': c['m'],
            'step': round(float(c['s'][-1] / (c['m'] - 1)), 5),
            'at': starts[len(chains)],
        }
        if c['codes']:
            o.update(
                line=c['name'][:2],
                codes=c['codes'],
                halts=[round(float(h * c['ratio']), 1) for h in c['halts']],
            )
        chains.append(o)
        first += c['m']
    head = {
        'v': 1,
        'place': 'Singapore',
        'about': 'North South and East West lines. Positions © OpenStreetMap contributors (ODbL), by way of Overture Maps; heights, piers and platforms worked out by tools/rail',
        'lon0': LON0,
        'lat0': LAT0,
        'samples': n,
        'piers': len(P),
        'lines': LINES,
        'chains': chains,
        'stations': stations,
    }
    with open(f'{out}/singapore.json', 'w') as f:
        json.dump(head, f, ensure_ascii=False, separators=(',', ':'))
    print(n, 'samples;', len(stations), 'stations above ground:', ', '.join(s['name'] for s in stations))


if __name__ == '__main__':
    main(*sys.argv[1:4])
