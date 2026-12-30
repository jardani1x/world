"""Kit layer 23: a forest seen from above, as a repeating 36 m tile made of the same 3D trees as the sprites.
The live map draws it wherever the satellite picture shows dense trees; single trees stand on top of it."""

from common import *
import cv2
import trees as TR

SIZE = 36.0
N = 23


def template(fn, seed):
    before = set(bpy.data.objects)
    fn(random.Random(seed))
    new = [o for o in bpy.data.objects if o not in before]
    bpy.ops.object.select_all(action='DESELECT')
    [o.select_set(True) for o in new]
    bpy.context.view_layer.objects.active = new[0]
    bpy.ops.object.convert(target='MESH')
    new = list(bpy.context.selected_objects)
    bpy.context.view_layer.objects.active = new[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    me = o.data
    me.transform(o.matrix_world)
    bpy.data.objects.remove(o)
    return me


s = reset(32, (1024, 1024))
world_flat(s)
s.world.light_settings.distance = 5.0
r = random.Random(23)
kinds = [(template(TR.broadleaf, 7 + i), 0.43) for i in range(3)] + [(template(TR.raintree, 31), 0.74)]
spots = []
for tries in range(6000):  # crowns of mixed sizes, packed so neighbours just overlap, wrapping round the tile
    k = 3 if r.random() < 0.16 else r.randrange(3)
    h = r.uniform(8, 11) if k == 3 else r.uniform(8, 16) * (1 - tries / 14000)
    R = h * kinds[k][1]
    x, y = r.uniform(0, SIZE), r.uniform(0, SIZE)
    if all(
        math.hypot((x - a + SIZE / 2) % SIZE - SIZE / 2, (y - b + SIZE / 2) % SIZE - SIZE / 2)
        > (R + q) * 0.72
        for a, b, q in spots
    ):
        spots.append((x, y, R))
        a = r.uniform(0, 6.283)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                X, Y = x + i * SIZE, y + j * SIZE
                if -R < X < SIZE + R and -R < Y < SIZE + R:
                    o = bpy.data.objects.new('t', kinds[k][0])
                    o.location = (X - SIZE / 2, Y - SIZE / 2, r.uniform(-1.5, 0) if (i, j) == (9, 9) else 0)
                    o.scale = (h, h, h)
                    o.rotation_euler = (0, 0, a)
                    s.collection.objects.link(o)
bpy.ops.mesh.primitive_plane_add(size=SIZE * 3)
bpy.context.object.data.materials.append(material('under', (0.030, 0.045, 0.016)))
ortho_camera(s, (0, 0, 60), (0, 0, 0), SIZE)
p = render_passes(s, 'canopy')
ao = np.clip(p['ao'].mean(-1, keepdims=True), 0, 1)
a = to8(srgb(np.clip(p['color'], 0, 1) * (0.12 + 0.88 * ao**1.3)))
w = p['normal'].astype(np.float32)
pad = 64
soft = cv2.GaussianBlur(np.pad(w, ((pad, pad), (pad, pad), (0, 0)), 'wrap'), (0, 0), 9)[pad:-pad, pad:-pad]
n = w * 0.35 + soft / np.maximum(np.linalg.norm(soft, axis=-1, keepdims=True), 1e-6) * 0.65
n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
b = to8(np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, np.zeros(n.shape[:2])]))
save(a, '', 82, {1024: f'{OUT}/kit/1024/a_{N:02d}.webp', 512: f'{OUT}/kit/512/a_{N:02d}.webp'})
save(b, '', 88, {512: f'{OUT}/kit/1024/b_{N:02d}.webp', 256: f'{OUT}/kit/512/b_{N:02d}.webp'})
print(f'[canopy] {len(spots)} trees, colour mean {a.mean((0, 1)).round()}', flush=True)
