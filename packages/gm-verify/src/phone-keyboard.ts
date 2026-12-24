import type { BrowserContext, CDPSession, Frame, Locator, Page } from 'playwright';

import { phoneEdits, phoneFocus, phoneScreen, type PhoneField, type PhoneKeyDrawing } from './phone-keyboard-page.js';

export type PhonePlatform = 'ios' | 'android';

interface Key extends PhoneKeyDrawing {
  id: string;
}

const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const SIGNS = ['1234567890', '-/:;()&@"', ".,?!'"];
const ACCENTS: Record<string, string> = {
  a: 'àáâäæãåā',
  c: 'çćč',
  e: 'èéêëēėę',
  i: 'îïíīįì',
  l: 'ł',
  n: 'ñń',
  o: 'ôöòóœøōõ',
  s: 'ßśš',
  u: 'ûüùúū',
  y: 'ÿ',
  z: 'žźż',
};
/** Upright and sideways, with the bar above the keys. */
const HEIGHTS = { ios: [336, 209], android: [302, 201] } as const;
const BAR = 44;

function layout(
  size: { width: number; height: number },
  platform: PhonePlatform,
  view: {
    signs: boolean;
    capitals: boolean;
    action: string;
    suggestion?: string;
    accents?: { of: string; signs: string };
  },
): { top: number; keys: Key[] } {
  const height = HEIGHTS[platform][size.width > size.height ? 1 : 0];
  const top = size.height - height;
  const row = (height - BAR) / 4;
  const unit = size.width / 10;
  const keys: Key[] = [];
  const add = (id: string, label: string, line: number, x: number, width: number) =>
    keys.push({ id, label, x, y: top + BAR + line * row, width, height: row });
  (view.signs ? SIGNS : LETTERS).forEach((signs, line) => {
    const left = (size.width - signs.length * unit) / 2;
    [...signs].forEach((sign, at) => {
      const shown = view.capitals && !view.signs ? sign.toUpperCase() : sign;
      add(shown, shown, line, left + at * unit, unit);
    });
  });
  add('shift', '⇧', 2, 0, unit * 1.4);
  add('delete', '⌫', 2, size.width - unit * 1.4, unit * 1.4);
  add('page', view.signs ? 'ABC' : '123', 3, 0, unit * 2.5);
  add(' ', 'space', 3, unit * 2.5, unit * 5);
  add('return', view.action, 3, unit * 7.5, unit * 2.5);
  const bar = { y: top, height: BAR };
  if (view.suggestion) keys.push({ id: 'suggestion', label: view.suggestion, x: unit * 3, width: unit * 4, ...bar });
  keys.push({
    id: 'hide',
    label: platform === 'ios' ? 'Done' : '⌄',
    x: size.width - unit * 2,
    width: unit * 2,
    ...bar,
  });
  if (view.accents) {
    const { of, signs } = view.accents;
    const base = keys.find(({ id }) => id === of)!;
    const left = Math.min(base.x, size.width - signs.length * unit);
    const place = { y: base.y - row, height: row, width: unit };
    // A bubble over the other keys gets the tap first.
    keys.unshift(...[...signs].map((sign, at) => ({ id: sign, label: sign, x: left + at * unit, ...place })));
  }
  return { top, keys };
}

type Bubble = { of: string; signs: string };

/** What the keyboard does to the field in the page, as the phone's own system does it. */
class PhoneTyping {
  /** The last word, as the keyboard remembers it. The page may have changed it meanwhile. */
  private word = '';
  /** The end of it that Android still composes. */
  private composed = '';
  private readonly sessions = new Map<Frame, CDPSession>();

  constructor(
    private readonly page: Page,
    private readonly ios: boolean,
    private readonly composes?: boolean,
  ) {}

  forget(): void {
    this.word = this.composed = '';
  }

