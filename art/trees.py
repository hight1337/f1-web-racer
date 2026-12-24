"""Leaf clusters, trees built from them, and flat far-away pictures of each tree."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out"); R = np.random.default_rng(12); reset(); sc = bpy.context.scene; use_gpu(sc, 48)
sc.render.film_transparent = True; sc.view_settings.view_transform = "Raw"; sc.cycles.use_denoising = False
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); cam.data.type = "ORTHO"; sc.collection.objects.link(cam); sc.camera = cam; cam.data.clip_end = 500
def render(name, loc, rot, scale, w, h):
    cam.location = loc; cam.rotation_euler = rot; cam.data.ortho_scale = scale; sc.render.resolution_x, sc.render.resolution_y = w, h; p = os.path.join(OUT, name + ".exr")
    sc.render.image_settings.file_format = "OPEN_EXR"; sc.render.image_settings.color_mode = "RGBA"; sc.render.filepath = p; bpy.ops.render.render(write_still=True); im = bpy.data.images.load(p); a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); np.save(os.path.join(OUT, name + ".npy"), a.reshape(h, w, 4)[::-1])
def shade_mat(name, attr):
    """flat colour times ambient occlusion: light itself is added in the game"""
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); a = t.nodes.new("ShaderNodeVertexColor"); a.layer_name = attr; ao = t.nodes.new("ShaderNodeAmbientOcclusion"); ao.inputs["Distance"].default_value = .25; ao.samples = 8
    e = t.nodes.new("ShaderNodeEmission"); o = t.nodes.new("ShaderNodeOutputMaterial"); mx = t.nodes.new("ShaderNodeVectorMath"); mx.operation = "MULTIPLY"; pw = t.nodes.new("ShaderNodeMath"); pw.operation = "POWER"; pw.inputs[1].default_value = .8
    t.links.new(a.outputs[0], mx.inputs[0]); t.links.new(ao.outputs["AO"], pw.inputs[0]); t.links.new(pw.outputs[0], mx.inputs[1]); t.links.new(mx.outputs[0], e.inputs[0]); t.links.new(e.outputs[0], o.inputs[0]); return m
def add(v, f, col, name, mat):
    o = obj_from(v, f, name, mat); return o
LM = shade_mat("leaf", "c"); objs = []
def cluster(cx, cy, n, size, pal, narrow):
    V = []; F = []; C = []
    for _ in range(n):
        r = math.sqrt(R.random()) * .42; a = R.uniform(0, 6.28); p = np.array([cx + r * math.cos(a), cy + r * math.sin(a) * .95, R.uniform(-.12, .12) - r * .25]); d = a + R.normal(0, .7); L = size * R.uniform(.7, 1.25); w = L * narrow * R.uniform(.8, 1.1); tz = R.uniform(-.6, .5)
        D = np.array([math.cos(d), math.sin(d), tz]); D /= np.linalg.norm(D); S = np.cross(D, [0, 0, 1]); S /= np.linalg.norm(S); up = np.cross(S, D); S = S * math.cos(R.normal(0, .5)) + up * R.normal(0, .35); i = len(V); c = pal[R.integers(len(pal))] * R.normal(1, .16)
        for t, k in ((0, 0.05), (.3, .8), (.6, 1), (.85, .55), (1, .02)):
            q = p + D * L * t - np.array([0, 0, .25 * L * t * t]); V += [q - S * w * k + up * .12 * w * k, q, q + S * w * k + up * .12 * w * k]; C += [c * .92, c * 1.18, c * .92]
        for k in range(4): F += [(i + k*3, i + k*3 + 1, i + k*3 + 4, i + k*3 + 3), (i + k*3 + 1, i + k*3 + 2, i + k*3 + 5, i + k*3 + 4)]
    for _ in range(9):
        a = R.uniform(0, 6.28); i = len(V); b = np.array([math.cos(a), math.sin(a), 0]) * .40; s = np.array([-math.sin(a), math.cos(a), 0]) * .004; o = np.array([cx, cy, -.1]); V += [o - s * 2, o + s * 2, o + b + s, o + b - s]; C += [np.array([.09, .065, .04])] * 4; F.append((i, i+1, i+2, i+3))
    me = bpy.data.meshes.new("cl"); me.from_pydata([tuple(v) for v in V], [], F); at = me.color_attributes.new("c", "FLOAT_COLOR", "POINT"); at.data.foreach_set("color", np.c_[np.clip(C, 0, 1), np.ones(len(C))].astype(np.float32).ravel()); me.materials.append(LM); o = bpy.data.objects.new("cl", me); sc.collection.objects.link(o); objs.append(o)
P1 = np.array([(.075, .135, .022), (.095, .165, .030), (.055, .105, .018), (.125, .180, .040)]); P2 = np.array([(.060, .115, .025), (.080, .140, .035), (.10, .15, .035)]); P3 = np.array([(.030, .070, .022), (.040, .085, .026), (.055, .095, .030)])
cluster(-.5, .5, 330, .105, P1, .30); cluster(.5, .5, 420, .080, P2, .36); cluster(-.5, -.5, 1300, .115, P3, .045)
# bark tile
g = 220; X, Y = np.meshgrid(np.linspace(.02, .98, g), np.linspace(-.98, -.02, g)); z = np.zeros_like(X); col = np.zeros((g, g, 3))
rid = sum(np.sin(X * f * 6.283 + 1.6 * np.sin(Y * (3 + k) * 6.283 + k) + k * 2) for k, f in enumerate((9, 14, 23))) / 3; z = np.abs(rid) ** .6 * .03; col[:] = np.array([.115, .088, .062]); col *= (.55 + 1.0 * np.abs(rid) ** .6)[..., None] * R.normal(1, .07, (g, g, 1))
me = bpy.data.meshes.new("bark"); i = (np.arange(g - 1)[:, None] * g + np.arange(g - 1)).ravel(); me.from_pydata(np.c_[X.ravel(), Y.ravel(), z.ravel()].tolist(), [], np.c_[i, i+1, i+g+1, i+g].tolist()); at = me.color_attributes.new("c", "FLOAT_COLOR", "POINT"); at.data.foreach_set("color", np.c_[col.reshape(-1, 3), np.ones(g * g)].astype(np.float32).ravel()); me.materials.append(LM); o = bpy.data.objects.new("bark", me); sc.collection.objects.link(o); objs.append(o)
render("leaves", (0, 0, 5), (0, 0, 0), 2.0, 1024, 1024)
for o in objs: bpy.data.objects.remove(o)
# ---------------------------------------------------------------- trees
img = bpy.data.images.load(os.path.join(OUT, "leaves.exr")); img.colorspace_settings.name = "Non-Color" if "Non-Color" in [c.name for c in img.colorspace_settings.bl_rna.properties["name"].enum_items] else img.colorspace_settings.name
TM = bpy.data.materials.new("tree"); TM.use_nodes = True; t = TM.node_tree; t.nodes.clear(); ti = t.nodes.new("ShaderNodeTexImage"); ti.image = img; vc = t.nodes.new("ShaderNodeVertexColor"); vc.layer_name = "Color"; mx = t.nodes.new("ShaderNodeVectorMath"); mx.operation = "MULTIPLY"; e = t.nodes.new("ShaderNodeEmission"); tr = t.nodes.new("ShaderNodeBsdfTransparent"); ms = t.nodes.new("ShaderNodeMixShader"); gt = t.nodes.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = .4; o = t.nodes.new("ShaderNodeOutputMaterial")
for a, b in ((ti.outputs[0], mx.inputs[0]), (vc.outputs[0], mx.inputs[1]), (mx.outputs[0], e.inputs[0]), (ti.outputs[1], gt.inputs[0]), (gt.outputs[0], ms.inputs[0]), (tr.outputs[0], ms.inputs[1]), (e.outputs[0], ms.inputs[2]), (ms.outputs[0], o.inputs[0])): t.links.new(a, b)
def tree(name, H, trunkH, blobs, cards, csize, tile, tr0, x):
    V = []; F = []; UV = []; N = []; C = []; bl = np.array(blobs, float); cen = np.average(bl[:, :3], axis=0, weights=bl[:, 3])
    def limb(a, b, r0, r1, sag, n=6, m=7):
        a, b = np.array(a, float), np.array(b, float); prev = None
        for i in range(n + 1):
            q = i / n; p = a + (b - a) * q + np.array([math.sin(q * 5 + a[0]) * .12, math.cos(q * 4 + b[1]) * .12, sag * math.sin(q * math.pi)]) * np.linalg.norm(b - a) * .12; d = b - a; d /= np.linalg.norm(d); s = np.cross(d, [.3, 1, .1]); s /= np.linalg.norm(s); u = np.cross(s, d); r = r0 + (r1 - r0) * q ** .7
            if i == 0 and r0 > .2: r *= 1.45
            row = len(V)
            for k in range(m + 1):
                an = 2 * math.pi * k / m; nn = s * math.cos(an) + u * math.sin(an); V.append(p + nn * r); N.append(nn); UV.append((.52 + .46 * k / m, .02 + .46 * (q if i % 2 else 1 - q) if 0 else .02 + .46 * abs((q * n / 2) % 2 - 1))); C.append([.95 - .35 * q] * 3)
            if prev is not None:
                for k in range(m): F.append((prev + k, prev + k + 1, row + k + 1, row + k))
            prev = row
    top = np.array([.0, 0, trunkH]); limb((0, 0, -.4), top, tr0, tr0 * .62, 0, 6, 9)
    for b in blobs: limb(top - np.array([0, 0, R.uniform(0, trunkH * .3)]), np.array(b[:3]) + np.array([0, 0, b[3] * .2]), tr0 * .42, .03, .5, 5, 5)
    w = bl[:, 3] * bl[:, 4]; w = w ** 1.3 / (w ** 1.3).sum(); U, W = ((0, .5), (.5, .5), (0, 0))[tile]
    for _ in range(cards):
        b = bl[R.choice(len(bl), p=w)]; d = R.normal(size=3); d /= np.linalg.norm(d); d[2] = abs(d[2]) * .8 - .15 if R.random() < .7 else d[2]; rr = R.uniform(.45, 1.0) ** .5 * (1.22 if R.random() < .16 else 1); p = b[:3] + d * np.array([b[3], b[3], b[4]]) * rr
        on = d * np.array([1 / b[3], 1 / b[3], 1 / b[4]]); on /= np.linalg.norm(on); cn = p - cen; cn /= np.linalg.norm(cn) + 1e-6; n = on * .75 + cn * .5 + np.array([0, 0, .25]); n /= np.linalg.norm(n)
        face = on + R.normal(0, .45, 3); face /= np.linalg.norm(face); s = np.cross(face, R.normal(size=3)); s /= np.linalg.norm(s); u = np.cross(s, face); k = csize * R.uniform(.75, 1.25); i = len(V)
        ao = .30 + .70 * np.clip((rr - .66) / .40, 0, 1); ao *= .55 + .45 * np.clip((p[2] - bl[:, 2].min()) / (np.ptp(bl[:, 2]) + 2), 0, 1); tint = R.normal(1, .10)
        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            V.append(p + (s * sx + u * sy) * k * .5 - on * .10 * k * (1 if sx * sy > 0 else 0)); N.append(n); UV.append((U + .01 + .48 * (sx + 1) / 2, W + .01 + .48 * (sy + 1) / 2)); C.append([ao * tint * 1.02, ao * tint, ao * tint * .97])
        F.append((i, i+1, i+2, i+3))
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(map(float, v)) for v in V], [], F); uv = me.uv_layers.new(name="uv"); li = np.empty(len(me.loops), np.int32); me.loops.foreach_get("vertex_index", li); uv.data.foreach_set("uv", np.array(UV, np.float32)[li].ravel())
    at = me.color_attributes.new("Color", "FLOAT_COLOR", "POINT"); at.data.foreach_set("color", np.c_[C, np.ones(len(C))].astype(np.float32).ravel()); me.color_attributes.active_color = at; me.materials.append(TM)
    for p in me.polygons: p.use_smooth = True
    me.normals_split_custom_set_from_vertices([tuple(map(float, n)) for n in N]); ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob); print(name, sum(len(p.vertices) - 2 for p in me.polygons)); return ob
def ring(n, r, z, br, bh, j=.25): return [(r * math.cos(a) * R.uniform(1-j, 1+j), r * math.sin(a) * R.uniform(1-j, 1+j), z + R.uniform(-.8, .8), br * R.uniform(.85, 1.15), bh * R.uniform(.85, 1.15)) for a in np.linspace(0, 6.283, n, endpoint=False) + R.uniform(0, 6)]
T = [tree("tree_0", 16, 5, ring(6, 3.6, 8, 2.7, 2.2) + ring(4, 2.0, 11.4, 2.5, 2.2) + [(0, 0, 13.6, 2.2, 1.9)], 380, 2.5, 0, .36, 0),
     tree("tree_1", 21, 6, ring(4, 1.4, 7.5, 1.9, 2.9) + ring(4, 1.5, 11, 2.0, 3.2) + ring(4, 1.1, 14.6, 1.8, 3.0) + [(0, 0, 18.8, 1.3, 2.2)], 330, 2.3, 1, .34, 0),
     tree("tree_2", 14, 8.8, ring(6, 3.3, 10.6, 2.3, 1.15) + [(0, 0, 11.7, 2.8, 1.3)] + ring(3, 1.6, 12.0, 1.9, 1.0), 270, 2.2, 2, .32, 0),
     tree("tree_3", 4, .5, ring(5, 1.0, 1.3, 1.0, 1.1) + [(0, 0, 2.1, 1.0, 1.0)], 110, 1.35, 0, .08, 0)]
HS = [(18, 0), (23, 0), (15, 0), (6, 0)]
sc.cycles.transparent_max_bounces = 32
for i, o in enumerate(T):
    for q in T: q.hide_render = q is not o
    render(f"far_{i}", (0, -60, HS[i][0] / 2 - .2), (math.pi / 2, 0, 0), HS[i][0], 512, 512)
bpy.ops.object.select_all(action="DESELECT")
for o in T: o.hide_render = False; o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "trees.glb"), use_selection=True, export_materials="NONE", export_vertex_color="ACTIVE", export_yup=True)
print("DONE", os.path.getsize(os.path.join(OUT, "trees.glb")))
