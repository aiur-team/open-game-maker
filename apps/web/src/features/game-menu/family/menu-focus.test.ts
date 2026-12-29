// @vitest-environment jsdom
import { fireEvent } from '@testing-library/react';
import { expect, it } from 'vitest';

import { moveMenuFocus } from './menu-focus';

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
