"""How a bus body is put together: a Kit that collects faces with their normals and places in the texture, and a Shell whose walls are
cut out of flat drawings (window bands, panes, doors, wheel arches) and then bent over the curved body.

Frame (Blender's): x to the left of the bus, y backwards, z up, metres. The nose is at y = 0 and the tyres stand on z = 0."""

import math

import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt


def unit(v):
    v = np.asarray(v, float)
    return v / max(1e-12, np.linalg.norm(v))


class Kit:
    """faces by (part, material): corners, normals, texture places and colours, three rows to a triangle"""

    def __init__(self):
        self.data = {}

    def tri(self, key, p, n, uv=((0, 0),) * 3, c=(1, 1, 1)):
        self.data.setdefault(key, []).append((p, n, uv, c))

    def quad(self, key, p, n=None, uv=None, c=(1, 1, 1)):
        p = [np.asarray(q, float) for q in p]
        f = np.cross(p[1] - p[0], p[2] - p[0])
        if np.linalg.norm(f) < 1e-12:
            f = np.cross(p[2] - p[0], p[3] - p[0])
        if n is None:
            n = [unit(f)] * 4
        elif np.dot(f, np.sum(n, axis=0)) < 0:  # a face shows the side its normals are on
            p, n = p[::-1], list(n)[::-1]
            uv = uv and list(uv)[::-1]
        uv = uv or [(0, 0)] * 4
        for a, b, d in ((0, 1, 2), (0, 2, 3)):
            if np.linalg.norm(np.cross(p[b] - p[a], p[d] - p[a])) > 1e-10:
                self.tri(key, (p[a], p[b], p[d]), (n[a], n[b], n[d]), (uv[a], uv[b], uv[d]), c)

    def grid(self, key, rows, closed=False, c=(1, 1, 1), flip=False, uv=None):
        """a smooth skin over rows of points (all the same length)"""
        g = np.asarray(rows, float)
        m, k = g.shape[:2]
        du = np.empty_like(g)
        for j in range(k):
            a, b = ((j + 1) % k, (j - 1) % k) if closed else (min(k - 1, j + 1), max(0, j - 1))
            du[:, j] = g[:, a] - g[:, b]
        dv = np.empty_like(g)
        for i in range(m):
            dv[i] = g[min(m - 1, i + 1)] - g[max(0, i - 1)]
        n = np.cross(du, dv)
        n /= np.maximum(1e-12, np.linalg.norm(n, axis=2, keepdims=True))
        if flip:
            n = -n
        for i in range(m - 1):
            for j in range(k if closed else k - 1):
                q = [(i, j), (i, (j + 1) % k), (i + 1, (j + 1) % k), (i + 1, j)]
                self.quad(key, [g[a] for a in q], [n[a] for a in q], uv and [uv(*g[a]) for a in q], c)

    def box(self, key, mid, size, c=(1, 1, 1), r=0.0, turn=None, pivot=None, skip=''):
        """a box; r rounds its edges (one cut, shaded as if round); turn: a 3 × 3 matrix about pivot (the middle when left out);
        skip: sides left out, of 'x X y Y z Z' (small: towards less)"""
        h = np.asarray(size, float) / 2
        mid = np.asarray(mid, float)
        piv = mid if pivot is None else np.asarray(pivot, float)
        R = np.eye(3) if turn is None else np.asarray(turn, float)
        r = min(r, *(h * 0.95))
        out = lambda p: R @ (mid + np.asarray(p) - piv) + piv
        face = {}
        for ax in range(3):
            for sg in (-1, 1):
                n = np.zeros(3)
                n[ax] = sg
                a, b = [(1, 2), (2, 0), (0, 1)][ax]
                pts = []
                for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    p = np.zeros(3)
                    p[ax], p[a], p[b] = sg * h[ax], u * (h[a] - r), v * (h[b] - r)
                    pts.append(p)
                face[ax, sg] = (n, pts)
                if 'xyz'[ax].upper() in skip and sg > 0 or 'xyz'[ax] in skip and sg < 0:
                    continue
                self.quad(key, [out(p) for p in pts], [R @ n] * 4, None, c)
        if r <= 0:
            return
        for ax in range(3):  # the twelve edges
            a, b = [(1, 2), (2, 0), (0, 1)][ax]
            for u in (-1, 1):
                for v in (-1, 1):
                    na, nb = np.zeros(3), np.zeros(3)
                    na[a], nb[b] = u, v
                    q = []
                    for w in (-1, 1):
                        pa, pb = np.zeros(3), np.zeros(3)
                        pa[ax] = pb[ax] = w * (h[ax] - r)
                        pa[a], pa[b] = u * h[a], v * (h[b] - r)
                        pb[a], pb[b] = u * (h[a] - r), v * h[b]
                        q.append((pa, pb))
                    self.quad(
                        key,
                        [out(q[0][0]), out(q[1][0]), out(q[1][1]), out(q[0][1])],
                        [R @ na, R @ na, R @ nb, R @ nb],
                        None,
                        c,
                    )
        for sx in (-1, 1):  # and the eight corners
            for sy in (-1, 1):
                for sz in (-1, 1):
                    s = np.array([sx, sy, sz], float)
                    p, n = [], []
                    for ax in range(3):
                        q = s * (h - r)
                        q[ax] = s[ax] * h[ax]
                        m = np.zeros(3)
                        m[ax] = s[ax]
                        p.append(out(q))
                        n.append(R @ m)
                    if sx * sy * sz < 0:
                        p, n = p[::-1], n[::-1]
                    self.tri(key, p, n, c=c)

    def tube(self, key, path, r, c=(1, 1, 1), seg=8, caps=False):
        """a round bar along a path of points; r: one number or one for each point"""
        P = [np.asarray(p, float) for p in path]
        rs = [r] * len(P) if np.isscalar(r) else r
        rows, side = [], None
        for i, p in enumerate(P):
            d = unit(P[min(len(P) - 1, i + 1)] - P[max(0, i - 1)])
            if side is None:
                side = unit(np.cross(d, (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)))
            side = unit(side - d * np.dot(side, d))
            up = np.cross(d, side)
            rows.append(
                [
                    p + rs[i] * (side * math.cos(a) + up * math.sin(a))
                    for a in np.linspace(0, 2 * math.pi, seg, endpoint=False)
                ]
            )
        self.grid(key, rows, closed=True, c=c)
        if caps:
            for row, d in ((rows[0], unit(P[0] - P[1])), (rows[-1], unit(P[-1] - P[-2]))):
                for k in range(1, seg - 1):
                    t = [row[0], row[k], row[k + 1]]
                    if np.dot(np.cross(t[1] - t[0], t[2] - t[0]), d) < 0:
                        t = t[::-1]
                    self.tri(key, t, [d] * 3, c=c)

    def lathe(self, key, profile, c=(1, 1, 1), seg=40, crease=30):
        """turned about the x axis: profile = [(x, radius) …] from the outside in; hard edges where it bends by more than `crease`"""
        pr = np.asarray(profile, float)
        d = np.diff(pr, axis=0)
        nn = np.stack([d[:, 1], -d[:, 0]], 1)  # to the left of the way the profile runs
        nn /= np.maximum(1e-9, np.linalg.norm(nn, axis=1, keepdims=True))
        ang = np.linspace(0, 2 * math.pi, seg + 1)
        for i in range(len(d)):
            ends = []
            for j, o in ((i, i - 1), (i + 1, i + 1)):
                n = nn[i]
                if 0 <= o < len(nn) and np.dot(n, nn[o]) > math.cos(math.radians(crease)):
                    n = unit(n + nn[o])
                ends.append((pr[j], n))
            for a, b in zip(ang[:-1], ang[1:]):
                p, n = [], []
                for (q, m), t in ((ends[0], a), (ends[0], b), (ends[1], b), (ends[1], a)):
                    p.append((q[0], q[1] * math.cos(t), q[1] * math.sin(t)))
                    n.append((m[0], m[1] * math.cos(t), m[1] * math.sin(t)))
                self.quad(key, p, [np.asarray(v) for v in n], None, c)

    def prism(self, key, poly, y0, y1, place, c=(1, 1, 1), back=True):
        """a flat shape with thickness: poly = [(a, b) …], place(a, b, y) → point"""
        n = len(poly)
        for f, y in ((1, y0), (-1, y1)):
            if f < 0 and not back:
                continue
            pts = [np.asarray(place(a, b, y), float) for a, b in poly]
            d = unit(np.asarray(place(*poly[0], y0), float) - np.asarray(place(*poly[0], y1), float)) * f
            for t in fill(poly):
                q = [pts[i] for i in t]
                if np.dot(np.cross(q[1] - q[0], q[2] - q[0]), d) < 0:
                    q = q[::-1]
                self.tri(key, q, [d] * 3, c=c)
        mid = np.mean([place(a, b, y0) for a, b in poly], axis=0)
        for i in range(n):
            a, b = poly[i], poly[(i + 1) % n]
            q = [np.asarray(place(*p, y), float) for p, y in ((a, y0), (b, y0), (b, y1), (a, y1))]
            m = unit(np.cross(q[1] - q[0], q[3] - q[0]))
            if np.dot(m, (q[0] + q[1]) / 2 - mid) < 0:
                m = -m
            self.quad(key, q, [m] * 4, None, c)


