"""Ground textures made of real geometry: scattered blades and stones seen from
straight above. Everything is copied across the tile edges, so tiles repeat
without a seam. blender -b -P ground.py -- grass|gravel|asphalt"""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
KIND = sys.argv[-1]; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out"); R = np.random.default_rng(7)
reset(); sc = bpy.context.scene; use_gpu(sc, 64)
SIZE = dict(grass=2.0, gravel=1.6, asphalt=1.2)[KIND]; PX = 1024
def wrapped(xy, pad):
    """indices + offsets of the copies needed around the tile"""
    I = []; O = []
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            p = xy + np.array([dx, dy]) * SIZE; k = np.all((p > -SIZE/2 - pad) & (p < SIZE/2 + pad), 1); I.append(np.nonzero(k)[0]); O.append(np.tile([dx * SIZE, dy * SIZE], (k.sum(), 1)))
    return np.concatenate(I), np.concatenate(O)
def mesh(v, tris, col, name):
    me = bpy.data.meshes.new(name); me.vertices.add(len(v)); me.vertices.foreach_set("co", v.astype(np.float32).ravel())
    me.loops.add(tris.size); me.loops.foreach_set("vertex_index", tris.astype(np.int32).ravel()); me.polygons.add(len(tris)); me.polygons.foreach_set("loop_start", np.arange(0, tris.size, 3, dtype=np.int32)); me.update()
    a = me.color_attributes.new("c", "FLOAT_COLOR", "POINT"); a.data.foreach_set("color", np.c_[col, np.ones(len(col))].astype(np.float32).ravel())
    m = material(name, rough=1); t = m.node_tree; n = t.nodes.new("ShaderNodeVertexColor"); n.layer_name = "c"; b = t.nodes["Principled BSDF"]; t.links.new(n.outputs[0], b.inputs["Base Color"]); b.inputs["Specular IOR Level"].default_value = 0
    me.materials.append(m); o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); return o
def tilenoise(p, f, seed):
    r = np.random.default_rng(seed); o = 0
    for _ in range(10):
        k = r.integers(-f, f + 1, 2); o = o + np.sin(2 * math.pi * (p @ k) / SIZE + r.uniform(0, 6.3))
    return o / 10 ** .5
def stones(n, rmin, rmax, flat, sub, cols, pad, sink):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1); bv = np.array([v.co for v in bm.verts]); bt = np.array([[v.index for v in f.verts] for f in bm.faces]); bm.free()
    xy = R.uniform(-SIZE/2, SIZE/2, (n, 2)); r = rmin * (rmax / rmin) ** (R.random(n) ** 1.8); a = R.uniform(0, 6.28, n); el = R.uniform(.62, 1, n); V = R.normal(1, .13, (24, len(bv))); vi = R.integers(0, 24, n)
    c = cols[R.integers(0, len(cols), n)] * R.normal(1, .13, (n, 1)); h = R.uniform(-sink, sink, n); I, O = wrapped(xy, pad); k = len(bv)
    s = bv[None] * V[vi[I]][:, :, None]; s = s * np.stack([r[I], r[I] * el[I], r[I] * flat], -1)[:, None]; ca, sa = np.cos(a[I])[:, None], np.sin(a[I])[:, None]
    x = s[..., 0] * ca - s[..., 1] * sa; y = s[..., 0] * sa + s[..., 1] * ca; tilt = R.normal(0, .18, (n, 2))[I]
    v = np.stack([x + (xy[I, 0] + O[:, 0])[:, None], y + (xy[I, 1] + O[:, 1])[:, None], s[..., 2] + h[I][:, None] + x * tilt[:, :1] + y * tilt[:, 1:]], -1)
    return mesh(v.reshape(-1, 3), (bt[None] + (np.arange(len(I)) * k)[:, None, None]).reshape(-1, 3), np.repeat(c[I], k, 0).clip(0, 1), "stones")
def base(col, z=0.):
    g = 160; q = np.linspace(-SIZE/2, SIZE/2, g + 1); X, Y = np.meshgrid(q, q); p = np.c_[X.ravel(), Y.ravel()]; i = (np.arange(g)[:, None] * (g + 1) + np.arange(g)).ravel()
    return mesh(np.c_[p, np.full(len(p), z)], np.r_[np.c_[i, i+1, i+g+2], np.c_[i, i+g+2, i+g+1]], np.array(col) * (1 + .22 * tilenoise(p, 3, 1))[:, None], "base")
