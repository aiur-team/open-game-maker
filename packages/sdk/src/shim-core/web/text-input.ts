import type { HostApi, TextEntryOptions } from '@ogm/contracts';
import type { ExternalTextInputRequest } from '@ogm/contracts/external-game';

type TextKey = 'Enter' | 'Backspace';
type TextSink = { text(value: string): void; tapKey(key: TextKey): void };

// A soft keyboard can delete this placeholder even when all actual text has
// already been delivered to the engine and the game is showing an empty field.
const placeholder = '\u200b';

function resetField(field: HTMLInputElement) {
  field.value = placeholder;
  field.setSelectionRange(placeholder.length, placeholder.length);
}

function editingKey(inputType: string): TextKey | undefined {
  if (inputType === 'deleteContentBackward') return 'Backspace';
  if (inputType === 'insertLineBreak' || inputType === 'insertParagraph') return 'Enter';
}

function listenToText(field: HTMLInputElement, sink: TextSink, page: Window, signal: AbortSignal) {
  let composing = false;
  let compositionCommit: string | undefined;
  let commitTimer: number | undefined;
  const clearCommit = () => {
    if (commitTimer !== undefined) page.clearTimeout(commitTimer);
    commitTimer = undefined;
    compositionCommit = undefined;
  };
  const tap = (key: TextKey) => {
    resetField(field);
    sink.tapKey(key);
  };
  field.addEventListener(
    'compositionstart',
    () => {
      clearCommit();
      composing = true;
    },
    { signal },
  );
  field.addEventListener(
    'compositionend',
    (event) => {
      composing = false;
      resetField(field);
      if (!event.data) return;
      // Some keyboards follow compositionend with a final input for the same
      // commit. Ignore that event during this turn, then accept new text.
      compositionCommit = event.data;
      commitTimer = page.setTimeout(clearCommit, 0);
      sink.text(event.data);
    },
    { signal },
  );
  field.addEventListener(
    'keydown',
    (event) => {
      event.stopPropagation();
      if (composing || event.isComposing || event.keyCode === 229) return;
      clearCommit();
      if (event.key !== 'Enter' && event.key !== 'Backspace') return;
      event.preventDefault();
      tap(event.key);
    },
    { signal },
  );
  for (const type of ['keypress', 'keyup']) {
    field.addEventListener(type, (event) => event.stopPropagation(), { signal });
  }
  field.addEventListener(
    'beforeinput',
    (event) => {
      event.stopPropagation();
      if (composing || event.isComposing || !event.cancelable) return;
      const key = editingKey(event.inputType);
      if (!key) return;
      event.preventDefault();
      tap(key);
    },
    { signal },
  );
  field.addEventListener(
    'input',
    (event) => {
      event.stopPropagation();
      const input = event as InputEvent;
      if (composing || input.isComposing) return;
      const key = editingKey(input.inputType);
      const value = field.value.startsWith(placeholder) ? field.value.slice(placeholder.length) : field.value;
      resetField(field);
      if (key) return sink.tapKey(key);
      if (compositionCommit !== undefined && (input.data === compositionCommit || value === compositionCommit)) {
        clearCommit();
        return;
      }
      clearCommit();
      if (value) sink.text(value);
    },
    { signal },
  );
  signal.addEventListener('abort', clearCommit, { once: true });
}

function mountTextField(page: Window, sink: TextSink) {
  const previousFocus = page.document.activeElement as HTMLElement | null;
  const field = page.document.createElement('input');
  const listeners = new AbortController();
  const { signal } = listeners;
  field.type = 'text';
  field.dataset.ogmTextInput = '';
  field.tabIndex = -1;
  field.setAttribute('aria-label', 'Game text input');
  field.autocomplete = 'off';
  field.autocapitalize = 'off';
  field.setAttribute('autocorrect', 'off');
  field.spellcheck = false;
  field.enterKeyHint = 'enter';
  Object.assign(field.style, {
    position: 'fixed',
    left: '0',
    bottom: '0',
    width: '1px',
    height: '1px',
    border: '0',
    padding: '0',
    fontSize: '16px',
    opacity: '0',
    pointerEvents: 'none',
  });
  const position = () => {
    const viewport = page.visualViewport;
    if (viewport) field.style.bottom = `${Math.max(0, page.innerHeight - viewport.offsetTop - viewport.height)}px`;
  };
  const focus = () => field.focus({ preventScroll: true });
  const touchFocus = (event: Event) => {
    if (!event.isTrusted) return;
    // A compatibility mouse click after touchend can shift focus back to the
    // canvas. Keep native touch delivery, but prevent that default action.
    if (event.cancelable) event.preventDefault();
    focus();
  };
  const dispose = (restoreFocus = false) => {
    const ownedFocus = page.document.activeElement === field;
    listeners.abort();
    try {
      field.blur();
    } finally {
      field.remove();
    }
    if (
      restoreFocus &&
      ownedFocus &&
      page.document.activeElement === page.document.body &&
      previousFocus?.isConnected &&
      typeof previousFocus.focus === 'function'
    ) {
      previousFocus.focus({ preventScroll: true });
    }
  };
  try {
    // The game can request text from a later frame, outside the original tap's
    // user activation. Retry focus in a trusted touch gesture for mobile browsers.
    page.addEventListener('touchend', touchFocus, { capture: true, passive: false, signal });
    page.visualViewport?.addEventListener('resize', position, { signal });
    page.visualViewport?.addEventListener('scroll', position, { signal });
    listenToText(field, sink, page, signal);
    resetField(field);
    position();
    page.document.body.append(field);
    return { focus, dispose };
  } catch (error) {
    try {
      dispose();
    } catch {
      // Preserve the mounting error.
    }
    throw error;
  }
}

