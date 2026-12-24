"""Packs ground and sky renders into web textures (run with the art venv)."""
import numpy as np, os, sys
from PIL import Image
H = os.path.dirname(os.path.abspath(__file__)); O = os.path.join(H, "out"); D = os.path.join(H, "..", "public", "tex"); os.makedirs(D, exist_ok=True)
srgb = lambda x: np.where(x <= .0031308, x * 12.92, 1.055 * np.maximum(x, 1e-9) ** (1 / 2.4) - .055)
def out(n, a, q=88, mode="RGB"): p = os.path.join(D, n + ".webp"); Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8), mode).save(p, quality=q, method=5, exact=True); print(n, a.shape, a.reshape(-1, a.shape[-1]).mean(0).round(3), os.path.getsize(p) // 1024, "KB")
def ground():
    for k in ("grass", "gravel", "asphalt"):
        c = np.load(f"{O}/g_{k}_col.npy"); n = np.load(f"{O}/g_{k}_nor.npy") * 2 - 1; n[..., :2] *= dict(grass=.55, gravel=1, asphalt=.9)[k]; n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-4)
        out(k, srgb(c)); out(k + "_n", n * .5 + .5, 90)
    # macro variation: three independent tileable cloud noises
    N = 512; r = np.random.default_rng(3); f = np.hypot(*np.meshgrid(np.fft.fftfreq(N) * N, np.fft.fftfreq(N) * N)); ch = []
    for e, lo in ((1.9, 2), (1.5, 6), (1.1, 1)):
        s = np.fft.fft2(r.normal(size=(N, N))) * np.where(f < lo, 0, np.maximum(f, 1) ** -e); s = np.fft.ifft2(s).real; ch.append(np.clip(s / s.std() * .19 + .5, 0, 1))
    out("macro", np.stack(ch, -1), 92)
