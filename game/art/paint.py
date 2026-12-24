"""Turns the baked passes of car.py into the car's textures.
  *_albedo.webp  colour of the unpainted parts, alpha = where team paint goes
  *_orm.webp     R occlusion, G roughness, B metalness
  *_normal.webp  panel gaps and fasteners
  livery_N.webp  weights: R second colour, G accent, B lettering (rest = main colour)
"""
import numpy as np, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from concurrent.futures import ThreadPoolExecutor
H = os.path.dirname(os.path.abspath(__file__)); W = os.path.join(H, "out", "passes"); DST = os.path.join(H, "..", "public", "models")
IDS = {n: i + 1 for i, n in enumerate(open(os.path.join(W, "ids.txt")).read().split())}
SM = lambda d, w=.0016: np.clip(d / w + .5, 0, 1)
F = "C:/Windows/Fonts/"
def text(s, font="seguibli.ttf", size=300, squeeze=1.0):
    f = ImageFont.truetype(F + font, size); b = f.getbbox(s); im = Image.new("L", (b[2] - b[0] + 20, b[3] - b[1] + 20))
    ImageDraw.Draw(im).text((10 - b[0], 10 - b[1]), s, 255, font=f)
    return np.asarray(im.resize((int(im.width * squeeze), im.height)), np.float32) / 255
def put(img, u, v, cu, cv, height, where, slant=0., wide=1.):
    """sample a lettering image at surface coords (u right, v up); centre + height in metres"""
    h, w = img.shape; k = h / height; x = (u - cu - slant * (v - cv)) * k / wide + w / 2; y = h / 2 - (v - cv) * k
    ok = where & (x > 0) & (x < w - 2) & (y > 0) & (y < h - 2); out = np.zeros(u.shape, np.float32)
    xi = x[ok]; yi = y[ok]; x0 = xi.astype(int); y0 = yi.astype(int); fx = xi - x0; fy = yi - y0
    out[ok] = (img[y0, x0] * (1-fx) + img[y0, x0+1] * fx) * (1-fy) + (img[y0+1, x0] * (1-fx) + img[y0+1, x0+1] * fx) * fy
    return out
def box(a, r):
    for ax in (0, 1):
        c = np.cumsum(np.pad(a, [(r + 1, r) if k == ax else (0, 0) for k in (0, 1)], mode="edge"), axis=ax, dtype=np.float64)
        n = a.shape[ax]; a = (np.take(c, range(2*r + 1, 2*r + 1 + n), ax) - np.take(c, range(0, n), ax)) / (2*r + 1)
    return a.astype(np.float32)
def blur(a, m, r): return np.where(m, box(a * m, r) / np.maximum(box(m.astype(np.float32), r), 1e-3), a)
def dilate(a, m, n=6):
    """bleed island colours outwards so mipmaps do not pick up the background"""
    a = a.copy(); m = m.copy()
    for _ in range(n):
        for ax, s in ((0, 1), (0, -1), (1, 1), (1, -1)):
            mm = np.roll(m, s, ax); new = mm & ~m; a[new] = np.roll(a, s, ax)[new]; m |= new
    return a
