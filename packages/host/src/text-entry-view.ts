import type { TextEntryOptions } from '@ogm/contracts/game';
import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/input';

import { createGlassTextEntry } from './components/glass/text-entry.js';
import { GamepadPoller } from './gamepad.js';
import { createTextEntry, type TextEntryButton, type TextEntryEffect } from './text-entry.js';

export const TEXT_ENTRY_CLOSED_EVENT = 'ogm:text-entry-closed';

const TITLES = { initials: 'Your initials', name: 'Your name', code: 'Enter code' };
const KEY_BUTTONS = new Map<string, TextEntryButton>([
  ['ArrowUp', 'up'],
  ['ArrowDown', 'down'],
  ['ArrowLeft', 'left'],
  ['ArrowRight', 'right'],
  [' ', 'confirm'],
  ['Backspace', 'back'],
  ['Escape', 'back'],
  ['Enter', 'confirm'],
]);

export interface TextEntryViewOptions {
  /** Standard web pads confirm south. The Mini confirms east. */
  confirm?: 'east' | 'south';
  /** Capture inputs from an existing host poller, or operate a poller for the lifetime of the dialog. */
  gamepads?: GamepadPoller;
}

function capturePad(gamepads: GamepadPoller, confirm: 'east' | 'south', onButton: (button: TextEntryButton) => void) {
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

/** Mount the browser overlay, or return null when its document already has an active text-entry request. */
export function mountTextEntry(
  container: HTMLElement,
  request: TextEntryOptions,
  onResult: (value: string | null) => void,
  options: TextEntryViewOptions = {},
) {
  const document = container.ownerDocument;
  if (document.querySelector('dialog[data-gm-text-entry][open]')) return null;
  const hostWindow = document.defaultView;
  const previousFocus = document.activeElement;
  const confirm = options.confirm ?? 'south';
  const gamepads = options.gamepads ?? new GamepadPoller({ document });
  const model = createTextEntry(request);
  const acceptsSpace = model.cells.some((cell) => cell.action === 'type' && cell.character === ' ');
  const view = createGlassTextEntry(document, {
    title: request.title ?? TITLES[request.kind],
    cells: model.cells,
    maxLength: request.maxLength,
    confirm,
    onSelect: (index) => handle(model.select(index)),
  });
  let disposed = false;
  let settled = false;
  const keysDown = new Set<string>();

  function dispose() {
    if (disposed) return;
    disposed = true;
    hostWindow?.removeEventListener('keydown', onKey, true);
    hostWindow?.removeEventListener('keyup', onKeyUp, true);
    hostWindow?.removeEventListener('blur', clearKeys);
    releasePad();
    if (!options.gamepads) gamepads.stop();
    view.root.remove();
    document.dispatchEvent(new Event(TEXT_ENTRY_CLOSED_EVENT));
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
  }

  function handle(effect: TextEntryEffect | undefined) {
    if (disposed || settled) return;
    if (effect === 'accept' || effect === 'cancel') {
      settled = true;
      try {
        onResult(effect === 'accept' ? model.value : null);
      } finally {
        dispose();
      }
      return;
    }
    if (effect === 'type' || effect === 'delete') view.showValue(model.value, model.full);
    view.showCase(model.lowercase);
    view.focus(model.selected);
  }

  function onButton(button: TextEntryButton): void {
    if (!disposed) handle(model.onButton(button));
  }

  function onKey(event: KeyboardEvent) {
    if (!view.root.contains(document.activeElement)) return;
    event.stopImmediatePropagation();
    if (event.isComposing || event.altKey || event.metaKey) return;
    const submit = event.ctrlKey && event.key === 'Enter';
    if (event.ctrlKey && !submit) return;
    const button = submit ? 'start' : event.key === ' ' && acceptsSpace ? undefined : KEY_BUTTONS.get(event.key);
    if (!button && event.key !== 'Tab' && [...event.key].length !== 1) return;
    event.preventDefault();
    if (event.key === 'Tab') return;

    const key = event.code || event.key;
    // A key held in the game can start repeating in the dialog after focus moves.
    if (event.repeat && !keysDown.has(key)) return;
    keysDown.add(key);
    if (!button) return handle(model.type(event.key));
    // Repeating Backspace can erase the value, but cancellation takes a new press.
    const cancels = button === 'back' && (event.key === 'Escape' || model.value.length === 0);
    if (!event.repeat || (!cancels && button !== 'confirm' && button !== 'start')) onButton(button);
  }

  function onKeyUp(event: KeyboardEvent) {
    keysDown.delete(event.code || event.key);
  }

  function clearKeys() {
    keysDown.clear();
  }

  container.append(view.root);
  view.root.addEventListener('cancel', (event) => {
    event.preventDefault();
    onButton('back');
  });
  if (typeof view.root.showModal === 'function') view.root.showModal();
  else view.root.setAttribute('open', '');
  const releasePad = capturePad(gamepads, confirm, onButton);
  if (!options.gamepads) gamepads.start();
  hostWindow?.addEventListener('keydown', onKey, true);
  hostWindow?.addEventListener('keyup', onKeyUp, true);
  hostWindow?.addEventListener('blur', clearKeys);
  view.showValue(model.value, model.full);
  view.focus(model.selected);
  return { dispose };
}
