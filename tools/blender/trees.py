"""Tree sprites: high-poly trees modelled in Blender, rendered from four heights into one atlas for the live map.

Atlas: columns = camera elevation 8, 32, 58, 85 degrees; rows = broadleaf, rain tree, conifer, palm.
  trees_a.webp  colour + transparency      trees_n.webp  normal in the view frame (x right, y up, z to the viewer)
"""

from common import *
from mathutils import Vector, Matrix, noise

ELEV = [8, 32, 58, 85]
CELL = 512
SPAN = 1.16  # the sprite covers SPAN x the tree's height


def leaf_mesh(pts, dirs, size, name, mats, r, aspect=0.5, droop=0.0):
    """one quad per leaf cluster, facing roughly outward with a random twist"""
    v, f, mi = [], [], []
    for p, d in zip(pts, dirs):
        n = (Vector(d) + Vector((r.gauss(0, 0.55), r.gauss(0, 0.55), r.gauss(0, 0.55) + 0.25))).normalized()
        t = n.cross(Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, 1)))).normalized()
        b = n.cross(t)
        s = size * r.uniform(0.6, 1.35)
        o = len(v)
        P = Vector(p)
        v += [
            P - t * s * 0.5,
            P + b * s * aspect * 0.5,
            P + t * s * 0.5 - Vector((0, 0, droop * s)),
            P - b * s * aspect * 0.5,
        ]
        f.append((o, o + 1, o + 2, o + 3))
        mi.append(r.randrange(len(mats)))
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(x) for x in v], [], f)
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set('material_index', mi)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def limb(a, b, ra, rb, m, wob=0.0, r=None, seg=5):
    cu = bpy.data.curves.new('limb', 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = 1.0
    cu.bevel_resolution = 2
    sp = cu.splines.new('POLY')
    sp.points.add(seg)
    for i in range(seg + 1):
        t = i / seg
        p = Vector(a).lerp(Vector(b), t)
        if r and 0 < i < seg:
            p += Vector((r.gauss(0, wob), r.gauss(0, wob), r.gauss(0, wob * 0.4)))
        sp.points[i].co = (*p, 1)
        sp.points[i].radius = ra + (rb - ra) * t
    cu.materials.append(m)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new('limb', cu))


def leaf_mats(cols):
    out = []
    for i, c in enumerate(cols):
        m = material(f'leaf{i}', c, 0)
        out.append(m)
    return out


def crown(blobs, count, r, inner=0.55):
    """points in a union of bumpy ellipsoids, mostly near the surface"""
    pts, dirs, tot = [], [], sum(b[3] * b[4] * b[5] for b in blobs)
    for cx, cy, cz, rx, ry, rz in blobs:
        for _ in range(int(count * rx * ry * rz / tot)):
            d = Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, 1))).normalized()
            k = (inner + (1 - inner) * r.random() ** 0.35) * (
                1 + 0.28 * noise.noise(Vector((d.x * 2.6 + cx, d.y * 2.6 + cy, d.z * 2.6)))
            )
            if d.z < -0.55 and r.random() < 0.7:
                continue
            pts.append((cx + d.x * rx * k, cy + d.y * ry * k, cz + d.z * rz * k))
            dirs.append(d)
    return pts, dirs


def broadleaf(r):
    bark = material('bark', (0.13, 0.095, 0.065))
    L = leaf_mats([(0.055, 0.115, 0.022), (0.085, 0.155, 0.032), (0.12, 0.19, 0.045), (0.045, 0.09, 0.02)])
    blobs = (
        [(0, 0, 0.62, 0.30, 0.30, 0.27)]
        + [
            (0.24 * math.cos(a), 0.24 * math.sin(a), 0.55 + 0.12 * math.sin(a * 2.3 + 1), 0.19, 0.19, 0.17)
            for a in [i * 6.283 / 6 for i in range(6)]
        ]
        + [(0.05, -0.04, 0.80, 0.19, 0.19, 0.16)]
    )
    limb((0, 0, 0), (0.01, 0, 0.45), 0.026, 0.016, bark, 0.004, r)
    for b in blobs[1:7]:
        limb((0, 0, 0.3), b[:3], 0.012, 0.004, bark, 0.01, r)
    p, d = crown(blobs, 60000, r)
    leaf_mesh(p, d, 0.024, 'leaves', L, r)
    return 1.0


