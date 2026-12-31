"""The square grid of one picture: columns, rows, pixels per square, and where each number came from.

`from` is `vtt` (the look's own export), `name` (the size in the file name) or `derived`: the picture is a whole number of
the 140 px squares that the exports use. A name gives one size for its whole set, so a larger or longer picture of the set
is derived too. With `cut_off` the picture goes on past the last whole square, to the right or below. Every grid starts in the top left corner.
"""
STANDARD_PX = 140
GRID_SOURCES = {"vtt": "the look's own VTT export", "name": "the size in the file name",
                "derived": "derived: the picture is a whole number of 140 px squares"}
SLACK = 0.1  # squares; some pictures are a few pixels wider or narrower than their squares


def fits(width, height, cols, rows, cell) -> bool:
    return abs(width - cols * cell) <= SLACK * cell and abs(height - rows * cell) <= SLACK * cell


def picture_grid(record: dict, variation: dict) -> tuple[dict | None, str | None]:
    """(grid, None), or (None, why there is none)."""
    width, height = variation["width_px"], variation["height_px"]
    own = next((x["grid"] for x in record["vtt"] if x["variant"] == variation["look"] and x["grid"]["cols"]), None)
    claims = [("vtt", own and (own["cols"], own["rows"])), ("name", record["cells"])]
    for source, cells in claims:
        if not cells or not all(cells):
            continue
        cell = next((c for c in (STANDARD_PX, round(width / cells[0])) if fits(width, height, *cells, c)), round(width / cells[0], 2))
        if source == "name" and cell > STANDARD_PX and cell % STANDARD_PX == 0:
            continue  # the picture holds several of the named size
        if fits(width, height, *cells, cell):
            return {"cols": cells[0], "rows": cells[1], "cell_px": cell, "from": source}, None
    cols, rows = max(1, round(width / STANDARD_PX)), max(1, round(height / STANDARD_PX))
    if fits(width, height, cols, rows, STANDARD_PX):
        return {"cols": cols, "rows": rows, "cell_px": STANDARD_PX, "from": "derived"}, None
    cols, rows = int(width / STANDARD_PX + SLACK), int(height / STANDARD_PX + SLACK)
    if cols and rows:
        return {"cols": cols, "rows": rows, "cell_px": STANDARD_PX, "from": "derived", "cut_off": True}, None
    return None, f"{width}x{height} px is smaller than one square"
