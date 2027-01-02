"""The running tracks of Singapore's North South and East West lines, from OpenStreetMap by way of Overture Maps.

    python3 overture.py transportation/segment 103.60,1.20,104.05,1.48 seg.parquet
    python3 overture.py base/infrastructure 103.60,1.20,104.05,1.48 infra.parquet
    python3 tracks.py seg.parquet infra.parquet OUT.pkl

The map knows where each track lies, which pieces are bridges and tunnels, and where trains stop. It does not know heights. Those are
worked out here: a viaduct carries its rails 9.5 m above the street, a train climbs 2.8 m in 100 m at most, platforms are level, and where
one track crosses another there is room for a train between them. Everything is in metres: x east, z south of the middle of the map (LON0, LAT0),
y up, from the street to the top of the rails."""

import collections
import heapq
import math
import pickle
import re
import struct
import sys

import numpy as np
import pyarrow.parquet as pq
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree

LON0, LAT0 = 103.82, 1.35
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
STEP, GRADE, HIGH, LOW, ROOM = 10.0, 0.028, 9.5, 0.75, 7.4
OTHERS = re.compile(
    r'Cross Island|North East|Circle|Thomson|Downtown|Jurong Region|Johor|KTM|LRT|Sentosa|Legoland|CCL|Monorail',
    re.I,
)
NS = [f'NS{i}' for i in range(1, 29) if i != 6]  # NS6 is not built yet
EW = [f'EW{i}' for i in range(1, 34)]
ROUTES = {
    'NSd': (NS, 'North South'),
    'NSu': (NS[::-1], 'North South'),
    'EWd': (EW, 'East West'),
    'EWu': (EW[::-1], 'East West'),
    'CGd': (['EW4', 'CG1', 'CG2'], 'East West'),
    'CGu': (['CG2', 'CG1', 'EW4'], 'East West'),
}
# where more than two tracks stop and nothing in the map says which are the through ones
THROUGH = {('EWd', 'EW30'): 'B', ('EWu', 'EW30'): 'A', ('EWd', 'EW1'): 'B', ('EWu', 'EW33'): 'A'}
SHARED = {'NS25', 'NS26', 'EW13', 'EW14'}  # both lines stop side by side, and the map mixes up which is which


def flat(lon, lat):
    return (lon - LON0) * KX, -(lat - LAT0) * KY


def wkb(g):
    """a point or a line, as metres"""
    kind = struct.unpack('<I', g[1:5])[0]
    raw = g[5:21] if kind == 1 else g[9:] if kind == 2 else g[13:29]  # of an outline the first corner will do
    a = np.frombuffer(raw, '<f8').reshape(-1, 2)
    return np.stack(flat(a[:, 0], a[:, 1]), 1)


def along(p):
    return np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]


def cut(p, d, a, b):
    s = np.unique(np.r_[a, d[(d > a + 0.3) & (d < b - 0.3)], b])
    return np.stack([np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1])], 1)


