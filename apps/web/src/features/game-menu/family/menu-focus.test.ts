// @vitest-environment jsdom
import { fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { keepTabInside, moveMenuFocus } from './menu-focus';

it('moves vertically past the paired Resume and Leave actions', () => {
  const panel = document.createElement('div');
  panel.innerHTML =
    '<div><button data-part="resume">Resume</button><button data-part="leave">Leave</button></div><button data-part="restart">Restart</button><button>Sound</button>';
  document.body.append(panel);
  panel.addEventListener('keydown', moveMenuFocus);
  const [resume, leave, restart] = panel.querySelectorAll('button');
  resume!.focus();
  fireEvent.keyDown(resume!, { key: 'ArrowDown' });
  expect(restart).toHaveFocus();
  fireEvent.keyDown(restart!, { key: 'ArrowUp' });
  expect(resume).toHaveFocus();
  fireEvent.keyDown(resume!, { key: 'ArrowRight' });
  expect(leave).toHaveFocus();
  fireEvent.keyDown(leave!, { key: 'ArrowDown' });
  expect(restart).toHaveFocus();
  panel.remove();
});

it('moves up and down from row to row, and sideways to the control beside one', () => {
  const panel = document.createElement('div');
  // Play is a link in the app. jsdom lists every button before every link, so the browser spec walks the real rows.
  panel.innerHTML = ['v3', 'v2', 'v1']
    .map((name) => `<button>${name}</button><button data-beside>Play</button>`)
    .join('');
  document.body.append(panel);
  panel.addEventListener('keydown', moveMenuFocus);
  const [first, playFirst, second, , last] = panel.querySelectorAll('button');
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
  first!.focus();
  press('ArrowDown');
  expect(second).toHaveFocus();
  press('ArrowUp');
  expect(first).toHaveFocus();
  press('ArrowRight');
  expect(playFirst).toHaveFocus();
  press('ArrowDown');
  expect(second).toHaveFocus();
  press('ArrowRight');
  press('ArrowUp');
  expect(first).toHaveFocus();
  press('ArrowUp');
  expect(last).toHaveFocus();
  panel.remove();
});

it('keeps Tab inside an open menu, also when no control has the keyboard', () => {
  const menu = document.createElement('div');
  menu.innerHTML = '<button>Back</button><select></select><input type="range">';
  const game = document.createElement('button');
  document.body.append(menu, game);
  // jsdom has no layout, so every control says that it is on the screen.
  for (const control of menu.children) control.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
  const release = keepTabInside(menu, true);
  const [back, , last] = menu.children as unknown as HTMLElement[];
  const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });
  last!.focus();
  tab();
  expect(back).toHaveFocus();
  tab(true);
  expect(last).toHaveFocus();
  last!.blur();
  tab();
  expect(back).toHaveFocus();
  // Another window over the menu keeps the keyboard.
  game.focus();
  tab();
  expect(game).toHaveFocus();
  release();
  last!.focus();
  tab();
  expect(last).toHaveFocus();
  menu.remove();
  game.remove();
});

it('stops on a slider going up and down, and leaves its left and right to the slider', () => {
  const panel = document.createElement('div');
  // One button only: jsdom lists every button before every input, whatever the document order.
  panel.innerHTML = '<button>Sound</button><input type="range" aria-label="Music" value="50">';
  document.body.append(panel);
  panel.addEventListener('keydown', moveMenuFocus);
  const sound = panel.querySelector('button');
  const music = panel.querySelector('input')!;
  sound!.focus();
  fireEvent.keyDown(sound!, { key: 'ArrowDown' });
  expect(music).toHaveFocus();
  const outside: string[] = [];
  const hear = (event: KeyboardEvent) => outside.push(event.key);
  document.addEventListener('keydown', hear);
  fireEvent.keyDown(music, { key: 'ArrowLeft' });
  expect(music).toHaveFocus();
  expect(outside).toEqual(['ArrowLeft']);
  document.removeEventListener('keydown', hear);
  fireEvent.keyDown(music, { key: 'ArrowDown' });
  expect(sound).toHaveFocus();
  panel.remove();
});

it('lets Tab go on from a picker instead of jumping back to the first control', () => {
  const panel = document.createElement('div');
  // jsdom lists every button, then inputs, selects and textareas, so the picker sits before a textarea here.
  panel.innerHTML =
    '<button>Back</button><select aria-label="Edit"><option>One</option></select><textarea aria-label="Note"></textarea>';
  document.body.append(panel);
  panel.addEventListener('keydown', (event) => moveMenuFocus(event, true));
  const picker = panel.querySelector('select')!;
  picker.focus();
  // Inside the list Tab is left to the browser, so the handler must not take it.
  expect(fireEvent.keyDown(picker, { key: 'Tab' })).toBe(true);
  expect(picker).toHaveFocus();
  panel.remove();
});

it('stops a controller on a picker going up and down, and leaves its left and right to the picker', () => {
  const panel = document.createElement('div');
  panel.innerHTML = '<button>Back</button><select aria-label="Edit"><option>One</option><option>Two</option></select>';
  document.body.append(panel);
  panel.addEventListener('keydown', (event) => moveMenuFocus(event, true));
  const back = panel.querySelector('button')!;
  const picker = panel.querySelector('select')!;
  back.focus();
  fireEvent.keyDown(back, { key: 'ArrowDown' });
  expect(picker).toHaveFocus();
  const outside: string[] = [];
  const hear = (event: KeyboardEvent) => outside.push(event.key);
  document.addEventListener('keydown', hear);
  fireEvent.keyDown(picker, { key: 'ArrowRight' });
  document.removeEventListener('keydown', hear);
  expect(picker).toHaveFocus();
  expect(outside).toEqual(['ArrowRight']);
  fireEvent.keyDown(picker, { key: 'ArrowDown' });
  expect(back).toHaveFocus();
  // A real keyboard's arrows choose in the picker.
  picker.focus();
  const preventDefault = vi.fn();
  const real = { key: 'ArrowDown', isTrusted: true, currentTarget: panel, preventDefault, stopPropagation: vi.fn() };
  moveMenuFocus(real as unknown as KeyboardEvent, true);
  expect(preventDefault).not.toHaveBeenCalled();
  expect(picker).toHaveFocus();
  panel.remove();
});
