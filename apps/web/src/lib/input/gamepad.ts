import { padReader, profileFor, resolveConfirm, TEXT_ENTRY_CLOSED_EVENT, type Pads } from '@gm/host';
import { activeControl, openModals } from './focus-dom';

// The app's use of the host's one pad reader. Each reading goes as a snapshot of each pad to onFrame subscribers (OGM-075
// forwards them into a game) and, while no game is in play mode, turns presses into the key presses the menus already
// understand: d-pad or left stick to arrows, A to Enter, B or Start to Escape, LB/RB to the previous/next focus zone.
export type GamepadSnapshot = {
  index: number;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
  t: number;
  /** The text-entry dialog owns the snapshot. Disarm any held shortcuts. */
  captured: boolean;
};

type Dir = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
type PadState = {
  buttons: boolean[];
  held: Partial<Record<Dir, { since: number; last: number; blocked?: true }>>;
  menuHandledStart?: boolean;
  keyTargets: Map<number, { key: string; target: Element }>;
};

const DEAD_ZONE = 0.5;
const REPEAT_AFTER = 400;
const REPEAT_EVERY = 120;
const START_BUTTON = 9;
const SELECT_BUTTON = 8;
const ZONE_BUTTONS: Record<number, 'prev' | 'next'> = { 4: 'prev', 5: 'next' };
export const ZONE_EVENT = 'ogm:zone';

const subscribers = new Set<(f: GamepadSnapshot) => void>();
const pads = new Map<number, PadState>();
const startOwners = new Set<() => boolean>();
let playMode = false;
const freezes = new Set<symbol>();

export function onFrame(cb: (f: GamepadSnapshot) => void): () => void {
  subscribers.add(cb);
  return () => subscribers.delete(cb);
}

export function setPlayMode(on: boolean): void {
  playMode = on;
}

/** The game hears no controller while it stands still, so until the answer is called the controller is the app's. */
export function freezePlayMode(): () => void {
  const freeze = Symbol('freeze');
  freezes.add(freeze);
  return () => void freezes.delete(freeze);
}

export function menuHandledStart(deviceIndex: number): boolean {
  return pads.get(deviceIndex)?.menuHandledStart === true;
}

/** A playing frame handles Start itself, including dismissal of its host menus. */
export function registerGamepadStartOwner(isPlaying: () => boolean): () => void {
  startOwners.add(isPlaying);
  return () => startOwners.delete(isPlaying);
}

export function gamepadHudDialog(): Element | null {
  return document.querySelector('[data-gamepad-escape-target] [role="dialog"]:not([inert], [inert] *)');
}

/** Whether a menu or window lies over this game. One that holds the game, such as a review of it, does not. */
export function windowOver(game: Element): boolean {
  const top = openModals().at(-1);
  return gamepadHudDialog() !== null || (top !== undefined && !top.contains(game));
}

export function dispatchGamepadEscape(): boolean {
  const active = document.activeElement;
  const focused = active?.closest('[inert]') ? null : active;
  return press(
    'Escape',
    focused?.closest('[role="dialog"], dialog') ? focused : (gamepadHudDialog() ?? focused ?? document.body),
  );
}

export function startGamepadPoller(): () => void {
  // The host can dismiss a dialog using a press this poller has not sampled yet.
  const reseedAfterTextEntry = () => poll(performance.now(), true, navigator.getGamepads?.() ?? []);
  document.addEventListener(TEXT_ENTRY_CLOSED_EVENT, reseedAfterTextEntry);
  const stopReading = padReader(window).subscribe((read, at) => poll(at, false, read));
  return () => {
    stopReading();
    document.removeEventListener(TEXT_ENTRY_CLOSED_EVENT, reseedAfterTextEntry);
    for (const state of pads.values()) releaseKeys(state);
    pads.clear();
  };
}

