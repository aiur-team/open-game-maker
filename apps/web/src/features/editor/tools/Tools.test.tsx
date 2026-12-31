import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as gamepad from '../../../lib/input/gamepad';
import { initFocus } from '../../../lib/input';
import type { PlaceCard } from '../place/cards';
import { usePlacing } from '../place/placing';
import { categories, cleanUp, openTools, pointer, settle } from './tools.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

const NAMES = ['Select', 'Hand', 'Trash', 'Edit'];
const tools = () => [...document.querySelectorAll<HTMLButtonElement>('[data-editor-tool]')];
const pressed = () => tools().find((tool) => tool.getAttribute('aria-pressed') === 'true')?.ariaLabel;

afterEach(cleanUp);

describe.each(['portrait', 'landscape', 'desktop'] as const)('the tool nav (%s)', (size) => {
  it('has the same four tools in this order, as icons', async () => {
    const editor = await openTools({ size });
    expect(tools().map((tool) => tool.getAttribute('aria-label'))).toEqual(NAMES);
    expect(tools().map((tool) => tool.textContent)).toEqual(['', '', '', '']);
    expect(pressed()).toBe('Select');
    for (const name of ['Hand', 'Trash', 'Edit', 'Select'] as const) {
      editor.choose(name);
      expect(pressed()).toBe(name);
    }
  });
});

it('is not there in a game with nothing to place, whose canvas stays as it was', async () => {
  const editor = await openTools({ categories: [categories[2]!], canvas: <p>the game’s own canvas</p> });
  expect(tools()).toEqual([]);
  expect(screen.queryByRole('navigation', { name: 'Tools' })).toBeNull();
  expect(screen.getByText('the game’s own canvas')).toBeInTheDocument();
  editor.unmount();
});

it('keeps only Hand where a category has nothing to place', async () => {
  const editor = await openTools({ at: 'sound', size: 'desktop' });
  expect(tools().map((tool) => tool.disabled)).toEqual([true, false, true, true]);
  const finger = pointer(editor.surface());
  finger.down(100, 100);
  finger.move(200, 200);
  expect(document.querySelector('.boxed')).toBeNull();
  finger.up(200, 200);
  await editor.press('Stage');
  expect(tools().map((tool) => tool.disabled)).toEqual([false, false, false, false]);
});

it.each(['arena', 'stage'])('puts a picked card down when a tool is chosen in the %s, and stays there', async (at) => {
  const inArena = at === 'arena';
  const editor = await openTools({ at, placed: inArena ? { one: [0.5, 0.5] } : {} });
  const item = { id: 'brute', label: 'Brute' };
  act(() => {
    usePlacing.setState({ card: { ...item, item } as PlaceCard });
    if (inArena) editor.arena().select(item);
  });
  expect(editor.surface()).toHaveAttribute('tabindex', '-1');
  editor.choose('Trash');
  expect(usePlacing.getState().card).toBeUndefined();
  expect(editor.arena()).toMatchObject({ selected: undefined, active: inArena });
  expect(editor.surface()).toHaveAttribute('tabindex', '0');
});

describe('without a pointer', () => {
  it('reaches all four with Tab, and Enter chooses', async () => {
    await openTools();
    for (const tool of tools()) {
      expect(tool.tabIndex).toBe(0);
      tool.focus();
      expect(tool).toHaveFocus();
      fireEvent.click(tool, { detail: 0 });
      expect(pressed()).toBe(tool.ariaLabel);
    }
  });

  it('reaches all four with a controller, and its A works them on the canvas', async () => {
    let nextFrame: FrameRequestCallback = () => {};
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => ((nextFrame = callback), 1));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const pad = {
      index: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    };
    const before = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    initFocus();
    const stop = gamepad.startGamepadPoller();
    let time = 0;
    const press = (button: number) => {
      for (const down of [true, false]) {
        pad.buttons[button] = { pressed: down, value: Number(down) };
        act(() => nextFrame((time += 16)));
      }
    };
    const [A, RB, UP, DOWN] = [0, 5, 12, 13] as const;
    try {
      /* An upright phone folds the tools for the list of what is placed. */
      const editor = await openTools({ size: 'landscape', placed: { one: [0.5, 0.5] } });
      tools().forEach((tool, index) => {
        const box = new DOMRect(8, 200 + index * 50, 44, 44);
        tool.getBoundingClientRect = () => box;
        tool.getClientRects = () => [box] as unknown as DOMRectList;
        Object.defineProperties(tool, {
          offsetLeft: { value: box.left },
          offsetTop: { value: box.top },
          offsetWidth: { value: box.width },
          offsetHeight: { value: box.height },
        });
      });
      /* The shoulder button goes from the top bar to the tools. */
      screen.getByRole('button', { name: 'Collapse the categories' }).focus();
      press(RB);
      expect(tools()[0]).toHaveFocus();
      for (const tool of tools().slice(1)) {
        press(DOWN);
        expect(tool).toHaveFocus();
        press(A);
        expect(pressed()).toBe(tool.ariaLabel);
      }
      press(UP);
      press(A);
      expect(pressed()).toBe('Trash');
      act(() => editor.surface().focus());
      press(A);
      await settle();
      expect(editor.arena().layout).toEqual([]);
    } finally {
      stop();
      if (before) Object.defineProperty(navigator, 'getGamepads', before);
      else Reflect.deleteProperty(navigator, 'getGamepads');
    }
  });
});
