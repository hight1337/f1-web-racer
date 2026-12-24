"""Trackside buildings and barriers, with weathered surfaces baked to textures.
blender -b -P props.py -- small|big|crowd|look"""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
MODE = sys.argv[-1]; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out"); R = np.random.default_rng(5); reset(); sc = bpy.context.scene; use_gpu(sc, 24)
MATS = {}
def pm(name, col, rough=.7, metal=0., stain=.35, rust=.0, bump=.25, kind=None, scale=1.):
    """painted or raw surface with stains, streaks running down and grain"""
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; b = t.nodes["Principled BSDF"]; N = t.nodes.new; K = t.links.new; tc = N("ShaderNodeTexCoord")
    def noise(sc_, det, st=(1, 1, 1)):
        mp = N("ShaderNodeMapping"); mp.inputs["Scale"].default_value = st; K(tc.outputs["Object"], mp.inputs[0]); n = N("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = sc_ * scale; n.inputs["Detail"].default_value = det; K(mp.outputs[0], n.inputs["Vector"]); return n.outputs[0]
    def ma(op, a, c=None, d=None, cl=False):
        n = N("ShaderNodeMath"); n.operation = op; n.use_clamp = cl
        for i, q in enumerate((a, c, d)):
            if q is None: continue
            if isinstance(q, (int, float)): n.inputs[i].default_value = q
            else: K(q, n.inputs[i])
        return n.outputs[0]
    big, fine, streak = noise(.7, 6), noise(16, 5), noise(2.2, 5, (2.2, 2.2, .16)); ao = N("ShaderNodeAmbientOcclusion"); ao.inputs["Distance"].default_value = .9; ao.samples = 12
    val = ma("ADD", ma("MULTIPLY_ADD", big, stain * 1.5, 1 - stain * .85), ma("MULTIPLY_ADD", fine, .30 * (.4 + stain), -.15 * (.4 + stain)))
    dirt = ma("MULTIPLY", ma("SUBTRACT", streak, .50 - stain * .10), 3.2 * stain, cl=True); dirt = ma("ADD", dirt, ma("MULTIPLY", ma("SUBTRACT", 1., ao.outputs["AO"]), .65 * stain), cl=True)
    hs = N("ShaderNodeVectorMath"); hs.operation = "SCALE"; hs.inputs[0].default_value = col; K(val, hs.inputs["Scale"]); mx = N("ShaderNodeMix"); mx.data_type = "RGBA"; K(dirt, mx.inputs[0]); K(hs.outputs[0], mx.inputs[6]); mx.inputs[7].default_value = (.055, .045, .035, 1); c = mx.outputs[2]
    if rust:
        rm = N("ShaderNodeMix"); rm.data_type = "RGBA"; K(ma("MULTIPLY", ma("SUBTRACT", noise(5, 8), .62 - rust * .2), 9., cl=True), rm.inputs[0]); K(c, rm.inputs[6]); rm.inputs[7].default_value = (.19, .075, .03, 1); c = rm.outputs[2]
    am = N("ShaderNodeVectorMath"); am.operation = "SCALE"; K(c, am.inputs[0]); K(ma("POWER", ao.outputs["AO"], 1.25), am.inputs["Scale"])
    m["col"] = am.name; b.inputs["Base Color"].default_value = (*col, 1); K(am.outputs[0], b.inputs["Base Color"]); K(ma("ADD", ma("MULTIPLY_ADD", fine, .22, rough - .11), ma("MULTIPLY", dirt, .25), cl=True), b.inputs["Roughness"]); b.inputs["Metallic"].default_value = metal
    h = ma("MULTIPLY", fine, bump)
    sep = N("ShaderNodeSeparateXYZ"); K(tc.outputs["Object"], sep.inputs[0])
    if kind == "corr": h = ma("ADD", h, ma("MULTIPLY", ma("SINE", ma("MULTIPLY", ma("ADD", sep.outputs[0], sep.outputs[1]), 42.)), .9))
    if kind == "slab":
        f = lambda s, w: ma("MULTIPLY", ma("SUBTRACT", ma("ABSOLUTE", ma("SUBTRACT", ma("FRACT", ma("MULTIPLY", s, 1 / w)), .5)), .488), -60., cl=False)
        h = ma("ADD", h, ma("MINIMUM", ma("MINIMUM", f(sep.outputs[2], 1.2), f(ma("ADD", sep.outputs[0], 100.3), 2.4)), 0.))
    bp = N("ShaderNodeBump"); bp.inputs["Strength"].default_value = .5; bp.inputs["Distance"].default_value = .02; K(h, bp.inputs["Height"]); K(bp.outputs[0], b.inputs["Normal"]); MATS[name] = m; return m
C = dict(concrete=((.34, .33, .31), .85, 0, .55, 0, .5, "slab"), white=((.62, .62, .60), .55, 0, .28), steel=((.36, .37, .38), .45, .85, .35, .12), dark=((.055, .058, .065), .5, .3, .3), red=((.50, .025, .02), .5, 0, .35, .06), blue=((.03, .09, .32), .5, 0, .3),
         yellow=((.68, .45, .02), .55, 0, .35), rubber=((.030, .030, .031), .9, 0, .5, 0, .8), glass=((.045, .065, .085), .10, .6, .10, 0, .02), roof=((.52, .54, .56), .45, .5, .35, 0, .2, "corr"), seatA=((.05, .13, .42), .55, 0, .25), seatB=((.55, .55, .55), .55, 0, .25),
         plaster=((.58, .54, .47), .8, 0, .40, 0, .35), interior=((.42, .43, .45), .6, 0, .2), floor=((.16, .17, .18), .35, 0, .3), green=((.03, .16, .07), .6, 0, .3), canvas=((.66, .66, .64), .8, 0, .22, 0, .3), black=((.012, .012, .014), .7, 0, .1), lampw=((.95, .95, .92), .4, 0, 0, 0, 0))
for n, a in C.items(): pm(n, *a)
KEYS = list(C)
class B:
    """collects boxes, prisms and tubes into one object"""
    def __init__(s): s.o = []; s.v = []; s.f = []; s.m = []
    def box(s, c, d, mat, rot=0., ax="z"):
        q = np.array([(x, y, z) for z in (-.5, .5) for y in (-.5, .5) for x in (-.5, .5)]) * d
        if rot: k, l = math.cos(rot), math.sin(rot); M = dict(z=[[k, -l, 0], [l, k, 0], [0, 0, 1]], x=[[1, 0, 0], [0, k, -l], [0, l, k]], y=[[k, 0, l], [0, 1, 0], [-l, 0, k]])[ax]; q = q @ np.array(M).T
        i = len(s.v); s.v += (q + c).tolist(); s.f += [tuple(i + k for k in f) for f in ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5))]; s.m += [mat] * 6; return s
    def prism(s, prof, x0, x1, mat):
        """profile in (y, z) pulled along x"""
        n = len(prof); i = len(s.v); s.v += [(x0, a, b) for a, b in prof] + [(x1, a, b) for a, b in prof]; s.f += [tuple(i + k for k in range(n)), tuple(i + 2*n - 1 - k for k in range(n))] + [(i + k, i + n + k, i + n + (k+1) % n, i + (k+1) % n) for k in range(n)]; s.m += [mat] * (n + 2); return s
    def bar(s, a, b, r, mat, n=6): o = tube([a, b], r, "bar", MATS[mat], n); s.o.append(o); return s
    def add(s, o): s.o.append(o); return s
    def done(s, name, bevel=0.):
        me = bpy.data.meshes.new(name); me.from_pydata(s.v, [], s.f)
        for k in KEYS: me.materials.append(MATS[k])
        me.polygons.foreach_set("material_index", [KEYS.index(m) for m in s.m]); o = bpy.data.objects.new(name, me); sc.collection.objects.link(o)
        bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
        if bevel: add_bevel(o, bevel, 1)
        o = join([o] + s.o, name); smooth_by_angle(o, 35); return o
