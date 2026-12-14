#!/usr/bin/env python3
"""Plant every frame's lowest opaque row on the foot anchor (cell foot_y), so no frame floats (OGM addition).
usage: ground_lock.py <sheet.png> <out.png> [cell=64] [foot_y=58]"""
import sys
from PIL import Image
import numpy as np
src, out = sys.argv[1], sys.argv[2]
cell = int(sys.argv[3]) if len(sys.argv) > 3 else 64
foot = int(sys.argv[4]) if len(sys.argv) > 4 else 58
im = Image.open(src).convert("RGBA")
res = Image.new("RGBA", im.size, (0, 0, 0, 0))
for r in range(im.height // cell):
    for c in range(im.width // cell):
        fr = im.crop((c * cell, r * cell, (c + 1) * cell, (r + 1) * cell))
        ys = np.where(np.array(fr)[..., 3] > 0)[0]
        if not len(ys):
            continue
        d = foot - int(ys.max())
        res.alpha_composite(fr, (c * cell, r * cell + d)) if d >= 0 else res.alpha_composite(fr.crop((0, -d, cell, cell)), (c * cell, r * cell))
res.save(out)
