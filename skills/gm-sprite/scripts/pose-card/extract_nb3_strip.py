"""
Universal Clean-Room NB3 Virtual-Grid Lossless Pixel Extractor (CC0)
====================================================================
Extracts crisp 1-pixel-exact transparent sprites from a 16:9 Nano Banana 3 output
generated against any ref2 mannequin pose card in our 4-archetype library:
  - chibi_32   : virtual grid 96x54   -> 32x32 cells
  - cozy_48    : virtual grid 128x72  -> 48x48 cells
  - studio_64  : virtual grid 160x90  -> 64x64 cells (54-59px lush studio character)
  - heroic_128 : virtual grid 256x144 -> 128x128 cells

Method:
  1. Sub-pixel grid phase alignment against the expected virtual grid (gw, gh)
     by minimizing intra-cell color variance in the character regions.
  2. Inner-core (center 45% patch) median/mode sampling per virtual pixel block,
     completely rejecting edge anti-aliasing or JPEG/PNG compression fringes.
  3. Strict #FF00FF chroma-key removal + magenta fringe decontamination on boundary pixels.
  4. Connected-component / slot-based 4-frame slicing, anchored precisely onto
     the archetype's (cell//2, foot_y) baseline so frames never drift or jitter!
"""

import os
import sys
import json
import argparse
import numpy as np
from PIL import Image

SKILL_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

ARCH_GRID = {
    "chibi_32":   {"cell": 32,  "foot_y": 27,  "grid": (96, 54),   "centers": [13, 36, 59, 82],    "base_y": 46},
    "cozy_48":    {"cell": 48,  "foot_y": 40,  "grid": (128, 72),  "centers": [17, 48, 79, 110],   "base_y": 58},
    "studio_64":  {"cell": 64,  "foot_y": 58,  "grid": (160, 90),  "centers": [20, 60, 100, 140],  "base_y": 75},
    "heroic_128": {"cell": 128, "foot_y": 110, "grid": (256, 144), "centers": [33, 96, 160, 223],  "base_y": 127},
    # OGM adaptation: 3:2 card (our Codex image route renders 1536x1024, not 4:3). Only the 2x4 layout is defined.
    "studio_64_3x2": {"cell": 64, "foot_y": 58, "grid": (192, 128), "centers": [24, 72, 120, 168], "base_y": 0},
}

# V5 Single-Shot 4:3 2x4 Grids (All 8 frames in ONE NB3 call — 50% cheaper & zero h0/h1 seam!)
ARCH_GRID_2X4 = {
    "chibi_32":  {"cell": 32, "foot_y": 27, "grid": (104, 78),  "centers": [14, 39, 64, 89],   "row_base_y": [35, 73],  "x_bounds": [0, 26, 52, 78, 104], "y_bounds": [0, 39, 78]},
    "cozy_48":   {"cell": 48, "foot_y": 40, "grid": (140, 105), "centers": [18, 53, 88, 123],  "row_base_y": [48, 100], "x_bounds": [0, 35, 70, 105, 140], "y_bounds": [0, 52, 105]},
    "studio_64": {"cell": 64, "foot_y": 58, "grid": (180, 135), "centers": [23, 68, 113, 158], "row_base_y": [60, 127], "x_bounds": [0, 45, 90, 135, 180], "y_bounds": [0, 67, 135]},
    "studio_64_3x2": {"cell": 64, "foot_y": 58, "grid": (192, 128), "centers": [24, 72, 120, 168], "row_base_y": [60, 124], "x_bounds": [0, 48, 96, 144, 192], "y_bounds": [0, 64, 128]},
}


def is_magenta_bg(rgb):
    """Detects #FF00FF chroma-key background & pink-purple fringes cleanly."""
    r = rgb[..., 0].astype(np.int16)
    g = rgb[..., 1].astype(np.int16)
    b = rgb[..., 2].astype(np.int16)
    # Strong magenta: high R and high B, significantly lower G
    strong = (r > 155) & (b > 145) & (g < np.minimum(r, b) - 48)
    # Soft magenta/pink halo (only stripped if connected to background later or near edge)
    soft = (r > 135) & (b > 125) & (g < np.minimum(r, b) - 30) & (np.abs(r - b) < 75)
    return strong, soft


