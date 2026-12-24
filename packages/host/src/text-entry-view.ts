import type { TextEntryOptions } from '@ogm/contracts/game';

import { createGlassTextEntry } from './components/glass/text-entry.js';
import { GamepadPoller } from './gamepad.js';
import type { ControlInputModality } from './overlay-modality.js';
import { createTextEntryHands } from './text-entry-hands.js';
import { captureKeys, capturePad, capturePointer, followScreen } from './text-entry-input.js';
import { createTextEntry, type TextEntryEffect } from './text-entry.js';

export const TEXT_ENTRY_CLOSED_EVENT = 'ogm:text-entry-closed';

const TITLES = { initials: 'Your initials', name: 'Your name', code: 'Enter code' };

export interface TextEntryViewOptions {
  /** Standard web pads confirm south. The Mini confirms east. */
  confirm?: 'east' | 'south';
  /** Capture inputs from an existing host poller, or operate a poller for the lifetime of the dialog. */
  gamepads?: GamepadPoller;
  /** What the player used last. A controller gets the letters, fingers and keys get the field (#3833). */
  input?: ControlInputModality;
  /** The player turned from the letters to the keyboard. The page's other listeners don't see that key. */
  onKeyboard?: () => void;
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
  const previousFocus = document.activeElement;
  const confirm = options.confirm ?? 'south';
  const gamepads = options.gamepads ?? new GamepadPoller({ document });
  const model = createTextEntry(request);
  const view = createGlassTextEntry(document, {
    title: request.title ?? TITLES[request.kind],
    cells: model.cells,
    maxLength: request.maxLength,
    capitals: request.charset !== undefined ? 'none' : request.kind === 'name' ? 'words' : 'characters',
    confirm,
    onEdit: (text, caret) => {
      const kept = model.edit(text, caret);
      view.showValue(model.value, model.full, kept, model.surplus.text);
    },
    onSelect: (index) => handle(model.select(index)),
    onCancel: () => finish(null),
  });
  const hands = createTextEntryHands({
    view,
    model,
    press: (button) => handle(model.onButton(button)),
    finish,
    onKeyboard: options.onKeyboard,
  });
  let settled = false;
  let disposed = false;

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const release of releases) release();
    if (!options.gamepads) gamepads.stop();
    view.root.remove();
    document.dispatchEvent(new Event(TEXT_ENTRY_CLOSED_EVENT));
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
  }

  function finish(value: string | null): void {
    if (disposed || settled) return;
    settled = true;
    try {
      onResult(value?.trim() ?? null);
    } finally {
      dispose();
    }
  }

  function handle(effect: TextEntryEffect | undefined): void {
    if (effect === 'accept' || effect === 'cancel') return finish(effect === 'accept' ? model.value : null);
    view.showValue(model.value, model.full);
    view.showCase(model.lowercase);
    view.showPage(model.page);
    view.focusKey(model.selected);
  }

  const coarse = document.defaultView?.matchMedia?.('(pointer: coarse)').matches;
  const input = options.input ?? (coarse ? 'touch' : 'keyboard');
  view.showInput(input);
  container.append(view.root);
  view.root.addEventListener('cancel', (event) => {
    event.preventDefault();
    hands.onBack();
  });
  // A phone's Back closes the dialog the second time, whatever the page says.
  view.root.addEventListener('close', () => finish(null));
  if (typeof view.root.showModal === 'function') view.root.showModal();
  else view.root.setAttribute('open', '');
  const releases = [
    capturePad(gamepads, confirm, hands.onButton),
    captureKeys(view.root, hands.onKey),
    capturePointer(view.root, hands.onTap),
    followScreen(view.root, hands.onScreenKeyboard),
  ];
  if (!options.gamepads) gamepads.start();
  hands.open(input);
  return { dispose };
}
