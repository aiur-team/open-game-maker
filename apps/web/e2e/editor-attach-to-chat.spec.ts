import { expect, test } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { creator, middle } from './support/editor-arena';
import { openNewScene } from './support/scene-editor';

// #3891: what the creator attaches in the editor shows in the game's chat and goes out with the message, once.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 60_000 });
test.afterAll(cleanupSceneRoots);

test('a gravestone on the open scene goes to the chat and out with the message', async ({ page }, info) => {
  const sent: { requestId: string; message: string; view?: object }[] = [];
  const headers = { 'x-ogm-user-id': 'u1' };
  const { cell } = await openNewScene(page, ['gravestone']);
  /* After the editor's own answers, so that this one wins. */
  await page.route('**/api/v1/games/game/conversation/messages*', (route, request) => {
    if (request.method() !== 'POST')
      return route.fulfill({ headers, json: { messages: [], nextAfter: 0, takes: ['panel'] } });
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
  const spot = await cell(8, 7);
  const card = page.locator('.ev').getByRole('button', { name: 'Gravestone', exact: true });
  await hand.down(await middle(card));
  if (info.project.name === 'phone') await expect(page.locator('.ev .overlay .held')).toBeVisible();
  /* A finger holds a card by its middle, under the spot it goes to. */
  await hand.move({ x: spot.x, y: spot.y + (info.project.name === 'phone' ? 39 : 0) });
  await hand.up();

  await button('Attach to the chat').click();
  const chips = page.getByLabel('Tagged assets', { exact: true });
  await expect(chips).toContainText('Gravestone');
  /* The page read its history before the answer above was there. */
  await button('Retry history').click();
  await expect(button('Retry history')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('attached.png') });
  await button('Remove Gravestone').click();
  await expect(chips).toHaveCount(0);
  await button('Minimise').click();
  await button('Attach to the chat').click();
  await expect(chips).toContainText('Gravestone');

  const box = page.locator('aiur-composer textarea').filter({ visible: true });
  await box.fill('Make this one twice as tall');
  await box.press('Enter');
  await expect(page.locator('#edit-chat').getByText('On it.')).toBeVisible();
  await expect(chips).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('sent.png') });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.message).toMatch(/^Asset IDs: \["[^"]*gravestone[^"]*"\]\n\nMake this one twice as tall$/u);
  expect(sent[0]!.view).toEqual({ scene: 'scene-1', panel: expect.stringMatching(/^map\/[a-z-]+$/u) });
});
