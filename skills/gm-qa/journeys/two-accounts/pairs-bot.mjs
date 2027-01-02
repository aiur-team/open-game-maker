/* A settled board is one stack per column, bottom first. Codes 1-6 are colours and 7 is garbage. */
const GARBAGE = 7;
const GROUP = 4;
/* A pair spawns here, just above the visible rows. A stack that reaches it ends the round. */
const SPAWN = 2;
/* Where the second blob sits for orientations 0-3: above, right, below, left. */
const CHILD = [0, 1, 0, -1];

export function stacksOf({ cells, cols, rows }) {
  return Array.from({ length: cols }, (_, col) => {
    const stack = [];
    for (let row = 0; row < rows; row += 1) {
      const cell = Number(cells[row * cols + col]);
      if (cell) stack.push(cell);
    }
    return stack;
  });
}

/** Mark every group of four and the garbage beside it. Null when nothing pops. */
function popping(stacks) {
  const seen = stacks.map((stack) => stack.map(() => false));
  let marked = null;
  stacks.forEach((stack, startCol) =>
    stack.forEach((colour, startRow) => {
      if (colour === GARBAGE || seen[startCol][startRow]) return;
      const group = [[startCol, startRow]];
      const garbage = [];
      seen[startCol][startRow] = true;
      for (let i = 0; i < group.length; i += 1) {
        const [col, row] = group[i];
        for (const [c, r] of [
          [col - 1, row],
          [col + 1, row],
          [col, row - 1],
          [col, row + 1],
        ]) {
          const cell = stacks[c]?.[r];
          if (cell === GARBAGE) garbage.push([c, r]);
          else if (cell === colour && !seen[c][r]) {
            seen[c][r] = true;
            group.push([c, r]);
          }
        }
      }
      if (group.length < GROUP) return;
      marked ??= stacks.map(() => new Set());
      for (const [col, row] of [...group, ...garbage]) marked[col].add(row);
    }),
  );
  return marked;
}

/** Pop until the board rests. Returns the rested stacks and how many links the chain had. */
export function settle(stacks) {
  let chain = 0;
  let rested = stacks;
  for (let marked = popping(rested); marked; marked = popping(rested)) {
    chain += 1;
    const gone = marked;
    rested = rested.map((stack, col) => stack.filter((_, row) => !gone[col].has(row)));
  }
  return { stacks: rested, chain };
}

/** Every distinct way to drop one pair, with the board and chain it leaves. */
function drops(stacks, [pivot, child], rows) {
  const found = [];
  for (let orientation = 0; orientation < 4; orientation += 1) {
    if (pivot === child && orientation > 1) continue;
    for (let column = 0; column < stacks.length; column += 1) {
      const other = column + CHILD[orientation];
      if (other < 0 || other >= stacks.length) continue;
      const next = stacks.map((stack) => stack.slice());
      /* The lower blob of an upright pair lands first. */
      if (orientation === 2) next[other].push(child);
      next[column].push(pivot);
      if (orientation !== 2) next[other].push(child);
      /* The top two rows are hidden, and a pair can't cross a stack that reaches them. */
      if (next[column].length > rows - 2 || next[other].length > rows - 2) continue;
      const path = [column, other].flatMap((to) => stacks.slice(Math.min(to, SPAWN), Math.max(to, SPAWN) + 1));
      if (path.some((stack) => stack.length >= rows - 2)) continue;
      found.push({ orientation, column, ...settle(next) });
    }
  }
  return found;
}

/** The longest chain that one or two more blobs of a single colour would set off. */
function potential(stacks, rows) {
  let best = 0;
  for (let col = 0; col < stacks.length; col += 1) {
    const top = stacks[col].length;
    if (top >= rows - 3) continue;
    /* Only a colour that touches the landing cell can set anything off. */
    const near = new Set([stacks[col][top - 1], stacks[col - 1]?.[top], stacks[col + 1]?.[top]]);
    for (const colour of near) {
      if (!colour || colour === GARBAGE) continue;
      for (let count = 1; count <= 2; count += 1) {
        const { chain } = settle(
          stacks.map((stack, i) => (i === col ? [...stack, ...Array(count).fill(colour)] : stack)),
        );
        if (!chain) continue;
        best = Math.max(best, chain - (count - 1) * 0.3);
        break;
      }
    }
  }
  return best;
}

/** Prefer a low, slightly bowl-shaped board that keeps the spawn column clear. */
function shape(stacks, rows) {
  const heights = stacks.map((stack) => stack.length);
  const mean = heights.reduce((sum, height) => sum + height, 0) / heights.length;
  const uneven = heights.reduce((sum, height, col) => {
    const edge = Math.abs(col - (heights.length - 1) / 2) - 1;
    return sum + Math.abs(height - mean - edge * 0.8);
  }, 0);
  const limit = rows - 5;
  const danger = Math.max(0, heights[SPAWN] - limit) * 6 + Math.max(0, Math.max(...heights) - limit - 1) * 3;
  return -uneven * 0.35 - danger;
}

/**
 * Choose where to drop the falling pair, looking one pair ahead. The bot builds until it can fire a chain of `goal`
 * links, and fires sooner when garbage is on its way or the board is getting full.
 */
export function pairsTarget(board, goal = 4) {
  const { pair, next, incoming = [] } = board?.engine ?? {};
  if (!pair || typeof board.cells !== 'string' || board.cells.length !== board.cols * board.rows) return null;
  const { rows } = board;
  const stacks = stacksOf(board);
  const height = Math.max(...stacks.map((stack) => stack.length));
  const threatened = incoming.some((attack) => attack.strength > 5);
  const want =
    height >= rows - 5 ? 1 : threatened ? Math.min(2, goal) : height >= rows - 7 ? Math.max(2, goal - 1) : goal;
  const worth = (chain) => (chain >= want ? 40 + chain * 12 : chain * -6);
  let best = null;
  for (const first of drops(stacks, pair.colours, rows)) {
    const after = next ? drops(first.stacks, next, rows) : [{ stacks: first.stacks, chain: 0 }];
    let ahead = -1000;
    for (const second of after) {
      const later = second.chain ? worth(second.chain) * 0.9 : potential(second.stacks, rows) * 9;
      ahead = Math.max(ahead, later + shape(second.stacks, rows));
    }
    const score = (first.chain ? worth(first.chain) : 0) + ahead;
    if (!best || score > best.score) best = { orientation: first.orientation, column: first.column, score };
  }
  return best;
}

/**
 * Choose where to drop the falling pair so that an attack can land: a clear of two links or more would cancel what is on
 * its way. A single clear mostly earns nothing, though a large one can still cancel a little, and keeps the board low.
 */
export function harmlessTarget(board) {
  const { pair } = board?.engine ?? {};
  if (!pair || typeof board.cells !== 'string' || board.cells.length !== board.cols * board.rows) return null;
  const found = drops(stacksOf(board), pair.colours, board.rows);
  const harmless = found.filter(({ chain }) => chain < 2);
  let best = null;
  for (const { orientation, column, stacks, chain } of harmless.length ? harmless : found) {
    const score = shape(stacks, board.rows) + chain * 4;
    if (!best || score > best.score) best = { orientation, column, score };
  }
  return best;
}
