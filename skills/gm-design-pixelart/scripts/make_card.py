#!/usr/bin/env python3
"""Compose a 3:2 pose card (2 rows x 4 cols = 8 walk frames) from a vendored CC0 mannequin sheet.
Grid 192x128 virtual blocks, scaled 8x nearest to 1536x1024 (the size our Codex image route renders).
usage: make_card.py <walk.png> <row 0..3> <out.png>   (rows of topdown4: 0 S, 1 E, 2 N)"""
import sys
from PIL import Image
sheet, row, out = Image.open(sys.argv[1]).convert("RGBA"), int(sys.argv[2]), sys.argv[3]
CELL, FOOT, GW, GH, SCALE = 64, 58, 192, 128, 8
centers, base_y = [24, 72, 120, 168], [60, 124]
card = Image.new("RGBA", (GW, GH), (255, 0, 255, 255))
for f in range(8):
    fr = sheet.crop((f * CELL, row * CELL, (f + 1) * CELL, (row + 1) * CELL))
    card.alpha_composite(fr, (centers[f % 4] - CELL // 2, base_y[f // 4] - FOOT))
card.convert("RGB").resize((GW * SCALE, GH * SCALE), Image.NEAREST).save(out)