/** What a physical key press types: a character, or an edit of the text before it. */
export function typedKey(event: KeyboardEvent): string | undefined {
  const { key } = event;
  if (event.isComposing) return undefined;
  if ((event.ctrlKey || event.altKey || event.metaKey) && !event.getModifierState('AltGraph')) return undefined;
  return key === 'Enter' || key === 'Backspace' || [...key].length === 1 ? key : undefined;
}

/** A physical keyboard types on the canvas. As on a desktop, the engine takes text until the game turns it off. */
function listenToKeyboard(page: Window, canvas: Element, sink: TextSink, typing: () => boolean | undefined) {
  const receive = (event: KeyboardEvent) => {
    const key = event.target === canvas ? typedKey(event) : undefined;
    const asked = typing();
    if (key === undefined || asked === undefined) return;
    const edits = key === 'Enter' || key === 'Backspace';
    if (edits && !asked) return;
    if (asked) {
      // While the game asks for text, a typed key must not also steer or confirm.
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (edits) sink.tapKey(key);
    else sink.text(key);
  };
  page.addEventListener('keydown', receive, true);
  return () => page.removeEventListener('keydown', receive, true);
}

/** The game draws its own field; on touch, this hidden input only activates the native keyboard. */
export function createTextInput(
  page: Window,
  sink: TextSink,
  onActiveChange?: (active: boolean) => void,
  canvas?: HTMLCanvasElement,
) {
  const touch = page.matchMedia?.('(pointer: coarse)');
  let requested: ExternalTextInputRequest['rect'] | undefined;
  let paused = false;
  let disposed = false;
  let mounted: ReturnType<typeof mountTextField> | undefined;
  let activeReported = false;
  const reportActive = (active: boolean) => {
    if (activeReported === active) return;
    activeReported = active;
    onActiveChange?.(active);
  };
  const deactivate = (restoreFocus = false) => {
    if (!mounted) return;
    const closing = mounted;
    mounted = undefined;
    try {
      closing.dispose(restoreFocus);
    } finally {
      // Restoring focus may have synchronously opened another request.
      reportActive(Boolean(mounted));
    }
  };
  const sync = () => {
    if (!disposed && requested && !paused && touch?.matches) {
      if (mounted) return;
      const field = mountTextField(page, sink);
      mounted = field;
      try {
        reportActive(true);
        if (mounted === field) field.focus();
      } catch (error) {
        try {
          if (mounted === field) deactivate();
        } catch {
          // Preserve the activation error.
        }
        throw error;
      }
    } else {
      deactivate();
    }
  };
  touch?.addEventListener?.('change', sync);
  const stopKeyboard = canvas && listenToKeyboard(page, canvas, sink, () => (paused ? undefined : !!requested));
  return {
    touchscreen: () => Boolean(touch?.matches),
    // Keep the input low in the viewport even when the requested game rect is high.
    request(rect: ExternalTextInputRequest['rect']) {
      requested = rect;
      sync();
    },
    release() {
      requested = undefined;
      deactivate(true);
    },
    setPaused(value: boolean) {
      paused = value;
      sync();
    },
    dispose() {
      disposed = true;
      stopKeyboard?.();
      touch?.removeEventListener?.('change', sync);
      sync();
    },
  };
}

/**
 * The host's own entry for a field the game declared: it types the name and ends it with Enter, as a keyboard would.
 * Cancelling leaves the game's field as it was. One entry is open at a time. Answers whether the host has an entry.
 */
export function askHostText(hostEntry: () => HostApi['textEntry'], sink: TextSink) {
  let asking = false;
  return (options: TextEntryOptions): boolean => {
    if (asking) return true;
    const entry = hostEntry();
    if (!entry) return false;
    asking = true;
    void entry
      .open(options)
      .then((value) => {
        if (value === null) return;
        // The game never said what its field holds, and the answer takes its place.
        for (let left = options.maxLength; left > 0; left--) sink.tapKey('Backspace');
        sink.text(value);
        sink.tapKey('Enter');
      })
      .catch(() => undefined)
      .finally(() => {
        asking = false;
      });
    return true;
  };
}

/**
 * Takes a game's text requests. A declared field goes to the host's entry on a touchscreen, as the frame gets no tap
 * there (#4014), and with a controller, which has no letters of its own. Every other field gets the input in the frame.
 */
export function answerTextRequests(
  textInput: ReturnType<typeof createTextInput>,
  hostEntry: () => HostApi['textEntry'],
  sink: TextSink,
) {
  const ask = askHostText(hostEntry, sink);
  return ({ enabled, rect, options }: ExternalTextInputRequest, usesPad: boolean): void => {
    if (!enabled) textInput.release();
    else if (!options || !(textInput.touchscreen() || usesPad) || !ask(options)) textInput.request(rect);
  };
}
