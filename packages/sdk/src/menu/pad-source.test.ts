import type { ActionFrame } from '@ogm/contracts/input';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deliverMenuFrame, setMenuActionKinds } from './host-frames.js';
import { createMenu, type Menu } from './index.js';

const hostFrame = (actions: ActionFrame['actions']) =>
  deliverMenuFrame({ source: 'gamepad', playerIndex: 0, tick: 0, actions });

describe('host pad presses in a focused frame', () => {
  let menu: Menu | undefined;
  let nextIndex = 0;
  let buttons: { pressed: boolean }[];
  let pad: Gamepad;

  const open = (pads: () => (Gamepad | null)[]) => {
    document.body.innerHTML = '<div id="menu"><button id="play">Play</button><button id="quit">Quit</button></div>';
    const clicks: string[] = [];
    for (const button of document.querySelectorAll('button'))
      button.addEventListener('click', () => clicks.push(button.id));
    menu = createMenu({ root: document.querySelector<HTMLElement>('#menu')!, getGamepads: pads });
    return clicks;
  };

  beforeEach(() => {
    setMenuActionKinds({ move: 'stick', attack: 'button' });
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
    // Held state outlives a menu, so each test gets its own pad and starts with the host's released.
    pad = { index: nextIndex++, connected: true, buttons, axes: [0, 0, 0, 0] } as unknown as Gamepad;
    hostFrame({});
  });

  afterEach(() => {
    menu?.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("acts on the host's pad press when it has never seen a connected pad", () => {
    const clicks = open(() => [null]);
    vi.advanceTimersByTime(20);
    hostFrame({ attack: true });
    vi.advanceTimersByTime(20);
    hostFrame({ attack: true });
    expect(clicks).toEqual(['play']);
    hostFrame({ move: { x: 0, y: 1 } });
    expect(menu?.focused?.id).toBe('quit');
  });

  it.each(['host copy', 'direct read'])('acts once for a press it reads itself, %s first', (first) => {
    const clicks = open(() => [pad]);
    vi.advanceTimersByTime(20);
    buttons[0]!.pressed = true;
    if (first === 'direct read') vi.advanceTimersByTime(20);
    hostFrame({ attack: true });
    vi.advanceTimersByTime(40);
    hostFrame({ attack: true });
    expect(clicks).toEqual(['play']);
  });

  it.each(['host copy', 'direct read'])('acts once for the press that reveals the pad, %s first', (first) => {
    let pads: Gamepad[] = [];
    const clicks = open(() => pads);
    vi.advanceTimersByTime(20);
    buttons[0]!.pressed = true;
    pads = [pad];
    if (first === 'direct read') vi.advanceTimersByTime(20);
    hostFrame({ attack: true });
    vi.advanceTimersByTime(40);
    expect(clicks).toEqual(['play']);

    buttons[0]!.pressed = false;
    hostFrame({ attack: false });
    vi.advanceTimersByTime(20);
    buttons[0]!.pressed = true;
    hostFrame({ attack: true });
    vi.advanceTimersByTime(40);
    expect(clicks).toEqual(['play', 'play']);
  });
});
