import type { TextEntryOptions } from '@ogm/contracts/game';

export type TextEntryButton = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back' | 'start';
export type TextEntryEffect = 'type' | 'delete' | 'accept' | 'cancel';

/** Adapter for the Deck's native on-screen keyboard. The browser host uses the grid. */
export interface TextEntryOsk {
  open(options: TextEntryOptions): Promise<string | null>;
}

export const TEXT_ENTRY_COLUMNS = 20;

/** What a phone's keyboard and a paste put in place of the two plain signs that a name may have. */
const PLAIN_SIGNS = new Map([
  ...[...'‘’ʼ´`'].map((sign) => [sign, "'"] as const),
  ...[...'‐‑–—−'].map((sign) => [sign, '-'] as const),
]);

type CellAction = { action: 'type'; character: string } | { action: 'shift' | 'symbols' | 'delete' | 'done' };
type KeyPage = 'letters' | 'symbols';
/** A key without a page of its own stays when the symbols take the place of the letters. */
export type TextEntryCell = CellAction & { row: number; column: number; width: number; page?: KeyPage };

const LETTER_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
const DIGITS = '1234567890';
const INITIALS = `${LETTER_ROWS.join('')} `;
const CODES = `${LETTER_ROWS.join('')}${DIGITS}`;
/** From the bottom up: seven between the places of Shift and Delete, then two rows of ten. */
const SYMBOL_ROWS = [7, 10, 10];

interface KeyboardKeys {
  digits: string[];
  letters: string[][];
  symbols: string[];
  shift: boolean;
  space: boolean;
}

/** The keys that a set of characters needs, or nothing for a set that is no keyboard: a few letters, or another script. */
function keyboardKeys(characters: readonly string[]): KeyboardKeys | undefined {
  const has = (character: string) => characters.includes(character);
  const letters = LETTER_ROWS.map((row) =>
    [...row].flatMap((letter) => [letter, letter.toLowerCase()].find(has) ?? []),
  );
  const offered = letters.flat();
  const bothCases = offered.filter((letter) => has(letter.toUpperCase()) && has(letter.toLowerCase()));
  const symbols = characters.filter((character) => !/^[A-Za-z0-9 ]$/u.test(character));
  const fits = symbols.length <= SYMBOL_ROWS.reduce((sum, count) => sum + count);
  if (offered.length <= 10 || !fits || (bothCases.length > 0 && bothCases.length < offered.length)) return;
  return { digits: [...DIGITS].filter(has), letters, symbols, shift: bothCases.length > 0, space: has(' ') };
}

function keyboardLayout({ digits, letters, symbols, shift, space }: KeyboardKeys): TextEntryCell[] {
  const cells: TextEntryCell[] = [];
  const top = digits.length ? 1 : 0;

  function centre(characters: readonly string[], row: number, page?: KeyPage): void {
    const start = Math.floor((TEXT_ENTRY_COLUMNS - 2 * characters.length) / 2);
    characters.forEach((character, index) =>
      cells.push({ action: 'type', character, row, column: start + 2 * index, width: 2, ...(page && { page }) }),
    );
  }

  const page = symbols.length ? 'letters' : undefined;
  centre(digits, 0);
  letters.forEach((row, index) => {
    // Shift and Delete stand at the ends of the last row of letters.
    if (index === 2 && shift) {
      cells.push({ action: 'shift', row: top + 2, column: 0, width: 3, ...(page && { page }) });
    }
    centre(row, top + index, page);
  });
  // The last symbols stand right above the key that brought them.
  let end = symbols.length;
  SYMBOL_ROWS.forEach((count, index) => {
    centre(symbols.slice(Math.max(0, end - count), Math.max(0, end)), top + 2 - index, 'symbols');
    end -= count;
  });
  cells.push({ action: 'delete', row: top + 2, column: 17, width: 3 });

  let column = 0;
  if (symbols.length) {
    cells.push({ action: 'symbols', row: top + 3, column, width: 4 });
    column += 4;
  }
  if (space) {
    cells.push({ action: 'type', character: ' ', row: top + 3, column, width: 14 - column });
    column = 14;
  }
  cells.push({ action: 'done', row: top + 3, column, width: TEXT_ENTRY_COLUMNS - column });
  return cells;
}

/** A set that is no keyboard, in the game's own order. */
function compactLayout(characters: readonly string[]): TextEntryCell[] {
  const cells: TextEntryCell[] = [];
  let row = 0;
  let column = 0;

  function append(action: CellAction): void {
    const width = action.action === 'type' ? 2 : 4;
    if (column + width > TEXT_ENTRY_COLUMNS) {
      row += 1;
      column = 0;
    }
    cells.push({ ...action, row, column, width });
    column += width;
  }

  for (const character of characters) append({ action: 'type', character });
  append({ action: 'delete' });
  append({ action: 'done' });
  return cells;
}

function columnDistance(column: number, cell: TextEntryCell): number {
  return Math.max(0, cell.column - column, column - (cell.column + cell.width - 1));
}

