import { MAX_PLAYERS, type ActionFrame } from '@ogm/contracts/input';
import { POINTER_CONTROLS_CAPABILITY, TOUCH_CONTROLS_CAPABILITY } from '@ogm/contracts/input';
import { createExternalInput } from './input.js';
import { connectExternalPointer } from './pointer.js';
import type { ExternalSession } from './boot-session.js';
import { installKeyboardGuard } from './boot-keyboard-guard.js';
import { wholeFramePresses } from '../input/whole-frame.js';

type Input = ReturnType<typeof createExternalInput>;
type Canvas = { current?: HTMLCanvasElement };
type PointerRetirement = NonNullable<ReturnType<Input['setPointerLayout']>>;

export function prepareExternalClose<D>(session: ExternalSession<D>): void {
  if (session.closing || session.disposed || !session.runtime) return;
  session.closing = true;
  session.paused = true;
  session.runtime.clock.pause();
  session.release();
  if (session.started) session.adapter.pause();
  session.adapter.prepareDispose?.();
}

export function finishExternalSession<D>(session: ExternalSession<D>): void {
  if (session.finishing || session.disposed) return;
  session.finishing = true;
  if (!session.save || !session.initialized || !session.flushSave) {
    session.disposeNow();
    return;
  }
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    session.disposeNow();
  };
  const timeout = setTimeout(finish, 1000);
  try {
    prepareExternalClose(session);
    session.flushSave(finish);
  } catch (error) {
    finish();
    throw error;
  }
}

function retireBatch(frames: ActionFrame[], retired: PointerRetirement[], input: Input): void {
  const prior = [...retired];
  for (const frame of frames) {
    if (frame.source === 'network') continue;
    for (const item of prior) {
      if (item.playerIndex !== frame.playerIndex) continue;
      const names = item.names.filter(
        (name) =>
          Object.hasOwn(frame.actions, name) && (frame.source !== 'keyboard' || !input.isPointerKeyActive(name)),
      );
      if (names.length) retired.push({ playerIndex: frame.playerIndex, source: frame.source, names });
    }
  }
}

type Presses = ReturnType<typeof wholeFramePresses>;

function canvasControl<D>(session: ExternalSession<D>, input: Input, canPause: boolean, presses: Presses) {
  const { runtime, manifest } = session;
  const canvas: Canvas = {};
  let merger: ReturnType<typeof runtime.attachInput> | undefined;
  const focus = () => canvas.current?.focus({ preventScroll: true });
  const attach = (next?: HTMLCanvasElement) => {
    if (session.disposed) return;
    const gameHasFocus =
      document.hasFocus() && (document.activeElement === document.body || document.activeElement === canvas.current);
    input.clearPointerKeys();
    canvas.current?.removeEventListener('pointerdown', focus);
    canvas.current = next;
    merger = runtime.attachInput({
      canvas: next,
      capturePointer: false,
      captureTouch: false,
      escapeAsAction: !canPause,
      keyboardAlias: session.adapter.input.keyboardAlias,
      maxLocalPlayers: MAX_PLAYERS,
      mapFrame: presses.mapFrame,
      mapping: { keyboard: manifest.controlBindings ?? {}, touch: 'tap', gamepad: {}, pointerLock: false },
    });
    canvas.current?.addEventListener('pointerdown', focus);
    if (gameHasFocus) focus();
  };
  return {
    canvas,
    attach,
    retire: ({ playerIndex, source, names }: PointerRetirement) => merger?.clearHostActions(playerIndex, source, names),
    cleanup: () => canvas.current?.removeEventListener('pointerdown', focus),
  };
}

function trackPointerLayout<D>(
  session: ExternalSession<D>,
  input: Input,
  retire: (retired: PointerRetirement) => void,
): () => void {
  const controls = session.runtime.host.controls;
  if (!controls || !Object.values(session.manifest.inputs.controls ?? {}).some((set) => set.pointer)) return () => {};
  const original = controls.set;
  const set: typeof original = (options) => {
    original(options);
    const retired = input.setPointerLayout(options.layout);
    if (retired) retire(retired);
  };
  controls.set = set;
  return () => {
    if (controls.set === set) controls.set = original;
  };
}

