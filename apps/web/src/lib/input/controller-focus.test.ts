import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installControllerFocus } from './controller-focus';

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  /* jsdom has none; a test that needs one sets it. */
  Reflect.deleteProperty(document, 'elementFromPoint');
});

function place(element: HTMLElement, x: number, y: number) {
  const rect = { x, y, left: x, top: y, right: x + 80, bottom: y + 40, width: 80, height: 40, toJSON() {} };
  element.getBoundingClientRect = () => rect;
  element.getClientRects = () => [rect] as unknown as DOMRectList;
}

describe('controller focus', () => {
  it('moves in the pressed direction, skipping disabled controls', () => {
    document.body.innerHTML = '<button>First</button><button disabled>Disabled</button><button>Next</button>';
    const [first, disabled, next] = document.querySelectorAll('button');
    place(first!, 0, 0);
    place(disabled!, 0, 50);
    place(next!, 0, 100);
    dispose = installControllerFocus();
    first!.focus();

    fireEvent.keyDown(first!, { key: 'ArrowDown' });

    expect(next).toHaveFocus();
  });

  it('steps onto a control that waits for its answer, but not onto one that is off', () => {
    document.body.innerHTML =
      '<button>First</button><button aria-disabled="true">Off</button><button aria-disabled="true" aria-busy="true">Waiting</button>';
    const [first, off, waiting] = document.querySelectorAll('button');
    place(first!, 0, 0);
    place(off!, 0, 50);
    place(waiting!, 0, 100);
    dispose = installControllerFocus();
    first!.focus();

    fireEvent.keyDown(first!, { key: 'ArrowDown' });

    expect(waiting).toHaveFocus();
  });

  it('keeps focus inside the active dialog', () => {
    document.body.innerHTML =
      '<button>Outside</button><section role="dialog" aria-modal="true"><button>First</button><button>Last</button></section>';
    const [outside, first, last] = document.querySelectorAll('button');
    place(first!, 0, 0);
    place(outside!, 0, 45);
    place(last!, 0, 100);
    dispose = installControllerFocus();
    first!.focus();

    fireEvent.keyDown(first!, { key: 'ArrowDown' });

    expect(last).toHaveFocus();
  });

  it('leaves arrow keys to text editing and respects controls that already handled a key', () => {
    document.body.innerHTML = '<input value="hello"><button>Next</button>';
    const input = document.querySelector('input')!;
    const next = document.querySelector('button')!;
    place(input, 0, 0);
    place(next, 0, 100);
    dispose = installControllerFocus();
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(next).toHaveFocus();
    input.focus();
    input.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveFocus();
  });
});

it('prefers controls inside an opened game over nearby background tiles', () => {
  document.body.innerHTML =
    '<button>Background</button><section data-controller-focus-scope><button>Close</button><button>Play</button></section>';
  const [background, close, play] = document.querySelectorAll('button');
  place(close!, 0, 0);
  place(background!, 0, 45);
  place(play!, 0, 100);
  dispose = installControllerFocus();
  close!.focus();
  fireEvent.keyDown(close!, { key: 'ArrowDown' });
  expect(play).toHaveFocus();
});

it('adjusts a native select and slider with controller left and right', () => {
  document.body.innerHTML =
    '<select aria-label="Mode"><option value="a">A</option><option value="b">B</option></select><input type="range" min="0" max="10" step="2" value="4">';
  const select = document.querySelector('select')!;
  const slider = document.querySelector('input')!;
  dispose = installControllerFocus();
  select.focus();
  fireEvent.keyDown(select, { key: 'ArrowRight' });
  expect(select).toHaveValue('b');
  slider.focus();
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  expect(slider).toHaveValue('6');
});