  async insert(frame: Frame, text: string, plain: boolean): Promise<void> {
    if (this.ios) {
      await frame.evaluate((text) => {
        if (window.__ogmPhone!.press(text, text.toUpperCase().charCodeAt(0))) window.__ogmPhone!.insert(text);
      }, text);
      return;
    }
    const client = await this.session(frame);
    const inWord = /[\p{L}'-]/u.test(text);
    if (!inWord) await this.endWord(frame);
    this.word = inWord ? this.word + text : '';
    await this.androidKey(client);
    if (!inWord || !(this.composes ?? !plain)) return void (await client.send('Input.insertText', { text }));
    this.composed += text;
    const end = this.composed.length;
    await client.send('Input.imeSetComposition', { text: this.composed, selectionStart: end, selectionEnd: end });
  }

  async erase(frame: Frame): Promise<void> {
    await this.endWord(frame);
    this.word = this.word.slice(0, -1);
    if (!this.ios) await this.androidKey(await this.session(frame));
    await frame.evaluate((android) => {
      if (android || window.__ogmPhone!.press('Backspace', 8)) window.__ogmPhone!.erase(android);
    }, !this.ios);
  }

  /** A phone sets a space behind the word that it offered. */
  async replaceWord(frame: Frame, text: string): Promise<void> {
    if (this.ios) {
      await frame.evaluate((text) => window.__ogmPhone!.replaceWord(text), text);
      return this.insert(frame, ' ', true);
    }
    const client = await this.session(frame);
    if (this.composed && this.composed === this.word) await client.send('Input.insertText', { text });
    else {
      await this.endWord(frame);
      // Gboard changes only the end that differs, counted in the letters that it remembers.
      let same = 0;
      while (same < text.length && this.word[same] === text[same]) same++;
      for (let left = this.word.length - same; left > 0; left--)
        await frame.evaluate(() => window.__ogmPhone!.erase(true));
      if (same < text.length) await client.send('Input.insertText', { text: text.slice(same) });
    }
    this.forget();
    await client.send('Input.insertText', { text: ' ' });
  }

  async enter(frame: Frame): Promise<void> {
    if (this.ios) return frame.evaluate(() => window.__ogmPhone!.enter());
    // Android's Done can come before the word is ended.
    await this.androidKey(await this.session(frame), 'Enter', 13);
    await this.page.waitForTimeout(50);
    await this.endWord(frame).catch(() => undefined);
  }

  private async endWord(frame: Frame): Promise<void> {
    const text = this.composed;
    this.composed = '';
    if (text) await (await this.session(frame)).send('Input.insertText', { text });
  }

  /** Android tells no page which key it was. */
  private async androidKey(client: CDPSession, key = 'Unidentified', code = 229): Promise<void> {
    const event = { key, windowsVirtualKeyCode: code };
    await client.send('Input.dispatchKeyEvent', { type: code === 229 ? 'rawKeyDown' : 'keyDown', ...event });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  }

  private async session(frame: Frame): Promise<CDPSession> {
    let found = this.sessions.get(frame);
    if (!found) {
      const context = this.page.context();
      // Only a frame of another site has a session of its own.
      found = await context.newCDPSession(frame).catch(() => context.newCDPSession(this.page));
      this.sessions.set(frame, found);
    }
    return found;
  }
}

/** The keyboard of `phoneKeyboard`. Everything it does starts with a finger at a place of the screen. */
export class PhoneKeyboard {
  private shown: { frame: Frame; field: PhoneField } | undefined;
  private signs = false;
  private shifted = false;
  private suggestion: string | undefined;
  private accents: Bubble | undefined;
  private drawing = Promise.resolve();
  private readonly typing: PhoneTyping;

  constructor(
    private readonly page: Page,
    private readonly platform: PhonePlatform,
    composes?: boolean,
  ) {
    this.typing = new PhoneTyping(page, platform === 'ios', composes);
  }