def small():
    L = 4.0; out = []
    b = B().prism([(-.30, 0), (-.30, .07), (-.12, .34), (-.09, 1.02), (.09, 1.02), (.12, .34), (.30, .07), (.30, 0)], -L/2 + .008, L/2 - .008, "concrete"); b.box((-1.2, 0, 1.03), (.12, .06, .06), "steel").box((1.2, 0, 1.03), (.12, .06, .06), "steel"); out.append(b.done("wall", .012))
    b = B(); rail = [(0, -.155), (-.045, -.135), (-.078, -.095), (-.078, -.055), (-.02, -.015), (-.02, .015), (-.078, .055), (-.078, .095), (-.045, .135), (0, .155)]
    for z in (.24, .57, .90): prof = [(y, z + q) for y, q in rail]; b.prism(prof + [(y + .012, q) for y, q in prof[::-1]], -L/2, L/2, "steel")
    for x in (-1.5, .5): b.box((x, .07, .52), (.10, .14, 1.12), "steel"); [b.box((x, -.075, z), (.035, .02, .035), "dark") for z in (.24, .57, .90)]
    out.append(b.done("armco"))
    b = B(); nT = 7
    for k in range(nT):
        for z in range(3):
            for row in range(2):
                if z < 2 and 0 < k < nT - 1: continue                                  # hidden behind the belt
                o = lathe([(-.10, .17), (-.12, .24), (-.05, .285), (.05, .285), (.12, .24), (.10, .17)], "t", MATS["rubber"], 11)
                for v in o.data.vertices: x, y, q = v.co; v.co = Vector((y, q, x))
                o.location = (-L/2 + (k + .5) * L / nT, row * .50 + .04, .125 + z * .245); bpy.context.view_layer.update(); o.data.transform(o.matrix_world); o.location = (0, 0, 0); b.add(o)
    for k, c in enumerate(("red", "white", "red", "white")): b.box((-1.5 + k, -.262, .42), (.985, .022, .74), c)
    out.append(b.done("tyrewall"))
    b = B(); b.bar((0, .12, 0), (0, .12, 3.0), .045, "steel", 8).bar((0, .12, 3.0), (0, -.55, 3.75), .04, "steel", 8)
    for z in (1.15, 2.1, 3.0): b.bar((-L/2, .11, z), (L/2, .11, z), .012, "steel", 5)
    b.bar((-L/2, -.5, 3.70), (L/2, -.5, 3.70), .012, "steel", 5); out.append(b.done("fence_post"))
    b = B(); o = lathe([(0, .0001), (0, .15), (.03, .15), (.04, .115), (.42, .035), (.46, .03), (.46, .0001)], "cone", MATS["red"], 16)
    for v in o.data.vertices: x, y, z = v.co; v.co = Vector((y, z, x))
    o2 = lathe([(.19, .0855), (.19, .092), (.29, .072), (.29, .066)], "cw", MATS["white"], 16)
    for v in o2.data.vertices: x, y, z = v.co; v.co = Vector((y, z, x))
    out.append(b.add(o).add(o2).box((0, 0, .012), (.36, .36, .024), "dark").done("cone"))
    b = B(); b.box((0, 0, 1.5), (.09, .09, 3.0), "steel").box((0, -.07, 2.35), (1.0, .05, 1.35), "white").box((0, -.035, 2.35), (1.08, .04, 1.43), "dark"); out.append(b.done("sign", .006))                  # distance board, digits added in the game
    b = B(); b.box((0, 0, 1.3), (.10, .10, 2.6), "steel").box((0, -.05, 2.3), (1.0, .16, .72), "dark"); [b.box((x, .02, 2.3), (.03, .22, .78), "steel") for x in (-.52, .52)]; out.append(b.done("lightpanel", .008))
    b = B(); b.prism([(-.32, 0), (-.20, .055), (0, .085), (.20, .055), (.32, 0)], -.98, .98, "yellow"); out.append(b.done("sausage", .01))
    b = B()                                                                                                    # marshal post
    b.box((0, 0, .12), (3.2, 2.2, .24), "concrete").box((0, 1.0, 1.35), (3.0, .08, 2.2), "white").box((-1.46, .1, 1.0), (.08, 1.8, 1.5), "white").box((1.46, .1, 1.0), (.08, 1.8, 1.5), "white").box((0, -.80, .75), (3.0, .08, 1.0), "red").box((0, 0, 2.62), (3.5, 2.6, .10), "roof", .06, "x")
    [b.box((x, y, 1.4), (.08, .08, 2.4), "steel") for x in (-1.46, 1.46) for y in (-.78, .98)]; b.box((-.8, .5, .70), (.7, .5, .9), "dark"); out.append(b.done("marshal", .008))
    return out
