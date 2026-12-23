export interface TextEntryFieldOptions {
  label: string;
  /** What a phone's keyboard does with capitals by itself. */
  capitals: 'characters' | 'words' | 'none';
  maxLength: number;
  onEdit(text: string, caret: number): void;
}

/** The one field that holds the text (#3833). The echo draws the same text while the field shows none itself. */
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
  line.append(before, document.createElement('i'), after);
  echo.append(line);

  /* Below the field: what to do until a phone's keyboard is there, and how much of the room for letters is used, which
     the board's empty slots showed. */
  const note = document.createElement('div');
  note.className = 'ogm-text-entry-note';
  note.setAttribute('aria-hidden', 'true');
  const hint = document.createElement('span');
  hint.textContent = 'Tap to type';
  const count = document.createElement('span');
  note.append(hint, count);
  field.append(input, echo, note);

  let composing = false;
  const edited = (event: Event) => {
    composing = event.type === 'input' && (event as InputEvent).isComposing;
    field.removeAttribute('data-waiting');
    options.onEdit(input.value, input.selectionStart ?? input.value.length);
  };
  input.addEventListener('input', edited);
  input.addEventListener('compositionend', edited);

  return {
    field,
    input,
    show(text: string, full: boolean, caret = text.length) {
      before.data = text.slice(0, caret);
      after.data = text.slice(caret);
      echo.toggleAttribute('data-full', full);
      count.textContent = `${[...text].length}/${options.maxLength}`;
      const differs = input.value !== text;
      /* Some phone keyboards compose a whole word, although the field wants no suggestions. A new value in the middle of
         that makes them type it twice, so the echo shows what counts until the word is done. */
      field.toggleAttribute('data-composing', differs && composing);
      if (!differs || composing) return;
      input.value = text;
      // Safari moves the focus to a field whose selection is set.
      if (document.activeElement === input) input.setSelectionRange(caret, caret);
    },
    /** A phone's keyboard is not there. The field blinks and says so, for the player to tap. */
    wait(on: boolean) {
      field.toggleAttribute('data-waiting', on);
    },
    get waiting() {
      return field.hasAttribute('data-waiting');
    },
    /** Takes the player's keys. An iPhone opens its keyboard only for a field that gets the focus within a tap. */
    focus(select = false) {
      input.blur();
      input.focus({ preventScroll: true });
      input.setSelectionRange(select ? 0 : input.value.length, input.value.length);
    },
  };
}
