import type { TextEntryOptions } from '@ogm/contracts/game';

export type TextEntryButton = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back' | 'start';
export type TextEntryEffect = 'type' | 'delete' | 'accept' | 'cancel';

/** Adapter for the Deck's native on-screen keyboard. The browser host uses the grid. */
export interface TextEntryOsk {
  open(options: TextEntryOptions): Promise<string | null>;
}

export const TEXT_ENTRY_COLUMNS = 20;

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
  if (useLetterLayout && options.kind === 'name') characters.push('-', "'");
  let selected = 0;
  let lowercase = false;
  const value: string[] = [];

  function type(character: string, prefill = false): TextEntryEffect | undefined {
    const allowed = characters.includes(character)
      ? character
      : characters.find((candidate) => candidate.toUpperCase() === character.toUpperCase());
    if (allowed === undefined || value.length >= options.maxLength) return;
    const lower = allowed.toLowerCase();
    value.push(lowercase || (prefill && useLetterLayout && character === lower) ? lower : allowed);
    return 'type';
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
      case 'left':
      case 'right': {
        const next = selected + (button === 'left' ? -1 : 1);
        if (cells[next]?.row === cells[selected]?.row) selected = next;
        return;
      }
      case 'up':
      case 'down': {
        const current = cells[selected]!;
        const row = current.row + (button === 'up' ? -1 : 1);
        const column = current.column + (current.width - 1) / 2;
        let bestDistance = Infinity;
        cells.forEach((cell, index) => {
          if (cell.row !== row) return;
          const distance = columnDistance(column, cell);
          if (distance >= bestDistance) return;
          bestDistance = distance;
          selected = index;
        });
        return;
      }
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
    select,
    onButton,
  };
}
