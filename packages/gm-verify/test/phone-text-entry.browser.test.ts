import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { chromium, devices, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';

import { phoneKeyboard, type PhoneKeyboard } from '../src/phone-keyboard.js';

/** The app's own text entry on a phone. It writes down every answer. */
const source = `
  import { mountTextEntry } from './text-entry-view.js';
  window.answers = [];
  window.ask = (request) => mountTextEntry(document.body, request, (value) => window.answers.push(value), { input: 'touch' });
`;
let server: Server;
let origin: string;
beforeAll(async () => {
  const { outputFiles } = await build({
    stdin: { contents: source, resolveDir: fileURLToPath(new URL('../../host/src/', import.meta.url)) },
    bundle: true,
    format: 'iife',
    write: false,
  });
  const page = `<!doctype html><meta name="viewport" content="width=device-width"><script src="entry.js"></script>`;
  server = createServer((request, response) => {
    const script = request.url === '/entry.js';
    response.writeHead(200, { 'content-type': script ? 'text/javascript' : 'text/html' });
    response.end(script ? outputFiles[0]!.contents : `${page}<body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

type EntryWindow = Window & { ask(request: object): void; answers: (string | null)[] };

/** The engines that are installed here. CI has no WebKit in this job. */
const phones = [
  ['iPhone', 'ios', webkit, devices['iPhone 13'], false],
  ['Android', 'android', chromium, devices['Pixel 7'], false],
  ['Android that composes words', 'android', chromium, devices['Pixel 7'], true],
] as const;
describe.each(phones.filter(([, , engine]) => existsSync(engine.executablePath())))(
  '%s',
  (_name, platform, engine, device, composes) => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.launch();
    });
    afterAll(() => browser.close());

    /** A box with the keyboard open. `answers` presses Done and reads what the game gets. */
    async function open(
      request: object,
      tap = (page: Page, keyboard: PhoneKeyboard) => keyboard.tap(page.locator('dialog input')),
    ) {
      const context = await browser.newContext(device);
      onTestFinished(() => context.close());
      const page = await context.newPage();
      const keyboard = await phoneKeyboard(context, page, platform, composes);
      await page.goto(origin);
      await page.evaluate((request) => (window as unknown as EntryWindow).ask(request), request);
      await tap(page, keyboard);
      await keyboard.waitFor('open');
      const answers = async () => {
        await keyboard.enter();
        await keyboard.waitFor('closed');
        return page.evaluate(() => (window as unknown as EntryWindow).answers);
      };
      return { keyboard, answers };
    }

    test.each(['dialog input', 'dialog .ogm-text-entry-field', 'dialog h2'])(
      'a slow first tap opens the keyboard: %s',
      async (place) => {
        const { keyboard, answers } = await open({ kind: 'initials', maxLength: 3 }, async (page, keyboard) => {
          // The keyboard comes with the tap, not before it.
          await page.waitForTimeout(300);
          expect(keyboard.isOpen).toBe(false);
          await keyboard.tap(page.locator(place), { slow: true });
        });
        await keyboard.type('KEV');
        expect(await answers()).toEqual(['KEV']);
      },
    );

    /** Gboard took a letter from the full box KEV: for KEVX it offered KEV, which it reached with one delete. */
    test.each([
      [{ kind: 'initials', maxLength: 3 }, 'KEV', 'X', 'KEV'],
      [{ kind: 'name', maxLength: 7 }, 'Zoe Mia', 'x', 'Zoe Mia'],
      [{ kind: 'name', maxLength: 10 }, 'Zoe M', 'x', 'Zoe Mia'],
    ])('a suggestion takes no letter away: %j', async (request, typed, more, answer) => {
      const { keyboard, answers } = await open(request);
      await keyboard.type(typed);
      await keyboard.type(more);
      await keyboard.autocorrect(answer.split(' ').at(-1)!);
      expect(await answers()).toEqual([answer]);
    });

    /** An imported game's own field gave jhJohn, in small letters and out of sight. */
    test('a name starts with a capital, takes a suggestion in place of the word, and stays in sight', async () => {
      const { keyboard, answers } = await open({ kind: 'name', maxLength: 18 });
      await keyboard.typeCarelessly('jhon');
      expect(keyboard.text).toBe('Jhon');
      const { top, bottom, free } = await keyboard.room();
      expect(top).toBeGreaterThanOrEqual(0);
      expect(bottom).toBeLessThanOrEqual(free);
      await keyboard.autocorrect('John');
      await keyboard.typeCarelessly('mia');
      expect(await answers()).toEqual(['John Mia']);
    });
  },
);
