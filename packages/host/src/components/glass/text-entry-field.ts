import type { ControlInputModality } from '../../overlay-modality.js';

export interface TextEntryFieldOptions {
  label: string;
  /** What a phone's keyboard does with capitals by itself. */
  capitals: 'characters' | 'words' | 'none';
  onEdit(text: string, caret: number): void;
}

/**
 * The one field that holds the text (#3833). The echo draws the same text while the field shows none itself.
 *
 * A phone's keyboard keeps its own idea of the text. Android's deletes and replaces by it, so when the page takes a
 * letter back, a suggestion eats one that the player wants to keep. What the phone typed therefore stays in the field,
 * and the echo shows what counts of it, until the player taps the text or is done.
 */
export function createTextEntryField(document: Document, options: TextEntryFieldOptions) {
  const field = document.createElement('div');
  field.className = 'ogm-text-entry-field';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'ogm-text-entry-input';
  for (const [name, value] of Object.entries({
    'aria-label': options.label,
    autocapitalize: options.capitals,
    autocomplete: 'off',
    autocorrect: 'off',
    enterkeyhint: 'done',
    spellcheck: 'false',
  }))
    input.setAttribute(name, value);

  const echo = document.createElement('div');
  echo.className = 'ogm-text-entry-echo';
  echo.setAttribute('aria-hidden', 'true');
  const line = document.createElement('span');
  const before = document.createTextNode('');
  const after = document.createTextNode('');
  const surplus = document.createElement('s');
  line.append(before, surplus, document.createElement('i'), after);
  echo.append(line);

  field.append(input, echo);

  let composing = false;
  let onPhone = false;
  let typing = false;
  let kept = { text: '', caret: 0 };

  function write(): void {
    field.removeAttribute('data-composing');
    surplus.textContent = '';
    if (input.value === kept.text) return;
    input.value = kept.text;
    // Safari moves the focus to a field whose selection is set.
    if (document.activeElement === input) input.setSelectionRange(kept.caret, kept.caret);
  }
  const edited = (event: Event) => {
    composing = event.type === 'input' && (event as InputEvent).isComposing;
    field.removeAttribute('data-waiting');
    typing = true;
    options.onEdit(input.value, input.selectionStart ?? input.value.length);
    typing = false;
  };
  input.addEventListener('input', edited);
  input.addEventListener('compositionend', edited);
  // Another place for the caret ends the word.
  input.addEventListener('click', () => {
    if (!field.hasAttribute('data-composing')) return;
    kept.caret = Math.min(input.selectionStart ?? kept.text.length, kept.text.length);
    write();
  });

  return {
    field,
    input,
    use(by: ControlInputModality) {
      field.toggleAttribute('inert', by === 'gamepad');
      onPhone = by === 'touch';
    },
    show(text: string, full: boolean, caret = text.length, left = '') {
      kept = { text, caret };
      before.data = text.slice(0, caret);
      after.data = text.slice(caret);
      echo.toggleAttribute('data-full', full);
      if (input.value === text || !(composing || (onPhone && typing))) return write();
      surplus.textContent = left;
      field.setAttribute('data-composing', '');
    },
    /** A phone's keyboard is not there. The field blinks, for the player to tap. */
    wait(on: boolean) {
      field.toggleAttribute('data-waiting', on);
    },
    get waiting() {
      return field.hasAttribute('data-waiting');
    },
    /** Leaves the keys, with the caret at the end for when they come back. */
    rest() {
      input.setSelectionRange(input.value.length, input.value.length);
      input.blur();
    },
    /** Takes the player's keys. An iPhone opens its keyboard only for a field that gets the focus within a tap. */
    focus(select = false, caret = input.value.length) {
      input.blur();
      input.focus({ preventScroll: true });
      input.setSelectionRange(select ? 0 : caret, select ? input.value.length : caret);
    },
  };
}