# ---------------------------------------------------------------- flat drawings
def area(p):
    p = np.asarray(p)
    q = np.roll(p, -1, 0)
    return 0.5 * float(np.sum(p[:, 0] * q[:, 1] - q[:, 0] * p[:, 1]))


def ccw(p):
    return list(p) if area(p) > 0 else list(p)[::-1]


def inside(poly, x, y):
    """which of the points (arrays) lie in the polygon"""
    P = np.asarray(poly, float)
    Q = np.roll(P, -1, 0)
    r = np.zeros(np.shape(x), bool)
    for (x0, y0), (x1, y1) in zip(P, Q):
        if y0 == y1:
            continue
        r ^= ((y0 > y) != (y1 > y)) & (x < (x1 - x0) * (y - y0) / (y1 - y0) + x0)
    return r


def fill(poly):
    r = delaunay_2d_cdt([Vector(p) for p in poly], [], [list(range(len(poly)))], 1, 1e-7)
    assert len(r[0]) == len(poly), 'a shape that crosses itself'
    return [tuple(r[3][i][0] for i in f) for f in r[2]]


def rrect(a0, a1, b0, b1, r=0.06, seg=5, lean=None):
    """a rectangle with round corners (r: one radius or four: lower left, lower right, upper right, upper left);
    lean(b): how far the left edge is pushed along at that height"""
    rs = [r] * 4 if np.isscalar(r) else r
    out = []
    for (ca, cb, t0), q in zip(
        ((a0, b0, math.pi), (a1, b0, 1.5 * math.pi), (a1, b1, 0), (a0, b1, 0.5 * math.pi)), rs
    ):
        if q <= 1e-4:
            out.append((ca, cb))
            continue
        ma, mb = ca + (q if ca == a0 else -q), cb + (q if cb == b0 else -q)
        for k in range(seg + 1):
            t = t0 + k / seg * math.pi / 2
            out.append((ma + q * math.cos(t), mb + q * math.sin(t)))
    if lean:
        out = [(a + lean(b) * (a1 - a) / (a1 - a0), b) for a, b in out]
    return out


