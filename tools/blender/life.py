"""Moving things for the live map, modelled in Blender: vehicles, people, animals, birds and an airliner.
   Writes assets/photo/life/life.bin (all models in one file) and, with --sheet FILE, a contact sheet to look at.

   Frame: x forward, y up, z right, metres. Every vertex carries a colour with a code in alpha (what the map may tint or
   light up) and a "limb" (what swings: legs and arms about a pivot, wings that flap, tails that wag).
   Codes: 0 fixed · 1 main tint · 2 second tint · 3 skin · 4 hair · 5 glass · 6 headlight · 7 tail light · 8 red lamp · 9 green lamp · 10 strobe · 11 lit cabin
   Limbs: 0 none · 1 swings fore and aft about (pivot x, pivot y) · 2 wing · 3 wags sideways about pivot x · 4 bobs with the step"""
from common import *
import json, struct, sys
from mathutils import Vector, Matrix, noise
M = {}; CUR = []

# ---------------------------------------------------------------- parts
def emit(v, f, col, code=0, limb=(0, 0, 0, 0), smooth=True, bevel=0.0, colour=None):
    """v in the map's frame; faces any winding (normals are fixed by Blender)"""
    me = bpy.data.meshes.new('p'); me.from_pydata([(a, -c, b) for a, b, c in v], [], f); me.validate()
    import bmesh; bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('p', me); bpy.context.scene.collection.objects.link(o)
    if bevel: b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 1; b.limit_method = 'ANGLE'; b.angle_limit = math.radians(40)
    dg = bpy.context.evaluated_depsgraph_get(); ev = o.evaluated_get(dg); m2 = ev.to_mesh(); m2.calc_loop_triangles(); fn = [p.normal.copy() for p in m2.polygons]; vn = {}
    for p in m2.polygons:
        for k in p.vertices: vn.setdefault(k, []).append((p.normal.copy(), p.area))
    for t in m2.loop_triangles:
        for k in t.vertices:
            n = fn[t.polygon_index]
            if smooth: s = Vector((0, 0, 0)); [s.__iadd__(q * a) for q, a in vn[k] if q.dot(n) > math.cos(math.radians(42))]; n = s.normalized() if s.length else n
            c = m2.vertices[k].co; P = (c.x, c.z, -c.y); q = colour(P) if colour else (col, code); CUR.append((P, (n.x, n.z, -n.y), q[0], q[1], limb))
    ev.to_mesh_clear(); bpy.data.objects.remove(o); bpy.data.meshes.remove(me)

def loft(rings, col, code=0, caps=True, **k):
    n = len(rings[0]); v = [p for r in rings for p in r]; f = [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(rings) - 1) for j in range(n)]
    if caps: f += [tuple(range(n)), tuple(range((len(rings) - 1) * n, len(rings) * n))]
    emit(v, f, col, code, **k)
def ell_x(x, y, ry, rz, n=10, z=0.0): return [(x, y + ry * math.sin(6.2832 * i / n), z + rz * math.cos(6.2832 * i / n)) for i in range(n)]  # an ellipse across the forward axis
def ell_y(y, x, rx, rz, n=10, z=0.0): return [(x + rx * math.cos(6.2832 * i / n), y, z + rz * math.sin(6.2832 * i / n)) for i in range(n)]
def ball(c, r, col, code=0, n=10, m=6, **k):
    loft([ell_y(c[1] - r[1] * math.cos(math.pi * i / m), c[0], max(r[0] * math.sin(math.pi * i / m), 1e-3), max(r[2] * math.sin(math.pi * i / m), 1e-3), n, c[2]) for i in range(m + 1)], col, code, **k)
def rod(a, b, ra, rb, col, code=0, n=6, **k):
    a, b = Vector(a), Vector(b); d = (b - a).normalized(); u = d.orthogonal().normalized(); w = d.cross(u); loft([[tuple(p + (u * math.cos(6.2832 * i / n) + w * math.sin(6.2832 * i / n)) * r) for i in range(n)] for p, r in ((a, ra), (b, rb))], col, code, **k)
def box(x0, x1, y0, y1, z0, z1, col, code=0, bevel=0.0, **k):
    emit([(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)], [(0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)], col, code, smooth=False, bevel=bevel, **k)
def model(name):
    def deco(fn):
        CUR.clear(); fn(); M[name] = list(CUR); print(f'[life] {name}: {len(CUR) // 3} triangles', flush=True); return fn
    return deco

RUBBER, HUB, TRIM, GLASS, LAMP, TAIL = (.035, .035, .04), (.50, .51, .53), (.05, .05, .055), (.05, .065, .075), (.95, .95, .90), (.55, .02, .02)
reset(16, (64, 64))

