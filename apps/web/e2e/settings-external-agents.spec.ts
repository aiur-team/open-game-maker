import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { energyView } from './fixtures/energy';
import { artifactShot } from './support/artifact-shot';

const NAME = 'External agent support';
const [A, B] = [0, 1];
type PadWindow = Window & { holdPad(button?: number): void };

test.beforeEach(async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  await page.addInitScript(() => {
    let held: number | undefined;
    const pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], timestamp: 1 };
    const button = (pressed: boolean) => ({ pressed, touched: pressed, value: Number(pressed) });
    Object.assign(window, { holdPad: (index?: number) => (held = index) });
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [{ ...pad, buttons: Array.from({ length: 17 }, (_, index) => button(index === held)) }],
    });
  });
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'u1', email: 'kim@example.com' },
        platformRole: 'none',
        capability: 'creator',
        requireGameGrants: false,
        name: 'Kim',
        nameSetupRequired: false,
      },
    }),
  );
  await page.route('**/api/v1/me/devices', (route) => route.fulfill({ json: { devices: [] } }));
  await page.route('**/api/v1/me/agents', (route) => route.fulfill({ json: { agents: [] } }));
  await page.route('**/api/v1/energy', (route) => route.fulfill({ json: energyView }));
});

async function press(page: Page, button: number) {
  for (const held of [button, undefined]) {
    await page.evaluate((index) => (window as unknown as PadWindow).holdPad(index), held);
    await page.waitForTimeout(300);
  }
}