def big():
    out = []; W = 12.0; b = B()                                                                                      # ---- pit building bay, front towards -Y
    b.box((0, 7, .1), (W, 14, .2), "floor").box((0, 13.9, 2.2), (W, .2, 4.2), "interior").box((-W/2 + .15, 7, 2.2), (.3, 14, 4.2), "plaster").box((0, 7, 4.45), (W, 14, .5), "concrete")
    b.box((0, .12, 3.75), (W, .26, .95), "white").box((W/2 - .45, .1, 1.8), (.9, .3, 3.3), "plaster").box((-W/2 + .45, .1, 1.8), (.9, .3, 3.3), "plaster").box((0, .1, 1.8), (.5, .3, 3.3), "plaster")
    for sx in (-1, 1):
        x = sx * 2.9; b.box((x, .35, 3.2), (4.5, .10, .32), "steel"); b.box((x, 4.5, 4.12), (3.6, .35, .06), "lampw").box((x, 9, 4.12), (3.6, .35, .06), "lampw")
        for k in range(5): b.box((x - 1.9 + k * .95, 13.45, .75), (.88, .7, 1.1), ("blue", "red", "dark")[k % 3]); b.box((x - 1.9 + k * .95, 13.08, .75), (.70, .03, .85), "steel")
        b.box((x, 13.72, 2.6), (3.2, .08, 1.3), "dark").box((x + sx * 1.9, 8, .8), (.5, 3.4, 1.2), "dark").box((x + sx * 1.9, 5, 1.1), (.6, 1.2, 1.8), "steel")
        for k in range(4): b.box((x - sx * 1.95, 5.2 + k * .85, .55), (.42, .74, .74), "rubber")
    b.box((0, 1.0, 6.2), (W, .10, 3.0), "glass").box((0, -.55, 4.62), (W, 1.8, .16), "concrete")
    for k in range(7): b.box((-W/2 + k * 2, .93, 6.2), (.10, .16, 3.0), "steel"); b.box((-W/2 + k * 2, -1.36, 5.15), (.05, .05, 1.0), "steel")
    b.box((0, -1.36, 5.66), (W, .06, .06), "steel").box((0, -1.36, 5.15), (W, .02, .80), "glass").box((0, .95, 7.0), (W, .12, .08), "steel").box((0, 7.4, 6.2), (W, 12.8, 2.9), "plaster")
    b.box((0, 5.7, 7.95), (W, 17, .45), "white").box((0, -2.82, 7.95), (W, .10, .62), "red").box((0, 6, 8.45), (W, 13, .5), "concrete").box((2.5, 8, 9.2), (2.4, 2.0, 1.1), "steel").box((-3, 10, 9.0), (1.6, 1.6, .8), "roof"); out.append(b.done("pit"))
    b = B()                                                                                                    # ---- grandstand bay: rows climb away from the track
    ROWS = 16; RI, DE = .46, .82
    for r in range(ROWS): b.box((0, .9 + r * DE, 1.6 + r * RI - .12), (W, DE + .04, .24), "concrete"); b.box((0, .9 + r * DE + .12, 1.6 + r * RI + .22), (W - .7, .40, .06), "seatA" if (r // 4) % 2 == 0 else "seatB"); b.box((0, .9 + r * DE + .33, 1.6 + r * RI + .42), (W - .7, .05, .40), "seatA" if (r // 4) % 2 == 0 else "seatB")
    top = 1.6 + ROWS * RI; D = .9 + ROWS * DE
    b.box((0, .42, 1.3), (W, .12, 2.4), "white").box((0, .42, 2.62), (W, .06, .06), "steel").box((0, D + .1, top * .5 + 1.2), (W, .14, top + 2.4), "roof").box((0, D * .56, top + 4.05), (W + .1, D + 3.4, .14), "roof", -.10, "x").box((0, -1.05, top + 4.92), (W + .1, .12, .85), "blue")
    for x in (-W/2 + .2, 0): 
        b.prism([(.6, 0), (.9, 1.2), (D, top - .25), (D, 0)], x, x + .16, "steel") if x < 0 else None; b.bar((x + .1, D - .1, 0), (x + .1, D - .1, top + 3.4), .16, "steel", 8).bar((x + .1, D - .1, top + 1.0), (x + .1, 4.2, top + 4.1), .09, "steel", 6).bar((x + .1, D - .1, top + 3.3), (x + .1, -.9, top + 4.55), .12, "steel", 6)
    out.append(b.done("stand"))
    b = B(); H = 7.4; S = 11.5                                                                                  # ---- start gantry
    for sx in (-1, 1):
        for dx, dy in ((-.45, -.45), (.45, -.45), (-.45, .45), (.45, .45)): b.bar((sx * S + dx, dy, 0), (sx * S + dx, dy, H + 1.2), .07, "steel", 8)
        for k in range(8): b.bar((sx * S - .45, -.45, k), (sx * S + .45, -.45, k + 1), .03, "steel", 5).bar((sx * S - .45, .45, k + 1), (sx * S + .45, .45, k), .03, "steel", 5).bar((sx * S - .45, -.45, k), (sx * S - .45, .45, k + 1), .03, "steel", 5)
        b.box((sx * S, 0, .3), (1.8, 1.8, .6), "concrete")
    for y, z in ((-.45, H), (.45, H), (-.45, H + 1.2), (.45, H + 1.2)): b.bar((-S, y, z), (S, y, z), .06, "steel", 6)
    for k in range(20): x = -S + k * 2 * S / 20; b.bar((x, -.45, H), (x + S / 10, -.45, H + 1.2), .03, "steel", 5)
    b.box((0, -.55, H + .6), (2 * S - 1.6, .08, 1.35), "dark"); [b.box((x, -.62, H - .72), (.62, .30, 1.30), "black").box((x, -.42, H - .05), (.1, .1, .3), "steel") for x in (-2.6, -1.3, 0, 1.3, 2.6)]; out.append(b.done("gantry"))
    b = B()                                                                                                    # ---- advertising bridge
    for sx in (-1, 1): b.box((sx * 15.5, 0, 3.6), (2.4, 2.6, 7.2), "white").box((sx * 15.5, 0, .3), (2.9, 3.1, .6), "concrete").box((sx * 14.25, 0, 3.6), (.06, 1.4, 5.0), "dark")
    b.box((0, 0, 8.3), (33.4, 2.6, 2.3), "white").box((0, 0, 7.05), (33.6, 2.7, .18), "red").box((0, 0, 9.5), (33.6, 2.7, .14), "red"); out.append(b.done("bridge", .03))
    b = B()                                                                                                    # ---- control tower
    b.box((0, 0, 8), (7, 7, 16), "plaster"); [b.box((sx * 1.7, -3.53, 2 + z * 3.2), (2.2, .10, 1.7), "glass") for z in range(4) for sx in (-1, 1)]; b.box((0, 0, 16.2), (9.6, 9.6, .5), "concrete").box((0, 0, 18.0), (8.8, 8.8, 3.2), "glass").box((0, 0, 19.8), (10.2, 10.2, .5), "white").box((0, 0, 16.75), (9.0, 9.0, .5), "red")
    [b.box((x, -4.42, 18), (.10, .12, 3.2), "steel") for x in np.linspace(-4.4, 4.4, 7)]; [b.box((sx * 4.42, y, 18), (.12, .10, 3.2), "steel") for y in np.linspace(-4.4, 4.4, 7) for sx in (-1, 1)]; b.bar((2, 2, 20), (2, 2, 26), .08, "steel").box((-2, 1, 20.8), (2, 2, 1.6), "roof"); out.append(b.done("tower"))
    b = B()                                                                                                    # ---- hospitality truck, tent, camera tower, big screen
    b.box((0, 0, 2.35), (2.55, 9.5, 2.9), "blue").box((0, 0, .85), (2.3, 9.2, .22), "dark").box((0, -6.3, 1.75), (2.45, 2.2, 2.4), "white").box((0, -7.36, 2.2), (2.2, .10, .95), "glass").box((0, -6.6, 3.2), (2.3, 1.4, .5), "white"); [b.box((1.24 * s, -6.6, 2.2), (.04, 1.1, .8), "glass") for s in (-1, 1)]
    for y in (-6.4, 2.4, 3.5): 
        for s in (-1, 1): o = lathe([(-.16, .0001), (-.16, .42), (-.12, .50), (.12, .50), (.16, .42), (.16, .0001)], "w", MATS["rubber"], 16); o.data.transform(__import__("mathutils").Matrix.Translation((s * 1.12, y, .5))); b.add(o)
    out.append(b.done("truck", .03)); b = B()
    b.box((0, 0, 1.3), (5.8, 5.8, 2.5), "canvas"); i = len(b.v); b.v += [(-3.1, -3.1, 2.5), (3.1, -3.1, 2.5), (3.1, 3.1, 2.5), (-3.1, 3.1, 2.5), (0, 0, 5.2)]; b.f += [(i, i+1, i+4), (i+1, i+2, i+4), (i+2, i+3, i+4), (i+3, i, i+4), (i+3, i+2, i+1, i)]; b.m += ["canvas"] * 5; b.box((0, -2.93, 1.1), (2.4, .06, 2.1), "dark"); out.append(b.done("tent")); b = B()
    for x in (-1.1, 1.1):
        for y in (-1.1, 1.1): b.bar((x, y, 0), (x, y, 8), .05, "steel")
    for k in range(5): z = k * 1.6; [b.bar(p, q, .025, "steel", 5) for p, q in (((-1.1, -1.1, z), (1.1, -1.1, z + 1.6)), ((1.1, 1.1, z), (-1.1, 1.1, z + 1.6)), ((-1.1, 1.1, z), (-1.1, -1.1, z + 1.6)), ((1.1, -1.1, z), (1.1, 1.1, z + 1.6)))]
    b.box((0, 0, 6.8), (2.5, 2.5, .10), "floor").box((0, -1.2, 7.4), (2.5, .05, .9), "dark").box((0, 0, 9.3), (2.9, 2.9, .10), "canvas"); [b.bar((x, y, 8), (x, y, 9.3), .04, "steel") for x in (-1.1, 1.1) for y in (-1.1, 1.1)]; b.box((0, -.7, 8.0), (.35, .8, .4), "black"); out.append(b.done("camtower")); b = B()
    b.box((0, 0, 6.2), (10.4, .9, 6.2), "dark").box((-3.6, .3, 1.6), (.5, .5, 3.2), "steel").box((3.6, .3, 1.6), (.5, .5, 3.2), "steel").box((0, .3, .3), (9, 2.6, .6), "concrete"); out.append(b.done("screen", .02))
    return out
def crowd():
    """24 seated or standing people in one strip, front view with alpha"""
    n = 24; skin = [(.62, .40, .28), (.45, .26, .16), (.25, .13, .08), (.72, .50, .38)]; hair = [(.03, .02, .015), (.10, .05, .02), (.35, .22, .08), (.4, .4, .4)]; sh = [(.65, .03, .03), (.03, .10, .40), (.75, .75, .72), (.72, .50, .03), (.03, .03, .035), (.70, .22, .02), (.04, .28, .12), (.25, .45, .65), (.5, .5, .5), (.35, .05, .30)]
    def M(c): m = bpy.data.materials.new("p"); m.use_nodes = True; m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*c, 1); m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 1; return m
    def ell(c, r, m, rot=0): bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1, location=c); o = bpy.context.object; o.scale = r; o.rotation_euler = (0, rot, 0); o.data.materials.append(m); [setattr(p, "use_smooth", True) for p in o.data.polygons]
    for i in range(n):
        x = i + .5; k, h, s, p = M(skin[R.integers(4)]), M(hair[R.integers(4)]), M(sh[R.integers(len(sh))]), M([(.03, .04, .09), (.12, .10, .07), (.02, .02, .02)][R.integers(3)]); up = R.random() < .3; z = .16 if up else 0
        ell((x, 0, .95 + z), (.092, .10, .12), k); ell((x, .03, 1.0 + z), (.102, .10, .10), M(sh[R.integers(len(sh))]) if R.random() < .5 else h); ell((x, .03, .58 + z), (.19, .12, .27), s); ell((x, .03, .74 + z), (.225, .11, .10), s)
        for q in (-1, 1):
            if up and R.random() < .7: ell((x + q * .25, 0, .95 + z), (.055, .055, .19), s, q * .25); ell((x + q * .30, 0, 1.17 + z), (.05, .05, .06), k)
            else: ell((x + q * .235, -.03, .56 + z), (.055, .07, .19), s, q * -.12); ell((x + q * .14, -.18, .38 + z), (.05, .10, .05), k)
            ell((x + q * .10, -.12, .30 + z * .5), (.085, .20, .16 + z), p)
    sc.render.film_transparent = True; w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1); l = bpy.data.lights.new("s", "SUN"); l.energy = 1.2; lo = bpy.data.objects.new("s", l); lo.rotation_euler = (.6, .2, 0); sc.collection.objects.link(lo)
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); cam.data.type = "ORTHO"; cam.data.ortho_scale = n; cam.location = (n / 2, -10, .68); cam.rotation_euler = (math.pi / 2, 0, 0); sc.collection.objects.link(cam); sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = 3072, 176; sc.view_settings.view_transform = "Standard"; sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"; sc.render.filepath = os.path.join(OUT, "crowd.png"); bpy.ops.render.render(write_still=True)
if MODE == "crowd": crowd()
elif MODE == "look":
    objs = small() + big(); x = 0
    for i, o in enumerate(objs): 
        w = max(4.5, o.dimensions.x + 2); s = i < 9; o.location = ((x + w / 2) if s else x + w / 2, 0 if s else 45, 0); x = x + w if i != 8 else 0; x = 0 if i == 8 else x
    w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (.6, .7, .85, 1); l = bpy.data.lights.new("s", "SUN"); l.energy = 4; lo = bpy.data.objects.new("s", l); lo.rotation_euler = (.8, -.3, 0); sc.collection.objects.link(lo); obj_from([(-300, -300, 0), (300, -300, 0), (300, 300, 0), (-300, 300, 0)], [(0, 1, 2, 3)], "g", MATS["concrete"])
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); sc.collection.objects.link(cam); sc.camera = cam; cam.data.clip_end = 1000; sc.view_settings.view_transform = "AgX"; sc.cycles.use_denoising = True
    for n, p, t, lens, res in (("small", (20, -26, 6), (20, 0, 1), 30, (1800, 620)), ("big", (75, -45, 22), (75, 45, 6), 28, (1900, 700))):
        cam.location = p; cam.data.lens = lens; cam.rotation_euler = (Vector(t) - Vector(p)).to_track_quat("-Z", "Y").to_euler(); sc.render.resolution_x, sc.render.resolution_y = res; sc.render.filepath = os.path.join(OUT, f"props_{n}.png"); bpy.ops.render.render(write_still=True)
