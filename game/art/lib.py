"""Shared modelling helpers. Car faces -Y in Blender, which the glTF exporter
turns into +Z in three.js; +X is the car's left; Z is up; units are metres."""
import bpy, bmesh, math, numpy as np
from mathutils import Vector

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def spline(xs, ys, x):
    """Monotone-ish cubic (Catmull-Rom tangents, limited) through (xs, ys)."""
    xs = np.asarray(xs, float); ys = np.asarray(ys, float); x = np.asarray(x, float)
    h = np.diff(xs); d = np.diff(ys, axis=0) / (h if ys.ndim == 1 else h[:, None])
    m = np.empty_like(ys)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(xs) - 1):
        a, b = d[i-1], d[i]
        m[i] = np.where(a * b <= 0, 0, 2 * a * b / np.where(a + b == 0, 1, a + b))
    k = np.clip(np.searchsorted(xs, x, side="right") - 1, 0, len(xs) - 2)
    t = (x - xs[k]) / h[k]; hk = h[k]
    if ys.ndim > 1: t = t[:, None]; hk = hk[:, None]
    return ((2*t**3 - 3*t**2 + 1) * ys[k] + (t**3 - 2*t**2 + t) * hk * m[k]
            + (-2*t**3 + 3*t**2) * ys[k+1] + (t**3 - t**2) * hk * m[k+1])

def obj_from(verts, faces, name, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], faces)
    me.validate(); me.update()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if mat: me.materials.append(mat)
    fix_normals(o)
    if smooth:
        for p in me.polygons: p.use_smooth = True
    return o

def fix_normals(o):
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free()

def loft(rings, name, mat=None, closed=True, cap=True):
    """rings: [S][P] xyz. Quads between consecutive rings, n-gon caps."""
    rings = np.asarray(rings, float); S, P = rings.shape[:2]
    v = rings.reshape(-1, 3); f = []
    for s in range(S - 1):
        for p in range(P if closed else P - 1):
            q = (p + 1) % P
            f.append((s*P+p, s*P+q, (s+1)*P+q, (s+1)*P+p))
    if cap and closed:
        f.append(tuple(range(P))); f.append(tuple((S-1)*P + p for p in range(P)))
    return obj_from(v, f, name, mat)

def superellipse(w, zt, zb, zs, nt, nb, n=40):
    """closed section in (x, z); separate exponents above/below the waist zs"""
    out = []
    for k in range(n):
        a = 2 * math.pi * k / n + math.pi / 2
        c, s = math.cos(a), math.sin(a)
        e = nt if s >= 0 else nb
        x = w * math.copysign(abs(c) ** (2 / e), c)
        z = zs + (zt - zs if s >= 0 else zs - zb) * math.copysign(abs(s) ** (2 / e), s)
        out.append((x, z))
    return out

def airfoil(chord, thick, camber, n=9):
    """closed (c, t) loop: c along the chord from the leading edge, t = up"""
    u = 0.5 * (1 - np.cos(np.linspace(0, math.pi, n)))
    yt = 5 * thick * (0.2969*np.sqrt(u) - 0.126*u - 0.3516*u**2 + 0.2843*u**3 - 0.1015*u**4)
    yc = -camber * 4 * u * (1 - u)
    top = list(zip(u, yc + yt)); bot = list(zip(u, yc - yt))[::-1]
    return [(a * chord, b * chord) for a, b in top + bot[1:-1]]

def wing(stations, name, mat, n=9):
    """stations: dicts with pos (leading edge xyz), chord, aoa (deg), thick,
    camber and up (unit vector for the thickness direction)."""
    rings = []
    for st in stations:
        a = math.radians(st["aoa"]); up = Vector(st.get("up", (0, 0, 1))).normalized()
        back = Vector((st.get("sweepx", 0), 1, 0)).normalized()
        P = Vector(st["pos"]); ring = []
        for c, t in airfoil(st["chord"], st.get("thick", .1), st.get("camber", .06), n):
            y = c * math.cos(a) - t * math.sin(a); z = c * math.sin(a) + t * math.cos(a)
            ring.append(P + back * y + up * z)
        rings.append(ring)
    return loft(rings, name, mat)