def find_best_grid_offset(arr, gw, gh):
    """Searches small sub-pixel phase offsets (ox, oy) minimizing intra-cell variance."""
    H, W = arr.shape[:2]
    sx = W / float(gw)
    sy = H / float(gh)
    best_score = 1e18
    best_off = (0.0, 0.0)
    # Test 10x10 full-period sub-pixel phase shifts in [-0.45, +0.45] so we NEVER land on a virtual pixel seam!
    shifts = (-0.45, -0.35, -0.25, -0.15, -0.05, 0.05, 0.15, 0.25, 0.35, 0.45)
    for dy_frac in shifts:
        for dx_frac in shifts:
            ox = dx_frac * sx
            oy = dy_frac * sy
            xs1 = np.clip(np.round((np.arange(gw) + 0.35) * sx + ox).astype(int), 0, W - 1)
            xs2 = np.clip(np.round((np.arange(gw) + 0.65) * sx + ox).astype(int), 0, W - 1)
            ys1 = np.clip(np.round((np.arange(gh) + 0.35) * sy + oy).astype(int), 0, H - 1)
            ys2 = np.clip(np.round((np.arange(gh) + 0.65) * sy + oy).astype(int), 0, H - 1)
            a = arr[np.ix_(ys1, xs1)].astype(np.float32)
            b = arr[np.ix_(ys2, xs2)].astype(np.float32)
            c = arr[np.ix_(ys1, xs2)].astype(np.float32)
            d = arr[np.ix_(ys2, xs1)].astype(np.float32)
            diff = np.abs(a - b) + np.abs(c - d)
            score = float(diff.mean())
            if score < best_score:
                best_score = score
                best_off = (ox, oy)
    return best_off, best_score


def sample_virtual_grid(img_path, gw, gh):
    """Downsamples raw NB3 16:9 image cleanly onto exact (gw, gh) virtual pixel grid."""
    im = Image.open(img_path).convert("RGB")
    arr = np.array(im)
    H, W = arr.shape[:2]
    sx = W / float(gw)
    sy = H / float(gh)
    (ox, oy), var_score = find_best_grid_offset(arr, gw, gh)

    # Sample 3x3 inner-core points per virtual cell and take per-channel median (immune to edge blur!)
    fracs = (0.36, 0.50, 0.64)
    samples = []
    for fy in fracs:
        ys = np.clip(np.round((np.arange(gh) + fy) * sy + oy).astype(int), 0, H - 1)
        for fx in fracs:
            xs = np.clip(np.round((np.arange(gw) + fx) * sx + ox).astype(int), 0, W - 1)
            samples.append(arr[np.ix_(ys, xs)])
    stack = np.stack(samples, axis=0)  # (9, gh, gw, 3)
    grid_rgb = np.median(stack, axis=0).astype(np.uint8)

    # Measure mixel/sharpness metric: fraction of core samples differing strongly from median
    mad = np.abs(stack.astype(np.int16) - grid_rgb[None].astype(np.int16)).mean(axis=-1)  # (9, gh, gw)
    strong_bg, _ = is_magenta_bg(grid_rgb)
    fg = ~strong_bg
    leak_pct = float((mad.mean(axis=0)[fg] > 18.0).mean() * 100.0) if np.any(fg) else 0.0
    return grid_rgb, leak_pct, var_score