def save(name, *ch, size=None, q=88):
    a = (np.clip(np.stack(ch, -1), 0, 1) * 255 + .5).astype(np.uint8); im = Image.fromarray(a, "RGBA" if len(ch) == 4 else "RGB")
    if size and size != im.width: im = im.resize((size, size), Image.LANCZOS if len(ch) == 3 else Image.BOX)
    p = os.path.join(DST, name + ".webp"); im.save(p, quality=q, method=4, exact=True, alpha_quality=90); print(name, im.size, os.path.getsize(p) // 1024, "KB", flush=True)
#              sRGB colour        rough metal
LOOK = dict(paint=((1, 1, 1), .30, .0), carbon=((.135, .135, .145), .40, .1), black=((.045, .045, .05), .85, 0), metal=((.74, .74, .76), .30, 1),
    dark=((.20, .20, .215), .42, .8), rubber=((.125, .125, .13), .86, 0), helmet=((1, 1, 1), .18, 0), visor=((.05, .06, .09), .06, .5), suit=((.13, .14, .19), .9, 0),
    lamp=((.85, .04, .03), .35, 0), screen=((.10, .62, .66), .3, 0), pad=((.16, .16, .17), .92, 0), exhaust=((.50, .42, .35), .4, 1))
def load(g):
    f = lambda n: np.load(os.path.join(W, f"{g}_{n}.npy"))
    ident = np.rint(f("id")[..., 0] * 64).astype(np.int8); m = ident > 0
    return f("pos") - 10, f("nor") - 10, ident, np.clip(f("ao")[..., 0], 0, 1), m
def base(ident, m):
    al = np.zeros((*ident.shape, 3), np.float32); ro = np.full(ident.shape, .6, np.float32); me = np.zeros(ident.shape, np.float32)
    for n, i in IDS.items():
        k = ident == i; c, r, t = LOOK[n]; al[k] = c; ro[k] = r; me[k] = t
    return al, ro, me
def normal_from(h, P, m):
    """height in metres -> tangent-space normal; texel size comes from the position pass"""
    e = np.linalg.norm(np.diff(P[::8, :, :], axis=1), axis=-1); s = np.median(e[(e > 1e-5) & (e < .01)])
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * s); gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * s)   # rows run downwards
    gx = np.clip(gx, -1.2, 1.2); gy = np.clip(gy, -1.2, 1.2); n = 1 / np.sqrt(gx**2 + gy**2 + 1)
    return -gx * n * .5 + .5, gy * n * .5 + .5, n * .5 + .5, s
TAB = np.random.default_rng(11).random(1 << 16).astype(np.float32)
def vnoise(P, f, seed=0, stretch=(1, 1, 1)):
    q = P.reshape(-1, 3) * (np.array(stretch, np.float32) * f) + 311.7 * (seed + 1); c = np.floor(q); t = (q - c).astype(np.float32); t = t * t * (3 - 2 * t); c = c.astype(np.int32); o = np.zeros(len(q), np.float32)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                h = ((c[:, 0] + dx) * 73856093 ^ (c[:, 1] + dy) * 19349663 ^ (c[:, 2] + dz) * 83492791); h = (h ^ (h >> 13)) & 0xffff
                o += TAB[h] * (t[:, 0] if dx else 1 - t[:, 0]) * (t[:, 1] if dy else 1 - t[:, 1]) * (t[:, 2] if dz else 1 - t[:, 2])
    return o.reshape(P.shape[:2]) * 2 - 1
def fbm(P, f, oct=4, seed=0, stretch=(1, 1, 1)):
    o = 0; a = 1; n = 0
    for k in range(oct): o = o + a * vnoise(P, f * 2 ** k, seed + k, stretch); n += a; a *= .55
    return o / n * 1.5
def half(fn, P):
    """evaluate a smooth field on every second texel, then double it back up"""
    return np.repeat(np.repeat(fn(P[::2, ::2]), 2, 0), 2, 1)