def read(seg, infra):
    edges, stops, stations = [], [], {}
    for r in pq.read_table(seg, filters=[('subtype', '=', 'rail'), ('class', '=', 'subway')]).to_pylist():
        name = (r['names'] or {}).get('primary') or ''
        flags = {v for f in r['rail_flags'] or [] for v in f['values'] or []}
        if flags & {'is_under_construction', 'is_abandoned', 'is_disused'} or OTHERS.search(name):
            continue
        p = wkb(r['geometry'])
        d = along(p)
        n = d[-1]
        ends = sorted({c['connector_id']: c['at'] for c in r['connectors']}.items(), key=lambda c: c[1])

        def at(rules, t, key):
            return [
                q[key] for q in rules or [] if (q['between'] or [0, 1])[0] <= t <= (q['between'] or [0, 1])[1]
            ]

        for (a, ta), (b, tb) in zip(ends, ends[1:]):
            if tb <= ta:
                continue
            marks = {
                x for rs in (r['rail_flags'], r['level_rules']) for w in rs or [] for x in w['between'] or []
            }
            parts = [ta, *sorted(x for x in marks if ta < x < tb), tb]
            kinds = []
            for u, v in zip(parts, parts[1:]):
                f = {x for q in at(r['rail_flags'], (u + v) / 2, 'values') for x in q or []}
                lv = (at(r['level_rules'], (u + v) / 2, 'value') or [0])[-1]
                kinds.append(
                    (
                        (u - ta) * n,
                        (v - ta) * n,
                        'T' if 'is_tunnel' in f else 'B' if 'is_bridge' in f else 'S',
                        lv,
                    )
                )
            edges.append({'a': a, 'b': b, 'p': cut(p, d, ta * n, tb * n), 'n': (tb - ta) * n, 'kinds': kinds})
    for r in pq.read_table(infra).to_pylist():
        tags = dict(r['source_tags'] or [])
        if r['class'] == 'stop_position' and tags.get('subway') == 'yes':
            stops.append(
                {
                    'p': wkb(r['geometry'])[0],
                    'net': tags.get('network') or '',
                    'ref': tags.get('local_ref') or '?',
                }
            )
        elif r['class'] == 'subway_station':
            b = r['bbox']
            for c in (tags.get('ref') or '').split(';'):
                if re.fullmatch(r'(NS|EW|CG)\d+', c):
                    mid = flat((b['xmin'] + b['xmax']) / 2, (b['ymin'] + b['ymax']) / 2)
                    stations[c] = {
                        'name': r['names']['primary'],
                        'p': np.array(mid),
                        'refs': tags['ref'].split(';'),
                    }
    return edges, stops, stations


