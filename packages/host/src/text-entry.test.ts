import { describe, expect, it, vi } from 'vitest';

import { GamepadPoller } from './gamepad.js';
import { createTextEntry, type TextEntryButton } from './text-entry.js';
import { mountTextEntry } from './text-entry-view.js';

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

  it('navigates to the double-width Done cell from either column above it', () => {
    const grid = createTextEntry({ kind: 'code', maxLength: 4 });

    for (const digit of ['2', '3']) {
      grid.select(grid.cells.findIndex((cell) => cell.action === 'type' && cell.character === digit));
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

  it('accepts keyboard and touch activation and restores focus when the view closes', () => {
    const host = document.createElement('div');
    const previous = document.createElement('button');
    host.append(previous);
    document.body.append(host);
    previous.focus();
    const result = vi.fn();
    const view = mountTextEntry(host, { kind: 'code', maxLength: 3, charset: 'K7V' }, result);
    try {
      const dialog = host.querySelector('[data-gm-text-entry]')!;
      const buttons = [...dialog.querySelectorAll('button')];
      expect(document.activeElement).toBe(buttons[0]);
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      buttons[1]!.click();
      buttons[2]!.click();
      buttons.at(-1)!.click();

      expect(result).toHaveBeenCalledExactlyOnceWith('K7V');
      expect(dialog.isConnected).toBe(false);
      expect(document.activeElement).toBe(previous);
    } finally {
      view?.dispose();
      host.remove();
    }
  });

  it('keeps keyboard and touch entry available when the browser blocks gamepad access', () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => {
        throw new DOMException('blocked by permissions policy', 'SecurityError');
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    const result = vi.fn();
    let view: ReturnType<typeof mountTextEntry> | undefined;
    try {
      view = mountTextEntry(host, { kind: 'code', maxLength: 2, charset: 'K7' }, result);
      const buttons = [...host.querySelectorAll('button')];
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
      buttons[1]!.click();
      buttons.at(-1)!.click();
      expect(result).toHaveBeenCalledExactlyOnceWith('K7');
      expect(host.querySelector('[data-gm-text-entry]')).toBeNull();
    } finally {
      view?.dispose();
      host.remove();
      if (descriptor) Object.defineProperty(navigator, 'getGamepads', descriptor);
      else Reflect.deleteProperty(navigator, 'getGamepads');
    }
  });

  it('types a space in a name and accepts on Control+Enter', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const result = vi.fn();
    const view = mountTextEntry(host, { kind: 'name', maxLength: 3, initial: 'S' }, result);
    try {
      for (const key of [' ', 't']) {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
      );
      expect(result).toHaveBeenCalledExactlyOnceWith('S T');
    } finally {
      view?.dispose();
      host.remove();
    }
  });

  it('ignores a held opening key until the dialog sees a fresh press', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const result = vi.fn();
    const view = mountTextEntry(host, { kind: 'initials', maxLength: 4, initial: 'K' }, result);
    const press = (repeat: boolean) =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', code: 'Space', repeat, bubbles: true }),
      );
    try {
      press(true);
      press(false);
      press(true);
      document.activeElement?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }));
      press(true);
      host.querySelector<HTMLButtonElement>('button[aria-label="Done"]')!.click();

      expect(result).toHaveBeenCalledExactlyOnceWith('K  ');
    } finally {
      view?.dispose();
      host.remove();
    }
  });

  it('requires a fresh Backspace to cancel from an empty value', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const result = vi.fn();
    const view = mountTextEntry(host, { kind: 'name', maxLength: 3, initial: 'Ke' }, result);
    const press = (repeat: boolean) =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', repeat, bubbles: true }),
      );
    try {
      press(true);
      expect(host.querySelector('[role="status"]')?.textContent).toBe('Entered text: Ke');
      press(false);
      press(true);
      press(true);
      expect(host.querySelector('[role="status"]')?.textContent).toBe('No characters entered');
      expect(result).not.toHaveBeenCalled();
      press(false);
      expect(result).toHaveBeenCalledExactlyOnceWith(null);
    } finally {
      view?.dispose();
      host.remove();
    }
  });

  it('lets the player toggle case and type a space with the on-screen keys', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const result = vi.fn();
    const view = mountTextEntry(host, { kind: 'initials', maxLength: 3, initial: 'K' }, result);
    try {
      const key = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
      const shift = key('Shift');
      const e = [...host.querySelectorAll('button')].find((button) => button.textContent === 'E')!;

      key('Space').click();
      shift.click();
      expect(shift.getAttribute('aria-pressed')).toBe('true');
      expect(e.textContent).toBe('e');
      e.click();
      shift.click();
      expect(shift.getAttribute('aria-pressed')).toBe('false');
      expect(e.textContent).toBe('E');
      key('Done').click();
      expect(result).toHaveBeenCalledExactlyOnceWith('K e');
    } finally {
      view?.dispose();
      host.remove();
    }
  });

  it('assigns the pad to one dialog per document and waits for a new Start press after transfer', () => {
    const host = document.createElement('div');
    const otherHost = document.createElement('div');
    document.body.append(host, otherHost);
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
    const pad = { index: 0, connected: true, buttons, axes: [] } as unknown as Gamepad;
    const gamepads = new GamepadPoller({ getGamepads: () => [pad] });
    const otherGamepads = new GamepadPoller({ getGamepads: () => [pad] });
    const poll = () => {
      gamepads.poll();
      otherGamepads.poll();
    };
    const press = (index: number, down: boolean) => {
      buttons[index] = { pressed: down, value: Number(down), touched: down };
      poll();
    };
    const firstResult = vi.fn();
    const otherResult = vi.fn();
    const first = mountTextEntry(host, { kind: 'initials', maxLength: 2 }, firstResult, { gamepads });
    const refused = mountTextEntry(otherHost, { kind: 'initials', maxLength: 2 }, otherResult, {
      gamepads: otherGamepads,
    });
    try {
      expect(first).toBeTruthy();
      expect(refused).toBeNull();
      expect(otherHost.children).toHaveLength(0);
      press(13, true); // Down from Q to A.
      press(13, false);
      press(0, true);
      press(0, false);
      press(9, true);
      expect(firstResult).toHaveBeenCalledExactlyOnceWith('A');
      expect(otherResult).not.toHaveBeenCalled();

      const second = mountTextEntry(otherHost, { kind: 'initials', maxLength: 2, initial: 'A' }, otherResult, {
        gamepads: otherGamepads,
      });
      try {
        expect(second).toBeTruthy();
        poll();
        expect(otherResult).not.toHaveBeenCalled();
        press(9, false);
        press(9, true);
        expect(otherResult).toHaveBeenCalledExactlyOnceWith('A');
      } finally {
        second?.dispose();
      }
    } finally {
      refused?.dispose();
      first?.dispose();
      host.remove();
      otherHost.remove();
    }
  });
});