else:
    objs = globals()[MODE](); size = 4096 if MODE == "big" else 2048
    for i, o in enumerate(objs): o.location = (i * 60, 0, 0)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        while o.data.uv_layers: o.data.uv_layers.remove(o.data.uv_layers[0])
        o.data.uv_layers.new(name="uv"); o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.smart_project(angle_limit=1.0, island_margin=.0008, area_weight=0); bpy.ops.object.mode_set(mode="OBJECT")
    for kind in ("COLOR", "ROUGHNESS", "NORMAL"):
        im = bpy.data.images.new(kind, size, size, alpha=True, float_buffer=True); im.generated_color = (0, 0, 0, 0)
        for m in MATS.values():
            t = m.node_tree; nd = t.nodes.new("ShaderNodeTexImage"); nd.image = im; t.nodes.active = nd; ou = next(x for x in t.nodes if x.type == "OUTPUT_MATERIAL")
            if kind == "COLOR": e = t.nodes.new("ShaderNodeEmission"); e.name = "bk"; t.links.new(t.nodes[m["col"]].outputs[0], e.inputs[0]); t.links.new(e.outputs[0], ou.inputs[0])
            elif "bk" in t.nodes: t.nodes.remove(t.nodes["bk"]); t.links.new(t.nodes["Principled BSDF"].outputs[0], ou.inputs[0])
        sc.cycles.samples = 24 if kind == "COLOR" else 4; sc.render.bake.margin = 3; sc.render.bake.use_clear = False
        for o in objs: bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o; bpy.ops.object.bake(type="EMIT" if kind == "COLOR" else kind)
        a = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(a); np.save(os.path.join(OUT, f"props_{MODE}_{kind.lower()}.npy"), a.reshape(size, size, 4)[::-1].astype(np.float16)); print("BAKED", kind, flush=True)
    mt = bpy.data.materials.new("m"); bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.location = (0, 0, 0); o.data.materials.clear(); o.data.materials.append(mt); o.select_set(True); print(o.name, sum(len(p.vertices) - 2 for p in o.data.polygons), [round(v, 1) for v in o.dimensions])
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, f"props_{MODE}.glb"), use_selection=True, export_materials="NONE", export_yup=True, export_apply=True)
