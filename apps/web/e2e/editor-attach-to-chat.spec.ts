import { expect, test } from '@playwright/test';
import type { EditorContext } from '@ogm/contracts';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { creator, middle, pointAt } from './support/editor-arena';
import { closesChat, openConversation } from './support/editor-shell';
import { openNewScene } from './support/scene-editor';

// #3891, #4429: what the creator attaches in the editor goes out with one message. What is selected goes with every one.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 60_000 });
test.afterAll(cleanupSceneRoots);

test('the second of two gravestones goes to the chat and out with the message', async ({ page }, info) => {
  const sent: { requestId: string; message: string; context?: EditorContext }[] = [];
  const headers = { 'x-ogm-user-id': 'u1' };
  const { cell } = await openNewScene(page, ['gravestone']);
  /* After the editor's own answers, so that this one wins. */
  await page.route('**/api/v1/games/game/conversation/messages*', (route, request) => {
    if (request.method() !== 'POST')
      return route.fulfill({ headers, json: { messages: [], nextAfter: 0, takes: ['context'] } });
    const body = request.postDataJSON() as (typeof sent)[number];
    sent.push(body);
    const at = new Date().toISOString();
    const turn = { ...body, id: 'turn_1', seq: 1, sentAt: at, reply: 'On it.', repliedAt: at };
    const rest = { proposal: null, jobId: null, admissionError: null, stopJobId: null, attachments: [] };
    return route.fulfill({ headers, json: { ...turn, ...rest } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Set dressing').click();
  await button('Crypt').click();
  const hand = await creator(page, info.project.name === 'phone');
  const card = page.locator('.ev').getByRole('button', { name: 'Gravestone', exact: true });
  const chosen = page.getByLabel('From the editor', { exact: true });
  /* Two of the same, so that only the thing itself says which one is meant. The last one placed is selected. */
  for (const spot of [await cell(6, 7), await cell(8, 7)]) {
    await hand.down(await middle(card));
    if (info.project.name === 'phone') await expect(page.locator('.ev .overlay .held')).toBeVisible();
    await hand.move(pointAt(spot, info.project.name === 'phone', 'map'));
    await hand.up();
    await expect(button('Attach to the chat')).toBeVisible();
  }

  await button('Attach to the chat').click();
  const chips = page.getByLabel('Tagged assets', { exact: true });
  await expect(chips).toContainText('Gravestone');
  /* The bar keeps it for the words, and the game stays in view. */
  await expect(page.getByRole('button', { name: closesChat })).toHaveCount(0);
  await expect(button('Send tagged assets')).toBeVisible({ visible: info.project.name !== 'phone' });
  const box = page.locator('aiur-composer textarea').filter({ visible: true });
  await openConversation(page);
  /* The page read its history before the answer above was there. */
  await button('Retry history').click();
  await expect(button('Retry history')).toHaveCount(0);
  /* It is attached and selected, and shows once. The two steps and its picture (#4444) show beside it. */
  await expect(chosen).toHaveText('2 changesPicture');
  await page.screenshot({ path: info.outputPath('attached.png') });
  await button('Remove Gravestone').click();
  await expect(chips).toHaveCount(0);
  await expect(chosen).toContainText('Gravestone');
  await page.getByRole('button', { name: closesChat }).click();
  await button('Attach to the chat').click();
  await expect(chips).toContainText('Gravestone');

  await box.fill('Make this one twice as tall');
  await box.press('Enter');
  await expect(page.locator('#edit-chat').getByText('On it.')).toBeVisible();
  await expect(chips).toHaveCount(0);
  await expect(chosen).toContainText('Gravestone');
  await page.screenshot({ path: info.outputPath('sent.png') });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.message).toMatch(/^Asset IDs: \["[^"]*gravestone[^"]*"\]\n\nMake this one twice as tall$/u);
  expect(sent[0]!.context).toMatchObject({
    mode: 'edit',
    panel: expect.stringMatching(/^map\/[a-z-]+$/u),
    scene: 'scene-1',
    selected: [{ canvas: 'scene', kind: expect.stringContaining('gravestone'), at: [8, 7, 0] }],
  });
  expect(sent[0]!.context!.selected).toHaveLength(1);
});
