import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/input';

import type { GamepadPoller } from './gamepad.js';
import type { TextEntryButton } from './text-entry.js';

/** Presses of every connected controller. */
export function capturePad(
  gamepads: GamepadPoller,
  confirm: 'east' | 'south',
  onButton: (button: TextEntryButton) => void,
) {
  const actions: readonly (readonly [TextEntryButton, HostButton])[] = [
    ['start', 'start'],
    ['confirm', confirm],
    ['back', confirm === 'east' ? 'south' : 'east'],
    ['up', 'up'],
    ['down', 'down'],
    ['left', 'left'],
    ['right', 'right'],
  ];
  const indexes = actions.map(([action, position]) => [action, HOST_BUTTONS.indexOf(position)] as const);
  const previous = new Map<number, number[]>();
  return gamepads.captureSnapshots(({ deviceIndex, buttons }, armed) => {
    const before = previous.get(deviceIndex);
    previous.set(deviceIndex, buttons);
    if (!armed) return;
    const edge = indexes.find(([, index]) => (buttons[index] ?? 0) > 0.5 && (before?.[index] ?? 0) <= 0.5);
    if (edge) onButton(edge[0]);
  });
}

/** Keys while the entry is open. None of them reaches the game or the app behind it. */
export function captureKeys(root: HTMLElement, onKey: (event: KeyboardEvent) => void): () => void {
  const document = root.ownerDocument;
  const window = document.defaultView;
  const down = new Set<string>();
  const press = (event: KeyboardEvent) => {
    const focused = document.activeElement;
    if (focused !== document.body && !root.contains(focused)) return;
    event.stopImmediatePropagation();
    const key = event.code || event.key;
    // A key held in the game can start repeating in the dialog after focus moves.
    if (event.repeat && !down.has(key)) return event.preventDefault();
    down.add(key);
    onKey(event);
  };
  const release = (event: KeyboardEvent) => down.delete(event.code || event.key);
  const forget = () => down.clear();
  window?.addEventListener('keydown', press, true);
  window?.addEventListener('keyup', release, true);
  window?.addEventListener('blur', forget);
  return () => {
    window?.removeEventListener('keydown', press, true);
    window?.removeEventListener('keyup', release, true);
    window?.removeEventListener('blur', forget);
  };
}

/** Taps and clicks anywhere in the entry, after the pressed button has done its own work. */
export function capturePointer(
  root: HTMLElement,
  onTap: (input: 'touch' | 'keyboard', target: Element) => void,
): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  let input: 'touch' | 'keyboard' = 'keyboard';
  root.addEventListener(
    'pointerdown',
    (event) => {
      input = event.pointerType === 'mouse' ? 'keyboard' : 'touch';
    },
    { signal },
  );
  // The field keeps the focus, and with it a phone's keyboard, while somebody presses beside it or on a button.
  root.addEventListener(
    'mousedown',
    (event) => {
      if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
    },
    { signal },
  );
  root.addEventListener(
    'click',
    (event) => {
      // A click that a key or a script made has no count.
      if (event.detail > 0) onTap(input, event.target as Element);
    },
    { signal },
  );
  return () => listening.abort();
}

/** Keeps the entry in the part of the page that a phone's keyboard leaves free, and says when that comes and goes. */
export function followScreen(root: HTMLElement, onKeyboard: (open: boolean) => void): () => void {
  const page = root.ownerDocument.documentElement;
  const screen = root.ownerDocument.defaultView?.visualViewport;
  if (!screen) return () => undefined;
  let keyboard = false;
  const fit = () => {
    // Somebody who zooms in looks at a part of the entry, which keeps its size.
    const zoomed = Math.abs(screen.scale - 1) > 0.01;
    const hidden = page.clientHeight - screen.height;
    root.style.setProperty('--te-screen-top', zoomed ? null : `${screen.offsetTop}px`);
    root.style.setProperty('--te-screen-height', zoomed || Math.abs(hidden) < 1 ? null : `${screen.height}px`);
    const covered = hidden > 100;
    if (zoomed || covered === keyboard) return;
    keyboard = covered;
    onKeyboard(covered);
  };
  fit();
  screen.addEventListener('resize', fit);
  screen.addEventListener('scroll', fit);
  return () => {
    screen.removeEventListener('resize', fit);
    screen.removeEventListener('scroll', fit);
  };
}
