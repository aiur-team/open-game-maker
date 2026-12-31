"""Do a VTT export's walls lie on its picture? In about one export of fourteen they are shifted by several squares.

Walls follow the drawing: they run along edges or inside plain wall bands. So the picture's edge strength under the wall lines
is far from what the same lines find at any other offset, either far above or far below it. Shifted walls look like chance.
Nearly all shifted walls belong to cut-out pictures (transparent around a ship), whose outline also catches shifted walls by
chance. There the walls' own place has to be the best one of all.
"""
SAMPLES = 8  # per square
REACH = 26  # squares of offset to compare with
NEAR = 6  # samples of offset that still count as fitting
FITS = 3.0  # standard deviations; a full picture with few walls can stay below it although they fit
OWN_PLACE = 1  # square between the walls' own place and the best one; by eye, fitting cut-outs reach 0.75, shifted ones start at 1.5
OUTSIDE = 3  # squares; walls may run a little past the picture's edge


def edges(picture, columns, rows):
    import numpy as np
    from PIL import Image, ImageFilter
    ground = Image.new("RGBA", picture.size, (0, 0, 0, 255))
    ground.alpha_composite(picture.convert("RGBA"))
    small = ground.convert("L").resize((columns * 2, rows * 2), Image.BOX).filter(ImageFilter.GaussianBlur(1))
    grey = np.asarray(small, dtype="f4")
    strength = np.abs(np.gradient(grey, axis=1)) + np.abs(np.gradient(grey, axis=0))
    strength = strength.reshape(rows, 2, columns, 2).max((1, 3))
    strength = np.minimum(strength, np.percentile(strength, 95))
    return strength - strength.mean()


def wall_score(picture, lines, cell_px) -> tuple[float, float]:
    """How far the walls' own place stands out from all other offsets, in standard deviations, and how far off the best one is."""
    import numpy as np
    from PIL import Image, ImageDraw
    columns, rows = (max(2, round(side / cell_px * SAMPLES)) for side in picture.size)
    pad = (REACH + 4) * SAMPLES
    size = (rows + 2 * pad, columns + 2 * pad)
    drawn = Image.new("L", size[::-1])
    pen = ImageDraw.Draw(drawn)
    for line in lines:
        pen.line([(x * SAMPLES + pad, y * SAMPLES + pad) for x, y in line], fill=1, width=2)
    field = np.zeros(size, "f4")
    field[pad:pad + rows, pad:pad + columns] = edges(picture, columns, rows)
    match = np.fft.irfft2(np.fft.rfft2(field) * np.conj(np.fft.rfft2(np.asarray(drawn, dtype="f4"))), s=size)
    reach = np.r_[0:REACH * SAMPLES, -REACH * SAMPLES:0]
    near = np.r_[0:NEAR + 1, -NEAR:0]
    found = match[np.ix_(reach, reach)]
    spread = found.std()
    if not spread:
        return 0.0, REACH
    best = max(abs(reach[i]) for i in np.unravel_index(found.argmax(), found.shape)) / SAMPLES
    return float(np.abs(match[np.ix_(near, near)]).max() / spread), float(best)


def walls_fit(picture, lines, cell_px) -> bool:
    points = [point for line in lines for point in line]
    if not points:
        return True
    wide, high = (side / cell_px for side in picture.size)
    outside = max(max(-x, -y, x - wide, y - high) for x, y in points)
    if outside > OUTSIDE:
        return False
    score, away = wall_score(picture, lines, cell_px)
    cut_out = picture.convert("RGBA").getchannel("A").getextrema()[0] < 255
    return score >= FITS and (away <= OWN_PLACE or not cut_out)