def arch(a, r, b0, seg=16):
    """a wheel arch: round above, straight down to b0"""
    return (
        [(a - r, b0)]
        + [(a - r * math.cos(t), max(b0, 0.48 + r * math.sin(t))) for t in np.linspace(0, math.pi, seg + 1)]
        + [(a + r, b0)]
    )


def split(poly, step):
    """points on long edges, so that a shape can be bent"""
    out = []
    for p, q in zip(poly, poly[1:] + poly[:1]):
        k = max(1, math.ceil(math.hypot(q[0] - p[0], q[1] - p[1]) / step))
        out += [(p[0] + (q[0] - p[0]) * i / k, p[1] + (q[1] - p[1]) * i / k) for i in range(k)]
    return out


def table(rows):
    xs, ys = zip(*rows)
    return lambda v: float(np.interp(v, xs, ys))


class Plan:
    """half of a bus front or back seen from above, as a superellipse: place along it (metres from the middle) → x and depth, 0 … 1"""

    def __init__(self, half, depth, n):
        t = np.linspace(0, 1, 800)
        x = np.sin(t * math.pi / 2) ** (2 / n)
        d = 1 - np.clip(1 - x**n, 0, 1) ** (1 / n)
        ln = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x) * half, np.diff(d) * depth))])
        self.ln, self.x, self.d, self.end = ln, x, d, float(ln[-1])

    def __call__(self, u):
        a = min(abs(u), self.end)
        return math.copysign(float(np.interp(a, self.ln, self.x)), u), float(np.interp(a, self.ln, self.d))

    def at(self, x):
        """the place where the front is this far out (0 … 1)"""
        return float(np.interp(abs(x), self.x, self.ln)) * (1 if x >= 0 else -1)