  /** The page says which field has the keyboard now. */
  async follow(frame: Frame, field: PhoneField | null): Promise<void> {
    if (!field && this.shown?.frame !== frame) return;
    const wasOpen = this.isOpen;
    this.shown = field ? { frame, field } : undefined;
    if (wasOpen !== this.isOpen) {
      this.signs = this.shifted = false;
      this.suggestion = this.accents = undefined;
      this.typing.forget();
      const covered = this.shown ? this.page.viewportSize()!.height - this.layout().top : 0;
      await this.page.mainFrame().evaluate((height) => window.__ogmPhone?.cover(height), covered);
    }
    await this.draw();
  }

  get isOpen(): boolean {
    return this.shown !== undefined;
  }

  get text(): string | undefined {
    return this.shown?.field.text;
  }

  /** Taps a place of the page, quickly or with a finger that rests. A place under the keyboard cannot be tapped. */
  async tap(target: Locator, { slow = false } = {}): Promise<void> {
    const box = await target.boundingBox();
    if (!box) throw new Error('There is nothing to tap');
    const y = box.y + box.height / 2;
    if (this.shown && y >= this.layout().top) throw new Error('The keyboard covers what the player wants to tap');
    if (slow) await target.evaluate(() => (window.__ogmPhone!.slow = true));
    await this.touch(box.x + box.width / 2, y);
  }

  /** A finger on the screen. The keyboard lies over the page, so the page never sees a tap on a key. */
  async touch(x: number, y: number, hold = false): Promise<void> {
    if (!this.shown) return this.page.touchscreen.tap(x, y);
    const { top, keys } = this.layout();
    const key = keys.find((key) => x >= key.x && x < key.x + key.width && y >= key.y && y < key.y + key.height);
    if (!key && y < top) return this.page.touchscreen.tap(x, y);
    if (!key) return;
    if (!hold) return this.press(key.id);
    const base = key.id.toLowerCase();
    if (!ACCENTS[base]) throw new Error(`The key ${key.label} has no accents`);
    this.accents = { of: key.id, signs: key.id === base ? ACCENTS[base] : ACCENTS[base].toUpperCase() };
    await this.draw();
  }

  /** Taps the key of each sign, with Shift, the page of signs and the accents where the player needs them. */
  async type(text: string): Promise<void> {
    for (const sign of text) {
      this.open();
      const plain = sign.normalize('NFD')[0]!;
      const letter = /\p{L}/u.test(plain);
      if (sign !== ' ' && this.signs === letter) await this.tapKey('page');
      if (letter && this.capitals() !== (plain !== plain.toLowerCase())) await this.tapKey('shift');
      if (plain !== sign) await this.tapKey(plain, true);
      await this.tapKey(sign);
    }
  }

  /** Taps the letters without a look at Shift. The field and the phone make the capitals. */
  async typeCarelessly(letters: string): Promise<void> {
    for (const letter of letters) {
      this.open();
      await this.tapKey(this.capitals() ? letter.toUpperCase() : letter);
    }
  }

  async erase(times = 1): Promise<void> {
    for (let left = times; left > 0; left--) await this.tapKey('delete');
  }

  /** The phone offers another word for the last one, and the player takes it, with the space that comes behind it. */
  async autocorrect(word: string): Promise<void> {
    this.open();
    this.suggestion = word;
    await this.draw();
    await this.tapKey('suggestion');
  }

  /** The return key, which some fields call Done. */
  enter(): Promise<void> {
    return this.tapKey('return');
  }

  /** Puts the keyboard away without an answer. */
  hide(): Promise<void> {
    return this.tapKey('hide');
  }

  async waitFor(state: 'open' | 'closed', timeout = 10_000): Promise<void> {
    for (const end = Date.now() + timeout; this.isOpen !== (state === 'open');) {
      if (Date.now() > end)
        throw new Error(state === 'open' ? 'The tap brought no keyboard' : 'The keyboard stays open');
      await this.page.waitForTimeout(50);
    }
    await this.drawing;
  }