def tube(path, radius, name, mat, n=10, flat=1.0, up=(0, 0, 1), cap=True):
    """sweep an ellipse along a polyline; radius may be a per-point list;
    flat scales the section along `up`"""
    pts = [Vector(p) for p in path]; rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i+1, len(pts)-1)] - pts[max(i-1, 0)]).normalized()
        u = Vector(up); side = t.cross(u)
        if side.length < 1e-3: side = t.cross(Vector((0, 1, 0)))
        side.normalize(); u = side.cross(t).normalized()
        r = radius[i] if hasattr(radius, "__len__") else radius
        rings.append([p + side * math.cos(a) * r + u * math.sin(a) * r * flat
                      for a in np.linspace(0, 2 * math.pi, n, endpoint=False)])
    return loft(rings, name, mat, cap=cap)

def smooth_path(ctrl, n):
    ctrl = np.asarray(ctrl, float)
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(ctrl, axis=0), axis=1))]
    return spline(d, ctrl, np.linspace(0, d[-1], n))

def plate(outline, axis, at, thick, name, mat, bevel=0.0):
    """extruded polygon. axis 'x' => outline in (y,z); 'z' => (x,y)"""
    n = len(outline); v = []
    for o in (at - thick/2, at + thick/2):
        for a, b in outline:
            v.append((o, a, b) if axis == "x" else (a, b, o))
    f = [tuple(range(n)), tuple(range(2*n-1, n-1, -1))]
    f += [(i, (i+1) % n, n+(i+1) % n, n+i) for i in range(n)]
    o = obj_from(v, f, name, mat, smooth=False)
    if bevel: add_bevel(o, bevel)
    return o

def add_bevel(o, w, seg=2, angle=40):
    m = o.modifiers.new("b", "BEVEL"); m.width = w; m.segments = seg
    m.limit_method = "ANGLE"; m.angle_limit = math.radians(angle); apply_mods(o)

def lathe(profile, name, mat, n=48, axis="x"):
    """revolve (offset along axis, radius) pairs around the axis"""
    rings = []
    for a in np.linspace(0, 2 * math.pi, n, endpoint=False):
        rings.append([(o, r * math.cos(a), r * math.sin(a)) for o, r in profile])
    P = len(profile); v = [p for r in rings for p in r]; f = []
    for s in range(n):
        for p in range(P - 1):
            t = (s + 1) % n
            f.append((s*P+p, s*P+p+1, t*P+p+1, t*P+p))
    return obj_from(v, f, name, mat)

def apply_mods(o):
    bpy.context.view_layer.objects.active = o
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    o.modifiers.clear(); o.data = me

def mirror(o, name=None):
    """a real mirrored copy across x=0 (unique geometry, correct normals)"""
    c = o.copy(); c.data = o.data.copy(); c.name = name or o.name + "_R"
    bpy.context.scene.collection.objects.link(c)
    bm = bmesh.new(); bm.from_mesh(c.data)
    for v in bm.verts: v.co.x = -v.co.x
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(c.data); bm.free(); return c

def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = name; o.data.name = name
    return o

def smooth_by_angle(o, deg=35):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(deg))

def material(name, color=(.5, .5, .5), rough=.5, metal=0., emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = 1
    return m

def use_gpu(scene, samples=64):
    scene.render.engine = "CYCLES"; scene.cycles.samples = samples
    p = bpy.context.preferences.addons["cycles"].preferences
    for t in ("OPTIX", "CUDA"):
        try:
            p.compute_device_type = t; p.get_devices()
            for d in p.devices: d.use = d.type == t
            scene.cycles.device = "GPU"; return
        except Exception: pass
