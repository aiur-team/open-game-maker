import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

type Size = { width: number; height: number };
type KeyboardKind = 'email' | 'multiline' | 'numeric';

async function inspectKeys(keyboard: Locator, size: Size, mode: string) {
  const keys = await keyboard.evaluate((dialog) => {
    const sheet = dialog.getBoundingClientRect();
    return [...dialog.querySelectorAll('button')].map((button) => {
      const box = button.getBoundingClientRect();
      return {
        key: button.textContent,
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        clipped:
          box.left < sheet.left ||
          box.top < sheet.top ||
          box.right > sheet.right ||
          box.bottom > sheet.bottom ||
          button.scrollWidth > button.clientWidth + 1 ||
          button.scrollHeight > button.clientHeight + 1,
      };
    });
  });
  expect(keys.length).toBeGreaterThan(0);
  return keys
    .filter(
      (key) =>
        key.left < 0 ||
        key.top < 0 ||
        key.right > size.width ||
        key.bottom > size.height ||
        key.width < 44 ||
        key.height < 44 ||
        key.clipped,
    )
    .map((key) => ({ mode, ...key }));
}

async function expectLastCharacterVisible(value: Locator) {
  await expect
    .poll(() =>
      value.evaluate((output) => {
        const text = output.firstChild;
        if (!(text instanceof Text) || !text.length || !output.parentElement) return false;
        const range = document.createRange();
        range.setStart(text, text.length - 1);
        range.setEnd(text, text.length);
        const character = range.getBoundingClientRect();
        const preview = output.parentElement.getBoundingClientRect();
        return (
          character.left >= preview.left &&
          character.top >= preview.top &&
          character.right <= preview.right &&
          character.bottom <= preview.bottom
        );
      }),
    )
    .toBe(true);
}

async function checkKeyboard(page: Page, size: Size, kind: KeyboardKind, hasTouch: boolean, textScale = 1) {
  await page.setViewportSize(size);
  await page.goto('/signin?next=%2Fall');
  if (textScale !== 1)
    await page.evaluate(
      (scale) => document.documentElement.style.setProperty('--ogm-text-scale', String(scale)),
      textScale,
    );
  const field = kind === 'email' ? page.getByRole('textbox', { name: 'Email' }) : page.locator('#keyboard-test-field');
  if (kind !== 'email') {
    await page.evaluate((numeric) => {
      const input = document.createElement(numeric ? 'input' : 'textarea');
      input.id = 'keyboard-test-field';
      /* A bare field is wider than a small phone in large text, and would widen the page under the keyboard. */
      input.style.maxWidth = '100%';
      if (numeric) input.inputMode = 'numeric';
      document.body.append(input);
    }, kind === 'numeric');
  }
  const initialValue =
    kind === 'multiline' ? 'One\nTwo\nThree\nFour\nFive' : kind === 'email' ? `${'a'.repeat(30)}@example.com` : '';
  if (initialValue) await field.fill(initialValue);
  await field.focus();
  await field.evaluate((input) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(event, 'ogmGamepad', { value: true });
    input.dispatchEvent(event);
  });

  const keyboard = page.getByRole('dialog', { name: kind === 'numeric' ? 'Numeric keyboard' : 'Keyboard' });
  await expect(keyboard).toBeVisible();
  const value = keyboard.locator('.controller-keyboard-value output');
  const problems = await inspectKeys(keyboard, size, kind === 'numeric' ? 'numeric' : 'letters');
  if (kind !== 'numeric') {
    await keyboard.getByRole('button', { name: 'Shift' }).click();
    problems.push(...(await inspectKeys(keyboard, size, 'uppercase')));
    await keyboard.getByRole('button', { name: 'Symbols' }).click();
    problems.push(...(await inspectKeys(keyboard, size, 'symbols')));
  }
  expect(problems).toEqual([]);

  if (initialValue) {
    await expect(value).toHaveText(initialValue);
    await expectLastCharacterVisible(value);
    if (size.width <= 390) {
      await value.evaluate((output) => {
        output.parentElement?.scrollTo(0, 0);
      });
      await page.setViewportSize({ ...size, width: size.width - 1 });
      await expectLastCharacterVisible(value);
      await page.setViewportSize(size);
    }
  }
  if (size.width <= 390 && kind !== 'numeric') {
    await keyboard.getByRole('button', { name: '3', exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(keyboard.getByRole('button', { name: '8', exact: true })).toBeFocused();
  }
  await keyboard.getByRole('button', { name: '1', exact: true }).click();
  await expect(value).toHaveText(`${initialValue}1`);
  await expectLastCharacterVisible(value);
  const deleteKey = keyboard.getByRole('button', { name: 'Delete' });
  await deleteKey.click();
  await expect(value).toHaveText(initialValue);
  if (kind === 'multiline') await keyboard.getByRole('button', { name: 'New line' }).click();
  await deleteKey.focus();
  const done = keyboard.getByRole('button', { name: 'Done' });
  await page.keyboard.press('Tab');
  await expect(done).toBeFocused();
  if (hasTouch) await done.tap();
  else await page.keyboard.press('Enter');
  await expect(keyboard).toHaveCount(0);
  await expect(field).toHaveValue(kind === 'multiline' ? `${initialValue}\n` : initialValue);
}

for (const phone of [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
]) {
  test(`controller keyboard fits every key at ${phone.width}x${phone.height}`, async ({ page, hasTouch }) => {
    test.setTimeout(120_000);
    await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
    await installAuthRoutes(page);
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
    });

    for (const kind of ['email', 'multiline', 'numeric'] as const) {
      await test.step(`${kind} at ${phone.width}x${phone.height}`, () => checkKeyboard(page, phone, kind, hasTouch));
    }
    await test.step(`multiline at ${phone.width}x${phone.height} with larger text`, () =>
      checkKeyboard(page, phone, 'multiline', hasTouch, 2));
    if (phone.width === 390) {
      await test.step('multiline at 441x740', () =>
        checkKeyboard(page, { width: 441, height: 740 }, 'multiline', hasTouch));
    }
    for (const size of [
      { width: 640, height: 480 },
      { width: 752, height: 560 },
      { width: 1280, height: 800 },
    ]) {
      await test.step(`email at ${size.width}x${size.height}`, () => checkKeyboard(page, size, 'email', hasTouch));
    }
  });
}

test('large multiline keyboard fits with wider fallback text', async ({ page, hasTouch }) => {
  test.setTimeout(120_000);
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
  await installAuthRoutes(page);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
  });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.controller-keyboard-actions > button { font-family: monospace; letter-spacing: 1px; }';
      document.head.append(style);
    });
  });

  for (const size of [
    { width: 360, height: 740 },
    { width: 390, height: 844 },
  ]) {
    await test.step(`multiline at ${size.width}x${size.height}`, () =>
      checkKeyboard(page, size, 'multiline', hasTouch, 2));
  }
});
