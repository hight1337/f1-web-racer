"""Afternoon sky with volumetric clouds. 1 unit = 100 m. blender -b -P sky.py -- preview|final
Sun: elevation 31 deg, azimuth so that in the game it stands at (x .55, z .84)."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
FINAL = sys.argv[-1] == "final"; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
reset(); sc = bpy.context.scene; use_gpu(sc, 160 if FINAL else 32); sc.cycles.use_denoising = True
EL = math.radians(31); D = Vector((.55, -.835, 0)).normalized() * math.cos(EL); D.z = math.sin(EL)
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True; t = w.node_tree; s = t.nodes.new("ShaderNodeTexSky")
print("sky types", [i.identifier for i in s.bl_rna.properties["sky_type"].enum_items])
s.sky_type = "MULTIPLE_SCATTERING"; s.sun_elevation = EL; s.sun_rotation = math.atan2(D.x, D.y); s.sun_disc = False; s.altitude = 150
for k, v in (("air_density", 1.0), ("aerosol_density", 1.4), ("ozone_density", 1.6)):
    if hasattr(s, k): setattr(s, k, v)
t.links.new(s.outputs[0], t.nodes["Background"].inputs[0]); t.nodes["Background"].inputs[1].default_value = 1
l = bpy.data.lights.new("sun", "SUN"); l.energy = 105; l.angle = .01; l.color = (1, .90, .76); lo = bpy.data.objects.new("sun", l); sc.collection.objects.link(lo); lo.rotation_euler = D.to_track_quat("Z", "Y").to_euler()
obj_from([(-900, -900, -1), (900, -900, -1), (900, 900, -1), (-900, 900, -1)], [(0, 1, 2, 3)], 'land', material('land', (.17, .17, .14), 1))
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 20)); c = bpy.context.object; c.scale = (420, 420, 13)
m = bpy.data.materials.new("cloud"); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); N = t.nodes.new; K = t.links.new
out = N("ShaderNodeOutputMaterial"); v = N("ShaderNodeVolumeScatter"); v.inputs["Anisotropy"].default_value = .45; v.inputs["Color"].default_value = (.985, .988, .995, 1); K(v.outputs[0], out.inputs["Volume"])
geo = N("ShaderNodeNewGeometry"); sep = N("ShaderNodeSeparateXYZ"); K(geo.outputs["Position"], sep.inputs[0])
def math_(op, a, b=None, c=None, clamp=False):
    n = N("ShaderNodeMath"); n.operation = op; n.use_clamp = clamp
    for i, q in enumerate((a, b, c)):
        if q is None: continue
        if isinstance(q, (int, float)): n.inputs[i].default_value = q
        else: K(q, n.inputs[i])
    return n.outputs[0]
def noise(scale, det, rough, off, stretch=(1, 1, 1)):
    mp = N("ShaderNodeMapping"); mp.inputs["Location"].default_value = off; mp.inputs["Scale"].default_value = stretch; K(geo.outputs["Position"], mp.inputs[0])
    n = N("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = scale; n.inputs["Detail"].default_value = det; n.inputs["Roughness"].default_value = rough; K(mp.outputs[0], n.inputs["Vector"]); return n.outputs[0]
big = noise(.021, 2, .5, (31, 12, 0), (1, 1, .3)); mid = noise(.085, 9, .56, (3, 4, 5))
h = math_("DIVIDE", math_("SUBTRACT", sep.outputs[2], 13.5), 13.0)                    # 0 at the base, 1 at the top
shape = math_("ADD", math_("MULTIPLY", big, 1.15), math_("MULTIPLY", mid, .95))
thr = math_("ADD", 1.10, math_("MULTIPLY", math_("POWER", math_("MAXIMUM", h, 0), 1.6), .42)); base = math_("MULTIPLY", h, 14., clamp=True)
dens = math_("MULTIPLY", math_("MULTIPLY", math_("SUBTRACT", shape, thr), 9., clamp=True), math_("MULTIPLY", base, 2.6)); K(dens, v.inputs["Density"])
c.data.materials.append(m)
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); sc.collection.objects.link(cam); sc.camera = cam; cam.location = (0, 0, 0); cam.rotation_euler = (math.pi / 2, 0, 0); cam.data.clip_end = 2000
cam.data.type = "PANO"; holder = cam.data if hasattr(cam.data, "panorama_type") else cam.data.cycles; holder.panorama_type = "EQUIRECTANGULAR"
holder.latitude_min = 0; holder.latitude_max = math.pi / 2
W = 4096 if FINAL else 1536; sc.render.resolution_x = W; sc.render.resolution_y = W // 4
sc.cycles.max_bounces = 40; sc.cycles.volume_bounces = 32 if FINAL else 24; sc.cycles.volume_step_rate = 1
sc.render.image_settings.file_format = "OPEN_EXR"; sc.render.image_settings.color_depth = "32"; sc.view_settings.view_transform = "Raw"; p = os.path.join(OUT, "sky.exr"); sc.render.filepath = p
import time; q = time.time(); bpy.ops.render.render(write_still=True); print("RENDER", time.time() - q)
im = bpy.data.images.load(p); a = np.empty(W * (W // 4) * 4, np.float32); im.pixels.foreach_get(a); a = a.reshape(W // 4, W, 4)[::-1, :, :3]; np.save(os.path.join(OUT, "sky.npy"), a); print("RANGE", a.min(), a.mean((0, 1)), a.max(), np.percentile(a, 99))