if KIND == "grass":
    base((.035, .030, .014)); n = 95000; xy = R.uniform(-SIZE/2, SIZE/2, (n, 2)); d = tilenoise(xy, 3, 4); keep = R.random(n) < .80 + .2 * d; xy = xy[keep]; n = len(xy); d = d[keep]
    a = R.uniform(0, 6.28, n); L = R.uniform(.022, .050, n) * (1 + .15 * d); w = R.uniform(.0013, .0026, n); bend = R.uniform(.5, 1.25, n)
    pal = np.array([(.070, .135, .022), (.095, .165, .030), (.060, .110, .020), (.130, .175, .045), (.200, .185, .080)]); c = pal[R.choice(5, n, p=[.32, .30, .22, .12, .04])] * R.normal(1, .14, (n, 1)) * (1 + .13 * d)[:, None]
    I, O = wrapped(xy, .06); D = np.c_[np.cos(a), np.sin(a)][I]; S = np.c_[-D[:, 1], D[:, 0]] * w[I][:, None]; P = xy[I] + O; Lb = L[I][:, None]; B = bend[I][:, None]
    row = lambda t, k: (P + D * Lb * t * B * t, Lb[:, 0] * t * np.sqrt(np.clip(1.25 - (B[:, 0] * t * .7) ** 2, .1, 1)) * .8, S * k)
    vs = []
    for t, k in ((0, 1), (.5, .9), (1, .12)):
        p, z, s = row(t, k); vs += [np.c_[p - s, z], np.c_[p + s, z]]
    v = np.stack(vs, 1); f = np.array([[0, 1, 3], [0, 3, 2], [2, 3, 5], [2, 5, 4]]); g = np.array([.45, .45, .85, .85, 1.12, 1.12])
    mesh(v.reshape(-1, 3), (f[None] + (np.arange(len(I)) * 6)[:, None, None]).reshape(-1, 3), (c[I][:, None] * g[None, :, None]).reshape(-1, 3).clip(0, 1), "blades")
elif KIND == "gravel":
    base((.20, .16, .11), -.012); pal = np.array([(.46, .39, .29), (.52, .46, .36), (.38, .32, .24), (.58, .54, .46), (.33, .29, .24), (.50, .40, .27)])
    stones(5200, .010, .030, .62, 2, pal, .04, .006); stones(9000, .004, .010, .7, 1, pal * .9, .02, .004)
else:
    base((.030, .030, .031), .0005); pal = np.array([(.105, .104, .102), (.135, .132, .128), (.080, .080, .082), (.17, .165, .155), (.062, .062, .065), (.120, .110, .100)])
    stones(26000, .0030, .0075, .42, 1, pal, .01, .0016)
for n, p, r in ((0, (0, 0), 0),):
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); cam.data.type = "ORTHO"; cam.data.ortho_scale = SIZE; cam.location = (0, 0, 2); sc.collection.objects.link(cam); sc.camera = cam
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
sc.render.resolution_x = sc.render.resolution_y = PX; sc.cycles.use_denoising = False; sc.cycles.samples = 96; sc.cycles.max_bounces = 2
sc.view_settings.view_transform = "Raw"; sc.render.image_settings.file_format = "OPEN_EXR_MULTILAYER" if 0 else "OPEN_EXR"; sc.render.image_settings.color_depth = "32"
def shot(name):
    p = os.path.join(OUT, f"g_{KIND}_{name}.exr"); sc.render.filepath = p; bpy.ops.render.render(write_still=True); im = bpy.data.images.load(p); a = np.empty(PX * PX * 4, np.float32); im.pixels.foreach_get(a); os.makedirs(OUT, exist_ok=True); np.save(os.path.join(OUT, f"g_{KIND}_{name}.npy"), a.reshape(PX, PX, 4)[::-1, :, :3]); os.remove(p)
shot("col")
for m in bpy.data.materials:                                   # second pass: normals (and height in alpha-free third shot)
    t = m.node_tree; g = t.nodes.new("ShaderNodeNewGeometry"); e = t.nodes.new("ShaderNodeEmission"); ad = t.nodes.new("ShaderNodeVectorMath"); ad.operation = "MULTIPLY_ADD"; ad.inputs[1].default_value = (.5, .5, .5); ad.inputs[2].default_value = (.5, .5, .5)
    t.links.new(g.outputs["Normal"], ad.inputs[0]); t.links.new(ad.outputs[0], e.inputs[0]); t.links.new(e.outputs[0], next(x for x in t.nodes if x.type == "OUTPUT_MATERIAL").inputs[0])
sc.cycles.samples = 32; shot("nor"); print("DONE", KIND)