# ---------------------------------------------------------------- vehicles
def section(x, y0, y1, hw, r=0.10, tuck=0.06):  # one slice of a car body: rounded box, a little narrower at the sill
    return [(x, y0, -hw + tuck), (x, y0 + (y1 - y0) * .38, -hw), (x, y1 - r, -hw + r * .25), (x, y1, -hw + r * 1.6), (x, y1, hw - r * 1.6), (x, y1 - r, hw - r * .25), (x, y0 + (y1 - y0) * .38, hw), (x, y0, hw - tuck)]
def wheel(x, z, r, w=.20):
    s = 1 if z > 0 else -1; rod((x, r, z - s * w), (x, r, z), r, r, RUBBER, n=12, smooth=True); rod((x, r, z - s * .01), (x, r, z + s * .012), r * .60, r * .55, HUB, n=8)
def lamps(xf, xr, y, hw, dy=.07, w=.17):
    for s in (-1, 1): box(xf - .05, xf + .012, y - dy, y + dy, min(s * hw, s * (hw - w * 2)), max(s * hw, s * (hw - w * 2)), LAMP, 6); box(xr - .012, xr + .05, y - dy + .08, y + dy + .10, min(s * hw, s * (hw - w * 1.7)), max(s * hw, s * (hw - w * 1.7)), TAIL, 7)
def car(L, W, H, hood, belt, nose, a_front, r_front, r_rear, a_rear, tail, wr=.32, sill=.20):
    """stations from the rear: tail height, rear glass base, roof rear, roof front, windscreen base"""
    h, hw = L / 2, W / 2; loft([section(-h, sill + .12, tail - .10, hw - .13), section(-h + .12, sill, tail - .02, hw - .04), section(a_rear, sill, max(tail, belt), hw), section(a_front, sill, belt, hw), section(h - nose * .45, sill, hood, hw - .02), section(h - .16, sill + .02, hood - .10, hw - .09), section(h, sill + .12, hood - .22, hw - .20)], (1, 1, 1), 1)
    gl = lambda x, y, k: [(x, y, -k), (x, y, k)]; b = belt - .02; tw = hw - .24; sw = hw - .05
    loft([[(a_rear, b, -sw), (r_rear, H - .05, -tw), (r_rear, H - .05, tw), (a_rear, b, sw)], [(a_front, b, -sw), (r_front, H - .05, -tw), (r_front, H - .05, tw), (a_front, b, sw)]], GLASS, 5, smooth=False)
    loft([[(x, y0, -k), (x, y1, -k + .10), (x, y1, k - .10), (x, y0, k)] for x, y0, y1, k in ((r_rear - .10, H - .11, H - .08, tw - .02), (r_rear + .08, H - .07, H, tw + .015), (r_front - .10, H - .07, H, tw + .015), (r_front + .12, H - .12, H - .09, tw - .02))], (1, 1, 1), 1)
    mid = (a_front + a_rear) / 2 + .05
    for s in (-1, 1):
        emit([(mid - .05, b, s * (sw + .012)), (mid + .05, b, s * (sw + .012)), (mid + .05, H - .04, s * (tw + .012)), (mid - .05, H - .04, s * (tw + .012))], [(0, 1, 2, 3)], TRIM, 0, smooth=False); box(a_front - .28, a_front - .12, belt - .02, belt + .12, min(s * (hw - .02), s * (hw + .15)), max(s * (hw - .02), s * (hw + .15)), (1, 1, 1), 1)
        for x in (-L * .295, L * .305): wheel(x, s * (hw + .005), wr); rod((x, wr + .02, s * (hw - .10)), (x, wr + .02, s * (hw - .004)), wr + .07, wr + .07, TRIM, n=12)
    lamps(h - .06, -h + .05, hood - .24, hw - .10); box(h - .06, h + .01, sill + .06, sill + .22, -hw + .35, hw - .35, TRIM); box(-h - .01, -h + .06, sill + .02, sill + .16, -hw + .25, hw - .25, TRIM)

@model('sedan')
def _(): car(4.65, 1.82, 1.45, .88, .94, 1.0, 1.02, .28, -.92, -1.62, .98)
@model('hatch')
def _(): car(4.05, 1.76, 1.52, .92, .97, .8, 1.02, .34, -1.30, -1.78, .99, wr=.31)
@model('suv')
def _(): car(4.70, 1.92, 1.72, 1.06, 1.10, .9, .98, .36, -1.62, -2.08, 1.12, wr=.37, sill=.27)