it('keeps a keyboard arrow for the text or slider it is pressed in, away from spatial navigation', () => {
  document.body.innerHTML = '<input type="range"><button>Next</button>';
  const listen = vi.spyOn(document, 'addEventListener');
  dispose = installControllerFocus();
  const onKeyDown = listen.mock.lastCall![1] as (event: unknown) => void;
  listen.mockRestore();
  /* A script can't make a trusted event, so this stands in for one. */
  const press = (target: Element) => {
    const event = { key: 'ArrowLeft', isTrusted: true, composedPath: () => [target] };
    const handled = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    onKeyDown({ ...event, ...handled });
    return handled;
  };

  const slider = press(document.querySelector('input')!);
  expect(slider.stopPropagation).toHaveBeenCalledOnce();
  expect(slider.preventDefault).not.toHaveBeenCalled();
  expect(press(document.querySelector('button')!).stopPropagation).not.toHaveBeenCalled();
});

it('enters the topmost modal instead of a background control when focus is lost', () => {
  document.body.innerHTML =
    '<button>Background</button><section role="dialog" aria-modal="true"><button>Dialog action</button></section>';
  const [background, action] = document.querySelectorAll('button');
  const modal = document.querySelector('section')!;
  place(background!, 0, 0);
  place(modal, 0, 0);
  place(action!, 0, 100);
  dispose = installControllerFocus();
  document.body.focus();
  fireEvent.keyDown(document.body, { key: 'ArrowDown' });
  expect(action).toHaveFocus();
});

it('leaves directional input with a focused running game frame', () => {
  document.body.innerHTML = '<iframe title="Game"></iframe><button>Outside game</button>';
  const frame = document.querySelector('iframe')!;
  const button = document.querySelector('button')!;
  place(frame, 0, 0);
  place(button, 0, 100);
  dispose = installControllerFocus();
  frame.focus();
  fireEvent.keyDown(frame, { key: 'ArrowDown' });
  expect(frame).toHaveFocus();
});

it('lets a controller move horizontally out of a text field and through listbox buttons', () => {
  document.body.innerHTML =
    '<input value="Name"><button>Save</button><div role="listbox"><button>One</button><button>Two</button></div>';
  const input = document.querySelector('input')!;
  const [save, one, two] = document.querySelectorAll('button');
  place(input, 0, 0);
  place(save!, 100, 0);
  place(one!, 0, 100);
  place(two!, 100, 100);
  dispose = installControllerFocus();
  input.focus();
  fireEvent.keyDown(input, { key: 'ArrowRight' });
  expect(save).toHaveFocus();
  one!.focus();
  fireEvent.keyDown(one!, { key: 'ArrowRight' });
  expect(two).toHaveFocus();
});

it('moves between ordinary controls and controls in an open shadow root', () => {
  const before = document.createElement('button');
  before.textContent = 'Before';
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<textarea></textarea><button>Send</button>';
  document.body.append(before, host);
  const input = shadow.querySelector('textarea')!;
  const send = shadow.querySelector('button')!;
  place(before, 0, 0);
  place(input, 100, 0);
  place(send, 200, 0);
  dispose = installControllerFocus();
  before.focus();
  fireEvent.keyDown(before, { key: 'ArrowRight', composed: true });
  expect(shadow.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'ArrowRight', composed: true });
  expect(shadow.activeElement).toBe(send);
});

it('skips a shadow control under a hidden or disabled host', () => {
  const start = document.createElement('button');
  const host = document.createElement('div');
  host.setAttribute('aria-disabled', 'true');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<button>Unavailable</button>';
  const end = document.createElement('button');
  document.body.append(start, host, end);
  place(start, 0, 0);
  place(shadow.querySelector('button')!, 0, 50);
  place(end, 0, 100);
  dispose = installControllerFocus();
  start.focus();
  fireEvent.keyDown(start, { key: 'ArrowDown', composed: true });
  expect(end).toHaveFocus();
});

