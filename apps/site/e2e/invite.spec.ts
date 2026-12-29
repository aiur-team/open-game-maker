import { expect, test, type Page } from '@playwright/test';

import { serveSite, withPage } from './serve-site.js';

let site: Awaited<ReturnType<typeof serveSite>>;
test.beforeAll(async () => {
  site = await serveSite();
});
test.afterAll(() => site.close());

/** Without the drifting colours behind the page, which take a machine without a GPU most of its time. */
const still = (width: number, height: number) => ({ viewport: { width, height }, reducedMotion: 'reduce' as const });

/** Open the page with a stand-in for Netlify, which answers a POST to `/`; `answers` holds one status per request. */
async function open(page: Page, answers: (number | 'never')[]): Promise<URLSearchParams[]> {
  const sent: URLSearchParams[] = [];
  await page.route(`${site.origin}/`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent.push(new URLSearchParams(route.request().postData() ?? ''));
    const status = answers[sent.length - 1]!;
    if (status !== 'never') await route.fulfill({ status, body: '' });
  });
  await page.goto(site.origin, { waitUntil: 'load' });
  return sent;
}

for (const engine of ['chromium', 'webkit'] as const) {
  for (const [width, height] of [
    [390, 844],
    [320, 568],
    [1440, 900],
  ] as const) {
    test(`asks for an invite by keyboard, in ${engine} at ${width}x${height}`, () =>
      withPage(engine, still(width, height), async (page) => {
        const sent = await open(page, [200]);
        await page.getByRole('link', { name: 'Request access.' }).click();
        const email = page.getByRole('textbox', { name: 'Email' });
        await expect(email).toBeInViewport({ ratio: 1 });
        for (const part of [email, page.getByRole('button', { name: 'Request an invite' })]) {
          const box = (await part.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
        await expect(email).toHaveAttribute('autocomplete', 'email');
        expect(await email.evaluate((input) => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(
          16,
        );
        await page.locator('#invite').screenshot({ path: test.info().outputPath('form.png') });

        await email.focus();
        await page.keyboard.type(' someone@example.com');
        await page.keyboard.press('Enter');
        await expect(page.getByRole('status')).toHaveText('Request sent.');
        await expect(page.locator('#invite form')).toBeHidden();
        await expect(page.getByRole('heading', { name: 'Request an Invite' })).toBeVisible();
        await page.locator('#invite').screenshot({ path: test.info().outputPath('sent.png') });
        expect(sent.map((body) => [...body])).toEqual([
          [
            ['form-name', 'invite-request'],
            ['bot-field', ''],
            ['email', 'someone@example.com'],
          ],
        ]);
        expect(new URL(page.url()).pathname).toBe('/');
      }));
  }

  test(`says what is wrong and lets the visitor try again, in ${engine}`, () =>
    withPage(engine, still(390, 844), async (page) => {
      await page.addInitScript(() => {
        const timeout = AbortSignal.timeout.bind(AbortSignal);
        AbortSignal.timeout = (ms) => timeout(ms / 20);
      });
      const sent = await open(page, [404, 'never', 200]);
      const email = page.getByRole('textbox', { name: 'Email' });
      const button = page.getByRole('button', { name: 'Request an invite' });
      const error = page.locator('#invite-error');
      for (const wrong of ['', 'someone', 'someone@example', 'some one@example.com']) {
        await email.fill(wrong);
        await button.click();
        await expect(error).toHaveText('Enter a valid email.');
        await expect(email).toBeFocused();
        await expect(email).toHaveAttribute('aria-invalid', 'true');
      }
      await page.locator('#invite').screenshot({ path: test.info().outputPath('error.png') });
      expect(sent).toHaveLength(0);

      await email.fill('someone@example.com');
      await expect(error).toBeEmpty();
      /* Refused, then no answer at all. */
      for (const requests of [1, 2]) {
        /* A second press while the first is on its way sends nothing more. */
        await button.dblclick();
        await expect(error).toHaveText('Not sent. Try again.');
        expect(sent).toHaveLength(requests);
        await expect(button).toBeFocused();
        await expect(email).toHaveValue('someone@example.com');
      }
      await button.click();
      await expect(page.getByRole('status')).toHaveText('Request sent.');
    }));
}