@model('van')
def _():
    loft([section(-2.6, .34, 2.02, .88, .14), section(-2.5, .28, 2.10, .95, .16), section(.95, .28, 2.10, .95, .16), section(1.35, .28, 1.98, .93, .16), section(2.12, .28, 1.12, .92, .12), section(2.52, .34, .96, .80, .10)], (1, 1, 1), 1)
    emit([(1.38, 1.90, -.74), (1.38, 1.90, .74), (2.10, 1.17, .84), (2.10, 1.17, -.84)], [(0, 1, 2, 3)], GLASS, 5, smooth=False)
    emit([(1.42, 1.93, -.76), (1.42, 1.93, .76), (2.15, 1.18, .86), (2.15, 1.18, -.86)], [(0, 1, 2, 3)], GLASS, 5, smooth=False)
    for s in (-1, 1): emit([(.55, 1.15, s * .962), (1.62, 1.15, s * .945), (1.28, 1.80, s * .930), (.55, 1.80, s * .955)], [(0, 1, 2, 3)], GLASS, 5, smooth=False); [wheel(x, s * .955, .33) for x in (-1.55, 1.55)]; [rod((x, .35, s * .86), (x, .35, s * .953), .41, .41, TRIM, n=12) for x in (-1.55, 1.55)]
    lamps(2.46, -2.56, .84, .84); box(-2.62, -2.60, 1.25, 1.85, -.72, .72, GLASS, 5)

@model('truck')
def _():
    box(1.55, 3.15, .55, 2.35, -1.02, 1.02, (1, 1, 1), 1, bevel=.10); box(3.14, 3.17, 1.42, 2.15, -.90, .90, GLASS, 5); [box(2.0, 2.85, 1.45, 2.12, min(s * 1.0, s * 1.03), max(s * 1.0, s * 1.03), GLASS, 5) for s in (-1, 1)]
    box(-3.35, 1.42, .95, 3.05, -1.12, 1.12, (.78, .79, .80), 2, bevel=.03); box(-3.3, 3.0, .50, .86, -.55, .55, TRIM); [wheel(x, s * 1.05, .42, .3) for x in (-2.2, 2.3) for s in (-1, 1)]; lamps(3.10, -3.33, .80, .95); box(3.13, 3.2, .45, .75, -1.0, 1.0, TRIM)

def bus(L, H, bands, W=2.5):
    h, hw = L / 2, W / 2; loft([section(-h, .40, H - .10, hw - .10, .16), section(-h + .14, .32, H, hw, .18), section(h - .22, .32, H, hw, .18), section(h, .42, H - .14, hw - .10, .16)], (1, 1, 1), 1); box(-h + .3, h - .3, .33, .62, -hw - .005, hw + .005, (.86, .87, .88), 2)
    for y0, y1 in bands:
        for s in (-1, 1): box(-h + .35, h - .45, y0, y1, min(s * (hw - .02), s * (hw + .012)), max(s * (hw - .02), s * (hw + .012)), GLASS, 11); [box(x - .035, x + .035, y0, y1, min(s * hw, s * (hw + .02)), max(s * hw, s * (hw + .02)), TRIM) for x in np.arange(-h + 1.7, h - 1.2, 1.55)]
        box(h - .05, h + .012, y0 - .25 if y0 < 1.5 else y0, y1, -hw + .22, hw - .22, GLASS, 5); box(-h - .012, -h + .05, y0 + .1, y1, -hw + .35, hw - .35, GLASS, 5)
    box(h - .03, h + .02, bands[-1][1] + .06, bands[-1][1] + .30, -.75, .75, (.95, .55, .10), 6); [wheel(x, s * (hw + .005), .48, .3) for x in (-h * .52, h * .56) for s in (-1, 1)]; lamps(h - .04, -h + .04, .82, hw - .14, .09, .20); box(-h * .2, h * .1, H, H + .16, -.8, .8, (.80, .81, .82), 0, bevel=.05)
@model('bus')
def _(): bus(11.6, 3.05, [(1.35, 2.45)])
@model('bus2')
def _(): bus(11.4, 4.35, [(1.30, 2.10), (2.95, 3.75)])