it('lets controller focus leave a horizontal slider vertically', () => {
  document.body.innerHTML = '<div tabindex="0" role="slider"></div><button>Next</button>';
  const slider = document.querySelector<HTMLElement>('[role=slider]')!;
  const next = document.querySelector('button')!;
  place(slider, 0, 0);
  place(next, 0, 100);
  dispose = installControllerFocus();
  slider.focus();
  fireEvent.keyDown(slider, { key: 'ArrowDown' });
  expect(next).toHaveFocus();
});

it('does not hand a dialog edge to the page-level spatial navigator', () => {
  document.body.innerHTML = '<section role="dialog" aria-modal="true"><button>Only action</button></section>';
  const button = document.querySelector('button')!;
  place(button, 0, 0);
  dispose = installControllerFocus();
  button.focus();
  const pageHandler = vi.fn();
  window.addEventListener('keydown', pageHandler);
  try {
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(button).toHaveFocus();
    expect(pageHandler).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('keydown', pageHandler);
  }
});

function box(element: HTMLElement, left: number, top: number, width: number, height: number) {
  const rect = { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON() {} };
  element.getBoundingClientRect = () => rect;
  element.getClientRects = () => [rect] as unknown as DOMRectList;
}

describe('controller focus direction', () => {
  it('goes to the control straight across, not to a nearer one mostly below', () => {
    document.body.innerHTML = '<button>Reply</button><textarea></textarea><button>Copy link</button>';
    const [reply, link] = document.querySelectorAll('button');
    const message = document.querySelector('textarea')!;
    box(reply!, 1000, 450, 24, 24);
    box(message, 528, 782, 776, 52); // the wide message box under the conversation
    box(link!, 395, 290, 36, 36); // the side column, far to the left
    dispose = installControllerFocus();
    reply!.focus();

    fireEvent.keyDown(reply!, { key: 'ArrowLeft' });

    expect(link).toHaveFocus();
  });

  it('counts a wide control overlapping the row as straight ahead, measured from the edges', () => {
    document.body.innerHTML = '<button>Here</button><button>Wide row</button><button>Small, nearer centre</button>';
    const [here, wide, small] = document.querySelectorAll('button');
    box(here!, 0, 0, 40, 40);
    box(wide!, 0, 60, 1000, 40); // its centre is far right, its edge right below
    box(small!, 200, 50, 40, 40);
    dispose = installControllerFocus();
    here!.focus();

    fireEvent.keyDown(here!, { key: 'ArrowDown' });

    expect(wide).toHaveFocus();
  });

  it('still reaches a control off the 45° cone when nothing lies inside it', () => {
    document.body.innerHTML = '<button>Here</button><button>Low left</button>';
    const [here, low] = document.querySelectorAll('button');
    box(here!, 500, 0, 40, 40);
    box(low!, 440, 400, 40, 40);
    dispose = installControllerFocus();
    here!.focus();

    fireEvent.keyDown(here!, { key: 'ArrowLeft' });

    expect(low).toHaveFocus();
  });
});