function listenControls<D>(session: ExternalSession<D>, input: Input, canvas: Canvas, canPause: boolean): () => void {
  const { runtime, adapter, manifest } = session;
  const keyboardGuard = installKeyboardGuard(session, input, canvas);
  let escapeHeld = false;
  const heldPauseKeys = new Set<string>();
  const onKey = (event: KeyboardEvent) => {
    const bindings = session.lastSettings?.keyboardBindings ?? manifest.controlBindings ?? {};
    const code = Object.hasOwn(bindings, event.code)
      ? event.code
      : (adapter.input.keyboardAlias?.(event.code) ?? event.code);
    const action = bindings[code];
    if (!keyboardGuard.accept(event, action)) return;
    if (event.type === 'keyup') {
      input.observePointerKey(event.code, undefined, false);
      if (heldPauseKeys.delete(event.code)) input.observeKeyboard(heldPauseKeys.size > 0, false);
    } else {
      if (event.target === canvas.current && !event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey)
        input.observePointerKey(event.code, bindings[code], true);
    }
    if (
      event.type === 'keydown' &&
      event.code !== 'Escape' &&
      adapter.input.pauseAction &&
      bindings[code] === adapter.input.pauseAction &&
      event.target === canvas.current &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      heldPauseKeys.add(event.code);
      input.observeKeyboard(true, event.repeat);
    }
    if (!canPause || event.code !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'keydown') {
      if (!escapeHeld && !event.repeat) runtime.host.requestPause?.();
      escapeHeld = true;
    } else escapeHeld = false;
  };
  const onBlur = () => {
    keyboardGuard.blur();
    if (adapter.input.retainReleasedUntilNeutral) canvas.current?.dispatchEvent(new Event('blur'));
    escapeHeld = false;
    heldPauseKeys.clear();
    input.observeKeyboard(false, false);
    input.clearPointerKeys();
  };
  const onCanvasBlur = (event: FocusEvent) => {
    if (event.target === canvas.current) {
      keyboardGuard.blur();
      input.clearPointerKeys();
    }
  };
  let keyboardMapping = JSON.stringify(session.lastSettings?.keyboardBindings ?? manifest.controlBindings ?? {});
  const stopSettings = runtime.host.settings.onChange((settings) => {
    const next = JSON.stringify(settings.keyboardBindings ?? manifest.controlBindings ?? {});
    if (keyboardMapping !== next) {
      keyboardGuard.blur();
      input.clearPointerKeys();
    }
    keyboardMapping = next;
  });
  let menuResumePending = false;
  session.flushMenuResume = () => {
    if (!menuResumePending || !session.initialized || session.paused || session.restoring) return;
    menuResumePending = false;
    try {
      input.menuResume();
    } catch (error) {
      session.reportFailure(error);
    }
  };
  const onMenuResume = () => {
    menuResumePending = true;
    session.flushMenuResume();
  };
  let hiding = false;
  const onPageHide = (event: PageTransitionEvent) => {
    if (!event.persisted && !hiding) {
      hiding = true;
      finishExternalSession(session);
    }
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('blur', onCanvasBlur, true);
  window.addEventListener('gm-menu-resume', onMenuResume);
  window.addEventListener('pagehide', onPageHide);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('blur', onCanvasBlur, true);
    stopSettings();
    window.removeEventListener('gm-menu-resume', onMenuResume);
    window.removeEventListener('pagehide', onPageHide);
  };
}

function startClock<D>(session: ExternalSession<D>, presses: Presses): () => void {
  let frame = 0;
  const tick = (now: number) => {
    if (session.disposed) return;
    try {
      if (session.restoring) session.runtime.clock.pause();
      presses.drawFrame(now, (ms) => session.runtime.clock.advance(ms));
      frame = requestAnimationFrame(tick);
    } catch (error) {
      session.reportFailure(error);
    }
  };
  if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(tick);
  return () => {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
  };
}