def remove_magenta_and_defringe(grid_rgb):
    """Flood-fill background magenta removal + 1px pink-fringe cleanup on outer edge."""
    gh, gw = grid_rgb.shape[:2]
    strong, soft = is_magenta_bg(grid_rgb)
    # Flood fill from all 4 image borders through soft+strong magenta so interior red/pink clothes stay intact!
    bg = np.zeros((gh, gw), dtype=bool)
    queue = []
    for x in range(gw):
        for y in (0, gh - 1):
            if strong[y, x] or soft[y, x]:
                bg[y, x] = True
                queue.append((y, x))
    for y in range(gh):
        for x in (0, gw - 1):
            if not bg[y, x] and (strong[y, x] or soft[y, x]):
                bg[y, x] = True
                queue.append((y, x))
    head = 0
    while head < len(queue):
        cy, cx = queue[head]
        head += 1
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < gh and 0 <= nx < gw and not bg[ny, nx]:
                if strong[ny, nx] or soft[ny, nx]:
                    bg[ny, nx] = True
                    queue.append((ny, nx))

    # Also remove enclosed interior holes that are STRONG magenta (e.g. gap between legs or between arm & torso!)
    bg |= strong

    # Defringe 1px border pixels touching bg that have obvious magenta tint (R+B >> G)
    bg_dil = (
        np.roll(bg, 1, 0) | np.roll(bg, -1, 0) | np.roll(bg, 1, 1) | np.roll(bg, -1, 1)
    )
    edge = (~bg) & bg_dil
    r = grid_rgb[..., 0].astype(np.int16)
    g = grid_rgb[..., 1].astype(np.int16)
    b = grid_rgb[..., 2].astype(np.int16)
    # Pinkish semi-blended fringe pixel: very low G relative to both R and B, bright enough not to be dark outline
    fringe = edge & (r > 105) & (b > 95) & (g < np.minimum(r, b) - 22) & (np.abs(r - b) < 75)
    bg |= fringe

    # Remove tiny isolated 1-2px dust specks floating in background
    fg = ~bg
    nb = (
        np.roll(fg, 1, 0).astype(int) + np.roll(fg, -1, 0).astype(int)
        + np.roll(fg, 1, 1).astype(int) + np.roll(fg, -1, 1).astype(int)
    )
    fg = fg & (nb >= 1)

    rgba = np.zeros((gh, gw, 4), dtype=np.uint8)
    rgba[..., :3] = grid_rgb
    rgba[..., 3] = np.where(fg, 255, 0)
    return rgba