describe('controller focus on long pages and lists', () => {
  it('walks on down the scrolling page before a pinned bar, and reaches the bar after the last row', () => {
    document.body.innerHTML =
      '<button>Row</button><button>Tab below the fold</button><div style="position: fixed"><button>Chat bar</button></div>';
    const [row, tab, bar] = document.querySelectorAll('button');
    box(row!, 0, 600, 200, 40);
    box(bar!, 0, 790, 390, 50); // pinned to the bottom of the screen
    box(tab!, 0, 1100, 200, 40); // further down the page, off screen
    dispose = installControllerFocus();
    row!.focus();

    fireEvent.keyDown(row!, { key: 'ArrowDown' });
    expect(tab).toHaveFocus();

    fireEvent.keyDown(tab!, { key: 'ArrowDown' });
    expect(tab).toHaveFocus(); // nothing of the page below, and the bar lies above now
    row!.focus();
    tab!.remove();
    fireEvent.keyDown(row!, { key: 'ArrowDown' });
    expect(bar).toHaveFocus();
  });

  it('does not jump from the end of a row to a pinned bar far off to the side', () => {
    document.body.innerHTML = '<button>Save</button><div style="position: sticky"><button>Far tab</button></div>';
    const [save, tab] = document.querySelectorAll('button');
    box(save!, 300, 600, 60, 40);
    box(tab!, 700, 85, 100, 44); // pinned at the top, well to the right
    dispose = installControllerFocus();
    save!.focus();

    fireEvent.keyDown(save!, { key: 'ArrowRight' });

    expect(save).toHaveFocus();
  });

  it('goes up and down between list rows, and reaches a row side control only sideways', () => {
    document.body.innerHTML =
      '<ul><li><button>Row 1</button><button>Remove 1</button></li><li><button>Row 2</button><button>Remove 2</button></li></ul>';
    const [row1, remove1, row2, remove2] = document.querySelectorAll('button');
    box(row1!, 0, 0, 300, 60);
    box(remove1!, 250, 40, 40, 30);
    box(row2!, 0, 100, 300, 60);
    box(remove2!, 250, 140, 40, 30);
    dispose = installControllerFocus();
    row1!.focus();

    fireEvent.keyDown(row1!, { key: 'ArrowDown' });
    expect(row2).toHaveFocus();
    fireEvent.keyDown(row2!, { key: 'ArrowRight' });
    expect(remove2).toHaveFocus();
    fireEvent.keyDown(remove2!, { key: 'ArrowLeft' });
    expect(row2).toHaveFocus();
    fireEvent.keyDown(row2!, { key: 'ArrowUp' });
    expect(row1).toHaveFocus();
  });

  it('goes down a column of controls inside one list item', () => {
    document.body.innerHTML = '<ul><li><button>Select</button><button>Hand</button><button>Draw</button></li></ul>';
    const [select, hand, draw] = document.querySelectorAll('button');
    box(select!, 0, 0, 48, 48);
    box(hand!, 0, 56, 48, 48);
    box(draw!, 0, 112, 48, 48);
    dispose = installControllerFocus();
    select!.focus();

    fireEvent.keyDown(select!, { key: 'ArrowDown' });
    expect(hand).toHaveFocus();
    fireEvent.keyDown(hand!, { key: 'ArrowDown' });
    expect(draw).toHaveFocus();
  });
});

describe('controller focus beside what has scrolled away', () => {
  it('goes along a pinned bar, not to a page row that lies under it', () => {
    document.body.innerHTML =
      '<button>Row under the bar</button><div style="position: fixed"><button>Chat</button><button>Message</button><button>Point</button></div>';
    const [row, chat, message, point] = document.querySelectorAll('button');
    box(document.querySelector('div')!, 12, 776, 366, 56);
    box(row!, 15, 757, 360, 68);
    box(chat!, 17, 782, 44, 44);
    box(message!, 69, 782, 252, 44);
    box(point!, 329, 782, 44, 44);
    dispose = installControllerFocus();
    chat!.focus();

    fireEvent.keyDown(chat!, { key: 'ArrowRight' });
    expect(message).toHaveFocus();
    fireEvent.keyDown(message!, { key: 'ArrowRight' });
    expect(point).toHaveFocus();
    fireEvent.keyDown(point!, { key: 'ArrowUp' });
    expect(row).toHaveFocus();
  });

  it('goes from the top of a pinned sheet to its list before the button below the list', () => {
    document.body.innerHTML =
      '<div style="position: fixed"><button>Close</button><ul style="overflow-y: auto"><li><button>Row</button></li></ul><button>Save</button></div>';
    const [close, row, save] = document.querySelectorAll('button');
    const list = document.querySelector('ul')!;
    Object.defineProperties(list, { scrollHeight: { value: 900 }, clientHeight: { value: 400 } });
    box(document.querySelector('div')!, 0, 0, 390, 600);
    box(list, 0, 60, 390, 400);
    box(close!, 0, 0, 390, 40);
    box(row!, 0, 80, 390, 40);
    box(save!, 0, 500, 390, 40);
    dispose = installControllerFocus();
    close!.focus();

    fireEvent.keyDown(close!, { key: 'ArrowDown' });
    expect(row).toHaveFocus();
  });

  it('leaves a list row that is scrolled out of sight for last, except from inside the list', () => {
    document.body.innerHTML =
      '<button>Search</button><button>Collapse</button><div style="overflow-y: auto"><input type="range"><button>Row</button><button>Below</button></div>';
    const [search, collapse, row, below] = document.querySelectorAll('button');
    const hidden = document.querySelector('input')!;
    const list = document.querySelector('div')!;
    Object.defineProperties(list, { scrollHeight: { value: 900 }, clientHeight: { value: 140 } });
    box(list, 496, 166, 340, 140);
    box(search!, 732, 71, 44, 38);
    box(collapse!, 782, 71, 44, 38);
    box(hidden, 623, 78, 154, 26); // behind the panel's head, and its end is nearer than Search's
    box(row!, 623, 180, 154, 26);
    box(below!, 623, 400, 154, 26);
    dispose = installControllerFocus();
    collapse!.focus();

    fireEvent.keyDown(collapse!, { key: 'ArrowLeft' });
    expect(search).toHaveFocus();
    fireEvent.keyDown(search!, { key: 'ArrowDown' });
    expect(row).toHaveFocus();
    fireEvent.keyDown(row!, { key: 'ArrowDown' });
    expect(below).toHaveFocus();
  });
});

