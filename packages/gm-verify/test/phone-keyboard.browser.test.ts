import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { chromium, devices, webkit, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { phoneKeyboard } from '../src/phone-keyboard.js';

const field = '<input aria-label="Name" autocapitalize="words" enterkeyhint="done">';
/** Writes down every edit, and what a game would take for its own keys. */
const log = `<script>
  const seen = (window.seen = []);
  const input = document.querySelector('input');
  for (const type of ['beforeinput', 'input']) input.addEventListener(type, (event) => seen.push(type + ':' + event.inputType));
  for (const type of ['compositionstart', 'compositionend']) input.addEventListener(type, () => seen.push(type));
  input.addEventListener('keydown', (event) => seen.push('keydown:' + event.keyCode));
</script>`;
const pages: Record<string, string> = {
  '/field': field + log,
  '/late': `<button>Name</button>${field}<script>
    document.querySelector('button').onclick = () => setTimeout(() => document.querySelector('input').focus());
  </script>`,
  '/message': `${field}<iframe src="/asks" style="width: 100%"></iframe><script>
    onmessage = () => document.querySelector('input').focus();
  </script>`,
  '/asks': `<button onclick="parent.postMessage('name', '*')">Name</button>`,
  '/tap': `<button>Name</button>${field}<script>
    document.querySelector('button').onclick = () => document.querySelector('input').focus();
  </script>`,
};
let server: Server;
let origin: string;
beforeAll(async () => {
  server = createServer((request, response) => {
    const body = `<!doctype html><meta name="viewport" content="width=device-width">${pages[request.url!] ?? ''}`;
    response.writeHead(200, { 'content-type': 'text/html' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

/** The engines that are installed here. CI has no WebKit in this job. */
const phones = [
  ['ios', webkit, devices['iPhone 13']],
  ['android', chromium, devices['Pixel 7']],
] as const;
describe.each(phones.filter(([, engine]) => existsSync(engine.executablePath())))('%s', (platform, engine, device) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await engine.launch();
  });
  afterAll(() => browser.close());

  async function open(path: string) {
    const context = await browser.newContext(device);
    const page = await context.newPage();
    const keyboard = await phoneKeyboard(context, page, platform);
    await page.goto(origin + path);
    return { page, keyboard, name: page.getByLabel('Name', { exact: true }).last(), close: () => context.close() };
  }

  test('types, corrects and accepts a suggestion where the keys are tapped', async () => {
    const { page, keyboard, name, close } = await open('/field');
    const free = () => page.evaluate(() => innerHeight - visualViewport!.height);
    expect(await free()).toBeCloseTo(0, 0);
    await keyboard.tap(name);
    await keyboard.waitFor('open');
    expect(await free()).toBeGreaterThan(200);
    await keyboard.type('Zoe Mx');
    await keyboard.erase();
    await keyboard.type("é-O'n");
    expect(await name.inputValue()).toBe("Zoe Mé-O'n");
    await keyboard.autocorrect('Müller');
    expect(await name.inputValue()).toBe('Zoe Müller');
    await keyboard.enter();
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    expect(seen).toContain('beforeinput:deleteContentBackward');
    expect(seen).toContain('input:insertReplacementText');
    expect(seen.filter((event) => event === 'keydown:13')).toHaveLength(1);
    if (platform === 'android') {
      expect(seen).toContain('compositionstart');
      expect(new Set(seen.filter((event) => event.startsWith('keydown')))).toEqual(
        new Set(['keydown:229', 'keydown:13']),
      );
    } else expect(seen).toContain('input:insertText');

    await keyboard.hide();
    await keyboard.waitFor('closed');
    expect(await free()).toBeCloseTo(0, 0);
    await keyboard.tap(name);
    await keyboard.waitFor('open');
    await close();
  });

  test('comes for a focus within the tap', async () => {
    const { page, keyboard, close } = await open('/tap');
    await keyboard.tap(page.getByRole('button'));
    await keyboard.waitFor('open');
    await close();
  });

  test.each(['/late', '/message'])('stays away when the focus comes after the tap: %s', async (path) => {
    const { page, keyboard, name, close } = await open(path);
    const button = path === '/late' ? page.getByRole('button') : page.frameLocator('iframe').getByRole('button');
    await keyboard.tap(button);
    await expect.poll(() => name.evaluate((element) => element === document.activeElement)).toBe(true);
    await expect(keyboard.waitFor('open', 500)).rejects.toThrow('brought no keyboard');
    await expect(keyboard.type('a')).rejects.toThrow('shows no keyboard');
    await keyboard.tap(name);
    await keyboard.waitFor('open');
    await close();
  });
});