function poll(t: number, seedHeld: boolean, gamepads: Pads): void {
  const connected = new Set<number>();
  if (!gamepads.some(Boolean)) {
    for (const state of pads.values()) releaseKeys(state);
    pads.clear();
    return;
  }
  let textEntryOwnsPad = seedHeld;
  const keyboardOpen = document.querySelector('[data-controller-keyboard]') !== null;
  // A menu event can open or close a text entry synchronously, midway through this poll.
  const padCaptured = () =>
    (textEntryOwnsPad ||=
      document.querySelector('dialog[data-gm-text-entry][open]') !== null ||
      (document.querySelector('[data-controller-keyboard]') !== null) !== keyboardOpen);
  let keyboardAction = false;
  for (const pad of gamepads) {
    if (!pad) continue;
    connected.add(pad.index);
    const snapshot: GamepadSnapshot = {
      index: pad.index,
      axes: [...pad.axes],
      buttons: pad.buttons.map((b) => ({ pressed: b.pressed, value: b.value })),
      t,
      captured: padCaptured() || keyboardOpen,
    };
    subscribers.forEach((cb) => cb(snapshot));

    const state: PadState = pads.get(pad.index) ?? { buttons: [], held: {}, keyTargets: new Map() };
    pads.set(pad.index, state);
    const pressed = snapshot.buttons.map((b) => b.pressed);
    for (const [index, held] of state.keyTargets) {
      if (pressed[index]) continue;
      releaseKey(held);
      state.keyTargets.delete(index);
    }
    if (snapshot.captured || !pressed[START_BUTTON]) state.menuHandledStart = false;
    const gameHears = playMode && freezes.size === 0;
    if (!gameHears) {
      const confirm = resolveConfirm(profileFor(pad.id ?? ''));
      for (const [i, down] of pressed.entries()) {
        const buttonKey =
          i === (confirm === 'east' ? 1 : 0)
            ? 'Enter'
            : i === (confirm === 'east' ? 0 : 1) || i === START_BUTTON || i === SELECT_BUTTON
              ? 'Escape'
              : undefined;
        if (!down || state.buttons[i] || (!buttonKey && !ZONE_BUTTONS[i])) continue;
        if (padCaptured() || keyboardAction) break;
        if (i === START_BUTTON && !keyboardOpen && [...startOwners].some((isPlaying) => isPlaying())) continue;
        if (
          i === SELECT_BUTTON &&
          !keyboardOpen &&
          [...startOwners].some((isPlaying) => isPlaying()) &&
          !gamepadHudDialog()
        )
          continue;
        if (buttonKey) {
          const key =
            i === START_BUTTON && document.querySelector('[data-controller-keyboard]') ? 'GamepadStart' : buttonKey;
          const target = activeControl(document) ?? document.body;
          const handled = press(key, target);
          state.keyTargets.set(i, { key, target });
          if (i === START_BUTTON) state.menuHandledStart = handled;
          if (keyboardOpen) keyboardAction = true;
        } else if (ZONE_BUTTONS[i]) window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: ZONE_BUTTONS[i] }));
      }
    }
    if (gameHears) state.held = {};
    else directions(snapshot, pressed, state, t, () => keyboardAction || padCaptured());
    state.buttons = pressed;
  }
  for (const [index, state] of pads) {
    if (connected.has(index)) continue;
    releaseKeys(state);
    pads.delete(index);
  }
}

function directions(
  snapshot: GamepadSnapshot,
  pressed: boolean[],
  state: PadState,
  t: number,
  padCaptured: () => boolean,
): void {
  const [x = 0, y = 0] = snapshot.axes;
  const active: Record<Dir, boolean> = {
    ArrowUp: !!pressed[12] || y < -DEAD_ZONE,
    ArrowDown: !!pressed[13] || y > DEAD_ZONE,
    ArrowLeft: !!pressed[14] || x < -DEAD_ZONE,
    ArrowRight: !!pressed[15] || x > DEAD_ZONE,
  };
  for (const dir of Object.keys(active) as Dir[]) {
    const held = state.held[dir];
    if (!active[dir]) {
      delete state.held[dir];
    } else if (padCaptured()) {
      state.held[dir] = { since: t, last: t, blocked: true };
    } else if (!held) {
      state.held[dir] = { since: t, last: t };
      press(dir);
    } else if (
      !held.blocked &&
      t - held.since >= REPEAT_AFTER &&
      t - held.last >= (held.last === held.since ? REPEAT_AFTER : REPEAT_EVERY)
    ) {
      held.last = t;
      press(dir);
    }
  }
}

function keyEvent(type: 'keydown' | 'keyup', key: string): KeyboardEvent {
  const event = new KeyboardEvent(type, {
    key,
    code: key === 'Escape' ? key : '',
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  Object.defineProperty(event, 'ogmGamepad', { value: true });
  return event;
}

function releaseKey({ key, target }: { key: string; target: Element }): void {
  if (target.isConnected) target.dispatchEvent(keyEvent('keyup', key));
}

function releaseKeys(state: PadState): void {
  for (const held of state.keyTargets.values()) releaseKey(held);
  state.keyTargets.clear();
}

function press(key: string, target = activeControl(document) ?? document.body): boolean {
  const event = keyEvent('keydown', key);
  target.dispatchEvent(event);
  // a synthetic Enter has no default action: activate the focused control the way a real one would
  if (
    key === 'Enter' &&
    !event.defaultPrevented &&
    target instanceof HTMLElement &&
    target.matches('button, a[href], [role="button"], input[type="checkbox"], input[type="radio"]')
  ) {
    target.click();
  } else if (key === 'Enter' && !event.defaultPrevented && target instanceof HTMLVideoElement) {
    // A video plays and stops on a real key press; a synthetic one is ignored, so A does it here.
    if (target.paused) void target.play().catch(() => {});
    else target.pause();
  }
  return event.defaultPrevented;
}