def raintree(r):
    bark = material('bark', (0.12, 0.09, 0.07))
    L = leaf_mats([(0.07, 0.125, 0.03), (0.10, 0.16, 0.04), (0.055, 0.10, 0.025), (0.14, 0.19, 0.06)])
    blobs = []
    for i in range(15):
        a = i * 2.399
        q = 0.55 * math.sqrt((i + 0.5) / 15)
        blobs.append(
            (
                q * math.cos(a),
                q * math.sin(a),
                0.80 - 0.28 * q * q + r.uniform(-0.03, 0.03),
                0.20,
                0.20,
                0.095,
            )
        )
        limb((0, 0, 0.32), blobs[-1][:3], 0.017, 0.004, bark, 0.018, r)
    limb((0, 0, 0), (0, 0, 0.34), 0.04, 0.026, bark, 0.004, r)
    p, d = crown(blobs, 70000, r, 0.4)
    leaf_mesh(p, d, 0.022, 'leaves', L, r)
    return 1.0


def conifer(r):
    bark = material('bark', (0.10, 0.075, 0.055))
    L = leaf_mats([(0.028, 0.062, 0.026), (0.04, 0.08, 0.032), (0.055, 0.095, 0.04)])
    limb((0, 0, 0), (0, 0, 0.97), 0.018, 0.002, bark, 0.0, r)
    pts, dirs = [], []
    for k in range(30):
        z = 0.10 + 0.87 * k / 30
        R0 = 0.235 * (1 - (z - 0.08) / 0.94) ** 0.85 + 0.008
        n = max(5, int(15 * (1 - z) + 5))
        for b in range(n):
            a = 6.283 * b / n + k * 1.3 + r.uniform(-0.15, 0.15)
            L0 = R0 * r.uniform(0.78, 1.12)
            for q in range(int(110 * L0 / 0.235) + 12):
                t = r.random() ** 0.7
                s = L0 * t
                w = 0.030 * (1.1 - t) + 0.006
                off = r.gauss(0, w)
                zz = z - 0.16 * s * (1.5 - z) + r.gauss(0, 0.006)
                pts.append((s * math.cos(a) - off * math.sin(a), s * math.sin(a) + off * math.cos(a), zz))
                dirs.append((math.cos(a) * 0.6, math.sin(a) * 0.6, 0.8))
    leaf_mesh(pts, dirs, 0.017, 'needles', L, r, 0.28, 0.25)
    return 1.0


def palm(r):
    bark = material('bark', (0.24, 0.19, 0.14))
    L = leaf_mats([(0.085, 0.145, 0.035), (0.12, 0.18, 0.05), (0.06, 0.11, 0.028)])
    limb((0, 0, 0), (0.03, 0.01, 0.74), 0.020, 0.013, bark, 0.004, r, 8)
    v, f, mi = [], [], []
    top = Vector((0.03, 0.01, 0.74))
    for k in range(26):
        a = k * 2.399
        up = 1.15 - 1.5 * (k / 26)
        ln = r.uniform(0.30, 0.38)
        prev = None
        m = r.randrange(3)
        for q in range(19):
            t = q / 18
            h = ln * t * math.cos(min(1.2, up * (1 - t * 0.4)) * 0.75)
            z = ln * (math.sin(up) * t - 0.95 * t * t * (0.62 + 0.25 * (k / 26)))
            c = top + Vector((math.cos(a) * h, math.sin(a) * h, z + 0.02))
            if prev is not None:
                side = Vector((-math.sin(a), math.cos(a), 0))
                w = 0.085 * math.sin(math.pi * min(1, 0.12 + t * 0.92)) + 0.004
                for sg in (-1, 1):
                    for u in (0, 0.5):
                        p0 = prev.lerp(c, u)
                        tip = p0 + side * sg * w + (c - prev) * 1.6 - Vector((0, 0, w * 0.55))
                        o = len(v)
                        wd = (c - prev) * 0.32
                        v += [p0, p0 + wd, tip]
                        f.append((o, o + 1, o + 2))
                        mi.append(m)
            prev = c
    me = bpy.data.meshes.new('fronds')
    me.from_pydata([tuple(x) for x in v], [], f)
    [me.materials.append(m) for m in L]
    me.polygons.foreach_set('material_index', mi)
    me.update()
    bpy.context.scene.collection.objects.link(bpy.data.objects.new('fronds', me))
    return 1.0


