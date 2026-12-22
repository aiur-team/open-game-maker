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

type CellAction = { action: 'type'; character: string } | { action: 'shift' | 'delete' | 'done' };
export type TextEntryCell = CellAction & { row: number; column: number; width: number };

function letterKeys(letters: string) {
  return [...letters].map((character) => ({ action: 'type' as const, character, width: 2 }));
}

function letterLayout(): TextEntryCell[] {
  // Half-key columns leave room to stagger the home row and widen the action keys.
  const rows: (CellAction & { width: number })[][] = [
    letterKeys('QWERTYUIOP'),
    letterKeys('ASDFGHJKL'),
    [{ action: 'shift', width: 3 }, ...letterKeys('ZXCVBNM'), { action: 'delete', width: 3 }],
    [
      { action: 'type', character: ' ', width: 14 },
      { action: 'done', width: 6 },
    ],
  ];
  return rows.flatMap((keys, row) => {
    let column = row === 1 ? 1 : 0;
    return keys.map((key) => {
      const cell = { ...key, column, row };
      column += key.width;
      return cell;
    });
  });
}

function compactLayout(rows: string[][]): TextEntryCell[] {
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

  for (const [index, characters] of rows.entries()) {
    if (index > 0) {
      row += 1;
      column = 0;
    }
    for (const character of characters) append({ action: 'type', character });
  }
  append({ action: 'delete' });
  append({ action: 'done' });
  return cells;
}

function columnDistance(column: number, cell: TextEntryCell): number {
  return Math.max(0, cell.column - column, column - (cell.column + cell.width - 1));
}

/** The key that the D-pad reaches from this one, or this one at the edge. */
function neighbour(cells: readonly TextEntryCell[], from: number, direction: 'up' | 'down' | 'left' | 'right'): number {
  const current = cells[from]!;
  if (direction === 'left' || direction === 'right') {
    const next = from + (direction === 'left' ? -1 : 1);
    return cells[next]?.row === current.row ? next : from;
  }
  const row = current.row + (direction === 'up' ? -1 : 1);
  const column = current.column + (current.width - 1) / 2;
  let nearest = from;
  let bestDistance = Infinity;
  cells.forEach((cell, index) => {
    if (cell.row !== row) return;
    const distance = columnDistance(column, cell);
    if (distance >= bestDistance) return;
    bestDistance = distance;
    nearest = index;
  });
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

/** State and input for both the browser and native Player renderers. */
export function createTextEntry(options: TextEntryOptions) {
  const useLetterLayout = options.charset === undefined && options.kind !== 'code';
  const cells = useLetterLayout
    ? letterLayout()
    : compactLayout(
        options.charset === undefined
          ? ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM', '0123456789'].map((row) => [...row])
          : [[...new Set(options.charset)]],
      );
  const characters = cells.flatMap((cell) => (cell.action === 'type' ? [cell.character] : []));
  const isName = useLetterLayout && options.kind === 'name';
  if (isName) characters.push('-', "'");
  const { find, fit } = acceptedCharacters(characters, isName);
  let selected = 0;
  let lowercase = false;
  const value: string[] = [];

  function type(character: string, prefill = false): TextEntryEffect | undefined {
    const allowed = find(character);
    if (allowed === undefined || value.length >= options.maxLength) return;
    const lower = allowed.toLowerCase();
    value.push(lowercase || (prefill && useLetterLayout && character === lower) ? lower : allowed);
    return 'type';
  }

  /**
   * Takes over what the player's own keyboard left in the field, with the caret behind the newest letters: they are the
   * ones that go when the text is too long. Answers where the caret belongs in the text that stays.
   */
  function edit(text: string, caret = text.length): number {
    const after = fit(text.slice(caret)).slice(0, options.maxLength);
    const before = fit(text.slice(0, caret)).slice(0, options.maxLength - after.length);
    value.splice(0, value.length, ...before, ...after);
    return before.join('').length;
  }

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
        selected = neighbour(cells, selected, button);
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
    get full() {
      return value.length >= options.maxLength;
    },
    get lowercase() {
      return lowercase;
    },
    type,
    edit,
    select,
    onButton,
  };
}