/** Give the adapter each finger on the game, once the engine runs and if the host sends them. */
export function connectTouches<D>(session: ExternalSession<D>): void {
  const { runtime, adapter } = session;
  const { receiveTouch } = adapter.input;
  const has = (name: string) => runtime.host.capabilities.has(name);
  if (!receiveTouch || !has(POINTER_CONTROLS_CAPABILITY) || !has(TOUCH_CONTROLS_CAPABILITY)) return;
  const disconnect = connectExternalPointer(runtime, {
    controls: () => undefined,
    disableNativeReaders: () => undefined,
    receive: () => undefined,
    receiveTouch: (contact) => receiveTouch.call(adapter.input, contact),
  });
  const previousCleanup = session.cleanup;
  session.cleanup = () => {
    try {
      disconnect();
    } finally {
      previousCleanup();
    }
  };
}

export function installExternalControls<D>(session: ExternalSession<D>): (canvas?: HTMLCanvasElement) => void {
  const { runtime, manifest, adapter } = session;
  const canPause = runtime.host.capabilities.has('host.pause');
  const canResumeMenu = runtime.host.capabilities.has('host.menuResume');
  const input = createExternalInput(
    manifest,
    adapter.input,
    canPause && canResumeMenu ? () => runtime.host.requestPause?.() : undefined,
    () => runtime.localPlayerIndex,
    () => runtime.clock.paused || session.restoring,
    () => session.initialized && !session.closing && !session.disposed && !session.restoring && !runtime.clock.paused,
  );
  session.release = input.release;
  session.flushInputResume = input.resumeNeutral;
  const presses = wholeFramePresses();
  const control = canvasControl(session, input, canPause, presses);
  try {
    control.attach(session.options.canvas);
  } catch (error) {
    try {
      runtime.dispose();
    } catch {
      // Preserve the original setup failure.
    }
    throw error;
  }
  let dispatching = false;
  const deferredRetirements: PointerRetirement[] = [];
  const restoreLayout = trackPointerLayout(session, input, (retired) => {
    control.retire(retired);
    if (dispatching) deferredRetirements.push(retired);
  });
  runtime.onRawHostInput((frame) => {
    if (session.restoring) runtime.clock.pause();
    input.observeHost(frame);
  });
  const orderedPointer = new Set<number>();
  runtime.onHostInputConsumed(
    (frames, _tick, applied) => {
      if (!session.initialized || session.restoring) return;
      if (!applied) {
        input.cancelPointer();
        return;
      }
      if (deferredRetirements.length) {
        retireBatch(frames, deferredRetirements, input);
        return;
      }
      dispatching = true;
      try {
        for (const [index, frame] of frames.entries()) {
          if (session.disposed || session.restoring || runtime.clock.paused) break;
          const count = deferredRetirements.length;
          if (input.acceptPointer(frame)) orderedPointer.add(frame.playerIndex);
          if (deferredRetirements.length !== count) {
            retireBatch(frames.slice(index + 1), deferredRetirements, input);
            break;
          }
        }
      } finally {
        dispatching = false;
      }
    },
    { includeInjected: true },
  );
  runtime.onStep((_dt, frames) => {
    if (session.initialized && !session.restoring) {
      input.step();
      dispatching = true;
      try {
        for (const frame of frames) {
          const retired = new Set(
            deferredRetirements
              .filter(({ playerIndex }) => playerIndex === frame.playerIndex)
              .flatMap(({ names }) => names),
          );
          input.accept(frame, orderedPointer.has(frame.playerIndex), retired);
        }
      } finally {
        dispatching = false;
      }
    }
    for (const retired of deferredRetirements) control.retire(retired);
    deferredRetirements.length = 0;
    orderedPointer.clear();
    input.finishPointerStep();
  });
  const removeListeners = listenControls(session, input, control.canvas, canPause);
  const stopClock = startClock(session, presses);
  const previousCleanup = session.cleanup;
  session.cleanup = () => {
    stopClock();
    removeListeners();
    control.cleanup();
    restoreLayout();
    previousCleanup();
  };
  return control.attach;
}
