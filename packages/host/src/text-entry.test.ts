import { describe, expect, it } from 'vitest';

import { createTextEntry, type TextEntryButton } from './text-entry.js';

describe('text entry', () => {
  it('enters KEV using the D-pad and accepts with Start', () => {
    const grid = createTextEntry({ kind: 'initials', maxLength: 3 });
    const press = (...buttons: TextEntryButton[]) => buttons.forEach((button) => grid.onButton(button));

    const keys = grid.cells.filter((cell) => cell.action === 'type');
    expect(
      [0, 1, 2].map((row) =>
        keys
          .filter((cell) => cell.row === row)
          .map((cell) => cell.character)
          .join(''),
      ),
    ).toEqual(['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']);
    expect(grid.cells.filter((cell) => cell.row === 3)).toEqual([
      { action: 'type', character: ' ', row: 3, column: 0, width: 14 },
      { action: 'done', row: 3, column: 14, width: 6 },
    ]);
    expect(grid.cells.find((cell) => cell.action === 'shift')).toEqual({
      action: 'shift',
      row: 2,
      column: 0,
      width: 3,
    });
    expect(grid.cells.find((cell) => cell.action === 'delete')).toEqual({
      action: 'delete',
      row: 2,
      column: 17,
      width: 3,
    });
    expect(grid.type('1')).toBeUndefined();
    press('down', ...Array<TextEntryButton>(7).fill('right'), 'confirm');
    press('up', ...Array<TextEntryButton>(5).fill('left'), 'confirm');
    press('down', 'down', 'right', 'right', 'right', 'confirm');
    expect(grid.value).toBe('KEV');
    expect(grid.onButton('start')).toBe('accept');
  });

  it('filters an initial value against the custom charset and cancels only after deleting the last character', () => {
    const grid = createTextEntry({ kind: 'name', maxLength: 2, charset: 'Éx🙂x', initial: 'éQ🙂x' });

    expect(grid.cells.map((cell) => ('character' in cell ? cell.character : cell.action))).toEqual([
      'É',
      'x',
      '🙂',
      'delete',
      'done',
    ]);
    expect(grid.value).toBe('É🙂');
    expect(grid.type('x')).toBeUndefined();
    expect(grid.onButton('back')).toBe('delete');
    expect(grid.value).toBe('É');
    expect(grid.onButton('back')).toBe('delete');
    expect(grid.onButton('back')).toBe('cancel');
  });

  it.each(['initials', 'name'] as const)('preserves lowercase letters when prefilling %s', (kind) => {
    const grid = createTextEntry({ kind, maxLength: 3, initial: 'KeV' });

    expect(grid.onButton('start')).toBe('accept');
    expect(grid.value).toBe('KeV');
  });

  it('reaches the wide Done key from every letter above it', () => {
    const grid = createTextEntry({ kind: 'code', maxLength: 4 });

    for (const letter of ['Z', 'M']) {
      grid.select(grid.cells.findIndex((cell) => cell.action === 'type' && cell.character === letter));
      grid.onButton('down');
      expect(grid.cells[grid.selected]?.action).toBe('done');
    }
  });

  it('caps the accepted wire value without splitting a surrogate pair', () => {
    const grid = createTextEntry({ kind: 'name', maxLength: 256, charset: '🙂', initial: '🙂'.repeat(255) });

    expect(grid.full).toBe(false);
    expect(grid.type('🙂')).toBe('type');
    expect(grid.full).toBe(true);
    expect(grid.type('🙂')).toBeUndefined();
    expect(grid.value).toBe('🙂'.repeat(256));
  });

  it('lets a player type an astral character into the last available slot', () => {
    const grid = createTextEntry({ kind: 'name', maxLength: 1, charset: '𠮷' });

    expect(grid.onButton('confirm')).toBe('type');
    expect(grid.full).toBe(true);
    expect(grid.value).toBe('𠮷');
  });
});

