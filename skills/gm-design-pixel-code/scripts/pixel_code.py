#!/usr/bin/env python3
"""Code-drawn pixel character + 4-direction walk + scene + clip. No image model.
Run: ~/.local/share/ogm/forge-venv/bin/python pixel_code.py <outdir>
Edit the PAL dict and the draw_* functions to change the brief. Everything is integer-grid,
aliased PIL masks; 3 tones lit top-left; each part gets its own coloured outline."""
import json, math, sys, os, subprocess, random
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

CELL = 64
# palette: name -> (base, light, dark, outline)
def H(s): return tuple(int(s[i:i+2], 16) for i in (0, 2, 4))
PAL = {
 'skin':  [H(x) for x in ('f8cca8', 'ffe6d0', 'e0a080', '9a5a48')],
 'hair':  [H(x) for x in ('f0c850', 'fff4b0', 'c8902c', '8a5a1a')],
 'shirt': [H(x) for x in ('eef0f8', 'ffffff', 'b8c0d8', '6a7898')],
 'shorts':[H(x) for x in ('3a62d8', '6a90f0', '2640a0', '1a2a70')],
 'shoe':  [H(x) for x in ('e8503c', 'ff8868', 'b03028', '60181c')],
 'sole':  [H(x) for x in ('fafafa', 'ffffff', 'c8ccd8', '60181c')],
}
EYE, EYE2, WHITE, CHEEK, MOUTH = H('1a1428'), H('3a3468'), H('ffffff'), H('f08090'), H('a04050')

def mask(): return Image.new('1', (CELL, CELL), 0)
def ell(m, cx, cy, rx, ry):
    d = ImageDraw.Draw(m); d.ellipse([cx - rx, cy - ry, cx + rx - 1, cy + ry - 1], fill=1); return m
def rect(m, x0, y0, x1, y1):
    ImageDraw.Draw(m).rectangle([x0, y0, x1 - 1, y1 - 1], fill=1); return m
def line(m, x0, y0, x1, y1, w):
    d = ImageDraw.Draw(m); d.line([x0, y0, x1, y1], fill=1, width=w)
    return m
def shift(a, dx, dy):
    o = np.zeros_like(a)
    h, w = a.shape
    ys, yd = (slice(0, h - dy), slice(dy, h)) if dy >= 0 else (slice(-dy, h), slice(0, h + dy))
    xs, xd = (slice(0, w - dx), slice(dx, w)) if dx >= 0 else (slice(-dx, w), slice(0, w + dx))
    o[yd, xd] = a[ys, xs]; return o

def part(img, m, pal, t=1, outline=True):
    """paint mask m: base, light band on top-left edge (t px), dark band on bottom-right, coloured outline outside."""
    a = np.array(m, dtype=bool); base, lt, dk, ol = pal
    if outline:
        d = shift(a, 1, 0) | shift(a, -1, 0) | shift(a, 0, 1) | shift(a, 0, -1)
        img[d & ~a] = ol + (255,)
    img[a] = base + (255,)
    light = a & ~shift(a, t, t) & ~shift(a, t, 0) & ~shift(a, 0, t) if t > 0 else a & False
    light = a & ~(shift(a, t, 0) & shift(a, 0, t))
    dark = a & ~(shift(a, -t, 0) & shift(a, 0, -t))
    img[dark] = dk + (255,); img[light & ~dark] = lt + (255,)
    return a

def px(img, x, y, c):
    if 0 <= x < CELL and 0 <= y < CELL: img[y, x] = c + (255,)
def box(img, x, y, w, h, c):
    for j in range(h):
        for i in range(w): px(img, x + i, y + j, c)

def leg_pts(view, foot, hip_x, hip_y):
    dx, lift = foot
    if view in ('right',): return hip_x + dx, 58 - lift
    return hip_x, 58 + (1 if dx > 3 else -1 if dx < -3 else 0) - lift

# walk table: phase -> (A foot dx, lift), (B foot dx, lift), drop
WALK = [((5, 0), (-5, 0), 1), ((3, 0), (-4, 2), 2), ((0, 0), (0, 3), 0),
        ((-5, 0), (5, 0), 1), ((-4, 2), (3, 0), 2), ((0, 3), (0, 0), 0)]