class Shell:
    """the body: half width, nose and tail as functions of the height"""

    def __init__(
        self,
        kit,
        long,
        half,
        nose,
        tail,
        top,
        high,
        front,
        back,
        skirt=0.28,
        roof=(0.28, 0.6, 0.35),
        crown=0.05,
    ):
        self.k, self.long, self.half, self.nose, self.tail = kit, long, half, nose, tail
        self.top, self.high, self.skirt, self.roof_r, self.crown = top, high, skirt, roof, crown
        self.fd, self.bd = front[0], back[0]
        self.fp, self.bp = Plan(half(1), *front), Plan(half(1), *back)
        self.zs = [skirt, *np.arange(0.5, top - 0.1, 0.22), top]

    # where a place on the drawing lies on the body
    def side(self, sg):
        return lambda s, z, sink=0.0: np.array([sg * (self.half(z) - sink), s, z])

    def front(self, u, z, sink=0.0):
        x, d = self.fp(u)
        p = np.array([self.half(z) * x, self.nose(z) + self.fd * d, z])
        return p - self._out(self.front, u, z) * sink if sink else p

    def back(self, u, z, sink=0.0):
        x, d = self.bp(u)
        p = np.array([self.half(z) * x, self.long - self.tail(z) - self.bd * d, z])
        return p - self._out(self.back, u, z) * sink if sink else p

    def _out(self, fn, a, b, e=1e-3):
        n = unit(np.cross(fn(a + e, b) - fn(a - e, b), fn(a, b + e) - fn(a, b - e)))
        mid = np.array([0, self.long / 2, 1.5])
        return n if np.dot(n, fn(a, b) - mid) > 0 else -n

    def s0(self, z):
        return self.nose(z) + self.fd

    def s1(self, z):
        return self.long - self.tail(z) - self.bd

    def outline(self, which):
        z = self.zs
        if which == 'side':
            return [(self.s0(q), q) for q in z] + [(self.s1(q), q) for q in z[::-1]]
        e = (self.fp if which == 'front' else self.bp).end
        us = self.steps(which)
        return (
            [(u, z[0]) for u in us]
            + [(e, q) for q in z[1:]]
            + [(u, z[-1]) for u in us[::-1][1:]]
            + [(-e, q) for q in z[::-1][1:-1]]
        )

    def steps(self, which):
        """places across the front or back: close together where it bends"""
        p = self.fp if which == 'front' else self.bp
        xs = [0, 0.18, 0.36, 0.52, 0.66, 0.77, 0.85, 0.91, 0.95, 0.975, 0.99, 1]
        h = [p.at(x) for x in xs]
        return [-v for v in h[::-1]][:-1] + h

    def skin(self, which, regions, uv, mat='livery', lining=None, sheet=0.05, step=0.25):
        """one wall. regions, each lying in the one before it or beside it: (shape, material or None for a hole, how deep it lies).
        lining: (lowest, highest, colour) of the panel on the inside"""
        flat = which not in ('front', 'back')
        fn = self.side(1 if which == 'left' else -1) if flat else getattr(self, which)
        rim = self.outline('side' if flat else which)
        shapes = [(rim, mat, 0.0)] + [
            (split(ccw(r[0]), 9 if flat else 0.16), r[1], r[2] if len(r) > 2 else 0.0) for r in regions
        ]
        pts, edges = [], []
        for poly, *_ in shapes:
            i0 = len(pts)
            pts += [Vector(p) for p in poly]
            edges += [(i0 + i, i0 + (i + 1) % len(poly)) for i in range(len(poly))]
        if flat:
            for z in self.zs[1:-1]:  # the side bends only a little, towards the top
                if self.half(z) < self.half(1) - 1e-4:
                    pts += [Vector((s, z)) for s in np.arange(self.s0(z) + 0.4, self.s1(z) - 0.3, 1.1)]
        else:
            us = self.steps(which)
            pts += [Vector((u, z)) for u in us[1:-1] for z in self.zs[1:-1]]
        v, _, f, *_ = delaunay_2d_cdt(pts, edges, [], 0, 1e-6)
        v = np.array([tuple(p) for p in v])
        f = np.array([t for t in f if len(t) == 3])
        mid = v[f].mean(1)
        own = np.full(len(f), -1)
        for i, (poly, *_) in enumerate(shapes):
            own[inside(poly, mid[:, 0], mid[:, 1])] = i
        own[~inside(rim, mid[:, 0], mid[:, 1])] = -1  # what runs on past the corner
        pos, nor = {}, {}

        def place(i, sink):
            if (i, sink) not in pos:
                pos[i, sink] = fn(*v[i], sink)
            return pos[i, sink]

        def normal(i):
            if i not in nor:
                nor[i] = self._out(fn, *v[i])
            return nor[i]

        seen = {}
        for t, o in zip(f, own):
            if o < 0:
                continue
            m, sink = shapes[o][1:]
            for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                seen.setdefault((min(a, b), max(a, b)), []).append(o)
            if m is None:
                continue
            p, n = [place(i, sink) for i in t], [normal(i) for i in t]
            q = [uv(*v[i]) for i in t]
            if np.dot(np.cross(p[1] - p[0], p[2] - p[0]), n[0]) < 0:
                p, n, q = p[::-1], n[::-1], q[::-1]
            self.k.tri(('body', m), p, n, q)
            if lining and m not in ('glass', 'screen'):
                lo, hi, tone = lining
                if all(lo - 0.05 < v[i][1] < hi + 0.05 for i in t):
                    self.k.tri(
                        ('body', 'inside'),
                        [place(i, sink + sheet) for i in t][::-1],
                        [-normal(i) for i in t][::-1],
                        c=tone,
                    )
        # where one thing lies deeper than its neighbour, and round the panes on the inside, the edge of the sheet shows
        for (a, b), o in seen.items():
            kinds = {(shapes[i][1], shapes[i][2]) for i in o}
            if len(kinds) < 2:
                continue
            depth = [q[1] for q in kinds if q[0] is not None]
            clear = any(q[0] in ('glass', 'screen') for q in kinds)
            d0, d1 = min(depth), max(depth)
            if len(depth) < len(kinds):
                d1 = d0 + sheet  # a hole: show how thick the wall is
            elif clear and lining:
                d1 += sheet
            if d1 - d0 > 1e-4:
                e = [place(a, d0), place(b, d0), place(b, d1), place(a, d1)]
                self.k.quad(('body', 'trim'), e, None)
        return shapes

    def dome(self, uv, mat='livery', rows=5, lining=None):
        """the roof: loops that draw in as they rise, then a gently arched lid"""
        rs, rf, rb = self.roof_r
        z0, rise = self.top, self.high - self.crown - self.top
        half, nose, tail = self.half(z0), self.nose(z0), self.tail(z0)
        fu, bu = self.steps('front'), self.steps('back')

        def loop(k):
            a = k / rows * math.pi / 2
            i, z = 1 - math.cos(a), z0 + rise * math.sin(a)
            w, y0, y1 = half - rs * i, nose + rf * i, self.long - tail - rb * i
            out = [(w * self.fp(u)[0], y0 + self.fd * self.fp(u)[1], z) for u in fu]  # from right to left
            ys = np.linspace(y0 + self.fd, y1 - self.bd, 12)
            out += [(w, y, z) for y in ys[1:-1]]
            out += [(w * self.bp(u)[0], y1 - self.bd * self.bp(u)[1], z) for u in bu[::-1]]
            return out + [(-w, y, z) for y in ys[::-1][1:-1]]

        L = [loop(k) for k in range(rows + 1)]
        self.k.grid(('body', mat), L, closed=True, uv=uv)
        rim = [(p[0], p[1]) for p in L[-1]]
        ys = np.arange(rim[0][1] + 0.5, self.long - 0.6, 0.9)
        w = half - rs
        pts = [Vector(p) for p in rim] + [Vector((x, y)) for y in ys for x in np.linspace(-0.8, 0.8, 5) * w]
        v, _, f, *_ = delaunay_2d_cdt(pts, [(i, (i + 1) % len(rim)) for i in range(len(rim))], [], 1, 1e-6)
        y0, y1 = min(p[1] for p in rim), max(p[1] for p in rim)

        def lid(x, y):
            q = (1 - min(1, abs(x) / w) ** 2) * min(1, (y - y0) / 0.7, (y1 - y) / 0.5)
            return np.array([x, y, self.high - self.crown + self.crown * max(0, q)])

        for t in f:
            p = [lid(*v[i]) for i in t]
            n = [unit((2 * self.crown * v[i][0] / w**2, 0, 1)) for i in t]
            if np.cross(p[1] - p[0], p[2] - p[0])[2] < 0:
                p, n = p[::-1], n[::-1]
            self.k.tri(('body', mat), p, n, [uv(*q) for q in p])
        if lining:  # the ceiling, bent down at the sides
            lo, tone = lining
            xs = np.array([-1, -0.97, -0.88, -0.72, -0.4, 0, 0.4, 0.72, 0.88, 0.97, 1]) * (half - 0.05)
            zz = [
                z0,
                z0 + (lo - z0) * 0.45,
                z0 + (lo - z0) * 0.8,
                lo - 0.01,
                lo,
                lo,
                lo,
                lo - 0.01,
                z0 + (lo - z0) * 0.8,
                z0 + (lo - z0) * 0.45,
                z0,
            ]
            g = [
                [(x, y, z) for x, z in zip(xs, zz)]
                for y in np.linspace(self.s0(z0) - 0.1, self.s1(z0) + 0.1, 14)
            ]
            self.k.grid(("body", "inside"), g, c=tone, flip=True)

    def shadow(self, levels):
        """a rough copy of the body, only to throw its shadow"""
        rows = []
        for z, pull in levels:
            w, y0, y1 = (
                self.half(min(z, self.top)) - pull,
                self.nose(min(z, self.top)) + pull,
                self.long - pull,
            )
            rows.append(
                [(w * self.fp(u)[0], y0 + self.fd * self.fp(u)[1], z) for u in self.steps('front')[::3]]
                + [(w, y0 + self.fd, z), (w, y1, z), (-w, y1, z), (-w, y0 + self.fd, z)]
            )
        self.k.grid(('cast', 'body'), rows, closed=True)
        top = rows[-1]
        for i in range(1, len(top) - 1):
            self.k.tri(
                ('cast', 'body'),
                [np.array(top[j], float) for j in (0, i, i + 1)],
                [np.array((0, 0, 1.0))] * 3,
            )