class Net:
    """tracks as a graph: a train goes on ahead, and never turns back"""

    def __init__(self, edges, stops, stations):
        self.e, self.stops, self.st = edges, stops, stations
        self.at = collections.defaultdict(list)
        for k, e in enumerate(edges):
            self.at[e['a']].append((k, 1))
            self.at[e['b']].append((k, -1))

    def head(self, k, d, end):
        p = self.e[k]['p'][::d]
        v = p[-1] - p[-2] if end else p[1] - p[0]
        return v / max(1e-9, np.hypot(*v))

    def heading(self, k, s, d):
        p = self.e[k]['p']
        i = int(np.clip(np.searchsorted(along(p), s) - 1, 0, len(p) - 2))
        v = (p[i + 1] - p[i]) * d
        return v / max(1e-9, np.hypot(*v))

    def where(self, q):
        best = (1e9,)
        for k, e in enumerate(self.e):
            a, v = e['p'][:-1], np.diff(e['p'], axis=0)
            t = np.clip(((q - a) * v).sum(1) / np.maximum((v * v).sum(1), 1e-9), 0, 1)
            r = np.hypot(*(a + v * t[:, None] - q).T)
            i = int(r.argmin())
            if r[i] < best[0]:
                best = (r[i], k, along(e['p'])[i] + t[i] * np.hypot(*v[i]))
        return best

    def halts(self, code, net):
        out = []
        for s in self.stops:
            if np.hypot(*(s['p'] - self.st[code]['p'])) < 330 and (
                net in s['net'] or (code in SHARED and re.search('North South|East West', s['net']))
            ):
                r, k, at = self.where(s['p'])
                if r < 3:
                    out.append({**s, 'k': k, 's': at})
        return out

    def search(self, src, goals, limit):
        k, s, d = src
        out, came, best, heap = {}, {(k, d): None}, {}, []
        aim = collections.defaultdict(list)
        for i, t in enumerate(goals):
            aim[t['k']].append((i, t['s']))
        for i, ts in aim[k]:
            if (ts - s) * d > 0:
                out[(i, d)] = (abs(ts - s), [(k, d)])
        best[(k, d)] = self.e[k]['n'] - s if d > 0 else s
        heap.append((best[(k, d)], (k, d)))
        while heap:
            c, u = heapq.heappop(heap)
            if c > best[u] or c > limit:
                continue
            h = self.head(*u, True)
            for v in self.at[self.e[u[0]]['b' if u[1] > 0 else 'a']]:
                if v[0] == u[0] or h @ self.head(*v, False) < 0.8:
                    continue
                n = self.e[v[0]]['n']
                for i, ts in aim[v[0]]:
                    w = c + (ts if v[1] > 0 else n - ts)
                    if w < out.get((i, v[1]), (1e18,))[0]:
                        way, q = [v], u
                        while q is not None:
                            way.append(q)
                            q = came[q]
                        out[(i, v[1])] = (w, way[::-1])
                if c + n < best.get(v, 1e18):
                    best[v] = c + n
                    came[v] = u
                    heapq.heappush(heap, (c + n, v))
        return out

    def onward(self, way, first, last):
        """the track goes on behind the first stop and after the last one: half a train needs 70 m, and the rails do not end there"""

        def more(k, d, have):
            out = []
            while have < 130:
                h = self.head(k, d, True)
                go = [
                    v
                    for v in self.at[self.e[k]['b' if d > 0 else 'a']]
                    if v[0] != k and h @ self.head(*v, False) > 0.9 and v[0] not in [q for q, _ in out]
                ]
                if not go:
                    break
                k, d = max(go, key=lambda v: h @ self.head(*v, False))
                out.append((k, d))
                have += self.e[k]['n']
            return out

        (a, da), (b, db) = way[0], way[-1]
        before = first['s'] if da > 0 else self.e[a]['n'] - first['s']
        after = self.e[b]['n'] - last['s'] if db > 0 else last['s']
        pre = [(k, -d) for k, d in more(a, -da, before)][::-1]
        return pre + way + more(b, db, after), before + sum(self.e[k]['n'] for k, _ in pre)

    def route(self, name, codes, net):
        """from station to station by the shortest way, on the left-hand track, as trains run in Singapore"""
        H = [self.halts(c, net) for c in codes]

        def odd(i, t):
            return 300 * (THROUGH.get((name, codes[i]), t['ref']) != t['ref'])

        cost, back = {(0, j, d): odd(0, t) for j, t in enumerate(H[0]) for d in (1, -1)}, {}
        for i in range(len(codes) - 1):
            crow, new = np.hypot(*(self.st[codes[i]]['p'] - self.st[codes[i + 1]]['p'])), {}
            for u, c0 in cost.items():
                a = H[i][u[1]]
                for (j, d), (n, way) in self.search(
                    (a['k'], a['s'], u[2]), H[i + 1], crow * 2 + 1500
                ).items():
                    t = H[i + 1][j]
                    more = odd(i + 1, t)
                    h = self.heading(t['k'], t['s'], d)
                    if ';' in t['ref']:
                        more += 200  # the track in the middle is for trains that turn back
                    for o in H[i + 1]:
                        v = o['p'] - t['p']
                        if len(H[i + 1]) == 2 and 2 < np.hypot(*v) < 40 and h[0] * v[1] - h[1] * v[0] < 0:
                            more += 300
                    w = (i + 1, j, d)
                    if c0 + n + more < new.get(w, 1e18):
                        new[w], back[w] = c0 + n + more, (u, way)
            assert new, f'no way from {codes[i]} to {codes[i + 1]}'
            cost = new
        w, legs = min(cost, key=cost.get), []
        refs = [H[-1][w[1]]['ref']]
        while w in back:
            u, way = back[w]
            legs.append((H[w[0] - 1][u[1]], H[w[0]][w[1]], way))
            refs.append(H[u[0]][u[1]]['ref'])
            w = u
        return legs[::-1], refs[::-1]


