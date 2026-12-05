"""Draw the app icon (poker chip with a spade) into icons/ at the sizes phones need."""
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "icons")
BG = (13, 20, 17)
FELT = (31, 122, 77)
RING = (42, 157, 99)
WHITE = (245, 248, 246)


def draw(size):
    s = size * 4  # supersample for smooth edges
    im = Image.new("RGB", (s, s), BG)
    d = ImageDraw.Draw(im)
    c = s / 2
    r = s * 0.36  # keep inside the maskable safe zone
    d.ellipse([c - r, c - r, c + r, c + r], fill=RING)
    # chip edge stripes
    for i in range(8):
        a = i * math.pi / 4
        w = 0.16
        pts = [c, c]
        poly = [(c + r * math.cos(a - w), c + r * math.sin(a - w)),
                (c + r * math.cos(a + w), c + r * math.sin(a + w)),
                (c + r * 0.78 * math.cos(a + w), c + r * 0.78 * math.sin(a + w)),
                (c + r * 0.78 * math.cos(a - w), c + r * 0.78 * math.sin(a - w))]
        d.polygon(poly, fill=WHITE)
    ri = r * 0.74
    d.ellipse([c - ri, c - ri, c + ri, c + ri], fill=FELT)
    # spade: two lobes + top triangle + stem
    u = ri * 0.5
    cy = c - u * 0.05
    lob = u * 0.52
    for dx in (-1, 1):
        x = c + dx * u * 0.48
        y = cy + u * 0.22
        d.ellipse([x - lob, y - lob, x + lob, y + lob], fill=WHITE)
    d.polygon([(c, cy - u * 1.0), (c - u * 0.98, cy + u * 0.12), (c + u * 0.98, cy + u * 0.12)], fill=WHITE)
    d.polygon([(c, cy + u * 0.2), (c - u * 0.42, cy + u * 1.05), (c + u * 0.42, cy + u * 1.05)], fill=WHITE)
    return im.resize((size, size), Image.LANCZOS)


OUT.mkdir(exist_ok=True)
for name, size in [("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180), ("favicon-32.png", 32)]:
    draw(size).save(OUT / name)
    print("wrote", OUT / name)