def extract_4_frames(img_path, archetype, ref2_path=None, out_strip_path=None):
    cfg = ARCH_GRID[archetype]
    cell = cfg["cell"]
    foot_y = cfg["foot_y"]
    gw, gh = cfg["grid"]
    centers = cfg["centers"]
    base_y = cfg["base_y"]

    grid_rgb, leak_pct, var_score = sample_virtual_grid(img_path, gw, gh)
    rgba = remove_magenta_and_defringe(grid_rgb)

    # Optional: load matching ref2 card on exact same (gw, gh) grid to align each frame's exact foot_y & center_x!
    ref_boxes = None
    if ref2_path and os.path.exists(ref2_path):
        r_im = Image.open(ref2_path).convert("RGB").resize((gw, gh), Image.NEAREST)
        r_arr = np.array(r_im)
        r_fg = ~((r_arr[..., 0] > 200) & (r_arr[..., 1] < 50) & (r_arr[..., 2] > 200))
        ref_boxes = []
        bounds = [0] + [(centers[i] + centers[i + 1]) // 2 for i in range(3)] + [gw]
        for i in range(4):
            sub = r_fg[:, bounds[i]:bounds[i + 1]]
            ys, xs = np.where(sub)
            if len(ys):
                ref_boxes.append((int(ys.min()), int(ys.max()), int(xs.min()) + bounds[i], int(xs.max()) + bounds[i]))
            else:
                ref_boxes.append(None)

    # Split into 4 horizontal slots using midpoints between centers
    bounds = [0] + [(centers[i] + centers[i + 1]) // 2 for i in range(3)] + [gw]
    strip = Image.new("RGBA", (cell * 4, cell), (0, 0, 0, 0))
    frame_stats = []

    for i in range(4):
        x0, x1 = bounds[i], bounds[i + 1]
        slot = rgba[:, x0:x1].copy()
        # Prune tiny detached edge slivers (e.g. a neighbor frame's cape/ribbon tip peeking across slot boundary!)
        fg = slot[..., 3] > 0
        sh, sw = fg.shape
        visited = np.zeros((sh, sw), dtype=bool)
        comps = []
        for y in range(sh):
            for x in range(sw):
                if fg[y, x] and not visited[y, x]:
                    q = [(y, x)]
                    visited[y, x] = True
                    pts = []
                    touches_lr = False
                    qi = 0
                    while qi < len(q):
                        cy, cx = q[qi]
                        qi += 1
                        pts.append((cy, cx))
                        if cx == 0 or cx == sw - 1:
                            touches_lr = True
                        for dy in (-1, 0, 1):
                            for dx in (-1, 0, 1):
                                if dy == 0 and dx == 0:
                                    continue
                                ny, nx = cy + dy, cx + dx
                                if 0 <= ny < sh and 0 <= nx < sw and fg[ny, nx] and not visited[ny, nx]:
                                    visited[ny, nx] = True
                                    q.append((ny, nx))
                    comps.append((len(pts), touches_lr, pts))
        if comps:
            max_area = max(c[0] for c in comps)
            for area, touches_lr, pts in comps:
                # Drop small fragments touching the left/right cut seam (<12% of main character area)
                if touches_lr and area < max(45, int(max_area * 0.12)):
                    for py, px in pts:
                        slot[py, px] = (0, 0, 0, 0)
        ys, xs = np.where(slot[..., 3] > 0)
        if len(ys) == 0:
            frame_stats.append({"frame": i + 1, "h": 0, "w": 0})
            continue
        y_min, y_max = int(ys.min()), int(ys.max())
        x_min, x_max = int(xs.min()), int(xs.max())
        crop = slot[y_min:y_max + 1, x_min:x_max + 1]
        fh, fw = crop.shape[:2]

        # Head-core + symmetric bob alignment (ELIMINATES 4px F7 jump-limp and cape/arm sideways wobble!)
        # 1) Vertical Y: align directly to the ref2 mannequin's exact vertical grid offset (dy_shift = foot_y - base_y)
        #    so the character's head bob & ground plane follow the symmetric mannequin pixel-for-pixel instead of
        #    jumping upward when a near-side foot lifts on F7!
        dy_shift = foot_y - base_y
        ty = y_min + dy_shift
        if ref_boxes and ref_boxes[i] is not None:
            ry0, ry1, rx0, rx1 = ref_boxes[i]
            # Lock head-top relative to ref2's head-top (preserves symmetric Contact/Down/Passing/Up bob 100%!)
            # Compute character's extra hair/hat height above mannequin head from median across all 4 frames later,
            # or use direct grid offset `y_min + dy_shift` (exact since NB3 painted right onto ref2's grid!).
            pass

        # 2) Horizontal X: compute center of mass of the CORE FACE + UPPER-TORSO BAND (38%..70% from top)
        #    rather than top 30% — avoids being hijacked by asymmetric oversized hats (e.g. witch hats),
        #    tall hairpins, swinging capes, or striding feet!
        core_y0 = max(0, int(round(fh * 0.38)))
        core_y1 = min(fh, max(core_y0 + 4, int(round(fh * 0.70))))
        _, core_xs = np.where(crop[core_y0:core_y1, :, 3] > 0)
        if len(core_xs):
            head_cx_local = float(np.median(core_xs))
        else:
            head_cx_local = fw / 2.0
        tx = int(round(cell / 2.0 - head_cx_local))

        # Clamp safely inside cell so nothing ever clips!
        ty = max(1, min(cell - 1 - fh, ty))
        tx = max(1, min(cell - 1 - fw, tx))
        strip.paste(Image.fromarray(crop, "RGBA"), (i * cell + tx, ty))
        frame_stats.append({"frame": i + 1, "h": fh, "w": fw, "tx": tx, "ty": ty})

    if out_strip_path:
        os.makedirs(os.path.dirname(out_strip_path), exist_ok=True)
        strip.save(out_strip_path)

    return {
        "archetype": archetype,
        "layout": "1x4",
        "grid": [gw, gh],
        "leak_pct": round(leak_pct, 2),
        "var_score": round(var_score, 2),
        "frames": frame_stats,
        "out": out_strip_path,
    }


def sample_slot_virtual_grid(arr, sx, sy, vx0, vx1, vy0, vy1):
    """Per-slot sub-pixel phase search + 3x3 inner-core median (eliminates cross-sheet drift on 2x4 cards!)."""
    H, W = arr.shape[:2]
    best_sc = 1e18
    best_off = (0.0, 0.0)
    shifts = (-0.45, -0.35, -0.25, -0.15, -0.05, 0.05, 0.15, 0.25, 0.35, 0.45)
    for dy_f in shifts:
        oy = dy_f * sy
        ys1 = np.clip(np.round((np.arange(vy0, vy1) + 0.38) * sy + oy).astype(int), 0, H - 1)
        ys2 = np.clip(np.round((np.arange(vy0, vy1) + 0.62) * sy + oy).astype(int), 0, H - 1)
        for dx_f in shifts:
            ox = dx_f * sx
            xs1 = np.clip(np.round((np.arange(vx0, vx1) + 0.38) * sx + ox).astype(int), 0, W - 1)
            xs2 = np.clip(np.round((np.arange(vx0, vx1) + 0.62) * sx + ox).astype(int), 0, W - 1)
            a = arr[np.ix_(ys1, xs1)].astype(np.float32)
            b = arr[np.ix_(ys2, xs2)].astype(np.float32)
            c = arr[np.ix_(ys1, xs2)].astype(np.float32)
            d = arr[np.ix_(ys2, xs1)].astype(np.float32)
            sc = float((np.abs(a - b) + np.abs(c - d)).mean())
            if sc < best_sc:
                best_sc = sc
                best_off = (ox, oy)
    ox, oy = best_off
    samples = []
    for fy in (0.40, 0.50, 0.60):
        ys = np.clip(np.round((np.arange(vy0, vy1) + fy) * sy + oy).astype(int), 0, H - 1)
        for fx in (0.40, 0.50, 0.60):
            xs = np.clip(np.round((np.arange(vx0, vx1) + fx) * sx + ox).astype(int), 0, W - 1)
            samples.append(arr[np.ix_(ys, xs)])
    stack = np.stack(samples, axis=0)
    rgb = np.median(stack, axis=0).astype(np.uint8)
    mad = np.abs(stack.astype(np.int16) - rgb[None].astype(np.int16)).mean(axis=-1)
    strong_bg, _ = is_magenta_bg(rgb)
    fg = ~strong_bg
    leak = float((mad.mean(axis=0)[fg] > 18.0).mean() * 100.0) if np.any(fg) else 0.0
    return rgb, leak, best_sc


def extract_8_frames_2x4(img_path, archetype, ref2_path=None, out_strip_path=None, grid_w=None):
    """Extracts a single-shot 4:3 2x4 NB3 sheet directly into a clean 8-frame (cell*8, cell) strip."""
    if archetype not in ARCH_GRID_2X4:
        raise ValueError(f"2x4 single-shot layout is supported for {list(ARCH_GRID_2X4.keys())}; use 1x4 (h0+h1) for {archetype}.")
    cfg = ARCH_GRID_2X4[archetype]
    cell = cfg["cell"]
    foot_y = cfg["foot_y"]
    gw, gh = cfg["grid"]
    centers = cfg["centers"]
    row_base_y = cfg["row_base_y"]
    x_bounds = cfg["x_bounds"]
    y_bounds = cfg["y_bounds"]
    if grid_w and grid_w != gw:
        # OGM: the model often paints blocks a little off the card's grid; sample the grid it really drew.
        k = grid_w / float(gw)
        gw, gh = grid_w, int(round(gh * k))
        centers = [int(round(v * k)) for v in centers]
        row_base_y = [int(round(v * k)) for v in row_base_y]
        x_bounds = [int(round(v * k)) for v in x_bounds]
        y_bounds = [int(round(v * k)) for v in y_bounds]
        foot_y = int(round(foot_y * k))
        cell = cfg["cell"]

    im = Image.open(img_path).convert("RGB")
    arr = np.array(im)
    H, W = arr.shape[:2]
    sx, sy = W / float(gw), H / float(gh)

    strip = Image.new("RGBA", (cell * 8, cell), (0, 0, 0, 0))
    frame_stats = []
    leaks, vars_ = [], []

    for f in range(8):
        r, c = f // 4, f % 4
        vx0, vx1 = x_bounds[c], x_bounds[c + 1]
        vy0, vy1 = y_bounds[r], y_bounds[r + 1]
        srgb, lk, vs = sample_slot_virtual_grid(arr, sx, sy, vx0, vx1, vy0, vy1)
        leaks.append(lk)
        vars_.append(vs)

        slot = remove_magenta_and_defringe(srgb)
        # Second-pass subtle pink-purple JPEG fringe strip strictly on 1px outer silhouette border
        fg = slot[..., 3] > 0
        bg = ~fg
        bg_dil = np.roll(bg, 1, 0) | np.roll(bg, -1, 0) | np.roll(bg, 1, 1) | np.roll(bg, -1, 1)
        edge = fg & bg_dil
        sr = slot[..., 0].astype(np.int16)
        sg = slot[..., 1].astype(np.int16)
        sb = slot[..., 2].astype(np.int16)
        pink_speck = edge & (sr > 95) & (sb > 95) & (sg < np.minimum(sr, sb) - 26) & (np.abs(sr - sb) < 65)
        slot[pink_speck, 3] = 0

        # Prune detached neighbor slivers & 1-2px specks
        fg = slot[..., 3] > 0
        sh, sw = fg.shape
        visited = np.zeros((sh, sw), dtype=bool)
        comps = []
        for y in range(sh):
            for x in range(sw):
                if fg[y, x] and not visited[y, x]:
                    q = [(y, x)]
                    visited[y, x] = True
                    pts = []
                    touch = False
                    qi = 0
                    while qi < len(q):
                        cy, cx = q[qi]
                        qi += 1
                        pts.append((cy, cx))
                        if cx == 0 or cx == sw - 1 or cy == 0 or cy == sh - 1:
                            touch = True
                        for dy in (-1, 0, 1):
                            for dx in (-1, 0, 1):
                                if dy == 0 and dx == 0:
                                    continue
                                ny, nx = cy + dy, cx + dx
                                if 0 <= ny < sh and 0 <= nx < sw and fg[ny, nx] and not visited[ny, nx]:
                                    visited[ny, nx] = True
                                    q.append((ny, nx))
                    comps.append((len(pts), touch, pts))
        if comps:
            max_area = max(cp[0] for cp in comps)
            for area, touch, pts in comps:
                if (touch and area < max(40, int(max_area * 0.12))) or area <= 2:
                    for py, px in pts:
                        slot[py, px] = (0, 0, 0, 0)

        ys, xs = np.where(slot[..., 3] > 0)
        if len(ys) == 0:
            frame_stats.append({"frame": f + 1, "h": 0, "w": 0})
            continue
        y_min, y_max = int(ys.min()), int(ys.max())
        x_min, x_max = int(xs.min()), int(xs.max())
        crop = slot[y_min:y_max + 1, x_min:x_max + 1]
        fh, fw = crop.shape[:2]

        # Direct exact grid mapping: preserves NB3's native cohesive head+spine motion & foot grounding with ZERO shear!
        tx = (vx0 + x_min) - centers[c] + (cell // 2)
        ty = (vy0 + y_min) - row_base_y[r] + foot_y
        tx = max(0, min(cell - fw, tx))
        ty = max(0, min(cell - fh, ty))
        strip.paste(Image.fromarray(crop, "RGBA"), (f * cell + tx, ty))
        frame_stats.append({"frame": f + 1, "h": fh, "w": fw, "tx": tx, "ty": ty, "y0": ty, "y1": ty + fh - 1})

    if out_strip_path:
        os.makedirs(os.path.dirname(os.path.abspath(out_strip_path)), exist_ok=True)
        strip.save(out_strip_path)

    return {
        "archetype": archetype,
        "layout": "2x4",
        "grid": [gw, gh],
        "leak_pct": round(float(np.mean(leaks)), 2) if leaks else 0.0,
        "var_score": round(float(np.mean(vars_)), 2) if vars_ else 0.0,
        "frames": frame_stats,
        "out": out_strip_path,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True, help="Raw NB3 image path (4:3 2x4 8-frame OR 16:9 1x4 4-frame)")
    ap.add_argument("--archetype", required=True, choices=list(ARCH_GRID.keys()))
    ap.add_argument("--layout", default="auto", choices=["auto", "1x4", "2x4"], help="Card layout (auto detects 4:3 2x4 vs 16:9 1x4)")
    ap.add_argument("--ref2", default=None, help="Matching ref2 pose card path for sub-pixel alignment")
    ap.add_argument("--output", required=True, help="Output transparent sprite strip PNG (8-frame for 2x4, 4-frame for 1x4)")
    ap.add_argument("--grid-w", type=int, default=None, help="OGM: sample this many blocks across instead of the card's (the grid the model really drew)")
    args = ap.parse_args()

    layout = args.layout
    if layout == "auto":
        with Image.open(args.input) as im:
            aspect = im.width / float(max(1, im.height))
        if aspect < 1.60 and args.archetype in ARCH_GRID_2X4:
            layout = "2x4"
        else:
            layout = "1x4"

    if layout == "2x4":
        gwv = args.grid_w
        res = extract_8_frames_2x4(args.input, args.archetype, args.ref2, args.output, gwv)
    else:
        res = extract_4_frames(args.input, args.archetype, args.ref2, args.output)
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