@model('motorbike')
def _():
    [rod((x, .30, -.055), (x, .30, .055), .30, .30, RUBBER, n=12) for x in (-.62, .66)]; loft([ell_x(-.70, .74, .07, .10, 8), ell_x(-.30, .66, .16, .14, 8), ell_x(.12, .72, .18, .16, 8), ell_x(.42, .80, .12, .10, 8)], (1, 1, 1), 1); rod((.66, .30, 0), (.42, 1.02, 0), .05, .04, HUB); rod((.40, 1.02, -.34), (.40, 1.02, .34), .022, .022, TRIM); ball((.58, .84, 0), (.08, .09, .10), LAMP, 6, 8, 4); box(-.98, -.90, .66, .74, -.07, .07, TAIL, 7); box(-.30, .28, .20, .48, -.14, .14, TRIM, 0, .03)
    box(-1.0, -.52, .84, 1.24, -.24, .24, (.10, .62, .36), 2, .04)  # delivery box
    loft([ell_y(.80, -.14, .17, .19), ell_y(1.05, -.06, .14, .17), ell_y(1.30, .06, .13, .20), ell_y(1.42, .10, .06, .08)], (.2, .2, .22), 2); ball((.16, 1.56, 0), (.14, .15, .13), (.9, .9, .9), 1, 10, 6); box(.24, .30, 1.50, 1.60, -.09, .09, GLASS, 5)
    for s in (-1, 1): rod((.06, 1.34, s * .20), (.14, 1.08, s * .27), .05, .045, (.2, .2, .22), 2); rod((.14, 1.08, s * .27), (.40, 1.03, s * .28), .042, .035, (1, 1, 1), 3); rod((-.10, .82, s * .12), (.26, .78, s * .20), .085, .065, (.10, .12, .18)); rod((.26, .78, s * .20), (.10, .30, s * .19), .06, .045, (.10, .12, .18)); ball((.15, .27, s * .19), (.13, .05, .05), RUBBER, 0, 6, 4)

# ---------------------------------------------------------------- people, 1.72 m
def person(dress=False, hair_long=False, pack=False, cap=False):
    skin, SH, TR = (1, 1, 1), 1, 2
    for s in (-1, 1):
        L = (1, 1.0 * s, 0, .90); w = .088 * s
        if dress: rod((0, .62, w), (0, .09, w), .056, .038, skin, 3, 7, limb=L)
        else: rod((0, .93, w * .95), (0, .50, w), .092, .064, skin, TR, 8, limb=L); rod((0, .52, w), (0, .08, w), .066, .050, skin, TR, 8, limb=L)
        ball((.045, .045, w), (.125, .048, .048), (.10, .10, .11) if not dress else (.55, .42, .36), 0, 8, 4, limb=L)
        A = (1, -.75 * s, 0, 1.40); a = .205 * s; rod((0, 1.42, a * .93), (.01, 1.16, a * 1.12), .058, .046, skin, SH, 7, limb=A); rod((.01, 1.17, a * 1.12), (.06, .88, a * 1.16), .038, .030, skin, 3, 6, limb=A); ball((.07, .83, a * 1.16), (.038, .055, .026), skin, 3, 6, 4, limb=A)
    B = (4, 0, 0, 0)
    if dress: loft([ell_y(.60, 0, .20, .23, 12), ell_y(.80, 0, .165, .195, 12), ell_y(1.04, 0, .105, .135, 12), ell_y(1.28, .01, .125, .165, 12), ell_y(1.42, 0, .085, .175, 12), ell_y(1.47, 0, .050, .065, 12)], skin, SH, limb=B)
    else: loft([ell_y(.86, 0, .118, .160, 12), ell_y(1.00, 0, .115, .150, 12), ell_y(1.28, .012, .130, .180, 12), ell_y(1.41, 0, .095, .192, 12), ell_y(1.475, 0, .055, .075, 12)], skin, SH, limb=B)
    rod((0, 1.45, 0), (.012, 1.54, 0), .046, .044, skin, 3, 8, limb=B); ball((.018, 1.615, 0), (.092, .118, .078), skin, 3, 12, 8, limb=B); hair = (1, 1, 1)
    loft([ell_y(1.735 - .125 * (1 - math.cos(t)), -.012 - .012 * t, .102 * math.sin(max(t, .12)), .090 * math.sin(max(t, .12)), 12) for t in (0, .45, .9, 1.35)], hair, 4, limb=B)
    if hair_long: loft([ell_y(1.64, -.055, .055, .082, 8), ell_y(1.50, -.070, .045, .080, 8), ell_y(1.38, -.085, .028, .060, 8)], hair, 4, limb=B)
    if cap: loft([ell_y(1.665, 0, .104, .092, 10), ell_y(1.725, -.005, .085, .075, 10), ell_y(1.750, -.005, .03, .03, 10)], skin, TR, limb=B); box(.08, .19, 1.660, 1.675, -.07, .07, skin, TR, limb=B)
    if pack: box(-.27, -.10, 1.02, 1.42, -.14, .14, (.16, .20, .30), 0, .04, limb=B)
@model('man')
def _(): person()
@model('woman')
def _(): person(dress=True, hair_long=True)
@model('student')
def _(): person(pack=True, cap=True)