def noise3(P, f, seed=0): return half(lambda p: fbm(p, f / 6, 3, seed), P)
def car():
    P, N, ident, ao, m = load("car"); x, y, z = P[..., 0], P[..., 1], P[..., 2]; al, ro, me = base(ident, m)
    paint = (ident == IDS["paint"]); hel = ident == IDS["helmet"]; carbon = ident == IDS["carbon"]; body = z < 5; paint &= body
    # helmet: visor slot follows the shape instead of the polygons
    vis = hel & (y < -.150) & (z > .722) & (z < .806); glass = hel & (y < -.165) & (z > .729) & (z < .799)
    al[vis] = (.05, .05, .055); ro[vis] = .6; al[glass] = LOOK["visor"][0]; ro[glass] = .05; me[glass] = .6
    hel &= ~vis; ao = blur(ao, m, 2); ao = np.clip(ao * 1.05, 0, 1) ** 1.15
    # carbon: faint cloudy sheen so big flat parts are not dead
    w = noise3(P, 40) * .5 + noise3(P, 14, 3) * .5; al[carbon] *= (1 + .16 * w[carbon])[:, None]; ro[carbon] += .07 * w[carbon]
    # panel gaps + fasteners on the painted shell
    hgt = np.zeros_like(x); shell = paint & (np.abs(x) < .84) & (y > -2.7) & (y < 1.95) & (z > .08); gap = np.zeros_like(x)
    def seam(d, where, wd=.0034): 
        g = np.clip(1 - np.abs(d) / wd, 0, 1) * where; np.maximum(gap, g, out=gap)
    inner = np.abs(x) < .42
    seam(y + 1.32, shell & inner); seam(y + 2.36, shell & inner); seam(y - .92 + .25 * (z - .5), shell); seam(y - .02, shell & (np.abs(x) > .36))
    seam(z - (.60 - .10 * np.maximum(0, y - .2)), shell & (y > .1) & (y < .92) & (np.abs(x) < .32)); seam(np.abs(x) - .60, shell & (y > .02) & (y < .90) & (N[..., 2] > .3))
    def bolts(c, a, step, where, r=.0058):
        d = np.hypot(c, (a + step / 2) % step - step / 2); k = where & (d < r); al[k] = (.42, .42, .44); np.maximum(gap, np.clip(1 - np.abs(d - r) / .0022, 0, 1) * where, out=gap); bolt[k] = True
    bolt = np.zeros(x.shape, bool); ang = np.arctan2(x, z - .4) * .25
    bolts(y + 1.335, ang, .055, shell & inner); bolts(y + 2.375, ang, .05, shell & inner); bolts(y - .905 + .25 * (z - .5), np.where(np.abs(x) > .3, x, z), .09, shell)
    hgt = -np.clip(gap * 1.6, 0, 1) * .0022; al *= (1 - .85 * np.clip(gap * 1.4, 0, 1))[..., None]
    nx, ny, nz, s = normal_from(hgt, P, m); print("car texel mm", s * 1000)
    painted = (paint | hel) & ~bolt; ao3 = ao * (1 - .55 * gap); ro += .03 * noise3(P, 9, 5) * painted
    st = half(lambda p: fbm(p, 9, 4, 21, (1, .16, 1)), P); cl = half(lambda p: fbm(p, 5, 5, 31), P); fine = half(lambda p: fbm(p, 60, 3, 41), P)
    low = np.clip((.34 - z) / .30, 0, 1); behind = np.clip(1 - np.abs(y + .42) / .55, 0, 1) * np.clip((np.abs(x) - .33) / .2, 0, 1) + np.clip((y - 1.0) / .8, 0, 1) * .8
    dirt = np.clip((low * .75 + behind * .50 + .06) * (1 + 1.5 * st + .7 * cl) + .22 * np.clip(cl - .15, 0, 1), 0, 1) * (ident > 0) * body; dirt[glass | vis] *= .1
    dirt = np.clip(dirt + .8 * (1 - ao) ** 2 * (paint | carbon), 0, .85); lead = np.clip((-2.0 - y) / .6, 0, 1) + .35 * np.clip(-(y + .3), 0, 1) * (N[..., 1] < -.25)
    chip = (vnoise(P[::1, ::1], 150, 5) > .82 - .22 * lead) & (paint | hel) & (lead > .15) & (N[..., 1] < .1); al[chip] = (.36, .35, .34); ro[chip] = .75
    al = al * (1 - dirt[..., None] * .62) + dirt[..., None] * .62 * np.array((.23, .205, .175), np.float32) * np.where(paint | hel, 1.15, .75)[..., None]
    ro = np.clip(ro + dirt * .45 + .10 * np.clip(cl, 0, 1) * (paint | hel) + .05 * fine, .04, 1); me *= 1 - dirt * .7; me = np.where((paint | hel) & ~chip, .34 * (1 - dirt), me)
    al[carbon] *= (1 + .35 * cl[carbon] + .20 * fine[carbon])[:, None]
    S = np.abs(N[..., 0]) > .3; Lx = x > 0; us = np.where(Lx, y, -y); sg = np.where(Lx, 1, -1); small = lambda t, f="bahnschrift.ttf": text(t, f, 160)
    for t, cy, cz, h, w in (("AERO-X", -.42, .842, .026, carbon & (z > .80)), ("VELOCE  /  NITRO  /  APEX TYRES  /  WEB GP", .28, .087, .013, carbon & (z < .12)), ("NO STEP", -.62, .105, .016, carbon & (z < .3)), ("OCTANE RACING FUEL", -2.62, .062, .012, S & (z < .2) & (y < -2)),
                            ("PIT-STOP TOOLS", 2.12, .47, .020, S & (y > 1.8)), ("FIRE  E", -.86, .52, .018, paint & S), ("LIFT HERE", 1.02, .30, .016, paint & S), ("JACK", -1.42, .30, .018, paint & S), ("P 1.7 BAR", 1.62, .52, .014, carbon & S)):
        k = put(small(t), us, z, cy * sg, cz, h, w & S)[..., None]; al = al * (1 - k) + k * np.array((.80, .80, .80)) * np.where(paint, .9, 1)[..., None]
    # ---- liveries -------------------------------------------------------------------------------------------------
    side = np.abs(N[..., 0]) > .35; L = np.where(np.abs(x) > .84, N[..., 0] > 0, x > 0); L = np.where((y > 1.88) & (np.abs(x) > .4), N[..., 0] > 0, L); u = np.where(L, y, -y); top = N[..., 2] > .25; trunk = paint & (y > -2.75) & (y < 1.95) & (np.abs(x) < .84)
    fwing = paint & (y < -2.2) & (z < .36) & ((np.abs(x) > .17) | (z < .15)); fend = fwing & (np.abs(x) > .86); rwing = paint & (y > 1.88) & (np.abs(x) > .03) & (z > .40); rend = rwing & (np.abs(x) > .455)
    cab = np.abs(x)
    T = {k: text(k) for k in ("VELOCE", "AERO-X", "NITRO", "OCTANE", "WEB GP", "PIT-STOP")}
    def livery(k):
        a = np.zeros_like(x); b = np.zeros_like(x); c = np.zeros_like(x)
        if k == 1:      # wave: second colour washes up towards the tail
            d = (.345 + .30 * np.tanh((y - .55) * 1.5) + .10 * np.sin(y * 2.2 + .4)) - z; A = SM(d) * trunk; ln = (SM(d + .030) - SM(d + .004)) * trunk
            nose = SM(-2.50 - y + .6 * cab) * trunk; a = np.maximum(A, nose); b = np.maximum(ln, (SM(-2.44 - y + .6 * cab) - SM(-2.485 - y + .6 * cab)) * trunk)
            a = np.maximum(a, fwing & ~fend); a = np.maximum(a, rwing & ~rend); b = np.maximum(b, fend & (z > .20)); b = np.maximum(b, rend & (z < .53))
        elif k == 2:    # shards: hard diagonal cuts
            d = y * .75 + z * 1.05 - .72; A = SM(d) * trunk; b = (SM(d + .085) - SM(d + .045) + SM(d + .15) - SM(d + .13)) * trunk
            e = -(y + 1.72) - 1.3 * cab; a = np.maximum(A, SM(e) * trunk); b = np.maximum(b, (SM(e + .05) - SM(e + .02)) * trunk); lo = SM(.20 + .10 * np.maximum(0, -y) - z) * trunk * (y > -1.3); a = np.maximum(a, lo)
            a = np.maximum(a, fend | rend); b = np.maximum(b, rwing & ~rend & (y > 2.24)); b = np.maximum(b, fwing & ~fend & (y > -2.62))
        else:           # classic: twin stripes nose to tail, dark sills
            st = (SM(cab - .040) - SM(cab - .088)) * trunk * (N[..., 2] > .05) * (y < .95); a = SM(.27 - z + .04 * np.maximum(0, y)) * trunk * (y > -1.6); b = st + (SM(.292 - z + .04 * np.maximum(0, y)) - SM(.278 - z + .04 * np.maximum(0, y))) * trunk * (y > -1.6)
            a = np.maximum(a, SM(y - 1.02) * trunk); b = np.maximum(b, (SM(y - .975) - SM(y - 1.0)) * trunk); a = np.maximum(a, rwing & ~rend); b = np.maximum(b, fwing & ~fend & (z < .14)); a = np.maximum(a, fend)
        a = np.where(hel, SM(.728 - z) + SM(cab - .0) * SM(.030 - cab) * (z > .80), a); b = np.where(hel, (SM(.050 - cab) - SM(.030 - cab)) * (z > .80) + SM(np.abs(z - .715) * -1 + .007), b)
        pod = trunk & side & (cab > .33)
        names = {1: ("VELOCE", "AERO-X", "NITRO"), 2: ("OCTANE", "WEB GP", "VELOCE"), 3: ("AERO-X", "NITRO", "OCTANE")}[k]
        c = put(T[names[0]], u, z, *((.12, .50) if 0 else (np.where(L, .22, -.22), .445)), .135, pod & (y > -.45) & (y < .95), .18, 1.3)
        cov = trunk & side & (cab < .30) & (z > .60) & (y > .1); c = np.maximum(c, put(T[names[1]], u, z, np.where(L, .52, -.52), .765, .085, cov, .15, 1.3))
        c = np.maximum(c, put(T[names[2]], u, z, np.where(L, 2.16, -2.16), .60, .070, rend & side)); c = np.maximum(c, put(T[names[1]], u, z, np.where(L, -2.60, 2.60), .125, .060, fend & side))
        c = np.maximum(c, put(T[names[0]], -x, -y, 0, -2.345, .085, rwing & ~rend & (y > 2.24) & (N[..., 2] > .2)))
        c = np.maximum(c, put(T[names[2]], u, z, np.where(L, -1.62, 1.62), .43, .075, trunk & side & (y < -1.36) & (y > -1.95), 0, 1.35))
        b = np.clip(b, 0, 1) * (1 - c); a = np.clip(a, 0, 1) * (1 - c) * (1 - b)
        fl = (paint | hel); return [dilate(np.where(fl, q, 0), m, 4) for q in (a, b, c)]
    jobs = [lambda k=k: save(f"livery_{k}", *livery(k), q=86) for k in (1, 2, 3)]
    jobs += [lambda: save("car_albedo", *[dilate(al[..., i], m) for i in range(3)], dilate(painted.astype(np.float32), m), size=2048),
             lambda: save("car_orm", *[dilate(q, m) for q in (ao3, ro, me)], size=2048), lambda: save("car_normal", *[np.where(m, q, v) for q, v in ((nx, .5), (ny, .5), (carbon * 1., 0))], q=90)]
    with ThreadPoolExecutor(3) as ex: [f.result() for f in [ex.submit(j) for j in jobs]]
