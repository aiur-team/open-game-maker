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
    if (event.isTrusted) focus();
  };
  // The game can request text from a later frame, outside the original tap's
  // user activation. Retry focus in a trusted touch gesture for mobile browsers.
  page.addEventListener('touchend', touchFocus, { capture: true, signal });
  page.visualViewport?.addEventListener('resize', position, { signal });
  page.visualViewport?.addEventListener('scroll', position, { signal });
  listenToText(field, sink, page, signal);
  resetField(field);
  position();
  page.document.body.append(field);
  focus();
  return () => {
    listeners.abort();
    field.blur();
    field.remove();
  };
}

/** The game draws its own field; this hidden input only activates the native keyboard. */
export function createTextInput(page: Window, sink: TextSink) {
  const touch = page.matchMedia?.('(pointer: coarse)');
  let requested: ExternalTextInputRequest['rect'] | undefined;
  let paused = false;
  let disposed = false;
  let unmount: (() => void) | undefined;
  const sync = () => {
    if (!disposed && requested && !paused && touch?.matches) {
      unmount ??= mountTextField(page, sink);
    } else {
      unmount?.();
      unmount = undefined;
    }
  };
  touch?.addEventListener?.('change', sync);
  return {
    // Keep the input low in the viewport even when the requested game rect is high.
    request(rect: ExternalTextInputRequest['rect']) {
      requested = rect;
      sync();
    },
    release() {
      requested = undefined;
      sync();
    },
    setPaused(value: boolean) {
      paused = value;
      sync();
    },
    dispose() {
      disposed = true;
      touch?.removeEventListener?.('change', sync);
      sync();
    },
  };
}