def main():
    A = np.zeros((CELL * 4, CELL * 4, 4), np.uint8)
    N = np.full((CELL * 4, CELL * 4, 3), 128, np.uint8)
    for row, fn in enumerate((broadleaf, raintree, conifer, palm)):
        for col, el in enumerate(ELEV):
            s = reset(40, (CELL, CELL))
            s.render.film_transparent = True
            world_flat(s)
            s.world.light_settings.distance = 0.35
            fn(random.Random(7 + row))
            e = math.radians(el)
            span = SPAN * (1.4 if row == 1 else 1.0)
            tgt = Vector((0, 0, 0.5))
            cam = ortho_camera(
                s, tgt + Vector((0, -math.cos(e), math.sin(e))) * 5, (math.pi / 2 - e, 0, 0), span
            )
            p = render_passes(s, f'tree{row}{col}')
            al = np.clip(p['alpha'], 0, 1)
            a3 = np.maximum(al, 1e-3)[..., None]
            ao = np.clip(p['ao'].mean(-1, keepdims=True) / a3, 0, 1)
            colr = np.clip(p['color'] / a3, 0, 1) * (0.30 + 0.70 * ao)
            right = np.array([1, 0, 0.0])
            up = np.array([0, math.sin(e), math.cos(e)])
            back = np.array([0, -math.cos(e), math.sin(e)])
            w = p['normal']
            vn = np.dstack([w @ right, w @ up, w @ back])
            vn = np.where(vn[..., 2:3] < 0, -vn, vn)
            # bend leaf normals toward the crown's overall shape, so the lit side reads as one volume
            yy, xx = np.mgrid[0:CELL, 0:CELL] / (CELL - 1) * 2 - 1
            cy = {0: -0.25, 1: -0.3, 2: 0.05, 3: -0.5}[row] * math.cos(e)
            dome = np.dstack(
                [
                    xx / 0.85,
                    -(yy - cy) / 0.85,
                    np.sqrt(np.clip(1 - (xx / 0.95) ** 2 - ((yy - cy) / 0.95) ** 2, 0.08, 1)),
                ]
            )
            dome /= np.linalg.norm(dome, axis=-1, keepdims=True)
            vn = vn * 0.38 + dome * 0.62
            vn /= np.maximum(np.linalg.norm(vn, axis=-1, keepdims=True), 1e-6)
            # colour bleeds outward so mip levels have no dark fringe
            import cv2

            c8 = to8(srgb(colr))
            mask = (al > 0.35).astype(np.uint8)
            fill = c8.copy()
            fill[mask == 0] = 0
            wt = mask.astype(np.float32)
            acc = cv2.GaussianBlur(fill.astype(np.float32), (0, 0), 9)
            ww = cv2.GaussianBlur(wt, (0, 0), 9)[..., None]
            mean = c8[mask > 0].mean(0) if mask.any() else np.zeros(3)
            bg = np.where(ww > 0.01, acc / np.maximum(ww, 1e-3), mean)
            c8 = np.where(mask[..., None] > 0, c8, bg.clip(0, 255)).astype(np.uint8)
            y0, x0 = row * CELL, col * CELL
            A[y0 : y0 + CELL, x0 : x0 + CELL, :3] = c8
            A[y0 : y0 + CELL, x0 : x0 + CELL, 3] = to8(al)
            N[y0 : y0 + CELL, x0 : x0 + CELL] = to8(vn * 0.5 + 0.5)
            print(f'[trees] {fn.__name__} {el}deg coverage {al.mean():.2f}', flush=True)
    save(A, '', 86, {2048: f'{OUT}/kit/1024/trees_a.webp', 1024: f'{OUT}/kit/512/trees_a.webp'})
    save(N, '', 82, {1024: f'{OUT}/kit/1024/trees_n.webp', 512: f'{OUT}/kit/512/trees_n.webp'})


if __name__ == '__main__':
    main()