/** The key that the D-pad reaches from this one, or this one at the edge. */
function neighbour(
  cells: readonly TextEntryCell[],
  from: TextEntryCell,
  direction: 'up' | 'down' | 'left' | 'right',
): TextEntryCell {
  if (direction === 'left' || direction === 'right') {
    const side = direction === 'left' ? -1 : 1;
    const ahead = cells.filter((cell) => cell.row === from.row && (cell.column - from.column) * side > 0);
    return ahead.sort((one, other) => (one.column - other.column) * side)[0] ?? from;
  }
  // A page of few symbols leaves a row empty.
  const rows = cells.map((cell) => cell.row).filter((row) => (direction === 'up' ? row < from.row : row > from.row));
  const row = direction === 'up' ? Math.max(...rows) : Math.min(...rows);
  const column = from.column + (from.width - 1) / 2;
  let nearest = from;
  let bestDistance = Infinity;
  for (const cell of cells) {
    if (cell.row !== row) continue;
    const distance = columnDistance(column, cell);
    if (distance >= bestDistance) continue;
    bestDistance = distance;
    nearest = cell;
  }
  return nearest;
}

/** Which characters a request takes, and in which form. Names keep the case they were typed in, and é becomes e. */
function acceptedCharacters(characters: readonly string[], keepsCase: boolean) {
  function find(character: string): string | undefined {
    if (characters.includes(character)) return character;
    return characters.find((candidate) => candidate.toUpperCase() === character.toUpperCase());
  }

  function fit(text: string): string[] {
    return [...text.normalize('NFC')].flatMap((character) => {
      const plain = PLAIN_SIGNS.get(character) ?? [...character.normalize('NFD')][0]!;
      const typed = find(character) === undefined ? plain : character;
      const allowed = find(typed);
      if (allowed === undefined) return [];
      return [keepsCase && typed === allowed.toLowerCase() ? typed : allowed];
    });
  }

  return { find, fit };
}

/** Cuts the newest letters of a text that is too long, which stand before the caret, and answers what they were. */
function cut(before: string[], after: string[], length: number): string {
  // A phone sets a space behind the word that it suggests. That one goes before any letter does.
  for (const part of [after, before]) {
    while (part.at(-1) === ' ' && before.length + after.length > length) part.pop();
    if (part.length) break;
  }
  after.splice(length);
  return before.splice(length - after.length).join('');
}

/** State and input for both the browser and native Player renderers. */
export function createTextEntry(options: TextEntryOptions) {
  // Names and initials can turn to small letters, though they ask for capitals.
  const smallLetters = options.charset === undefined && options.kind !== 'code';
  const characters = [...new Set(options.charset ?? (smallLetters ? INITIALS : CODES))];
  const keys = keyboardKeys(characters);
  const cells = keys ? keyboardLayout({ ...keys, shift: keys.shift || smallLetters }) : compactLayout(characters);
  const isName = smallLetters && options.kind === 'name';
  if (isName) characters.push('-', "'");
  const { find, fit } = acceptedCharacters(characters, isName);
  let selected = 0;
  let lowercase = false;
  let page: KeyPage = 'letters';
  const value: string[] = [];
  const surplus = { text: '' };

  function type(character: string, prefill = false): TextEntryEffect | undefined {
    const allowed = find(character);
    if (allowed === undefined || value.length >= options.maxLength) return;
    const lower = allowed.toLowerCase();
    value.push(lowercase || (prefill && smallLetters && character === lower) ? lower : allowed);
    return 'type';
  }

  /** Takes over what the player's own keyboard left in the field, and answers where the caret belongs in what stays. */
  function edit(text: string, caret = text.length): number {
    const [before, after] = [fit(text.slice(0, caret)), fit(text.slice(caret))];
    surplus.text = cut(before, after, options.maxLength);
    value.splice(0, value.length, ...before, ...after);
    return before.join('').length;
  }

  const onPage = (cell: TextEntryCell) => cell.page === undefined || cell.page === page;

  function back(): TextEntryEffect {
    if (!value.length) return 'cancel';
    value.pop();
    return 'delete';
  }

  function select(index: number): TextEntryEffect | undefined {
    const cell = cells[index];
    if (!cell) return;
    selected = index;
    switch (cell.action) {
      case 'type':
        return type(cell.character);
      case 'shift':
        lowercase = !lowercase;
        return;
      case 'symbols':
        page = page === 'letters' ? 'symbols' : 'letters';
        return;
      case 'delete':
        return back();
      case 'done':
        return 'accept';
    }
  }

  function onButton(button: TextEntryButton): TextEntryEffect | undefined {
    switch (button) {
      case 'start':
        return 'accept';
      case 'back':
        return back();
      case 'confirm':
        return select(selected);
      default:
        selected = cells.indexOf(neighbour(cells.filter(onPage), cells[selected]!, button));
        return;
    }
  }

  for (const character of options.initial ?? '') type(character, true);
  return {
    cells: cells as readonly TextEntryCell[],
    get selected() {
      return selected;
    },
    get value() {
      return value.join('');
    },
    surplus,
    get full() {
      return value.length >= options.maxLength;
    },
    get lowercase() {
      return lowercase;
    },
    get page() {
      return page;
    },
    type,
    edit,
    select,
    onButton,
  };
}