def sky():
    a = np.load(f"{O}/sky.npy"); s = 1 / (np.median(a[-60:].max(-1)) * 1.35); a = a * s; h, w = a.shape[:2]; print("scale", s); MAX = 4.
    out("sky", np.sqrt(np.clip(a / MAX, 0, 1)), 93)
    # lighting map: full sphere, small, with the ground bouncing light back
    e = a.reshape(h // (h // 64), h // 64, 256, w // 256, 3).mean((1, 3)); g = e[-10:].mean((0, 1)); alb = np.array([.20, .22, .14]); irr = (e * np.sin(np.linspace(np.pi / 2, 0, 64))[:, None, None]).mean((0, 1)) * 1.3
    low = np.tile((alb * irr * 1.0 + .0), (64, 256, 1)); low[:3] = (low[:3] + g) / 2; f = np.maximum(np.roll(np.concatenate([e, low]), -64, 1), 1e-6)   # three.js puts -Z at a quarter turn
    m = f.max(-1); ex = np.ceil(np.log2(m)); rgbe = np.dstack([np.clip(f / 2 ** ex[..., None] * 256, 0, 255), ex + 128]).astype(np.uint8)
    with open(f"{D}/env.hdr", "wb") as fh: fh.write(b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 128 +X 256\n"); fh.write(rgbe.tobytes())
    print("mean sky", e.mean((0, 1)), "horizon", g)
    Image.fromarray((srgb(np.clip(a * .8, 0, 1)) * 255).astype(np.uint8)).resize((1600, 400)).save(f"{O}/sky_look.png")
def bleed(a, n=12):
    """push leaf colour into the empty pixels around it"""
    c = a[..., :3] / np.maximum(a[..., 3:], 1e-3); m = a[..., 3] > .3; c[~m] = 0
    for _ in range(n):
        for ax, s in ((0, 1), (0, -1), (1, 1), (1, -1)): mm = np.roll(m, s, ax); k = mm & ~m; c[k] = np.roll(c, s, ax)[k]; m = m | k
    c[~m] = c[m].mean(0); return c
def trees():
    import shutil; a = np.load(f"{O}/leaves.npy"); out("leaves", np.dstack([srgb(bleed(a)), a[..., 3]]), 88, "RGBA")
    f = np.concatenate([np.load(f"{O}/far_{i}.npy") for i in range(4)], 1); out("far_trees", np.dstack([srgb(bleed(f, 20)), f[..., 3]]), 88, "RGBA"); shutil.copy(f"{O}/trees.glb", os.path.join(H, "..", "public", "models", "trees.glb"))
    im = Image.fromarray((np.dstack([srgb(bleed(f) * 1.6), f[..., 3]]).clip(0, 1) * 255).astype(np.uint8), "RGBA"); bg = Image.new("RGBA", im.size, (150, 180, 210, 255)); bg.alpha_composite(im); bg.convert("RGB").save(f"{O}/trees_look.png")
def props():
    import shutil
    for k, sz in (("small", 2048), ("big", 4096)):
        c = np.load(f"{O}/props_{k}_color.npy").astype(np.float32); n = np.load(f"{O}/props_{k}_normal.npy").astype(np.float32); r = np.load(f"{O}/props_{k}_roughness.npy").astype(np.float32)[..., 0]; e = c[..., 3] < .5
        n[e] = (.5, .5, 1, 1); out(f"props_{k}", srgb(c[..., :3]), 86); out(f"props_{k}_n", np.dstack([n[..., :2], np.where(e, .7, r)]), 86); shutil.copy(f"{O}/props_{k}.glb", os.path.join(H, "..", "public", "models", f"props_{k}.glb"))
def signs():
    from PIL import ImageDraw, ImageFont; import shutil; F = "C:/Windows/Fonts/"; r = np.random.default_rng(2)
    ads = [("TURBO COLA", "#c8141f", "#fff", "#ffd23c"), ("WEB GP", "#10347f", "#fff", "#36b6ff"), ("PIT-STOP", "#15161b", "#45e07a", "#45e07a"), ("VELOCE", "#eef0f2", "#15161b", "#e10600"), ("AERO-X", "#e0701c", "#14141a", "#fff"), ("NITRO", "#4e2596", "#fff", "#ffd23c"), ("APEX TYRES", "#17181c", "#ffd400", "#ffd400"), ("OCTANE", "#0a6c60", "#fff", "#9af0dc")]
    im = Image.new("RGB", (2048, 8 * 256)); d = ImageDraw.Draw(im)
    for i, (t, bg, fg, ac) in enumerate(ads):
        y = i * 256; d.rectangle([0, y, 2048, y + 256], fill=bg); f = ImageFont.truetype(F + "seguibli.ttf", 172); w = d.textlength(t, font=f); d.polygon([(60, y + 216), (190, y + 40), (250, y + 40), (120, y + 216)], fill=ac); d.polygon([(160, y + 216), (290, y + 40), (320, y + 40), (190, y + 216)], fill=ac)
        d.text((1024 - w / 2 + 90, y + 126), t, font=f, fill=fg, anchor="lm"); d.polygon([(2048 - 330, y + 216), (2048 - 200, y + 40), (2048 - 170, y + 40), (2048 - 300, y + 216)], fill=ac)
    a = np.asarray(im, np.float32) / 255; n = np.asarray(Image.fromarray((r.random((256, 256)) * 255).astype(np.uint8)).resize((2048, 2048), Image.BICUBIC), np.float32) / 255; s = np.asarray(Image.fromarray((r.random((20, 700)) * 255).astype(np.uint8)).resize((2048, 2048), Image.BICUBIC), np.float32) / 255; edge = np.minimum(np.arange(2048) % 256, 255 - np.arange(2048) % 256)[:, None] / 60
    a = a * (1 - .16 * n - .20 * np.clip(s - .45, 0, 1))[..., None] * (.72 + .28 * np.clip(edge, 0, 1))[..., None]; out("ads", a, 88)
    im = Image.new("RGB", (1024, 512), "#e9e9e6"); d = ImageDraw.Draw(im); f = ImageFont.truetype(F + "ariblk.ttf", 118)
    for i, t in enumerate(("150", "100", "50", "DRS")): d.rectangle([i * 256, 0, i * 256 + 255, 345], fill="#e9e9e6" if i < 3 else "#0b7a35"); d.text((i * 256 + 128, 172), t, font=f if i < 3 else ImageFont.truetype(F + "ariblk.ttf", 100), fill="#101114" if i < 3 else "#fff", anchor="mm")
    out("signs", np.asarray(im, np.float32) / 255, 90)
    N = 256; q = np.arange(N) / N * 8; X, Y = np.meshgrid(q, q); wire = np.minimum(np.abs((X + Y) % 1 - .5), np.abs((X - Y) % 1 - .5)); al = np.clip((.10 - wire) * 14, 0, 1); out("fence", np.dstack([np.full((N, N, 3), .60) * (.75 + .25 * al[..., None]), al]), 90, "RGBA")
    c = Image.open(f"{O}/crowd.png"); out("crowd", np.dstack([bleed(np.asarray(c, np.float32) / 255 * np.array([1, 1, 1, 1], np.float32), 4), np.asarray(c, np.float32)[..., 3] / 255]), 88, "RGBA")
for n in sys.argv[1:] or ["ground", "sky", "trees", "props", "signs"]: globals()[n]()
