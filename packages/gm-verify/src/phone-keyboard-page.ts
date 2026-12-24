/** What a page tells about the text field that has the phone's keyboard. */
export interface PhoneField {
  text: string;
  caret: number;
  capitals: string;
  action: string;
  /** The page wants no suggestions, so Android hands over each letter by itself. */
  plain: boolean;
}

export interface PhoneKeyDrawing {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of the phone that lives in each frame. */
export interface PhonePage {
  field?: HTMLInputElement | HTMLTextAreaElement;
  /** The keys that came to this page, apart from those of its own text field. */
  heard: string[];
  /** The finger of the next tap rests a moment, as many do. */
  slow: boolean;
  show(field: PhonePage['field']): void;
  read(): PhoneField | null;
  press(key: string, keyCode: number): boolean;
  insert(text: string): void;
  erase(android: boolean): void;
  replaceWord(text: string): void;
  enter(): void;
  hide(blur: boolean): void;
  box(): { x: number; y: number; width: number; height: number };
  cover(height: number): void;
  draw(keys: PhoneKeyDrawing[], top: number): void;
}

declare global {
  interface Window {
    __ogmPhoneKeyboard?(field: PhoneField | null): Promise<void>;
    __ogmPhone?: PhonePage;
  }
}

/** Runs in every frame before its own scripts, before the two that follow. What the keys do to the field. */
export function phoneEdits(): void {
  window.__ogmPhone = {
    heard: [],
    slow: false,
    show(field) {
      this.field = field;
      void window.__ogmPhoneKeyboard?.(this.read());
    },
    read() {
      const { field } = this;
      if (!field) return null;
      return {
        text: field.value,
        caret: field.selectionStart ?? field.value.length,
        capitals: field.getAttribute('autocapitalize') ?? 'sentences',
        action: field.getAttribute('enterkeyhint') ?? 'return',
        plain: field.getAttribute('autocomplete') === 'off',
      };
    },
    /** A key as Safari on an iPhone reports it, without a code. Answers whether the page leaves it to the field. */
    press(key, keyCode) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
      Object.defineProperties(event, { keyCode: { value: keyCode }, which: { value: keyCode } });
      return this.field?.dispatchEvent(event) ?? false;
    },
    insert(text) {
      document.execCommand('insertText', false, text);
    },
    erase(android) {
      // Chromium announces no edit that a script makes.
      const init = { inputType: 'deleteContentBackward', bubbles: true, cancelable: true, composed: true };
      if (android && !this.field?.dispatchEvent(new InputEvent('beforeinput', init))) return;
      document.execCommand('delete');
    },
    replaceWord(text) {
      if (!this.field) return;
      const end = this.field.selectionStart ?? this.field.value.length;
      const start = end - /\S*$/u.exec(this.field.value.slice(0, end))![0].length;
      const init = { inputType: 'insertReplacementText', data: text, bubbles: true, composed: true };
      this.field.setSelectionRange(start, end);
      if (!this.field.dispatchEvent(new InputEvent('beforeinput', { ...init, cancelable: true }))) return;
      this.field.setRangeText(text, start, end, 'end');
      this.field.dispatchEvent(new InputEvent('input', init));
    },
    enter() {
      if (this.press('Enter', 13))
        (this.field instanceof HTMLInputElement ? this.field.form : undefined)?.requestSubmit();
    },
    hide(blur) {
      const last = this.field;
      this.show(undefined);
      if (blur) last?.blur();
    },
    box() {
      const { x, y, width, height } = this.field!.getBoundingClientRect();
      return { x, y, width, height };
    },
    cover: () => undefined,
    draw: () => undefined,
  };
}

/**
 * Runs in every frame before its own scripts. A phone shows its keyboard for a text field that gets the focus while the
 * player's own tap is handled. A focus that comes later, from a timer or a message, brings nothing (iOS).
 */
export function phoneFocus(): void {
  const phone = window.__ogmPhone!;
  const later = window.setTimeout.bind(window);
  const every = window.setInterval.bind(window);
  const kinds = /^(?:text|search|url|tel|email|password|number)$/u;
  let tapping = false;

  function textField(target: EventTarget | null): PhonePage['field'] {
    const typed =
      target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && kinds.test(target.type));
    return typed && !target.readOnly && !target.disabled && target.inputMode !== 'none' ? target : undefined;
  }
  const check = () => {
    const { field } = phone;
    if (field && (!field.isConnected || document.activeElement !== field || !document.hasFocus()))
      phone.show(undefined);
  };

  for (const type of ['touchend', 'pointerup', 'mousedown', 'mouseup', 'click'])
    window.addEventListener(
      type,
      (event) => {
        if (!event.isTrusted) return;
        tapping = true;
        // The timer is set before the page's own, so whatever the page puts off comes too late.
        later(() => (tapping = false), 0);
        const target = textField(event.target);
        // For a field that had the focus before, Android opens its keyboard after a quick tap only.
        if (type === 'click' && target && target === document.activeElement && !phone.field && !phone.slow)
          phone.show(target);
        if (type === 'click') phone.slow = false;
      },
      true,
    );
  window.addEventListener(
    'focusin',
    (event) => {
      const target = textField(event.target);
      // An open keyboard stays for the next field.
      if (target && (tapping || phone.field)) phone.show(target);
    },
    true,
  );
  window.addEventListener('focusout', () => later(check, 0), true);
  window.addEventListener('blur', () => later(check, 0));
  every(check, 100);
  window.addEventListener(
    'keydown',
    (event) => {
      if (!phone.field || event.target !== phone.field) phone.heard.push(event.key);
    },
    true,
  );
}

/** The keyboard on the screen: a picture over the page, and the smaller part that the page can see. */
export function phoneScreen(): void {
  const phone = window.__ogmPhone!;
  let covered = 0;
  let sheet: HTMLElement | undefined;

  const height = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height');
  if (window === window.top && height?.get)
    Object.defineProperty(VisualViewport.prototype, 'height', {
      ...height,
      get(this: VisualViewport) {
        return (height.get!.call(this) as number) - covered;
      },
    });

  phone.cover = (height) => {
    covered = height;
    window.visualViewport?.dispatchEvent(new Event('resize'));
  };
  /** Only a picture: the taps on it never reach the page, as on a phone. */
  phone.draw = (keys, top) => {
    sheet?.remove();
    sheet = undefined;
    if (!keys.length) return;
    sheet = document.createElement('div');
    sheet.setAttribute('aria-hidden', 'true');
    sheet.popover = 'manual';
    Object.assign(sheet.style, {
      position: 'fixed',
      inset: `${top}px 0 0 0`,
      width: '100%',
      height: 'auto',
      margin: '0',
      padding: '0',
      border: '0',
      overflow: 'visible',
      background: '#d1d4da',
      pointerEvents: 'none',
    });
    for (const { label, x, y, width, height } of keys) {
      const key = document.createElement('div');
      key.textContent = label;
      Object.assign(key.style, {
        position: 'absolute',
        left: `${x + 2}px`,
        top: `${y - top + 2}px`,
        width: `${width - 4}px`,
        height: `${height - 4}px`,
        display: 'grid',
        placeItems: 'center',
        borderRadius: '5px',
        background: '#fff',
        color: '#000',
        font: `${Math.min(20, height * 0.5)}px sans-serif`,
      });
      sheet.append(key);
    }
    document.documentElement.append(sheet);
    sheet.showPopover();
  };
}