def wheel():
    P, N, ident, ao, m = load("wheel"); x, y, z = P[..., 0], P[..., 1], P[..., 2]; al, ro, me = base(ident, m); ao = blur(ao, m, 2)
    r = np.hypot(y, z); th = np.arctan2(y, z); rub = ident == IDS["rubber"]; face = rub & (N[..., 0] > .45) & (x > 0)
    band = np.zeros_like(x); mid = .299
    for t0 in (0, np.pi): 
        dt = (th - t0 + np.pi) % (2 * np.pi) - np.pi
        band = np.maximum(band, face * (SM(r - .286, .002) - SM(r - .293, .002)) * (np.abs(dt) > .82) * (np.abs(dt) < 2.3)); band = np.maximum(band, put(text("APEX", "seguibli.ttf"), dt * mid, r, 0, mid, .042, face))
    band = np.clip(band, 0, 1)
    for t0 in (np.pi / 2, -np.pi / 2):
        dt = (th - t0 + np.pi) % (2 * np.pi) - np.pi; t = put(text("P-RACE 18", "bahnschrift.ttf"), dt * .315, r, 0, .3165, .018, face); al[..., :] = np.where((t > 0)[..., None], al * (1 - t[..., None]) + .8 * t[..., None], al)
    tread = rub & (np.abs(N[..., 0]) < .6); g = np.sin(x * 900 + 2 * noise3(P, 60)) * .5 + noise3(P, 90, 2); gr = half(lambda p: fbm(p, 55, 4, 9, (.35, 1, 1)), P); pick = np.clip(half(lambda p: fbm(p, 70, 3, 19), P) - .45, 0, 1) * 2.2; al[tread] *= (1.25 + .35 * gr[tread] + .8 * pick[tread])[:, None]; ro[tread] = np.clip(.90 - .12 * gr[tread], 0, 1)
    dust = np.clip(.35 + .8 * half(lambda p: fbm(p, 14, 4, 29), P), 0, 1); al = al * (1 - .30 * dust[..., None]) + .30 * dust[..., None] * np.array((.21, .19, .17)); ro[face] = .70 + .15 * dust[face]; ro[~rub & m] += .18 * dust[~rub & m]; band = band * (1 - .35 * dust)
    ribs = np.sin(r * 2600) * face * (r > .325) * .00016
    hgt = np.where(face, .0006 * band, 0) + np.where(tread, .0016 * gr + .0012 * pick, 0) + ribs; nx, ny, nz, s = normal_from(hgt, P, m); print("wheel texel mm", s * 1000)
    nut = ident == IDS["lamp"]; al[nut] = (.75, .75, .78); me[nut] = .9
    save("wheel_albedo", *[dilate(al[..., i], m) for i in range(3)], dilate(band, m), size=2048); save("wheel_orm", *[dilate(q, m) for q in (ao, ro, me)]); save("wheel_normal", nx, ny, nz, q=90)