# ---------------------------------------------------------------- four legs
def beast(L, H, leg, girth, neck, head, ear, tail, hoof=(.06, .05, .05), patch=None, muzzle=(.10, .08, .07), woolly=False, horns=False):
    """L body length, H height at the back, leg length, girth (half height, half width), neck (dx, dy, r), head (len, r)"""
    x0, x1 = -L / 2, L / 2; y = H - girth[0]; gy, gz = girth; col = (1, 1, 1); B = (4, 0, 0, 0)
    def paint(p):
        if patch and noise.noise(Vector((p[0] * patch[0] + 3, p[1] * patch[0], p[2] * patch[0]))) > patch[1]: return patch[2], 0
        return col, 1
    bump = (lambda i: 1.0 + .07 * (i % 2)) if woolly else (lambda i: 1.0); st = [(x0, .45, .02), (x0 + L * .08, .84, .0), (x0 + L * .3, 1.0, -.01), (x0 + L * .6, .98, -.02), (x0 + L * .85, 1.0, .0), (x1, .55, .03)]
    loft([ell_x(x, y + d, gy * k * bump(i), gz * k * bump(i), 12) for i, (x, k, d) in enumerate(st)], col, 1, colour=paint, limb=B); nx, ny, nr = neck; hx, hy = x1 - .02 + nx, y + ny
    loft([[(a + p[0], b + p[1], p[2]) for p in ell_x(0, 0, r, r * .8, 9)] for a, b, r in ((x1 - L * .14, y + gy * .25, gy * .80), (x1 + nx * .45, y + ny * .55, nr * 1.15), (hx, hy, nr))], col, 1, colour=paint, limb=B)
    hl, hr = head; loft([ell_x(hx - hl * .28, hy + .01, hr * .75, hr * .70, 9), ell_x(hx + hl * .10, hy + .01, hr, hr * .86, 9), ell_x(hx + hl * .50, hy - hr * .25, hr * .62, hr * .55, 9)], col if not woolly else muzzle, 1 if not woolly else 0, limb=B); loft([ell_x(hx + hl * .46, hy - hr * .28, hr * .60, hr * .54, 8), ell_x(hx + hl * .82, hy - hr * .42, hr * .40, hr * .38, 8)], muzzle, 0, limb=B)
    for s in (-1, 1):
        er, up = ear; emit([(hx - hl * .20, hy + hr * .55, s * hr * .45), (hx + hl * .02, hy + hr * .55, s * hr * .62), (hx - hl * .12, hy + hr * (.55 + up), s * hr * (.70 + er))], [(0, 1, 2)], col, 1, smooth=False, limb=B); ball((hx + hl * .22, hy + hr * .28, s * hr * .74), (hr * .10,) * 3, (.01, .01, .01), 0, 5, 4, limb=B)
        if horns: rod((hx - hl * .05, hy + hr * .8, s * hr * .4), (hx - hl * .25, hy + hr * 2.6, s * hr * 1.5), .018, .008, (.55, .45, .32), limb=B); rod((hx - hl * .14, hy + hr * 1.6, s * hr * .9), (hx + hl * .20, hy + hr * 2.4, s * hr * 1.3), .012, .006, (.55, .45, .32), limb=B)
        for x, ph in ((x0 + L * .12, s), (x1 - L * .14, -s)):
            r = gz * .34; z = s * gz * .58; G = (1, .9 * ph, x, leg + gy * .4); rod((x, leg + gy * .55, z), (x + .01, leg * .52, z), r * 1.25, r * .72, col, 1, 6, limb=G); rod((x + .01, leg * .54, z), (x, .05, z), r * .72, r * .55, col if not woolly else muzzle, 1 if not woolly else 0, 6, limb=G); ball((x + r * .3, .035, z), (r * .9, .04, r * .7), hoof, 0, 6, 4, limb=G)
    tl, tr, drop = tail; T = (3, .5, x0, 0); rod((x0 + .02, y + gy * .45, 0), (x0 - tl * .55, y + gy * .45 - drop * .4 + .02, 0), tr, tr * .85, col, 1, 6, limb=T); rod((x0 - tl * .55, y + gy * .45 - drop * .4 + .02, 0), (x0 - tl * .75, y + gy * .45 - drop, 0), tr * .85, tr * .45, col, 1, 6, limb=T)