def draw_head(img, view, cx, cy):
    hs = PAL['skin']; hh = PAL['hair']
    hx = cx + (2 if view == 'right' else 0)
    head = ell(mask(), hx, cy, 14, 12)
    if view == 'up':
        part(img, head, hh, 2)
        hl = np.zeros((CELL, CELL), bool)
        for y in range(CELL):
            for x in range(CELL):
                r = math.hypot(x - (cx - 3), y - (cy - 3))
                if 5 <= r < 7.5 and x < cx - 1 and y < cy - 2: hl[y, x] = True
        img[hl] = hh[1] + (255,)
        nape = np.array(head, bool) & (np.mgrid[0:CELL, 0:CELL][0] > cy + 6)
        img[nape] = hh[2] + (255,)
        for sx in (-6, -1, 5):  # strand lines running from the crown whorl
            for k in range(9): px(img, cx + sx + (k * sx) // 12, cy - 4 + k, hh[2])
        part(img, ell(mask(), cx + 2, cy - 12, 4, 3), hh, 1)  # tuft
        return
    part(img, head, hs, 2)
    hair = mask(); hd = ImageDraw.Draw(hair)
    hair = ell(hair, hx, cy - 2, 14, 11)
    ha = np.array(hair, bool) & np.array(head, bool)
    ys, xs = np.mgrid[0:CELL, 0:CELL]
    if view == 'down':
        line_y = cy - 4 + np.where(xs < cx, (cx - xs) * 0.55, -(xs - cx) * 0.25 + 1)  # swoop: low on left, lifts right
        keep = (ys < line_y) | (np.abs(xs - cx) > 11) & (ys < cy + 3)
    else:  # right: hair over back and top, bangs sweep front
        line_y = cy - 6 + np.where(xs < hx, 3, (hx + 11 - xs) * 0.5)
        keep = (ys < line_y) | (xs < hx - 5) & (ys < cy + 5)
    ha &= keep
    hm = Image.fromarray(ha.astype(np.uint8) * 255).convert('1')
    hm = Image.composite(Image.new('1', (CELL, CELL), 1), hm, hm)
    part(img, hm, hh, 2)
    part(img, ell(mask(), hx + (3 if view == 'down' else 1), cy - 12, 4, 3), hh, 1)  # swoop tuft
    hl = np.zeros((CELL, CELL), bool)
    for y in range(CELL):
        for x in range(CELL):
            r = math.hypot(x - (hx - 2), y - (cy - 3))
            if 6 <= r < 8.5 and x < hx + 1 and y < cy - 3 and ha[y, x]: hl[y, x] = True
    img[hl] = hh[1] + (255,)
    if view == 'down':
        for ex in (cx - 8, cx + 4):  # huge dark eyes with catchlights
            box(img, ex, cy + 1, 5, 7, EYE); box(img, ex + 1, cy + 7, 3, 1, EYE2)
            box(img, ex + 1, cy + 2, 2, 2, WHITE); px(img, ex + 3, cy + 5, WHITE)
        box(img, cx - 13, cy + 7, 3, 2, CHEEK); box(img, cx + 10, cy + 7, 3, 2, CHEEK)
        box(img, cx - 1, cy + 10, 2, 1, MOUTH)
    else:
        ex = hx + 4
        box(img, ex, cy + 1, 5, 7, EYE); box(img, ex + 1, cy + 7, 3, 1, EYE2)
        box(img, ex + 1, cy + 2, 2, 2, WHITE); px(img, ex + 3, cy + 5, WHITE)
        box(img, hx + 1, cy + 7, 3, 2, CHEEK); box(img, hx + 9, cy + 9, 2, 1, MOUTH)

def draw_char(view, phase):
    """one 64x64 RGBA frame; view in down/up/right (left = mirror of right)."""
    img = np.zeros((CELL, CELL, 4), np.uint8)
    A, B, drop = WALK[phase % 6]
    cx = 32; top = drop
    side = view == 'right'
    hip_y = 46 + drop
    legs = [(B, cx - (0 if side else 4)), (A, cx + (0 if side else 4))]  # B far, A near
    if side: legs = [(B, cx - 1), (A, cx - 1)]
    def arm(dx_swing, x, back):
        m = mask(); sx = x; y0 = 33 + top
        yo = round(-dx_swing * 0.6) if not side else 0
        xo = round(-dx_swing * 0.8) if side else 0
        line(m, sx, y0, sx + xo, y0 + 7 + yo, 3)
        ell(m, sx + xo + (0), y0 + 8 + yo, 2, 2)
        part(img, m, PAL['skin'], 0)
        sl = mask(); rect(sl, sx - 1, y0 - 1, sx + 2, y0 + 3); part(img, sl, PAL['shirt'], 1)
    # back layer
    if side: arm(B[0], cx, True)
    else: arm(B[0] * (1 if True else 1), cx - 11, True)
    # legs + shoes
    for (foot, hx) in legs:
        fx, fy = leg_pts(view, foot, hx, hip_y)
        lm = mask(); line(lm, hx, hip_y, fx, fy - 1, 3); part(img, lm, PAL['skin'], 1)
        sh = mask(); sx0 = fx - (2 if not side else 1)
        rect(sh, sx0, fy - 1, sx0 + (5 if not side else 6), fy + 2)
        part(img, sh, PAL['shoe'], 1)
        so = mask(); rect(so, sx0, fy + 1, sx0 + (5 if not side else 6), fy + 3); part(img, so, PAL['sole'], 1)
    # shorts, torso
    sm = mask(); rect(sm, cx - 8, 41 + top, cx + 8, 46 + top)
    ell(sm, cx - 4, 46 + top, 4, 2); ell(sm, cx + 4, 46 + top, 4, 2)
    if side: rect(sm, cx - 6, 41 + top, cx + 6, 46 + top)
    part(img, sm, PAL['shorts'], 1)
    tm = ell(mask(), cx, 37 + top, 8, 6); rect(tm, cx - 8, 34 + top, cx + 8, 42 + top)
    part(img, tm, PAL['shirt'], 1)
    draw_head(img, view, cx, 19 + top)
    # near arm in front
    if side: arm(A[0], cx, False)
    else: arm(A[0], cx + 10, False)
    return Image.fromarray(img, 'RGBA')

def build_sheet(out):
    rows = ['down', 'right', 'up', 'left']; frames = {}
    sheet = Image.new('RGBA', (CELL * 6, CELL * 4))
    for r, v in enumerate(rows):
        for p in range(6):
            im = draw_char('right' if v == 'left' else v, p)
            if v == 'left': im = im.transpose(Image.FLIP_LEFT_RIGHT)
            frames[(v, p)] = im; sheet.paste(im, (p * CELL, r * CELL))
    return sheet, frames

# ---------------- scene 320x180 ----------------
W, Hh = 320, 180
def scene(frame_i=0):
    im = Image.new('RGB', (W, Hh), H('2a1438')); d = ImageDraw.Draw(im)
    apex = (160, -40)
    for i in range(24):  # striped tent wall, alternating red/cream converging on the apex
        a0 = -1.0 + i * (2.0 / 24) ; a1 = a0 + 2.0 / 24
        p = [apex, (160 + a0 * 420, 110), (160 + a1 * 420, 110)]
        d.polygon(p, fill=H('c8283c') if i % 2 else H('f4e4c0'))
    for y0, y1, c in ((0, 14, '4a1030'), (14, 26, '7a1a38')):  # banded darkening toward the apex, no dither noise
        for y in range(y0, y1):
            for x in range(y % 2, W, 2): d.point((x, y), fill=H(c))
    d.rectangle([0, 70, W, 100], fill=H('2a1c4c'))  # stands
    for row in range(4):
        y = 72 + row * 7
        d.rectangle([0, y + 5, W, y + 6], fill=H('4a3a8a' if row % 2 else '3a2c70'))
        rnd = random.Random(row)
        for x in range(6 + row * 3, W - 4, 11):
            c = rnd.choice(['f8cca8', 'e0a080', 'c88060', 'ffe6d0']); hc = rnd.choice(['3a2418', 'f0c850', '2a2a2a', 'a04030', 'e8e8e8'])
            sc = rnd.choice(['e8503c', '3a62d8', '38b060', 'f0c850'])
            d.rectangle([x, y + 2, x + 4, y + 5], fill=H(sc)); d.rectangle([x + 1, y - 2, x + 3, y + 1], fill=H(c)); d.rectangle([x + 1, y - 3, x + 3, y - 2], fill=H(hc))
    d.rectangle([0, 98, W, 101], fill=H('c8283c')); d.rectangle([0, 98, W, 98], fill=H('ff6a70'))
    d.rectangle([0, 102, W, Hh], fill=H('5a1c34'))  # carpet
    cx, cy = 160, 140
    d.ellipse([cx - 150, cy - 38, cx + 150, cy + 38], fill=H('f4e4c0'))  # ring curb ellipse
    for k in range(48):  # red/white curb segments
        a0 = k * math.pi * 2 / 48; a1 = a0 + math.pi * 2 / 48
        pts = [(cx + 150 * math.cos(a), cy + 38 * math.sin(a)) for a in (a0, a1)] + [(cx + 140 * math.cos(a), cy + 34 * math.sin(a)) for a in (a1, a0)]
        d.polygon(pts, fill=H('c8283c') if k % 2 else H('f4e4c0'))
    d.ellipse([cx - 140, cy - 34, cx + 140, cy + 34], fill=H('e0b878'))
    d.ellipse([cx - 120, cy - 28, cx + 120, cy + 30], fill=H('d8a868'))
    d.ellipse([cx - 90, cy - 20, cx + 90, cy + 22], fill=H('e0b878'))
    rnd = random.Random(9)
    for _ in range(260): d.point((rnd.randint(30, 290), rnd.randint(118, 178)), fill=H('c89458'))
    for px_ in (22, 298):  # tent poles
        for i, y in enumerate(range(0, 112, 6)): d.rectangle([px_ - 3, y, px_ + 2, y + 5], fill=H('ffffff') if i % 2 else H('c8283c'))
        d.rectangle([px_ - 3, 0, px_ - 3, 111], fill=H('ff9aa0'))
    for i, y in enumerate(range(104, 114)): d.rectangle([146, y, 173, y], fill=H('f8d070') if i < 2 else H('c8283c') if i % 4 < 2 else H('f4e4c0'))
    d.rectangle([146, 114, 173, 115], fill=H('5a2a10'))
    # hanging bulb strings, twinkling
    for s, (x0, x1, y0, sag) in enumerate([(0, 160, 10, 24), (160, 320, 10, 24), (0, 320, 4, 14)]):
        for i in range(0, 17):
            t = i / 16; x = x0 + (x1 - x0) * t; y = y0 + sag * 4 * t * (1 - t)
            on = (i + frame_i // 6 + s) % 3
            c = H('fff08a') if on else H('ffb040')
            d.rectangle([x - 1, y, x + 1, y + 2], fill=c)
            if on == 0: d.point((x, y - 1), fill=H('fff8c0'))
    for x in range(10, 320, 28):  # pennants
        d.polygon([(x, 36), (x + 8, 36), (x + 4, 46)], fill=H('3a62d8') if (x // 28) % 2 else H('f0c850'))
    d.line([0, 36, 320, 36], fill=H('2a1c4c'))
    return im

def shadow(im, x, y):
    d = ImageDraw.Draw(im)
    for (dx, dy, w) in ((0, 0, 10), (0, -1, 8), (0, 1, 8)):
        d.rectangle([x - w, y + dy, x + w - 1, y + dy], fill=H('9a6838'))
    for dy, w in ((0, 7),): d.rectangle([x - w, y, x + w - 1, y], fill=H('7a4c28'))

def build_clip(frames, out, fps=12):
    path = []  # (x, y, view)
    def seg(x0, y0, x1, y1, v, sp=3):
        n = max(abs(x1 - x0), abs(y1 - y0)) // sp
        for i in range(n): path.append((x0 + (x1 - x0) * i // n if x1 != x0 else x0, y0 + (y1 - y0) * i // n if y1 != y0 else y0, v))
    seg(30, 128, 180, 128, 'right'); seg(180, 128, 180, 168, 'down', 3)
    seg(180, 168, 60, 168, 'left'); seg(60, 168, 60, 128, 'up', 3)
    fdir = Path(out) / 'frames'; fdir.mkdir(exist_ok=True)
    for i, (x, y, v) in enumerate(path):
        sc = scene(i); shadow(sc, x, y)
        fr = frames[(v, i % 6)].convert('RGBA'); sc = sc.convert('RGBA')
        sc.alpha_composite(fr, (x - 32, y - 61)); sc.convert('RGB').save(fdir / f'{i:04d}.png')
    return len(path)

if __name__ == '__main__':
    out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
    sheet, frames = build_sheet(out)
    sheet.save(out / 'sheet.png'); sheet.resize((sheet.width * 4, sheet.height * 4), Image.NEAREST).save(out / 'sheet-zoom4x.png')
    json.dump({'frame': [64, 64], 'cols': 6, 'rows': ['down', 'right', 'up', 'left'], 'fps': 12,
               'anchor_foot': [32, 61], 'walk_phases': ['contact', 'down', 'passing', 'contact', 'down', 'passing']},
              open(out / 'sheet.json', 'w'), indent=1)
    scene(0).save(out / 'scene.png'); scene(0).resize((W * 4, Hh * 4), Image.NEAREST).save(out / 'scene-4x.png')
    n = build_clip(frames, out); print('frames', n)
    clip = out / 'frames'
    subprocess.run(f'ffmpeg -y -loglevel error -framerate 12 -i {clip}/%04d.png -vf "scale=1280:720:flags=neighbor,format=yuv420p" -c:v libx264 -crf 16 -movflags +faststart {out}/walk.mp4', shell=True, check=True)
    subprocess.run(f'ffmpeg -y -loglevel error -framerate 12 -i {clip}/%04d.png -vf "scale=640:360:flags=neighbor,split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none" {out}/walk.gif', shell=True, check=True)