def smooth_line(p):
    """through the map's points in one smooth curve, every STEP metres"""
    keep = [0]
    for i in range(1, len(p)):
        if np.hypot(*(p[i] - p[keep[-1]])) > 4:
            keep.append(i)
    if keep[-1] != len(p) - 1:
        keep[-1 if len(keep) > 1 else 0 :] = [len(p) - 1] if len(keep) > 1 else [0, len(p) - 1]
    q = p[keep]
    d = along(q)
    if len(q) < 3:
        return lambda s: np.stack([np.interp(s, d, q[:, 0]), np.interp(s, d, q[:, 1])], 1), d[-1]
    # monotone knots against overshoot: a chord that is much longer than its neighbours is filled up with points first
    s = np.unique(
        np.concatenate([np.linspace(a, b, max(2, int((b - a) // 60) + 1)) for a, b in zip(d, d[1:])])
    )
    c = CubicSpline(s, np.stack([np.interp(s, d, q[:, 0]), np.interp(s, d, q[:, 1])], 1))
    return c, d[-1]


def chain(net, way, s0, s1):
    """one line of samples over a row of edges: points, kind and level of each, and the edge each lies on"""
    P, K, E, off = [], [], [], 0
    for i, (k, d) in enumerate(way):
        e = net.e[k]
        a, b = 0, e['n']
        if i == 0 and s0 is not None:
            a = s0 if d > 0 else e['n'] - s0
        if i == len(way) - 1 and s1 is not None:
            b = s1 if d > 0 else e['n'] - s1
        p = e['p'][::d]
        q = cut(p, along(p), a, min(b, along(p)[-1]))
        P.append(q if not P else q[1:])
        for u, v, kind, lv in e['kinds'][::d]:
            u, v = (u, v) if d > 0 else (e['n'] - v, e['n'] - u)
            if v > a and u < b:
                K.append((off + max(u, a) - a, off + min(v, b) - a, kind, lv))
        E.append((off, off + b - a, k, d, a))
        off += b - a
    return np.concatenate(P), K, E, off


def main(seg, infra, out):
    net = Net(*read(seg, infra))
    C = []
    for name, (codes, line) in ROUTES.items():
        legs, refs = net.route(name, codes, line)
        way, halts = [], [0.0]
        for a, b, w in legs:
            way += w if not way else w[1:]
            first = a['s'] if w[0][1] > 0 else net.e[w[0][0]]['n'] - a['s']
            last = b['s'] if w[-1][1] > 0 else net.e[w[-1][0]]['n'] - b['s']
            whole = sum(net.e[k]['n'] for k, _ in w)
            halts.append(halts[-1] + whole - first - (net.e[w[-1][0]]['n'] - last))
        way, lead = net.onward(way, legs[0][0], legs[-1][1])
        p, K, E, n = chain(net, way, None, None)
        halts = [h + lead for h in halts]
        C.append({'name': name, 'p': p, 'K': K, 'E': E, 'n': n, 'halts': halts, 'codes': codes, 'refs': refs})
        print(
            name, f'{(halts[-1] - halts[0]) / 1000:.2f} km', ' '.join(f'{c}:{r}' for c, r in zip(codes, refs))
        )
    used = {k for c in C for _, _, k, _, _ in c['E']}
    extras(net, C, used)
    pickle.dump({'chains': samples(C), 'stations': net.st, 'stops': net.stops}, open(out, 'wb'))


def extras(net, C, used):
    """the other tracks above ground that the trains' tracks lead to: middle tracks, crossings from one to the other, ends of lines"""
    ends = collections.Counter()
    main = {v for k in used for v in (net.e[k]['a'], net.e[k]['b'])}
    near = cKDTree(np.concatenate([c['p'] for c in C]))
    left = {
        k
        for k, e in enumerate(net.e)
        if k not in used
        and all(x[2] != 'T' and x[3] < 4 for x in e['kinds'])
        and near.query(e['p'])[0].max() < 45
        and e['n'] > 8
    }
    while True:  # what leads nowhere goes
        ends.clear()
        for k in left:
            ends[net.e[k]['a']] += 1
            ends[net.e[k]['b']] += 1
        dead = {
            k
            for k in left
            for v in 'ab'
            if ends[net.e[k][v]] < 2 and net.e[k][v] not in main and net.e[k]['n'] < 60
        }
        if not dead:
            break
        left -= dead
    for k in sorted(left):
        p, K, E, n = chain(net, [(k, 1)], None, None)
        C.append({'name': f'x{k}', 'p': p, 'K': K, 'E': E, 'n': n, 'halts': [], 'codes': [], 'refs': []})
    print(len(left), 'more tracks,', round(sum(net.e[k]['n'] for k in left) / 1000, 1), 'km')


def samples(C):
    X, kind, level, who, first, seen = [], [], [], [], 0, {}
    for ci, c in enumerate(C):
        f, n = smooth_line(c['p'])
        m = max(2, round(n / STEP) + 1)
        s = np.linspace(0, n, m)
        p = f(s)
        if m > 8:
            q = gaussian_filter1d(p, 1.1, axis=0, mode='nearest')
            q[0], q[-1] = p[0], p[-1]
            p = q
        t = s * c['n'] / n
        k = [next(((x[2], x[3]) for x in c['K'] if x[0] <= u <= x[1] + 1e-6), c['K'][-1][2:]) for u in t]
        e = [next((x[2] for x in c['E'] if x[0] <= u <= x[1] + 1e-6), c['E'][-1][2]) for u in t]
        own = []
        for q in e:
            own.append(seen.setdefault(q, ci) == ci)
        c.update(i0=first, m=m, pts=p, s=s, ratio=n / c['n'], own=np.array(own))
        X.append(p)
        kind += [q[0] for q in k]
        level += [q[1] for q in k]
        who += [ci] * m
        first += m
    X, kind, level, who = np.concatenate(X), np.array(kind), np.array(level), np.array(who)
    for c in C:  # a few metres in the open between two tunnels is a tunnel too
        a, b = c['i0'], c['i0'] + c['m']
        run = [i for i in range(a + 1, b) if kind[i] != kind[i - 1]]
        for u, v in zip([a, *run], [*run, b]):
            if (
                kind[u] == 'S'
                and (v - u) * STEP < 90
                and u > a
                and v < b
                and kind[u - 1] == 'T'
                and kind[v] == 'T'
            ):
                kind[u:v] = 'T'
    for c in (
        C
    ):  # a station under a roof that the map calls a tunnel, although the train stands in the open at its end
        for h in c['halts']:
            i = c['i0'] + min(c['m'] - 1, round(h * c['ratio'] / STEP))
            if kind[i] != 'T':
                near = slice(max(c['i0'], i - 9), min(c['i0'] + c['m'], i + 10))
                kind[near] = np.where(kind[near] == 'T', 'S', kind[near])
    heights(C, X, kind, level, who)
    return C


def apart(a, b):
    """the line to the airport passes under the East West line and nowhere joins it"""
    return {a[:2], b[:2]} == {'EW', 'CG'}


def heights(C, X, kind, level, who):
    n = len(X)
    tree = cKDTree(X)
    ways = [[] for _ in range(n)]  # neighbours along the track
    for c in C:
        for i in range(c['i0'], c['i0'] + c['m'] - 1):
            d = np.hypot(*(X[i + 1] - X[i]))
            ways[i].append((i + 1, d))
            ways[i + 1].append((i, d))
    for i, j in tree.query_pairs(2.2):  # one and the same track in two chains, and switches
        if who[i] != who[j] and not (C[who[i]]['name'][:2], C[who[j]]['name'][:2]) in (
            ('EW', 'CG'),
            ('CG', 'EW'),
        ):
            d = float(np.hypot(*(X[i] - X[j])))
            ways[i].append((j, d))
            ways[j].append((i, d))

    def spread(start, sign=1):
        """start values grow by GRADE with the distance along the tracks; the lowest wins (sign = -1: fall, the highest wins)"""
        h = start * sign
        heap = [(v, i) for i, v in enumerate(h) if np.isfinite(v)]
        heapq.heapify(heap)
        while heap:
            v, i = heapq.heappop(heap)
            if v > h[i]:
                continue
            for j, d in ways[i]:
                if v + GRADE * d < h[j] - 1e-9:
                    h[j] = v + GRADE * d
                    heapq.heappush(heap, (h[j], j))
        return h * sign

    inf = np.full(n, np.inf)
    B, T, S_ = kind == 'B', kind == 'T', kind == 'S'
    to_b = spread(np.where(B, 0, inf)) / GRADE
    top = np.where(T, LOW, np.where(S_, LOW + np.maximum(0, 3.8 - GRADE * to_b), HIGH))
    h = spread(top)
    # One over the other: the map's levels tell which is on top. Only between the lines themselves: at switches the levels in the
    # map are loose, and there the tracks meet.
    over, main = [], [c for c in C if c['name'][0] != 'x']
    for c in main:
        for i in range(c['i0'], c['i0'] + c['m'] - 1):
            for j in tree.query_ball_point((X[i] + X[i + 1]) / 2, 12):
                o = C[who[j]]
                if o is c or o['name'][0] == 'x' or j + 1 >= o['i0'] + o['m'] or 'T' in (kind[i], kind[j]):
                    continue
                a, b, p, q = X[i], X[i + 1] - X[i], X[j], X[j + 1] - X[j]
                x = b[0] * q[1] - b[1] * q[0]
                if level[i] <= level[j] or abs(x) < 0.01 * np.hypot(*b) * np.hypot(*q):
                    continue
                u, v = (
                    ((p - a)[0] * q[1] - (p - a)[1] * q[0]) / x,
                    ((p - a)[0] * b[1] - (p - a)[1] * b[0]) / x,
                )
                if 0 <= u <= 1 and 0 <= v <= 1:
                    over.append((i, j))
    print(
        'one over the other:',
        [(C[who[i]]['name'], C[who[j]]['name'], X[i].round().tolist()) for i, j in over],
    )
    dirs = np.concatenate([np.gradient(c['pts'], axis=0) for c in C])
    dirs /= np.maximum(1e-9, np.hypot(*dirs.T))[:, None]
    halls = [
        (c, i0, c['i0'] + int(round(s * c['ratio'] / STEP)))
        for c in C
        for i0, s in zip(c['codes'], c['halts'])
    ]
    for _ in range(3):
        up = np.full(n, -np.inf)
        for i, j in over:
            for a in (i - 1, i, i + 1, i + 2):
                if 0 <= a < n and who[a] == who[i]:
                    up[a] = max(up[a], h[j] + ROOM)
        up[level == 5] = HIGH + ROOM  # Gul Circle: the two directions run one above the other
        h = np.maximum(h, spread(up, -1))
        # platforms are level
        pin = np.full(n, np.nan)
        for c, _, i in halls:
            a, b = max(c['i0'], i - 9), min(c['i0'] + c['m'], i + 10)
            if kind[i] != 'T':
                pin[a:b] = h[max(c['i0'], i - 2) : i + 3].mean()
        has = np.isfinite(pin)
        h = np.maximum(
            np.minimum(h, spread(np.where(has, pin, inf))), spread(np.where(has, pin, -np.inf), -1)
        )
        # side by side means equally high
        g = h.copy()
        for i in range(n):
            if kind[i] != 'T':
                js = [
                    j
                    for j in tree.query_ball_point(X[i], 17)
                    if kind[j] != 'T'
                    and abs(h[j] - h[i]) < (3 if max(h[i], h[j]) <= HIGH + 0.05 else 0.3)
                    and abs(dirs[i] @ dirs[j]) > 0.985
                    and not apart(C[who[i]]['name'], C[who[j]]['name'])
                    and (level[i] == 5) == (level[j] == 5)
                ]
                g[i] = np.mean(h[js])
        h = g
    for c in C:
        a, b = c['i0'], c['i0'] + c['m']
        if c['m'] > 6:
            h[a:b] = gaussian_filter1d(h[a:b], 3.0, mode='nearest')
    for c in C:
        a, b = c['i0'], c['i0'] + c['m']
        c.update(h=h[a:b], kind=kind[a:b], level=level[a:b])
        g = np.abs(np.diff(c['h'])) / np.maximum(1, np.diff(c['s']))
        if c['name'][0] != 'x':
            o = c['kind'] != 'T'
            print(
                c['name'],
                f'steepest {g[o[1:]].max() * 100:.1f} %, highest {c["h"][o].max():.1f} m, above ground {o.mean() * 100:.0f} %',
            )


if __name__ == '__main__':
    main(*sys.argv[1:4])