@model('dog')
def _(): beast(.52, .52, .27, (.115, .095), (.12, .16, .070), (.20, .078), (.10, .8), (.30, .025, -.12), hoof=(.75, .72, .68), muzzle=(.12, .09, .07))
@model('cat')
def _(): beast(.34, .27, .14, (.070, .055), (.05, .075, .040), (.09, .050), (.05, 1.15), (.34, .014, -.10), hoof=(.85, .82, .78), muzzle=(.80, .74, .68))
@model('cow')
def _(): beast(1.55, 1.42, .70, (.37, .31), (.30, .16, .19), (.48, .165), (1.1, .1), (.18, .030, .75), patch=(1.7, .04, (.045, .035, .03)), muzzle=(.62, .45, .40))
@model('sheep')
def _(): beast(.92, .80, .33, (.25, .23), (.13, .12, .13), (.24, .085), (.9, .05), (.08, .035, .12), muzzle=(.10, .09, .085), woolly=True)
@model('deer')
def _(): beast(1.05, .98, .55, (.21, .16), (.24, .34, .075), (.28, .085), (.6, .9), (.10, .03, .08), muzzle=(.08, .06, .05), horns=True)

@model('fowl')  # red junglefowl, common in Singapore's parks
def _():
    B = (4, 0, 0, 0); loft([ell_x(-.15, .25, .045, .035, 8), ell_x(-.07, .22, .085, .070, 8), ell_x(.05, .21, .085, .070, 8), ell_x(.13, .25, .045, .038, 8)], (.42, .13, .04), 1, limb=B); loft([ell_x(.09, .24, .055, .045, 7), ell_x(.15, .34, .032, .028, 7), ell_x(.16, .385, .026, .023, 7)], (.70, .32, .06), 0, limb=B); ball((.175, .395, 0), (.033, .028, .022), (.55, .06, .05), 0, 7, 5, limb=B)
    emit([(.15, .415, 0), (.215, .415, 0), (.20, .46, 0), (.17, .455, 0)], [(0, 1, 2, 3)], (.75, .03, .03), 0, smooth=False, limb=B); rod((.20, .392, 0), (.235, .385, 0), .010, .003, (.75, .55, .20), limb=B)
    for a in (-.35, 0, .35): emit([(-.12, .26, .02 * a), (-.30, .43 + .02 * a, .06 * a), (-.40, .34 - .10 * abs(a), .12 * a), (-.30, .27, .08 * a)], [(0, 1, 2, 3)], (.03, .10, .08), 0, smooth=False, limb=B)
    for s in (-1, 1): rod((.01, .16, s * .035), (.015, .015, s * .038), .012, .009, (.45, .38, .28), 0, 5, limb=(1, s, .01, .16)); box(-.02, .06, 0, .012, s * .038 - .02, s * .038 + .02, (.45, .38, .28), limb=(1, s, .01, .16))

@model('bird')  # wingspan 1 m; the map scales it to the species
def _():
    loft([ell_x(-.17, .0, .012, .020, 7), ell_x(-.08, .0, .040, .042, 7), ell_x(.05, .0, .050, .048, 7), ell_x(.15, .012, .030, .028, 7), ell_x(.20, .02, .028, .025, 7), ell_x(.235, .015, .006, .006, 7)], (1, 1, 1), 1); emit([(-.13, .0, -.02), (-.13, .0, .02), (-.27, .0, .055), (-.27, .0, -.055)], [(0, 1, 2, 3)], (1, 1, 1), 2, smooth=False); rod((.225, .016, 0), (.275, .008, 0), .009, .002, (.75, .50, .12), 0, 5)
    st = [(.03, .10, -.08), (.12, .125, -.075), (.22, .13, -.07), (.33, .095, -.085), (.42, .045, -.10), (.50, -.03, -.115)]
    for s in (-1, 1): v = [q for z, a, b in st for q in ((a, .02, s * z), (b, .015, s * z))]; emit(v, [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(5)], (1, 1, 1), 1, limb=(2, 1, 0, 0), smooth=False, colour=lambda p: ((1, 1, 1), 2 if abs(p[2]) > .40 else 1))

