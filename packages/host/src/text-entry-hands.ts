import type { createGlassTextEntry } from './components/glass/text-entry.js';
import type { ControlInputModality } from './overlay-modality.js';
import type { createTextEntry, TextEntryButton } from './text-entry.js';

/** What somebody presses who wants to type: any character, alone or as the first of two, and the keys to correct it. */
const TYPING = /^(?:.|Dead|Enter|Tab|Backspace|Delete|Home|End|Arrow(?:Up|Down|Left|Right))$/u;

interface TextEntryHandsOptions {
  view: ReturnType<typeof createGlassTextEntry>;
  model: ReturnType<typeof createTextEntry>;
  press(button: TextEntryButton): void;
  finish(value: string | null): void;
  onKeyboard?(): void;
}

/** What the player uses now (#3833). A controller gets the letters, fingers and keys get the field, and the text stays. */
export function createTextEntryHands({ view, model, press, finish, onKeyboard }: TextEntryHandsOptions) {
  const { field } = view;
  let used: ControlInputModality = 'keyboard';

  function use(input: ControlInputModality): void {
    used = input;
    view.showInput(input);
    view.showValue(model.value, model.full);
    if (input === 'gamepad') view.focusKey(model.selected);
  }

  function onLetters(event: KeyboardEvent): void {
    if (!TYPING.test(event.key)) return;
    // The field gets the focus before the browser acts on the key, so the letter lands in it.
    use('keyboard');
    field.focus();
    onKeyboard?.();
    if (event.key === 'Enter' || event.key === 'Tab') event.preventDefault();
  }

  function onField(event: KeyboardEvent): void {
    const { activeElement, body } = field.input.ownerDocument;
    if (activeElement === body) field.focus();
    // Done and Cancel answer Enter themselves.
    if (event.key !== 'Enter' || !(event.ctrlKey || activeElement === field.input)) return;
    event.preventDefault();
    if (!event.repeat) finish(model.value);
  }

  return {
    open(input: ControlInputModality) {
      use(input);
      // A phone opens no keyboard for a field that has the focus before the player taps it, so the tap has to give it.
      if (input === 'touch') field.rest();
      else if (input === 'keyboard') field.focus(true);
      field.wait(input === 'touch');
    },
    onButton(button: TextEntryButton) {
      // The first press after typing or tapping only brings the letters.
      if (used === 'gamepad') press(button);
      else use('gamepad');
    },
    onKey(event: KeyboardEvent) {
      // A keyboard that uses a key itself, such as the Enter that ends a word, marks it with 229. Android's Done is an
      // Enter of its own, and can come before the word is ended.
      if (event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!event.repeat) finish(null);
      } else if (used === 'gamepad') onLetters(event);
      else onField(event);
    },
    onTap(input: 'touch' | 'keyboard', target: Element) {
      // While the keyboard is there, a tap on the field puts the caret there by itself.
      const beside = target !== field.input;
      const comes = input === 'touch' && (field.waiting || (beside && used !== 'touch'));
      const needsFocus = used === 'gamepad' || comes;
      if (used !== input) use(input);
      if (needsFocus) field.focus(false, beside ? undefined : (field.input.selectionStart ?? undefined));
      field.wait(false);
    },
    /** The browser's own way out, such as a phone's Back. */
    onBack() {
      if (used === 'gamepad') press('back');
      else finish(null);
    },
    /** The phone's keyboard came or went. */
    onScreenKeyboard(open: boolean) {
      if (used === 'touch') field.wait(!open);
    },
  };
}