describe('controller focus over controls that overlap', () => {
  it('goes down a tool column, not to a canvas the tools sit on', () => {
    document.body.innerHTML =
      '<div tabindex="0" aria-label="Canvas"></div><button>Select</button><button>Hand</button>';
    const canvas = document.querySelector<HTMLElement>('[aria-label="Canvas"]')!;
    const [select, hand] = document.querySelectorAll('button');
    box(canvas, 0, 0, 1280, 720);
    box(select!, 21, 101, 44, 44);
    box(hand!, 21, 149, 44, 44);
    dispose = installControllerFocus();
    select!.focus();

    fireEvent.keyDown(select!, { key: 'ArrowDown' });

    expect(hand).toHaveFocus();
  });

  it('goes on inside a panel over the canvas, while the canvas in sight beside a panel is still a step', () => {
    document.body.innerHTML =
      '<main><div tabindex="0" aria-label="Canvas"></div><section><button>Chip</button><button>Add</button></section></main>';
    const canvas = document.querySelector<HTMLElement>('[aria-label="Canvas"]')!;
    const panel = document.querySelector('section')!;
    const [chip, add] = document.querySelectorAll('button');
    box(canvas, 0, 0, 390, 844);
    box(chip!, 24, 274, 61, 36);
    box(add!, 312, 365, 44, 44); // ahead, but far to the side
    const atMiddle = vi.fn<() => Element>(() => panel);
    document.elementFromPoint = atMiddle;
    dispose = installControllerFocus();

    chip!.focus();
    fireEvent.keyDown(chip!, { key: 'ArrowDown' });
    expect(add).toHaveFocus();
    expect(atMiddle).toHaveBeenCalledWith(195, 422);

    atMiddle.mockReturnValue(canvas);
    chip!.focus();
    fireEvent.keyDown(chip!, { key: 'ArrowDown' });
    expect(canvas).toHaveFocus();
  });

  it('goes up from a card to the button inside its corner before a control above the card', () => {
    document.body.innerHTML = '<button>Collapse</button><button>Open B</button><button>B, thumbs up</button>';
    const [collapse, card, thumb] = document.querySelectorAll('button');
    box(collapse!, 1031, 202, 40, 40);
    box(card!, 725, 254, 346, 150);
    box(thumb!, 733, 262, 36, 36);
    dispose = installControllerFocus();
    card!.focus();

    fireEvent.keyDown(card!, { key: 'ArrowUp' });

    expect(thumb).toHaveFocus();
  });
});