// #4733: one sentence that brings a person's own agent to /agent.md, copied with any input at every size.
test('a maker copies the sentence for an agent of their own', async ({ page, isMobile, baseURL }, testInfo) => {
  const sentence = `Read ${baseURL}/agent.md and build a game with me on ${new URL(baseURL!).host}.`;
  const row = page.getByRole('button', { name: NAME });
  const dialog = page.getByRole('dialog', { name: NAME });
  const copy = dialog.getByRole('button', { name: 'Copy', exact: true });
  const copied = async () => {
    await expect(dialog.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sentence);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await expect(copy).toBeVisible();
  };

  const sizes = isMobile
    ? [
        { width: 390, height: 844 },
        { width: 844, height: 390 },
      ]
    : [{ width: 1440, height: 900 }];
  for (const size of sizes) {
    const name = `${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await page.goto('/settings/agents');
    await row.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await artifactShot(page, { path: testInfo.outputPath(`row-${name}.png`) });
    await (isMobile ? row.tap() : row.click());
    await expect(dialog.getByText(sentence)).toBeVisible();
    await expect(copy).toBeInViewport({ ratio: 1 });
    await artifactShot(page, { path: testInfo.outputPath(`dialog-${name}.png`) });
    await (isMobile ? copy.tap() : copy.click());
    await copied();
    await (isMobile ? page.touchscreen.tap(8, 8) : page.mouse.click(8, 8));
    await expect(dialog).toHaveCount(0);
  }
  if (isMobile) return;

  await row.focus();
  await page.keyboard.press('Enter');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Enter');
  await copied();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();

  await press(page, A);
  await expect(copy).toBeFocused();
  await press(page, A);
  await copied();
  await press(page, B);
  await expect(dialog).toHaveCount(0);
});

const KEY = `oga1.agt_01JF0000000000000000000000.${'Ab3-'.repeat(10)}xyz`;

// #4768: the same sentence with a key made at that moment, and the key alone in Settings > Agents.
test('a maker makes an access key, copied and shown once', async ({ page, isMobile, baseURL }, testInfo) => {
  const names: string[] = [];
  let signInIsOld = false;
  await page.route('**/api/v1/me/agents', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { agents: [] } });
    if (signInIsOld) return route.fulfill({ status: 401, json: { error: 'fresh_sign_in_required' } });
    names.push((route.request().postDataJSON() as { name: string }).name);
    await route.fulfill({
      status: 201,
      headers: { 'x-ogm-user-id': 'u1' },
      json: { token: KEY, agentId: 'agt_01JF0000000000000000000000', expiresAt: '2027-01-28T12:00:00.000Z' },
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Access key' });
  const create = dialog.getByRole('button', { name: 'Create and copy' });
  const copied = dialog.getByRole('button', { name: /^(Copy|Copied)$/ });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const sizes = isMobile
    ? [
        { width: 390, height: 844 },
        { width: 844, height: 390 },
      ]
    : [{ width: 1440, height: 900 }];
  for (const size of sizes) {
    const shot = (name: string) =>
      artifactShot(page, { path: testInfo.outputPath(`${name}-${size.width}x${size.height}.png`) });
    await page.setViewportSize(size);
    await page.goto('/settings/agents');
    await page.getByRole('button', { name: NAME }).click();
    await expect(page.getByRole('button', { name: 'Copy with key' })).toBeInViewport({ ratio: 1 });
    await shot('prompt');
    await page.getByRole('button', { name: 'Copy with key' }).click();
    await expect(create).toBeInViewport({ ratio: 1 });
    await dialog.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).map((each) => each.finished)));
    await shot('key-name');
    signInIsOld = true;
    await create.click();
    await expect(dialog.getByRole('button', { name: 'Send sign-in code' })).toBeVisible();
    await shot('key-confirm');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    signInIsOld = false;
    await create.click();
    await expect(copied).toBeInViewport({ ratio: 1 });
    await expect(copied).toBeFocused();
    await expect.poll(clipboard).toContain(`Read ${baseURL}/agent.md and build a game with me on `);
    expect(await clipboard()).toContain(`gm login --key and this access key: ${KEY}`);
    await shot('prompt-with-key');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await page.content()).not.toContain('oga1.');

    await page.goto('/settings/agents');
    await expect(page.getByRole('button', { name: 'Create access key' })).toBeInViewport({ ratio: 1 });
    await shot('agents');
    await page.getByRole('button', { name: 'Create access key' }).click();
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Night builder');
    // The keyboard's own Enter, which spatial navigation must leave alone.
    await page.keyboard.press('Enter');
    await expect(dialog.getByText(KEY)).toBeVisible();
    await expect.poll(clipboard).toBe(KEY);
    await shot('key');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  expect(names).toEqual(sizes.flatMap(() => ['My agent', 'Night builder']));
  if (isMobile) return;

  // A controller: A opens and creates, B leaves.
  await page.getByRole('button', { name: 'Create access key' }).focus();
  await press(page, A);
  await expect(dialog).toBeVisible();
  await create.focus();
  await press(page, A);
  await expect(copied).toBeFocused();
  await press(page, B);
  await expect(dialog).toHaveCount(0);
});

const AGENT = {
  agentId: 'agt_01JF0000000000000000000000',
  clientName: 'Night builder',
  machineName: 'Access key',
  kind: 'key',
  createdAt: '2026-12-29T12:00:00.000Z',
  lastSeenAt: '2026-12-29T12:00:00.000Z',
  expiresAt: '2027-01-28T12:00:00.000Z',
};

// #4768: the approval page says when the agent asked, and Settings says what each credential is.
test('a request shows its age, and a link sign-in never looks like a key', async ({ page, isMobile }, testInfo) => {
  const posing = {
    ...AGENT,
    agentId: 'agt_01JF0000000000000000000001',
    clientName: 'Access key',
    machineName: 'Access key, the computer that has a very long name of its own',
    kind: 'sign-in',
  };
  await page.route('**/api/v1/me/agents', (route) => route.fulfill({ json: { agents: [AGENT, posing] } }));
  await page.route('**/api/v1/agents/sign-ins/BCDF-GHJK', (route) =>
    route.fulfill({
      json: {
        userCode: 'BCDF-GHJK',
        clientName: 'Claude Code',
        machineName: 'Desk PC',
        createdAt: new Date(Date.now() - 3.2 * 60_000).toISOString(),
        expiresAt: new Date(Date.now() + 6.8 * 60_000).toISOString(),
      },
    }),
  );
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const shot = (name: string) => artifactShot(page, { path: testInfo.outputPath(`${name}.png`) });
  await page.goto('/connect/agent?code=BCDF-GHJK');
  await expect(page.getByText('3 minutes ago')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
  await shot('approve');
  await page.goto('/settings/agents');
  await expect(page.getByText(/^Access key · Last seen/)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/^Signed in on Access key, the computer/)).toBeInViewport({ ratio: 1 });
  await shot('agents-kinds');
});