describe("the keyboard for a game's own characters (#3833)", () => {
  /* What Blobs asks for: its room codes can be whole links. */
  const link = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_/.:[]';
  const open = (charset?: string) => createTextEntry({ kind: 'code', maxLength: 256, charset });
  const rows = (entry: ReturnType<typeof open>, page: 'letters' | 'symbols' = 'letters') => {
    const shown = entry.cells.filter((cell) => cell.page === undefined || cell.page === page);
    return [...new Set(shown.map((cell) => cell.row))].sort().map((row) =>
      shown
        .filter((cell) => cell.row === row)
        .sort((one, other) => one.column - other.column)
        .map((cell) => (cell.action === 'type' ? cell.character : `<${cell.action}>`))
        .join(''),
    );
  };
  const choose = (entry: ReturnType<typeof open>, key: string) =>
    entry.select(entry.cells.findIndex((cell) => (cell.action === 'type' ? cell.character : cell.action) === key));

  it('has digits on their own row, QWERTY letters once, and symbols behind a key', () => {
    const entry = open(link);
    expect(rows(entry)).toEqual(['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', '<shift>ZXCVBNM<delete>', '<symbols><done>']);
    expect(rows(entry, 'symbols')).toEqual(['1234567890', '-_/.:[]<delete>', '<symbols><done>']);
  });

  it('types both cases and the symbols, and comes back to the letters', () => {
    const entry = open(link);
    choose(entry, 'K');
    choose(entry, 'shift');
    choose(entry, 'K');
    choose(entry, 'symbols');
    expect(entry.page).toBe('symbols');
    choose(entry, '/');
    choose(entry, 'symbols');
    expect(entry.page).toBe('letters');
    choose(entry, '7');
    expect(entry.value).toBe('Kk/7');
  });

  it('moves between the keys on the screen, never onto one that is away', () => {
    const entry = open(link);
    const at = () => entry.cells[entry.selected]!;
    choose(entry, 'symbols');
    entry.onButton('up');
    expect(at()).toMatchObject({ character: '-', page: 'symbols' });
    entry.onButton('right');
    expect(at()).toMatchObject({ character: '_' });
    // Two rows have no symbol here.
    entry.onButton('up');
    expect(at()).toMatchObject({ character: '3' });
    entry.onButton('down');
    expect(at()).toMatchObject({ character: '-' });
  });

  it('shows only what the code can have', () => {
    expect(rows(open('ABCDEFGHJKMNPQRSTUVWXYZ23456789'))).toEqual([
      '23456789',
      'QWERTYUP',
      'ASDFGHJK',
      'ZXCVBNM<delete>',
      '<done>',
    ]);
    expect(rows(open('abcdefghijklmnopqrstuvwxyz '))).toEqual([
      'qwertyuiop',
      'asdfghjkl',
      'zxcvbnm<delete>',
      ' <done>',
    ]);
    expect(rows(open())).toEqual(['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM<delete>', '<done>']);
  });

  it("keeps a small set, and one that a keyboard cannot hold whole, in the game's own order", () => {
    expect(rows(open('BA1'))).toEqual(['BA1<delete><done>']);
    const mixed = open('ABCDEFGHIJKLx');
    expect(mixed.cells.filter((cell) => cell.action === 'type')).toHaveLength(13);
    expect(mixed.cells.some((cell) => cell.action === 'shift')).toBe(false);
  });
});

describe("text from the player's own keyboard (#3833)", () => {
  const typed = (options: Parameters<typeof createTextEntry>[0], text: string, caret?: number) => {
    const entry = createTextEntry(options);
    return { caret: entry.edit(text, caret), value: entry.value };
  };

  it('keeps a name as it was typed, and writes initials and codes in capitals', () => {
    expect(typed({ kind: 'name', maxLength: 10 }, 'Mary-jo Li')).toEqual({ value: 'Mary-jo Li', caret: 10 });
    expect(typed({ kind: 'initials', maxLength: 3 }, 'kev').value).toBe('KEV');
    expect(typed({ kind: 'code', maxLength: 6 }, 'ab12cd').value).toBe('AB12CD');
  });

  it('drops what a name cannot have, and turns its close relatives into plain letters', () => {
    const name = { kind: 'name', maxLength: 12 } as const;
    expect(typed(name, 'Zo\u00eb \u{1f984}7\u{1f468}\u200d\u{1f469}\u200d\u{1f467}').value).toBe('Zoe ');
    expect(typed(name, 'Jose\u0301 O\u2019N\u2013\u5b57').value).toBe("Jose O'N-");
  });

  it('keeps the letters of a custom set in their own form', () => {
    const custom = { kind: 'code', maxLength: 4, charset: '\u00c9ab\u{1f642}' } as const;
    expect(typed(custom, 'e\u0301A\u{1f642}zb').value).toBe('\u00c9a\u{1f642}b');
  });

  it('drops the newest letters of a text that is too long, wherever they were typed', () => {
    const name = { kind: 'name', maxLength: 6 } as const;
    expect(typed(name, 'Marigold')).toEqual({ value: 'Marigo', caret: 6 });
    expect(typed(name, 'Marigold', 0)).toEqual({ value: 'Marigo', caret: 0 });
    /* xyz after the M of a name that was full, and of one with room for two. */
    expect(typed(name, 'Mxyzarigo', 4)).toEqual({ value: 'Marigo', caret: 1 });
    expect(typed(name, 'Mxyzari', 4)).toEqual({ value: 'Mxyari', caret: 3 });
  });
});
