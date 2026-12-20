#!/usr/bin/env python3
"""Generate the animated README/CONTRIBUTING header GIFs (original artwork, no external assets).

Usage: python3 scripts/headers/make_headers.py [output_dir]
Requires Pillow and a bold sans font (Inter or DejaVu Sans Bold).
"""
import math, os, sys, glob
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, N, FPS = 1200, 300, 36, 15
BG, PANEL, LINE = (8, 11, 20), (16, 20, 31), (32, 37, 54)
TEXT, MUTED, ACCENT, CYAN = (232, 234, 242), (146, 155, 176), (115, 88, 245), (38, 198, 218)

def font(size, bold=True):
    names = ["Inter-Bold.otf", "DejaVuSans-Bold.ttf"] if bold else ["Inter-Regular.otf", "DejaVuSans.ttf"]
    for pat in names:
        for root in ("/usr/share/fonts", "/usr/local/share/fonts", os.path.expanduser("~/.fonts")):
            hits = glob.glob(f"{root}/**/{pat}", recursive=True)
            if hits: return ImageFont.truetype(sorted(hits)[0], size)
    return ImageFont.load_default()

def lerp(a, b, t): return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))
def ease(t): t = max(0, min(1, t)); return t * t * (3 - 2 * t)

def bolt(d, cx, cy, s, fill):
    pts = [(0.15, -1), (-0.75, 0.15), (-0.05, 0.15), (-0.2, 1), (0.75, -0.2), (0.05, -0.2)]
    d.polygon([(cx + x * s, cy + y * s) for x, y in pts], fill=fill)

def frame(i, title, tagline, tsize):
    ph = i / N
    base = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(base)
    # drifting grid
    off = (ph * 40) % 40
    for x in range(-40, W + 40, 40): d.line([(x + off, 0), (x + off, H)], fill=(14, 18, 30))
    for y in range(0, H, 40): d.line([(0, y), (W, y)], fill=(14, 18, 30))
    # glow blobs
    glow = Image.new("RGB", (W, H), (0, 0, 0)); g = ImageDraw.Draw(glow)
    gx = W * 0.2 + math.sin(ph * 2 * math.pi) * 60
    g.ellipse([gx - 220, -120, gx + 220, 220], fill=(40, 28, 100))
    g.ellipse([W * 0.85 - 160 + math.cos(ph * 2 * math.pi) * 40, 120, W * 0.85 + 160, 380], fill=(10, 60, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(70))
    base = Image.blend(base, Image.composite(glow, base, Image.new("L", (W, H), 255)), 0.55)
    d = ImageDraw.Draw(base)
    # logo tile
    cx, cy, r = 130, H // 2 - 10, 56
    d.rounded_rectangle([cx - r, cy - r, cx + r, cy + r], 22, fill=ACCENT)
    bolt(d, cx, cy, 30 + 2 * math.sin(ph * 2 * math.pi), (255, 255, 255))
    # title: reveal left-to-right (stays fully shown at loop point)
    f = font(tsize); tx = 230; ty = H // 2 - tsize // 2 - 36
    reveal = ease(ph / 0.35) if ph < 0.9 else 1.0
    if ph > 0.9: reveal = 1.0
    full = Image.new("RGBA", (W, H), (0, 0, 0, 0)); fd = ImageDraw.Draw(full)
    if title == "APIHUB":
        fd.text((tx, ty), "API", font=f, fill=TEXT)
        fd.text((tx + fd.textlength("API", font=f), ty), "HUB", font=f, fill=lerp(ACCENT, CYAN, 0.35))
    else:
        parts = title.rsplit(" ", 1)
        fd.text((tx, ty), parts[0] + " ", font=f, fill=TEXT)
        fd.text((tx + fd.textlength(parts[0] + " ", font=f), ty), parts[1][:3], font=f, fill=TEXT)
        fd.text((tx + fd.textlength(parts[0] + " " + parts[1][:3], font=f), ty), parts[1][3:], font=f, fill=lerp(ACCENT, CYAN, 0.35))
    clip = int((W - tx) * reveal) + tx
    mask = Image.new("L", (W, H), 0); ImageDraw.Draw(mask).rectangle([0, 0, clip, H], fill=255)
    base.paste(full, (0, 0), Image.composite(full.split()[3], Image.new("L", (W, H), 0), mask))
    d = ImageDraw.Draw(base)
    # tagline fades in
    a = ease((ph - 0.25) / 0.2) if ph < 0.9 else 1.0
    d.text((tx + 2, ty + tsize + 14), tagline, font=font(30, False), fill=lerp(BG, MUTED, a))
    # request -> response packet lane
    ly = H - 52; x0, x1 = 60, W - 60
    d.line([(x0, ly), (x1, ly)], fill=LINE, width=3)
    for k, (lab, col) in enumerate([("REQUEST", ACCENT), ("PROXY", CYAN), ("RESPONSE", (47, 207, 138))]):
        nx = x0 + (x1 - x0) * k / 2
        d.ellipse([nx - 9, ly - 9, nx + 9, ly + 9], fill=PANEL, outline=col, width=3)
        lf = font(13); d.text((nx - d.textlength(lab, font=lf) / 2, ly + 16), lab, font=lf, fill=MUTED)
    px = x0 + (x1 - x0) * ((ph * 1.0) % 1.0)
    for t in range(8):  # trail
        tx2 = px - t * 14
        if tx2 >= x0: d.ellipse([tx2 - 5 + t * .4, ly - 5 + t * .4, tx2 + 5 - t * .4, ly + 5 - t * .4], fill=lerp(BG, CYAN, 1 - t / 8))
    return base

def build(path, title, tagline, tsize):
    frames = [frame(i, title, tagline, tsize).convert("P", palette=Image.ADAPTIVE, colors=40, dither=Image.Dither.NONE) for i in range(N)]
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=int(1000 / FPS), loop=0, optimize=True, disposal=1)
    print(path, os.path.getsize(path) // 1024, "KB")

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "..", "..", "images", "headers")
    os.makedirs(out, exist_ok=True)
    build(os.path.join(out, "apihub-readme.gif"), "APIHUB", "Discover. Test. Integrate.", 96)
    build(os.path.join(out, "apihub-contributing.gif"), "CONTRIBUTING TO APIHUB", "Build better tools for developers.", 56)
