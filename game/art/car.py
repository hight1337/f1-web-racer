"""Formula car. Run: blender -b -P car.py -- [preview|bake]
Origin: centre of mass projected on the ground. Front axle y=-1.98, rear +1.62."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
MODE = sys.argv[-1]; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
FY, RY, FX, RX = -1.98, 1.62, .845, .795
TR, FW, RW, RIM = .36, .305, .405, .235
reset()
M = {n: material(n, *a) for n, a in dict(
    paint=((.05, .09, .5), .3, .1), carbon=((.018, .018, .02), .42, .2), black=((.006, .006, .007), .8),
    metal=((.55, .55, .58), .32, 1.), dark=((.06, .06, .065), .45, .8), rubber=((.016, .016, .017), .82),
    helmet=((.8, .8, .82), .2), visor=((.01, .012, .02), .06, .4), suit=((.05, .06, .1), .85),
    lamp=((.5, .01, .01), .4, 0., (1, .02, .01)), screen=((.01, .02, .03), .2, 0., (.05, .4, .5)),
    pad=((.03, .03, .034), .9), exhaust=((.35, .27, .2), .4, 1.)).items()}
body = []          # everything static, joined into one mesh
def B(*o):
    body.extend(o); return o[0]
def both(o):
    body.extend([o, mirror(o)]); return o

# ---------------------------------------------------------------- monocoque
def lofted(st, name, mat, S=90, P=44, fn=None):
    st = np.array(st, float); ys = np.linspace(st[0, 0], st[-1, 0], S); pr = spline(st[:, 0], st[:, 1:], ys); R = []
    for y, (w, zt, zb, zs, nt, nb) in zip(ys, pr):
        R.append([(*(fn(x, y, z) if fn else (x, y, z)),) for x, z in superellipse(w, zt, zb, zs, nt, nb, P)])
    return loft(R, name, mat)
#        y     w    zt    zb    zs   nt   nb
mono = lofted([
    (-2.97, .055, .235, .165, .20, 2.2, 2.2), (-2.93, .095, .262, .152, .205, 2.4, 2.4),
    (-2.80, .125, .310, .150, .23, 2.6, 2.6), (-2.40, .152, .415, .185, .29, 2.8, 2.6),
    (-1.98, .180, .520, .225, .36, 3.0, 2.6), (-1.55, .220, .598, .205, .42, 3.2, 2.6),
    (-1.15, .285, .640, .140, .46, 3.2, 2.8), (-.75, .345, .650, .085, .46, 3.2, 3.2),
    (-.25, .370, .668, .065, .46, 3.0, 3.6), (.10, .355, .690, .065, .45, 2.6, 3.6),
    (.55, .310, .660, .065, .42, 2.3, 3.2), (1.0, .235, .585, .065, .38, 2.2, 3.0),
    (1.5, .150, .480, .100, .32, 2.2, 2.6), (1.95, .085, .400, .200, .31, 2.2, 2.4),
    (2.12, .060, .375, .245, .31, 2.4, 2.4)], "mono", M["paint"], 130, 56)
cut = lofted([
    (-.98, .06, 1.2, .60, .9, 2.2, 2.2), (-.90, .155, 1.2, .50, .9, 2.4, 2.2), (-.70, .215, 1.2, .34, .9, 2.8, 2.6),
    (-.35, .235, 1.2, .24, .9, 2.8, 2.8), (-.12, .215, 1.2, .24, .9, 2.8, 2.8), (-.06, .17, 1.2, .30, .9, 2.8, 2.8)],
    "cut", M["black"], 40, 40)
mono.data.materials.append(M["black"])
bo = mono.modifiers.new("cut", "BOOLEAN"); bo.object = cut; bo.operation = "DIFFERENCE"; bo.solver = "EXACT"
bo.material_mode = "TRANSFER"
apply_mods(mono); bpy.data.objects.remove(cut); B(mono)
# padded cockpit surround
rim = []
for a in np.linspace(0, math.pi, 25):          # horseshoe, open to the front
    rim.append((.235 * math.cos(a), -.36 + .285 * math.sin(a) ** .8, .690 + .055 * math.sin(a)))
B(tube([(.222, -.70, .655)] + rim + [(-.222, -.70, .655)], .034, "rim", M["pad"], 12))
B(loft([[(x, y, z) for x, z in superellipse(.15 - .02*k, .90 - .05*k, .60, .78, 2.6, 3, 24)] for k, y in enumerate((-.03, -.07, -.10))], "headrest", M["pad"]))

# ---------------------------------------------------------------- airbox + engine cover
st = np.array([(-.035, .118, .955, .80, .150, .56), (.10, .132, .968, .80, .21, .54), (.35, .135, .945, .78, .27, .50),
               (.70, .112, .870, .70, .27, .47), (1.1, .080, .765, .60, .22, .42), (1.5, .050, .655, .51, .15, .37), (2.0, .024, .530, .42, .07, .33)], float)
R = []
for y, (w, zt, zs, wb, zb) in zip(np.linspace(-.035, 2.0, 60), spline(st[:, 0], st[:, 1:], np.linspace(-.035, 2.0, 60))):
    up = [(w * math.sin(t) ** .8, zs + (zt - zs) * math.cos(t) ** .8) for t in np.linspace(0, math.pi/2, 12)]
    dn = [(w + (wb - w) * t ** 2.6, zs + (zb - zs) * t) for t in np.linspace(0, 1, 13)[1:]]
    h = up + dn; ring = h + [(-x, z) for x, z in h[::-1][:-1]]
    R.append([(x, y, z) for x, z in ring])
cover = loft(R, "cover", M["paint"]); B(cover)
def recess(o, axis_y, depth, inset, mat):
    """push the front cap inwards to make an intake"""
    bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
    f = max((f for f in bm.faces if len(f.verts) > 8 and abs(f.calc_center_median().y - axis_y) < .06), key=lambda f: f.calc_area())
    bmesh.ops.inset_region(bm, faces=[f], thickness=inset, use_even_offset=True)
    r = bmesh.ops.extrude_face_region(bm, geom=[f]); nv = [v for v in r["geom"] if isinstance(v, bmesh.types.BMVert)]
    c = sum((v.co for v in nv), Vector()) / len(nv)
    for v in nv: v.co.y += depth; v.co.x = c.x + (v.co.x - c.x) * .8; v.co.z = c.z + (v.co.z - c.z) * .8
    if o.data.materials.find(mat.name) < 0: o.data.materials.append(mat)
    mi = o.data.materials.find(mat.name); vs = set(nv)
    for g in bm.faces:
        if any(v in vs for v in g.verts): g.material_index = mi; g.smooth = False
    if f.is_valid: bm.faces.remove(f)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
recess(cover, -.035, .16, .012, M["black"])
B(plate([(.78, .80), (1.72, .84), (1.80, .82), (1.86, .56), (1.70, .56), (.95, .74)], "x", 0, .008, "fin", M["paint"], .003))
B(plate([(-.02, .60), (.05, .60), (.05, .95), (-.02, .95)], "x", 0, .012, "splitter", M["carbon"]))
B(lofted([(-.03, .018, 1.012, .975, .993, 2.5, 2.5), (.09, .02, 1.015, .97, .993, 2.5, 2.5)], "tcam", M["black"], 6, 14))
B(tube([(0, .03, .955), (0, .03, .985)], .012, "tcamstalk", M["carbon"], 8))

# ---------------------------------------------------------------- sidepods
pst = np.array([ # y    cx   w    zt    zb   nt   undercut
    (-.60, .500, .205, .610, .385, 3.4, .02), (-.52, .510, .235, .622, .345, 3.4, .06), (-.30, .520, .270, .632, .255, 3.2, .15),
    (0.0, .520, .285, .625, .160, 3.0, .17), (.35, .495, .285, .585, .095, 2.8, .13), (.75, .440, .265, .490, .065, 2.6, .07),
    (1.15, .350, .215, .375, .060, 2.4, .03), (1.55, .250, .150, .285, .060, 2.4, .01), (1.80, .190, .100, .235, .065, 2.4, 0)], float)
ys = np.linspace(-.60, 1.80, 80); R = []
for y, (cx, w, zt, zb, nt, uc) in zip(ys, spline(pst[:, 0], pst[:, 1:], ys)):
    ring = []
    for x, z in superellipse(w, zt, zb, zb + (zt - zb) * .62, nt, 2.6, 44):
        low = max(0, 1 - (z - zb) / max(.01, (zt - zb) * .62)); lean = max(0, y + .1) * .10 * (x / w)
        ring.append((cx + x - (uc * low ** 1.3 if x > -w * .3 else 0), y + (.10 * (x + w) if y < -.2 else 0) * max(0, min(1, (-.2 - y) / .4)), z - lean))
    R.append(ring)
pod = loft(R, "pod", M["paint"]); recess(pod, -.58, .22, .012, M["black"]); both(pod)
# cooling louvres on the pod shoulder
for k in range(7):
    y = .18 + k * .085; zt = float(spline(pst[:, 0], pst[:, 3], [y])[0])
    o = plate([(.40, y), (.56, y + .012), (.56, y + .036), (.40, y + .024)], "z", zt - .012 - .0 * k, .020, "louvre", M["black"]); both(o)

# ---------------------------------------------------------------- floor, fences, diffuser
half = [(-1.02, .20), (-.98, .36), (-.86, .52), (-.66, .66), (-.40, .755), (0, .785), (.55, .785), (.92, .74), (1.10, .60), (1.24, .53), (1.62, .50), (1.95, .50)]
hp = smooth_path([(x, y, 0) for y, x in half], 40)
o = plate([(x, y) for x, y, _ in hp] + [(-x, y) for x, y, _ in hp[::-1]], "z", .048, .016, "floor", M["carbon"], .004); B(o)
B(plate([(x*.22 if abs(x) > .2 else x, y) for x, y in [(.2, -1.0), (.2, 1.9), (-.2, 1.9), (-.2, -1.0)]], "z", .030, .02, "plank", M["dark"]))
edge = smooth_path([(.80, -.36, .075), (.825, .0, .088), (.825, .5, .085), (.785, .88, .078)], 24)
both(loft([[(x - .05, y, z - .012), (x, y, z), (x, y, z + .006), (x - .05, y, z - .004)] for x, y, z in edge], "edgewing", M["carbon"]))
for x0, x1, h in ((.24, .30, .13), (.33, .43, .155), (.42, .56, .165), (.52, .68, .15)):
    p = smooth_path([(x0, -1.03 + (x0 - .24) * .5, 0), (x0 + .01, -.85, 0), (x1, -.52, 0), (x1 + .02, -.30, 0)], 14)
    both(loft([[(x - .003, y, .05), (x + .003, y, .05), (x + .003 + .012 * q, y, .05 + h * (1 - q ** 3) + .004), (x - .003 + .012 * q, y, .05 + h * (1 - q ** 3) + .004)]
                for (x, y, _), q in zip(p, np.linspace(0, 1, 14))], "fence", M["carbon"]))
ys = np.linspace(1.45, 2.28, 16)
def dz(y): return .05 + .30 * ((y - 1.45) / .83) ** 1.5
B(loft([[(-.50, y, dz(y)), (.50, y, dz(y)), (.50, y, dz(y) + .012), (-.50, y, dz(y) + .012)] for y in ys], "diff", M["carbon"]))
for x in (-.5, -.27, -.1, .1, .27, .5):
    B(plate([(y, .036 + .05 * (y - 1.5)) for y in (1.5, 2.24)] + [(y, dz(y)) for y in ys[::-1]], "x", x, .008, "strake", M["carbon"]))

# ---------------------------------------------------------------- front wing
def span(n): return np.linspace(0, 1, n)
def fw(i, x0, x1, name, mat):
    S = []
    for s in span(26):
        x = x0 + (x1 - x0) * s; q = (x / .93)
        le = -3.045 + .27 * q ** 1.7; tot = .60 - .17 * q ** 1.5       # leading edge and total chord
        frac = (0, .36, .60, .80)[i]; ch = tot * (.40, .27, .23, .20)[i]
        rise = .235 - .085 * q                                          # flap stack height
        z = .082 + .030 * math.exp(-(x / .2) ** 2) + (.02 * q ** 3) + rise * (0, .20, .46, .74)[i]
        S.append(dict(pos=(x, le + tot * frac, z), chord=ch, aoa=(5, 16, 24, 31)[i] * (1 - .25 * q), thick=(.09, .085, .08, .08)[i], camber=.07))
    return wing(S, name, mat, 11)
both(fw(0, 0, .925, "fw0", M["paint"]))
for i in (1, 2, 3): both(fw(i, .118, .925, f"fw{i}", M["carbon"] if i < 3 else M["paint"]))
for x in (.36, .66): both(plate([(-2.92, .10), (-2.42, .23), (-2.40, .21), (-2.86, .085)], "x", x, .006, "slotgap", M["dark"]))
ep = [(-2.86, .035), (-2.36, .035), (-2.30, .10), (-2.31, .245), (-2.36, .275), (-2.52, .265), (-2.74, .19), (-2.87, .09)]
e = plate(ep, "x", .935, .010, "fwep", M["paint"], .003)
for v in e.data.vertices: v.co.x += .06 * max(0, (v.co.y + 2.86) / .56) ** 2 - .10 * max(0, v.co.z - .15)
both(e)
both(plate([(.935, -2.80), (.99, -2.72), (1.0, -2.35), (.95, -2.33)], "z", .042, .008, "foot", M["carbon"], .002))
both(wing([dict(pos=(.95, -2.66, .13), chord=.15, aoa=14, camber=.1), dict(pos=(1.0, -2.60, .15), chord=.10, aoa=20, camber=.1)], "dive", M["carbon"]))

# ---------------------------------------------------------------- rear wing (endplates roll into the main plane)
def curl(z0, xh, r, ylead, ch, aoa, zend, mat, name, grow=.75, x0=0, shift=.12):
    S = []; n = 10
    for x in np.linspace(x0, xh - r, 12): S.append(((x, z0 - .035 * (1 - (x / (xh - r)) ** 2)), (0, 1), ch, aoa))
    for a in np.linspace(0, math.pi / 2, n)[1:]:
        k = a / (math.pi / 2); S.append(((xh - r + r * math.sin(a), z0 - r + r * math.cos(a)), (math.sin(a), math.cos(a)), ch * (1 + grow * k), aoa * (1 - k)))
    for q in np.linspace(0, 1, 10)[1:]: S.append(((xh + .015 * math.sin(q * 3), z0 - r - (z0 - r - zend) * q), (1, 0), ch * (1 + grow - .3 * grow * q), 0))
    return wing([dict(pos=(p[0], ylead - shift * min(1, max(0, i - 11) / 9), p[1]), chord=c, aoa=a, thick=.085 if i < 12 else .04, camber=.075 if i < 14 else .0, up=(u[0], 0, u[1])) for i, (p, u, c, a) in enumerate(S)], name, mat, 11)
both(curl(.835, .485, .085, 2.02, .29, 11, .42, M["paint"], "rwmain"))
both(curl(.930, .491, .080, 2.265, .165, 30, .74, M["paint"], "rwtip", .15, .402, .03))
B(*[o for x in (.10,) for o in (lambda t: (t, mirror(t)))(tube(smooth_path([(x, 1.78, .36), (x, 1.86, .60), (x, 1.98, .84), (x, 2.08, .885), (x, 2.16, .865)], 18), [.030 - .012 * q for q in np.linspace(0, 1, 18)], "swan", M["carbon"], 12, flat=1.0))])
for v in body[-2:]:                                       # flatten the pylons sideways
    s = 1 if v.name.startswith("swan") and not v.name.endswith("_R") else -1
    for q in v.data.vertices: q.co.x = s * .10 + (q.co.x - s * .10) * .22
both(wing([dict(pos=(0, 1.98, .455), chord=.17, aoa=16, camber=.09), dict(pos=(.47, 1.98, .425), chord=.16, aoa=14, camber=.09)], "beam1", M["carbon"]))
both(wing([dict(pos=(0, 2.12, .515), chord=.13, aoa=30, camber=.09), dict(pos=(.47, 2.12, .480), chord=.12, aoa=28, camber=.09)], "beam2", M["carbon"]))
B(tube([(0, 1.88, .47), (0, 2.10, .50), (0, 2.19, .515)], [.055, .05, .05], "exhaust", M["exhaust"], 20, cap=False))
B(lofted([(1.9, .075, .39, .23, .31, 3, 3), (2.33, .055, .375, .265, .32, 3, 3), (2.36, .04, .365, .275, .32, 3, 3)], "crash", M["carbon"], 12, 24))
flap = join([o for o in (lambda t: (t, mirror(t)))(wing([dict(pos=(x, 2.265, .930 - .035 * (1 - (x / .411) ** 2)), chord=.165, aoa=30, thick=.08, camber=.08) for x in np.linspace(0, .400, 14)], "flap", M["paint"], 11))], "drs_flap")

# ---------------------------------------------------------------- halo, mirrors, driver, wheel
hoop = smooth_path([(.262, .02, .735), (.272, -.16, .800), (.268, -.45, .842), (.215, -.74, .838), (.105, -.905, .822), (0, -.945, .816)], 26)
both(tube(hoop, .027, "halo", M["carbon"], 14, flat=.72, cap=True))
B(tube(smooth_path([(0, -.94, .812), (0, -.985, .73), (0, -1.05, .615)], 10), [.024] * 10, "pillar", M["carbon"], 12))
both(tube([(.262, .02, .738), (.235, .10, .62)], .026, "halofoot", M["carbon"], 12))
m = lofted([(-.80, .075, .755, .700, .727, 3.2, 3.2), (-.765, .082, .760, .695, .727, 3.2, 3.2), (-.745, .082, .760, .695, .727, 3.2, 3.2)], "mirror", M["paint"], 8, 28)
for v in m.data.vertices: v.co.x += .47; v.co.y += .10 * (v.co.x - .47)
both(m)
g = plate([(.402, .703), (.538, .703), (.538, .752), (.402, .752)], "x", 0, .002, "glass", M["metal"])
for v in g.data.vertices: v.co = Vector((v.co.y, -.7435 + v.co.x + .1 * (v.co.y - .47), v.co.z))
both(g)
both(tube([(.40, -.77, .715), (.30, -.80, .62)], .008, "mirrorarm", M["carbon"], 8, flat=1)); both(tube([(.53, -.77, .70), (.58, -.52, .61)], .007, "mirrorarm2", M["carbon"], 8))
for y in (-1.32, .02): B(tube([(0.05, y, .62 if y < 0 else .95), (0.05, y + .01, .70 if y < 0 else 1.08)], .003, "ant", M["black"], 6))
B(tube(smooth_path([(0, -2.12, .47), (0, -2.12, .56), (0, -2.18, .585)], 6), .005, "pitot", M["metal"], 6))
# driver
hel = lofted([(-.375, .02, .80, .70, .748, 2.2, 2.4), (-.36, .070, .838, .665, .748, 2.2, 2.6), (-.31, .108, .872, .632, .748, 2.2, 2.8), (-.22, .124, .888, .622, .752, 2.1, 2.8),
              (-.13, .112, .870, .632, .752, 2.1, 2.6), (-.075, .070, .825, .67, .75, 2.1, 2.4), (-.06, .02, .775, .72, .75, 2.1, 2.2)], "helmet", M["helmet"], 40, 48)
B(hel)
B(lofted([(-.42, .10, .60, .40, .5, 2.5, 2.5), (-.33, .20, .645, .36, .5, 2.6, 2.5), (-.18, .215, .655, .34, .5, 2.6, 2.5), (-.08, .19, .63, .34, .5, 2.5, 2.5)], "torso", M["suit"], 20, 30))
arm = both(tube(smooth_path([(.185, -.24, .56), (.205, -.42, .47), (.165, -.60, .515), (.128, -.70, .565)], 14), [.050 - .016 * q for q in np.linspace(0, 1, 14)], "arm", M["suit"], 12))
# steering wheel is its own node, pivot at its centre
SW = (0, -.725, .575); sw = []
sw.append(plate([(-.115, .045), (-.135, .02), (-.135, -.045), (-.085, -.06), (.085, -.06), (.135, -.045), (.135, .02), (.115, .045), (.05, .06), (-.05, .06)], "z", 0, .022, "swb", M["carbon"], .005))
sw.append(plate([(-.05, -.005), (.05, -.005), (.05, .045), (-.05, .045)], "z", .013, .004, "sws", M["screen"]))
for sx in (-1, 1): sw.append(tube([(sx * .135, .05, 0), (sx * .148, 0, .002), (sx * .138, -.06, 0)], .016, "grip", M["pad"], 10))
for i, (x, y) in enumerate([(-.09, .03), (.09, .03), (-.09, 0), (.09, 0), (-.05, -.035), (0, -.035), (.05, -.035)]):
    sw.append(lathe([(0, 0.0001), (.006, 0.0001), (.006, .008), (0, .008)], "btn", M["lamp"] if i % 3 == 0 else M["metal"], 10, "x"))
    b = sw[-1]
    for v in b.data.vertices: v.co = Vector((x + v.co.y, y + v.co.z, .011 + v.co.x))
swo = join(sw, "steering_wheel")
rot = np.array([[1, 0, 0], [0, math.cos(1.15), -math.sin(1.15)], [0, math.sin(1.15), math.cos(1.15)]])
swo.data.transform(__import__("mathutils").Matrix.Rotation(math.radians(66), 4, "X"))
swo.location = SW
B(lofted([(2.352, .036, .362, .288, .325, 7, 7), (2.372, .034, .360, .290, .325, 7, 7)], "rain", M["lamp"], 4, 28))

# ---------------------------------------------------------------- suspension
def armp(a, b, w=.034, t=.32, name="arm"):
    return tube([a, b], w, name, M["carbon"], 10, flat=t)
UX, URX = .66, .60
for a, b in [((.165, -2.24, .465), (UX, FY - .01, .505)), ((.20, -1.70, .500), (UX, FY + .01, .505)),
             ((.150, -2.26, .240), (UX, FY - .01, .215)), ((.19, -1.66, .245), (UX, FY + .01, .215)),
             ((.18, -1.93, .490), (UX - .02, FY, .235)), ((.16, -2.18, .40), (UX, FY - .13, .42)),
             ((.12, 1.28, .43), (URX, RY - .02, .50)), ((.09, 1.92, .40), (URX, RY + .02, .50)),
             ((.20, 1.20, .20), (URX, RY - .02, .21)), ((.10, 1.95, .24), (URX, RY + .02, .21)), ((.13, 1.45, .22), (URX - .02, RY, .47))]:
    both(armp(a, b, .030 if a[1] < 0 else .032))
both(tube([(.10, RY, .335), (URX, RY, .36)], .024, "shaft", M["metal"], 12))

# ---------------------------------------------------------------- wheels (centred on origin, axle along X, outside = +X)
def wheel(W, name):
    h = W / 2; o = []
    prof = [(-h + .030, RIM - .004), (-h + .008, RIM + .012), (-h, RIM + .045), (-h + .002, RIM + .080), (-h + .012, TR - .022), (-h + .030, TR - .008), (-h + .060, TR - .002),
            (0, TR), (h - .060, TR - .002), (h - .030, TR - .008), (h - .012, TR - .022), (h - .002, RIM + .080), (h, RIM + .045), (h - .008, RIM + .012), (h - .030, RIM - .004)]
    t = lathe(prof, "tyre", M["rubber"], 64); o.append(t)
    # rim barrel, dished cover with radial slots
    o.append(lathe([(h - .030, RIM - .003), (h - .022, RIM - .006), (h - .022, RIM - .016), (h - .055, RIM - .024), (-h + .05, RIM - .022), (-h + .030, RIM - .003)], "barrel", M["dark"], 64))
    o.append(lathe([(h - .055, RIM - .023), (h - .062, .17), (h - .070, .10), (h - .058, .055), (h - .040, .048), (h - .036, .0001)], "cover", M["dark"], 64))
    for k in range(10):
        a = 2 * math.pi * k / 10
        s = loft([[(h - .058 + dx, r * math.cos(a + da), r * math.sin(a + da)) for dx, da in ((0, -.10 * w), (.010, -.06 * w), (.010, .06 * w), (0, .10 * w))] for r, w in ((.055, 2.6), (.10, 1.3), (.16, 1.0), (.208, 1.25))], "spoke", M["metal"]); o.append(s)
    o.append(lathe([(h - .038, .0001), (h - .010, .0001), (h - .010, .020), (h - .016, .024), (h - .038, .026)], "nut", M["lamp"], 6))
    o.append(lathe([(-h + .06, .10), (-h + .06, .205), (-h + .075, .205), (-h + .075, .10)], "disc", M["dark"], 48))
    w = join(o, name); smooth_by_angle(w, 32); return w
wf, wr = wheel(FW, "wheel_front"), wheel(RW, "wheel_rear")
# non-rotating upright: brake drum and the winglet over the front tyre
def upright(W, name, wl):
    h = W / 2; o = [lathe([(-h + .02, .06), (-h - .015, .09), (-h - .02, .200), (-h + .03, .215), (-h + .06, .20)], "drum", M["carbon"], 40)]
    d = lofted([(-.30, .022, .10, -.12, 0, 3, 3), (-.12, .03, .13, -.13, 0, 3, 3), (.05, .02, .10, -.10, 0, 3, 3)], "duct", M["carbon"], 10, 20)
    for v in d.data.vertices: v.co.x += -h - .03
    recess(d, -.30, .1, .005, M["black"]); o.append(d)
    if wl:
        S = []
        for q in np.linspace(0, 1, 14):
            a = math.radians(-62 + 78 * q); r = TR + .035
            S.append([(-h + .02 + dx, math.sin(a) * (r + dz), math.cos(a) * (r + dz)) for dx, dz in ((-.010, -.05), (.14 * (1 - .3 * q), .004), (.14 * (1 - .3 * q), .010), (-.014, -.044))])
        o.append(loft(S, "winglet", M["carbon"]))
    return join(o, name)
uf, ur = upright(FW, "upright_front", True), upright(RW, "upright_rear", False)
for u in (uf, ur): smooth_by_angle(u)

car = join(body, "body"); smooth_by_angle(car, 38); smooth_by_angle(flap, 40); smooth_by_angle(swo, 30)
tri = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
print("TRIS", {o.name: tri(o) for o in (car, flap, swo, wf, wr, uf, ur)})

# The real cars of 2022-25 look stretched on screen, so the stretches between the
# cockpit and the axles are drawn in. Wheels, wings and cockpit keep their shape.
WX = [-3.4, -1.86, -1.72, -1.08, -.94, .12, .28, 1.20, 1.36, 2.8]; WS = [0, 0, -.018, -.252, -.27, -.27, -.29, -.528, -.546, -.546]
def warp(y): return float(spline(WX, WS, [y])[0]) + .27 + y
def shorten():
    for o in (car, flap, swo):
        n = len(o.data.vertices); c = np.empty(n * 3); o.data.vertices.foreach_get("co", c); c = c.reshape(-1, 3); off = np.array(o.location)
        c[:, 1] = spline(WX, WS, c[:, 1] + off[1]) + .27 + c[:, 1]; o.data.vertices.foreach_set("co", c.ravel()); o.data.update()
    global FY, RY
    FY, RY = warp(FY), warp(RY); ys = [v.co.y for v in car.data.vertices]; print("LENGTH %.2f  wheelbase %.2f  axles %.3f %.3f  shift rear %.3f" % (max(ys) - min(ys), RY - FY, FY, RY, warp(2.37) - 2.37))

def place_preview():
    for (x, y, w, u) in ((FX, FY, wf, uf), (RX, RY, wr, ur)):
        for s in (1, -1):
            for src in (w, u):
                c = src if s == 1 else mirror(src); c.location = (s * x, y, TR)

def studio(prefix, shots, res=(1500, 850), samples=48):
    sc = bpy.context.scene; use_gpu(sc, samples); sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = res
    wd = bpy.data.worlds.new("w"); sc.world = wd; wd.use_nodes = True
    wd.node_tree.nodes["Background"].inputs[0].default_value = (.55, .62, .72, 1); wd.node_tree.nodes["Background"].inputs[1].default_value = .8
    fl = obj_from([(-40, -40, 0), (40, -40, 0), (40, 40, 0), (-40, 40, 0)], [(0, 1, 2, 3)], "fl", material("fl", (.16, .16, .17), .8))
    l = bpy.data.lights.new("s", "SUN"); l.energy = 4; l.angle = .02; lo = bpy.data.objects.new("s", l); sc.collection.objects.link(lo); lo.rotation_euler = (.7, .35, .5)
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); sc.collection.objects.link(cam); sc.camera = cam
    sc.view_settings.view_transform = "AgX"
    for n, pos, tgt, lens in shots:
        cam.location = pos; cam.data.lens = lens; cam.rotation_euler = (Vector(tgt) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = os.path.join(OUT, f"{prefix}_{n}.png"); bpy.ops.render.render(write_still=True)
SHOTS = [("wing", (-2.2, 4.6, 1.5), (0, 2.1, .6), 60), ("front", (3.6, -6.2, 1.9), (0, -.4, .35), 50), ("rear", (-3.4, 6.0, 2.0), (0, .3, .4), 50), ("side", (8.5, -.3, .9), (0, -.3, .45), 55), ("top", (0.01, -.6, 9), (0, -.3, 0), 45)]
if MODE == "preview":
    shorten(); place_preview(); studio("car", SHOTS)

if MODE == "bake":
    sc = bpy.context.scene; use_gpu(sc, 1); W = os.path.join(OUT, "passes"); os.makedirs(W, exist_ok=True)
    IDS = list(M); groups = {"car": ([car, flap, swo, uf, ur], 4096), "wheel": ([wf, wr], 2048)}
    # park the loose parts away from each other so ambient occlusion stays local
    uf.location = (0, 0, 30); ur.location = (0, 0, 40); wf.location = (0, 0, 50); wr.location = (0, 0, 60)
    ground = obj_from([(-6, -6, 0), (6, -6, 0), (6, 6, 0), (-6, 6, 0)], [(0, 1, 2, 3)], "ground", material("g"))
    for g, (objs, size) in groups.items():
        bpy.ops.object.select_all(action="DESELECT")
        for o in objs: o.select_set(True); (o.data.uv_layers or o.data.uv_layers.new(name="uv")) if not len(o.data.uv_layers) else None
        bpy.context.view_layer.objects.active = objs[0]
        bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(58), island_margin=.0012, area_weight=.3, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        def bake(kind, socket=None, samples=1):
            im = bpy.data.images.new(kind, size, size, alpha=True, float_buffer=True); im.generated_color = (0, 0, 0, 0)
            for i, (n, m) in enumerate(M.items()):
                t = m.node_tree; nd = t.nodes.new("ShaderNodeTexImage"); nd.image = im; t.nodes.active = nd
                if kind != "ao":
                    e = t.nodes.new("ShaderNodeEmission"); out = next(x for x in t.nodes if x.type == "OUTPUT_MATERIAL")
                    if kind == "id": e.inputs[0].default_value = ((i + 1) / 64, 0, 0, 1)
                    else:
                        tc = t.nodes.new("ShaderNodeTexCoord" if kind == "pos" else "ShaderNodeNewGeometry")
                        ad = t.nodes.new("ShaderNodeVectorMath"); ad.operation = "ADD"; ad.inputs[1].default_value = (10, 10, 10)
                        t.links.new(tc.outputs["Object" if kind == "pos" else "Normal"], ad.inputs[0]); t.links.new(ad.outputs[0], e.inputs[0])
                    t.links.new(e.outputs[0], out.inputs[0])
            sc.cycles.samples = samples; sc.render.bake.margin = 6 if kind == "ao" else 3; sc.render.bake.use_clear = False
            for o in objs:
                bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
                bpy.ops.object.bake(type="AO" if kind == "ao" else "EMIT")
            a = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(a); a = a.reshape(size, size, 4)[::-1]
            np.save(os.path.join(W, f"{g}_{kind}.npy"), a[..., :1] if kind in ("id", "ao") else a[..., :3]); bpy.data.images.remove(im)
            for m in M.values():
                t = m.node_tree
                for n in [n for n in t.nodes if n.type in ("TEX_IMAGE", "EMISSION", "TEX_COORD", "NEW_GEOMETRY", "VECT_MATH")]: t.nodes.remove(n)
                t.links.new(t.nodes["Principled BSDF"].outputs[0], next(x for x in t.nodes if x.type == "OUTPUT_MATERIAL").inputs[0])
        sc.world = sc.world or bpy.data.worlds.new("w"); sc.world.light_settings.distance = .5
        bake("ao", samples=96); bake("pos"); bake("nor"); bake("id")
        print("BAKED", g, flush=True)
    open(os.path.join(W, "ids.txt"), "w").write(" ".join(IDS))
    bpy.data.objects.remove(ground); shorten()
    for o in (uf, ur, wf, wr): o.location = (0, 0, 0)
    for o in (car, flap, swo, uf, ur, wf, wr):                     # one material per atlas in the game
        n = "wheel" if o in (wf, wr) else "car"; o.data.materials.clear()
        o.data.materials.append(bpy.data.materials.get(n) or bpy.data.materials.new(n))
    flap.data.transform(__import__("mathutils").Matrix.Translation((0, -2.42, -1.0))); flap.location = (0, 2.42, 1.0)
    lod = []
    for o, r in ((car, .16), (wf, .22), (wr, .22), (uf, .3)):
        c = o.copy(); c.data = o.data.copy(); c.name = o.name + "_lod"; sc.collection.objects.link(c)
        d = c.modifiers.new("d", "DECIMATE"); d.ratio = r; apply_mods(c); lod.append(c); print(c.name, tri(c))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "car.glb"), use_selection=True, export_apply=True, export_materials="PLACEHOLDER", export_yup=True, export_tangents=False)
    print("GLB", os.path.getsize(os.path.join(OUT, "car.glb")))