  /** Where the field stands on the screen, and where the part begins that the keyboard covers. */
  async room(): Promise<{ top: number; bottom: number; free: number }> {
    const { frame } = this.open();
    const field = await frame.evaluate(() => window.__ogmPhone!.box());
    const outer = frame.parentFrame() ? await (await frame.frameElement()).boundingBox() : null;
    const top = field.y + (outer?.y ?? 0);
    return { top, bottom: top + field.height, free: this.layout().top };
  }

  /** Keys that came to a page past its text field, in every frame since the last call. */
  async strayKeys(): Promise<string[]> {
    const read = () => window.__ogmPhone?.heard.splice(0) ?? [];
    const all = await Promise.all(this.page.frames().map((frame) => frame.evaluate(read).catch(() => [])));
    return all.flat();
  }

  private open(): { frame: Frame; field: PhoneField } {
    if (!this.shown) throw new Error('The phone shows no keyboard: no text field got the focus from a tap');
    return this.shown;
  }

  private capitals(): boolean {
    const { capitals, text, caret } = this.open().field;
    const start = caret === 0 || (capitals === 'words' && text[caret - 1] === ' ');
    return this.shifted !== (capitals === 'characters' || (start && /^(?:words|sentences|on)$/u.test(capitals)));
  }

  private layout() {
    const { signs, suggestion, accents } = this;
    const { action } = this.open().field;
    const view = { signs, capitals: this.capitals(), action, suggestion, accents };
    return layout(this.page.viewportSize()!, this.platform, view);
  }

  private draw(): Promise<void> {
    const sheet = this.shown ? this.layout() : { top: 0, keys: [] };
    const paint = () => this.page.mainFrame().evaluate(({ keys, top }) => window.__ogmPhone?.draw(keys, top), sheet);
    this.drawing = this.drawing.then(paint).catch(() => undefined);
    return this.drawing;
  }

  private async tapKey(id: string, hold = false): Promise<void> {
    const key = this.layout().keys.find((key) => key.id === id);
    if (!key) throw new Error(`The keyboard shows no key ${id}`);
    await this.touch(key.x + key.width / 2, key.y + key.height / 2, hold);
  }

  private async press(id: string): Promise<void> {
    const { frame } = this.open();
    this.accents = undefined;
    if (id === 'shift') this.shifted = !this.shifted;
    else if (id === 'page') this.signs = !this.signs;
    else if (id === 'hide') await frame.evaluate((blur) => window.__ogmPhone!.hide(blur), this.platform === 'ios');
    else if (id === 'delete') await this.typing.erase(frame);
    else if (id === 'return') await this.typing.enter(frame);
    else if (id === 'suggestion') {
      await this.typing.replaceWord(frame, this.suggestion!);
      this.suggestion = undefined;
    } else {
      await this.typing.insert(frame, id, this.open().field.plain);
      this.shifted = false;
    }
    if (!this.shown) return;
    const field = await frame.evaluate(() => window.__ogmPhone!.read()).catch(() => null);
    if (field && this.shown) this.shown = { frame, field };
    await this.draw();
  }
}

/**
 * A phone's keyboard for a page with touch emulation. It opens only for a text field that the player taps, covers the
 * lower part of the screen, and types where its keys are tapped. Call it before the page is opened. In Chromium
 * (`android`) the letters come as compositions, or one by one where the field wants no suggestions. `composes` settles
 * that for keyboards that don't follow the field. In WebKit (`ios`) they come as an iPhone sends them.
 */
export async function phoneKeyboard(
  context: BrowserContext,
  page: Page,
  platform: PhonePlatform,
  composes?: boolean,
): Promise<PhoneKeyboard> {
  const keyboard = new PhoneKeyboard(page, platform, composes);
  await context.exposeBinding('__ogmPhoneKeyboard', async (source, field: PhoneField | null) => {
    if (source.page === page) await keyboard.follow(source.frame, field);
  });
  const parts = [phoneEdits, phoneFocus, phoneScreen].map((part) => `(${part.toString()})();`);
  await context.addInitScript({ content: parts.join('\n') });
  return keyboard;
}