@model('airliner')  # 37.6 m long, 35.8 m span: the size of a common single-aisle jet, no real airline's colours
def _():
    WH = (.88, .89, .91); st = [(-18.8, .95, .25, .22), (-17.2, .78, .70, .62), (-13.5, .32, 1.45, 1.40), (-9, .05, 1.95, 1.95), (0, 0, 1.98, 1.98), (10, 0, 1.98, 1.98), (14.2, -.06, 1.88, 1.86), (16.6, -.28, 1.42, 1.38), (18.0, -.52, .82, .78), (18.75, -.66, .15, .14)]
    loft([ell_x(x, y, a, b, 16) for x, y, a, b in st], WH, 0, colour=lambda p: ((1, 1, 1), 1) if p[0] < -9.5 - p[1] * 1.2 else ((.62, .64, .67), 0) if p[1] < -1.2 else (WH, 0))
    for s in (-1, 1):
        box(-11.5, 13.6, .42, .74, min(s * 1.90, s * 1.985), max(s * 1.90, s * 1.985), (.06, .07, .09), 11)
        def wing(sec, col, code=0): loft([[(xl, y, z), (xl - c * .35, y + t, z), (xl - c, y, z), (xl - c * .35, y - t * .6, z)] for xl, c, y, z, t in sec], col, code)
        wing([(3.9, 7.0, -1.0, s * 1.5, .42), (.4, 4.0, -.55, s * 6.2, .26), (-4.6, 1.7, .35, s * 16.4, .10)], (.70, .72, .74)); wing([(-4.6, 1.7, .35, s * 16.4, .10), (-5.6, 1.0, 1.0, s * 17.2, .06), (-6.6, .55, 2.6, s * 17.7, .04)], (1, 1, 1), 1); wing([(-14.2, 3.4, .85, s * .5, .16), (-17.4, 1.3, 1.25, s * 6.2, .07)], WH)
        loft([ell_x(x, -1.85, r, r, 14, s * 5.75) for x, r in ((-1.2, .55), (.2, .95), (2.4, 1.08), (3.5, 1.02))], (1, 1, 1), 2); loft([ell_x(x, -1.85, r, r, 14, s * 5.75) for x, r in ((3.46, .92), (3.53, .92))], (.03, .03, .035)); box(-.4, 2.2, -1.2, -.5, s * 5.75 - .12, s * 5.75 + .12, WH); ball((-4.6, .42, s * 16.9), (.22, .18, .22), (.9, .05, .05) if s < 0 else (.05, .8, .2), 8 if s < 0 else 9, 6, 4)
    loft([[(xl, y, -t), (xl, y, t), (xl - c, y, t * .4), (xl - c, y, -t * .4)] for xl, c, y, t in ((-11.0, 6.4, 1.3, .20), (-15.3, 3.0, 7.6, .08))], (1, 1, 1), 1, smooth=False); emit([(17.35, .22, -.85), (17.35, .22, .85), (16.35, .78, 1.05), (16.35, .78, -1.05)], [(0, 1, 2, 3)], (.03, .035, .045), 5, smooth=False); ball((-18.75, .95, 0), (.22, .18, .18), (1, 1, 1), 10, 6, 4); ball((1.0, 2.0, 0), (.25, .14, .2), (.9, .1, .08), 8, 6, 4); box(4.4, 4.7, -1.5, -1.1, -1.9, 1.9, LAMP, 6)

