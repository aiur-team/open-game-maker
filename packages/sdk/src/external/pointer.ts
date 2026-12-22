import {
  POINTER_CONTROLS_CAPABILITY,
  TOUCH_CONTROLS_CAPABILITY,
  type ActionFrame,
  type PointerControls,
  type TouchContact,
} from '@ogm/contracts/input';

import type { Runtime } from '../core/runtime.js';
import { forwardTouch, type Area } from './touch.js';

type Position = Readonly<{ x: number; y: number }>;
type PointerRuntime = Pick<Runtime<unknown, unknown>, 'localPlayerIndex' | 'onHostInputConsumed'> & {
  host: { capabilities: ReadonlySet<string> };
};

export type ExternalPointerEvent = { position: Position; buttons: number } & (
  | { kind: 'move'; button: -1 }
  | { kind: 'down' | 'up'; button: 0 | 2 }
  | { kind: 'cancel'; button: -1; releasedButtons: number }
  | { kind: 'zoom'; button: -1; delta: number }
);

export type ExternalPointerOptions = {
  controls: PointerControls | (() => PointerControls | undefined);
  /** Staged games supply the source-pinned hook that turns off their native mouse and pad readers. */
  disableNativeReaders(): void | (() => void);
  /** Send a sample to one DOM or engine input path. */
  receive(event: ExternalPointerEvent): void;
  /** Deliver individual touch contacts when the game opts into multi-touch. */
  receiveTouch?(contact: TouchContact): void;
};

const inside = (value: number) => Math.min(1, Math.max(0, value));
const buttonBits = [
  [0, 1],
  [2, 2],
] as const;

/** Subscribe once to ordered host frames, before gameplay action merging can collapse a quick press and release. */
export function connectExternalPointer(runtime: PointerRuntime, options: ExternalPointerOptions): () => void {
  if (!runtime.host.capabilities.has(POINTER_CONTROLS_CAPABILITY)) {
    throw new Error('This game requires an Open Game Maker host with pointer controls.');
  }
  if (options.receiveTouch && !runtime.host.capabilities.has(TOUCH_CONTROLS_CAPABILITY)) {
    throw new Error('This game requires an Open Game Maker host with touch contacts.');
  }

  const restoreNativeReaders = options.disableNativeReaders();
  let position: Position = { x: 0.5, y: 0.5 };
  let buttons = 0;
  let source: ActionFrame['source'] | undefined;
  let disposed = false;
  let selected: PointerControls | undefined;
  const contacts = new Map<number, Position>();

  const cancelTouches = () => {
    const pending = [...contacts];
    contacts.clear();
    for (const [id, point] of pending) options.receiveTouch?.({ kind: 'cancel', id, position: point });
  };

  const cancel = () => {
    cancelTouches();
    const releasedButtons = buttons;
    buttons = 0;
    source = undefined;
    if (releasedButtons) options.receive({ kind: 'cancel', button: -1, position, buttons: 0, releasedButtons });
  };

  const unsubscribe = runtime.onHostInputConsumed(
    (frames, _tick, applied) => {
      if (disposed) return;
      if (!applied) return cancel();
      for (const frame of frames) {
        if (disposed) return;
        if (frame.playerIndex !== runtime.localPlayerIndex || frame.source === 'network') continue;
        if (frame.cancelPending) {
          cancel();
          continue;
        }
        const controls = typeof options.controls === 'function' ? options.controls() : options.controls;
        if (controls !== selected) {
          cancel();
          selected = controls;
        }
        if (frame.touches && frame.source === 'touch' && options.receiveTouch) {
          if (source && source !== 'touch') cancel();
          if (disposed) return;
          source = 'touch';
          for (const contact of frame.touches) {
            if (disposed) return;
            forwardTouch(contact, contacts, options.receiveTouch);
          }
          continue;
        }
        if (!controls) continue;
        if (contacts.size && frame.source !== 'touch') cancelTouches();
        const actions = frame.actions;
        const point = actions[controls.position];
        if (typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        if (source !== frame.source) cancel();
        if (disposed) return;
        source = frame.source;
        const nextPosition = { x: inside(point.x), y: inside(point.y) };
        if (nextPosition.x !== position.x || nextPosition.y !== position.y) {
          position = nextPosition;
          options.receive({ kind: 'move', button: -1, position, buttons });
          if (disposed) return;
        }
        const primary = actions[controls.primary] === true || actions[controls.drag] === true;
        const nextButtons = Number(primary) | (actions[controls.secondary] === true ? 2 : 0);
        for (const [button, bit] of buttonBits) {
          if ((buttons & bit) === (nextButtons & bit)) continue;
          const down = (nextButtons & bit) !== 0;
          buttons = down ? buttons | bit : buttons & ~bit;
          options.receive({ kind: down ? 'down' : 'up', button, position, buttons });
          if (disposed) return;
        }
        const zoom = actions[controls.zoom];
        if (typeof zoom === 'number' && Number.isFinite(zoom) && zoom !== 0) {
          options.receive({ kind: 'zoom', button: -1, position, buttons, delta: Math.max(-1, Math.min(1, zoom)) });
        }
      }
    },
    { includeInjected: true },
  );

  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    try {
      cancel();
    } finally {
      restoreNativeReaders?.();
    }
  };
}

/**
 * Delivers move, down, up, cancel and wheel in the chosen DOM family. Engines using click or contextmenu need their own
 * sink. Pass the `area` the host's positions refer to when the target does not fill it.
 */
export function createDomPointerSink(
  target: HTMLElement,
  family: 'pointer' | 'mouse',
  area: () => Area = () => target.getBoundingClientRect(),
): ExternalPointerOptions['receive'] {
  return (event) => {
    const view = target.ownerDocument.defaultView;
    if (!view) return;
    const bounds = area();
    const init: MouseEventInit = {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left + event.position.x * bounds.width,
      clientY: bounds.top + event.position.y * bounds.height,
      button: event.button,
      buttons: event.buttons,
    };
    if (event.kind === 'zoom') {
      target.dispatchEvent(new view.WheelEvent('wheel', { ...init, deltaY: -event.delta * 100 }));
      return;
    }
    if (family === 'pointer') {
      target.dispatchEvent(
        new view.PointerEvent(`pointer${event.kind}`, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }),
      );
      return;
    }
    if (event.kind === 'cancel') {
      let remaining = event.releasedButtons;
      for (const [button, bit] of buttonBits) {
        if (!(remaining & bit)) continue;
        remaining &= ~bit;
        target.dispatchEvent(new view.MouseEvent('mouseup', { ...init, button, buttons: remaining }));
      }
      return;
    }
    target.dispatchEvent(new view.MouseEvent(`mouse${event.kind}`, init));
  };
}
