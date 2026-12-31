/* Shapes use the game's public tetromino numbering and spawn orientation. */
const SHAPES = {
  1: [
    [0, 1],
    [1, 1],
    [2, 1],
    [3, 1],
  ],
  2: [
    [0, 1],
    [1, 1],
    [0, 2],
    [1, 2],
  ],
  3: [
    [0, 1],
    [1, 1],
    [2, 1],
    [1, 0],
  ],
  4: [
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
  ],
  5: [
    [0, 0],
    [1, 0],
    [1, 1],
    [2, 1],
  ],
  6: [
    [0, 0],
    [0, 1],
    [1, 1],
    [2, 1],
  ],
  7: [
    [2, 0],
    [0, 1],
    [1, 1],
    [2, 1],
  ],
};

export function shape(id, orientation) {
  let cells = SHAPES[id];
  if (!cells) return [];
  for (let turn = 0; turn < orientation && id !== 2; turn += 1)
    cells = cells.map(([x, y]) => [id === 1 ? 3 - y : 2 - y, x]);
  return cells;
}

function fits(grid, cols, rows, cells, x, y) {
  return cells.every(([dx, dy]) => {
    const col = x + dx;
    const row = y + dy;
    return col >= 0 && col < cols && row < rows && (row < 0 || grid[row * cols + col] === 0);
  });
}

/* Only two lines or more at once send garbage, so the bot keeps the last column open and waits for a multi-line clear. */
function grade(grid, cols, rows, cleared, inWell) {
  const heights = [];
  let holes = 0;
  for (let col = 0; col < cols; col += 1) {
    let top = rows;
    for (let row = 0; row < rows; row += 1) {
      if (grid[row * cols + col]) top = Math.min(top, row);
      else if (top < rows) holes += 1;
    }
    heights.push(rows - top);
  }
  const height = Math.max(...heights);
  const high = height > rows / 2;
  const bump = heights.slice(1, -1).reduce((sum, n, index) => sum + Math.abs(n - heights[index]), 0);
  const clears = cleared > 1 ? cleared * 30 : cleared * (high ? 10 : -6);
  return clears - holes * 8 - height * (high ? 3 : 0.6) - bump * 0.4 - inWell * 12;
}

/** Choose a real piece placement from the board snapshot. No game state is modified. */
export function blocksTarget(board) {
  const piece = board?.engine?.piece;
  const { cols, rows } = board ?? {};
  if (!piece || !Number.isInteger(cols) || !Number.isInteger(rows) || typeof board.cells !== 'string') return null;
  const grid = [...board.cells].map(Number);
  if (grid.length !== cols * rows || grid.some((cell) => !Number.isInteger(cell))) return null;
  let best = null;
  for (let orientation = 0; orientation < 4; orientation += 1) {
    const cells = shape(piece.id, orientation);
    if (!cells.length) return null;
    for (let x = -3; x < cols; x += 1) {
      let y = Math.min(piece.y, -4);
      if (!fits(grid, cols, rows, cells, x, y)) continue;
      while (fits(grid, cols, rows, cells, x, y + 1)) y += 1;
      if (cells.some(([, dy]) => y + dy < 0)) continue;
      const next = grid.slice();
      for (const [dx, dy] of cells) next[(y + dy) * cols + x + dx] = piece.id;
      let cleared = 0;
      for (let row = rows - 1; row >= 0; row -= 1) {
        if (!next.slice(row * cols, (row + 1) * cols).every(Boolean)) continue;
        next.splice(row * cols, cols);
        next.unshift(...Array(cols).fill(0));
        cleared += 1;
        row += 1;
      }
      const inWell = cleared > 1 ? 0 : cells.filter(([dx]) => x + dx === cols - 1).length;
      const score = grade(next, cols, rows, cleared, inWell);
      if (!best || score > best.score) best = { orientation, x, score };
    }
  }
  return best;
}