# ---------------------------------------------------------------- one compact file
def pack():
    head, blob = [], bytearray()
    for name, c in M.items():
        P = np.array([q[0] for q in c], np.float32); S = float(np.abs(P).max()); N = np.array([q[1] for q in c]); C = np.array([(*srgb(np.array(q[2], float)), q[3]) for q in c]); L = np.array([q[4] for q in c], float)
        rec = np.zeros(len(c), [('p', '<i2', 3), ('x', '<i2'), ('n', 'i1', 4), ('c', 'u1', 4), ('l', '<i2', 4)]); rec['p'] = np.round(P / S * 32767); rec['n'][:, :3] = np.round(N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6) * 127); rec['c'][:, :3] = np.round(C[:, :3] * 255); rec['c'][:, 3] = C[:, 3]
        rec['l'][:, 0] = L[:, 0]; rec['l'][:, 1] = np.round(L[:, 1] * 1000); rec['l'][:, 2] = np.round(L[:, 2] / S * 32767); rec['l'][:, 3] = np.round(L[:, 3] / S * 32767); u, inv = np.unique(rec, return_inverse=True); inv = inv.reshape(-1)
        assert len(u) < 65536; v0 = len(blob); blob += u.tobytes(); i0 = len(blob); blob += inv.astype('<u2').tobytes(); blob += b'\0' * (-len(blob) % 4); lo, hi = P.min(0), P.max(0); head.append({'name': name, 'scale': S, 'v': v0, 'verts': len(u), 'i': i0, 'tris': len(c) // 3, 'min': [round(float(q), 3) for q in lo], 'max': [round(float(q), 3) for q in hi]})
    j = json.dumps({'stride': 24, 'models': head}, separators=(',', ':')).encode(); j += b' ' * (-(len(j) + 8) % 4); os.makedirs(f'{OUT}/life', exist_ok=True)
    with open(f'{OUT}/life/life.bin', 'wb') as f: f.write(b'LIFE' + struct.pack('<I', len(j)) + j + blob)
    print(f'[life] {len(M)} models, {sum(len(c) for c in M.values()) // 3} triangles, {os.path.getsize(OUT + "/life/life.bin") // 1024} KB', flush=True)

def sheet(path):
    s = reset(24, (1800, 1000)); world_flat(s, 0.9, (.75, .85, 1.0)); L = bpy.data.lights.new('s', 'SUN'); L.energy = 3; L.angle = .02; o = bpy.data.objects.new('s', L); o.rotation_euler = (.7, .25, .9); s.collection.objects.link(o); s.view_settings.view_transform = 'AgX'
    T1 = {'sedan': (.05, .12, .30), 'hatch': (.45, .04, .04), 'suv': (.80, .80, .80), 'van': (.85, .85, .85), 'truck': (.75, .78, .8), 'bus': (.30, .55, .16), 'bus2': (.30, .55, .16), 'motorbike': (.03, .03, .035), 'man': (.10, .22, .42), 'woman': (.62, .22, .24), 'student': (.80, .78, .70), 'dog': (.45, .26, .11), 'cat': (.50, .24, .08), 'cow': (.80, .77, .72), 'sheep': (.72, .68, .60), 'deer': (.33, .18, .08), 'fowl': (.42, .13, .04), 'bird': (.85, .85, .85), 'airliner': (.10, .25, .45)}; T2 = {'bus': (.86, .86, .86), 'bus2': (.86, .86, .86), 'bird': (.05, .05, .05), 'man': (.07, .08, .12), 'student': (.10, .12, .18), 'truck': (.78, .78, .78), 'motorbike': (.10, .45, .25), 'airliner': (.75, .75, .78)}
    slots = [('bus2', 1, 5.5), ('bus', 1, 5.5), ('truck', 1.4, 5.2), ('van', 1.5, 4.8), ('suv', 1.6, 4.6), ('sedan', 1.6, 4.6), ('hatch', 1.6, 4.6), ('motorbike', 3, 4.6), ('man', 3.4, 3.8), ('woman', 3.4, 3.8), ('student', 3.4, 3.8), ('dog', 6, 4.2), ('cat', 8, 4.2), ('cow', 2.6, 4.6), ('sheep', 4, 4.4), ('deer', 3, 4.4), ('fowl', 9, 4.2), ('bird', 5, 5), ('airliner', .16, 6.5)]
    for k, (name, sc, _) in enumerate(slots):
        c = M[name]; me = bpy.data.meshes.new(name); me.from_pydata([(p[0][0], -p[0][2], p[0][1]) for p in c], [], [(i, i + 1, i + 2) for i in range(0, len(c), 3)]); at = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        for i, q in enumerate(c): t = {1: T1[name], 2: T2.get(name, (.2, .2, .2)), 3: (.55, .33, .22), 4: (.03, .02, .015)}.get(q[3]); at.data[i].color = (*(t if t and q[3] in (3, 4) else tuple(a * b for a, b in zip(t, q[2])) if t and name in ('cow',) and False else t if t else q[2]), 1)
        me.normals_split_custom_set_from_vertices([(q[1][0], -q[1][2], q[1][1]) for q in c]); m = bpy.data.materials.new(name); nt = NT(m.node_tree); m.node_tree.nodes.clear(); nt.n('ShaderNodeOutputMaterial', {0: nt.n('ShaderNodeBsdfPrincipled', {'Base Color': nt.n('ShaderNodeAttribute', attribute_name='Col').outputs['Color'], 'Roughness': .45}).outputs[0]}); me.materials.append(m)
        o = bpy.data.objects.new(name, me); col, row = k % 7, k // 7; o.location = (row * -11.0, (3 - col) * 8.4, 1.5 if name == 'airliner' else 2 if name == 'bird' else 0); o.scale = (sc,) * 3; o.rotation_euler = (0, 0, math.radians(-38)); s.collection.objects.link(o)
    bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, -.02)); g = bpy.data.materials.new('g'); nt = NT(g.node_tree); g.node_tree.nodes.clear(); nt.n('ShaderNodeOutputMaterial', {0: nt.n('ShaderNodeBsdfDiffuse', {0: (.30, .31, .32, 1)}).outputs[0]}); bpy.context.object.data.materials.append(g)
    c = bpy.data.cameras.new('c'); c.type = 'ORTHO'; c.ortho_scale = 62; o = bpy.data.objects.new('c', c); at = Vector((-10.5, 0, 2)); d = Vector((1, 0, .72)).normalized(); o.location = at + d * 90; o.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler(); c.clip_end = 400; s.collection.objects.link(o); s.camera = o; s.render.image_settings.file_format = 'PNG'; s.render.filepath = path; bpy.ops.render.render(write_still=True)

pack()
if '--sheet' in sys.argv: sheet(sys.argv[sys.argv.index('--sheet') + 1])