def detail():
    n = 512; t = 16; q = (np.arange(n) + .5) / n * t; X, Y = np.meshgrid(q, q); i, j = X.astype(int), Y.astype(int); warp = ((i + j) % 4) < 2          # 2/2 twill
    a = np.where(warp, X % 1, Y % 1) - .5; along = np.where(warp, Y, X); prof = np.sqrt(np.clip(1 - (2 * a) ** 2 * .92, 0, 1))
    run = np.where(warp, (Y - i) % 4 if 0 else (j + i) % 4 + Y % 1, (i + j) % 4 - 2 + X % 1) / 2; h = prof * (.55 + .45 * np.sin(np.pi * np.clip(run, 0, 1))); fib = np.sin(a * 60) * .035; h = h + fib
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 2.2; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 2.2; k = 1 / np.sqrt(gx**2 + gy**2 + 1); shade = np.where(warp, .72, .40) * (.55 + .45 * prof) + fib
    r = np.random.default_rng(5); f = np.hypot(*np.meshgrid(np.fft.fftfreq(n) * n, np.fft.fftfreq(n) * n)); rip = np.fft.ifft2(np.fft.fft2(r.normal(size=(n, n))) * np.exp(-((f - 22) / 11) ** 2)).real; rip = rip / rip.std() * .13 + .5
    save("detail", -gx * k * .5 + .5, gy * k * .5 + .5, shade, rip, q=94)
if __name__ == "__main__":
    os.makedirs(DST, exist_ok=True); w = sys.argv[1:] or ["detail", "wheel", "car"]
    for n in w: globals()[n]()
    import shutil; shutil.copy(os.path.join(H, "out", "car.glb"), os.path.join(DST, "car.glb"))
