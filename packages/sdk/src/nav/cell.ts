/** One square of a grid, by whole numbers. */
export interface Cell {
  x: number;
  y: number;
}

/** Cells by the character they are drawn with, a text for each row from the top. A space is no cell. */
export function parseCells(rows: readonly string[]): Map<string, Cell[]> {
  const drawn = new Map<string, Cell[]>();
  rows.forEach((row, y) =>
    [...row].forEach((mark, x) => {
      if (mark === ' ') return;
      const cells = drawn.get(mark);
      if (cells) cells.push({ x, y });
      else drawn.set(mark, [{ x, y }]);
    }),
  );
  return drawn;
}

/**
 * Cells turned by quarters round (0, 0), from x towards y, mirrored left to right before. A negative number turns the
 * other way.
 */
export function turnCells(cells: readonly Cell[], quarters: number, mirror = false): Cell[] {
  const turns = ((quarters % 4) + 4) % 4;
  return cells.map((cell) => {
    let { x, y } = cell;
    if (mirror) x = 0 - x;
    for (let turn = 0; turn < turns; turn += 1) [x, y] = [0 - y, x];
    return { x, y };
  });
}

/** Whether a cell is closed on both sides across: part of a hall, a bridge, a gap. `isOpen` says it of one cell. */
export function isNarrow(isOpen: (x: number, y: number) => boolean, { x, y }: Cell): boolean {
  return (!isOpen(x - 1, y) && !isOpen(x + 1, y)) || (!isOpen(x, y - 1) && !isOpen(x, y + 1));
}
