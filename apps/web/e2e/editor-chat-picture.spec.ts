import { expect, test, type Page } from '@playwright/test';
import type { EditorContext } from '@ogm/contracts';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { arenaGame, card, cell, choose, creator, middle, openArena, pointAt } from './support/editor-arena';
import { openConversation } from './support/editor-shell';
import { openNewScene } from './support/scene-editor';

// #4444: a message about a thing carries a picture of the game as it is then, which can be taken off.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 60_000 });
test.afterAll(cleanupSceneRoots);

const headers = { 'x-ogm-user-id': 'u1' };
const NAME = 'game-view.webp';
type Sent = { message: string; attachments?: string[]; context: EditorContext };

/** The chat's server, which keeps each picture that comes in and refuses the next one when told to. */
async function chatServer(page: Page) {
  const server = { sent: [] as Sent[], pictures: [] as Buffer[], full: false };
  await page.route('**/api/v1/games/game/conversation/uploads*', (route, request) => {
    if (server.full) return route.fulfill({ status: 429, headers, json: { error: 'conversation_upload_limit' } });
    expect(request.headers()['x-file-name']).toBe(NAME);
    const id = `picture-${server.pictures.push(request.postDataBuffer()!)}`;
    return route.fulfill({
      status: 201,
      headers,
      json: { id, kind: 'image', name: NAME, mime: 'image/webp', bytes: 9 },
    });
  });
  await page.route('**/uploads/picture-*', (route, request) =>
    route.fulfill({ contentType: 'image/webp', body: server.pictures[Number(request.url().split('-').at(-1)) - 1]! }),
  );
  await page.route('**/api/v1/games/game/conversation/messages*', (route, request) => {
    if (request.method() !== 'POST')
      return route.fulfill({ headers, json: { messages: [], nextAfter: 0, takes: ['context'] } });
    const body = request.postDataJSON() as Sent;
    const seq = server.sent.push(body);
    const at = new Date().toISOString();
    const attachments = (body.attachments ?? []).map((id) => ({
      ...{ id, kind: 'image', name: NAME, mime: 'image/webp', bytes: 9, url: `/uploads/${id}` },
    }));
    const none = { stopJobId: null, proposal: null, jobId: null, admissionError: null };
    const turn = { id: `turn_${seq}`, seq, sentAt: at, repliedAt: at, reply: `Answer ${seq}.`, attachments };
    return route.fulfill({ headers, json: { ...body, ...turn, ...none } });
  });
  return server;
}

/** What is in a picture: its shape, and its colours at these places of it. */
const look = (page: Page, picture: Buffer, ...places: (readonly [number, number])[]) =>
  page.evaluate(
    async ([data, at]) => {
      const image = new Image();
      image.src = `data:image/webp;base64,${data}`;
      await image.decode();
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const colors = at.map(([x, y]) =>
        Array.from(context.getImageData(x * image.width, y * image.height, 1, 1).data.slice(0, 3)),
      );
      return { width: image.width, height: image.height, colors };
    },
    [picture.toString('base64'), places] as const,
  );
const near = ([r, g, b]: readonly number[]) => [r, g, b].map((value) => expect.closeTo(value!, -1.3));
const SEAGREEN = near([46, 139, 87]);

const chips = (page: Page) => page.getByLabel('From the editor', { exact: true });
const removePicture = (page: Page) => page.getByRole('button', { name: 'Remove Picture', exact: true });
async function say(page: Page, words: string) {
  const box = page.locator('aiur-composer textarea').filter({ visible: true });
  await box.fill(words);
  await box.press('Enter');
}

test('a message about a goblin carries the arena as it stands, until the picture is taken off', async ({
  page,
}, info) => {
  const touch = info.project.name === 'phone';
  let server!: Awaited<ReturnType<typeof chatServer>>;
  await openArena(page, {}, {}, async (opened) => void (server = await chatServer(opened)));
  const hand = await creator(page, touch);
  await card(page, 'Goblin Brute').click();
  await hand.tap(await cell(page, 2, 4));
  await expect.poll(async () => (await arenaGame(page)).arena?.length).toBe(1);
  await choose(page, 'Select');
  if (!(await arenaGame(page)).selected.length) await hand.tap(await cell(page, 2, 4));
  await expect(chips(page)).toContainText('Goblin Brute');

  /* As the board draws it (editor-chat-context, `picture`): after the thing, 36 by 24 and filled. */
  const chip = chips(page).locator('.ogm-glass-asset-chip').filter({ hasText: 'Picture' });
  await expect(chip.locator('img')).toHaveCSS('width', '36px');
  await expect(chip.locator('img')).toHaveCSS('height', '24px');
  await expect(chip.locator('img')).toHaveCSS('object-fit', 'cover');
  await page.screenshot({ path: info.outputPath('chip.png') });
  expect(server.pictures).toHaveLength(0);

  /* On a desktop the chat that opens takes room from the game. */
  const frame = (await page.locator('.game-frame iframe').boundingBox())!;
  await say(page, 'Make it bigger');
  const chat = page.locator('#edit-chat');
  await expect(chat.getByText('Answer 1.')).toBeVisible();
  expect(server.sent[0]!.attachments).toEqual(['picture-1']);
  const seen = await look(page, server.pictures[0]!, [2.5 / 8, 4.5 / 16], [4.5 / 8, 4.5 / 16]);
  expect(Math.max(seen.width, seen.height)).toBeLessThanOrEqual(768);
  expect(seen.width / seen.height).toBeCloseTo(frame.width / frame.height, 1);
  expect(seen.colors).toEqual([SEAGREEN, near([210, 180, 140])]);
  await expect(chat.getByRole('img', { name: NAME })).toBeVisible();
  await page.screenshot({ path: info.outputPath('sent.png') });

  await removePicture(page).click();
  await expect(removePicture(page)).toHaveCount(0);
  await say(page, 'And slower');
  await expect(chat.getByText('Answer 2.')).toBeVisible();
  expect(server.pictures).toHaveLength(1);
  expect(server.sent[1]).not.toHaveProperty('attachments');

  /* Back for the next message, which goes also where no more pictures are taken. */
  await expect(removePicture(page)).toBeVisible();
  server.full = true;
  await say(page, 'And louder');
  await expect(chat.getByText('Answer 3.')).toBeVisible();
  expect(server.sent[2]).not.toHaveProperty('attachments');
  await expect(chat.getByRole('alert')).toHaveCount(0);
});

test('a message about a gravestone carries the open map', async ({ page }, info) => {
  const touch = info.project.name === 'phone';
  const { cell: on } = await openNewScene(page, ['gravestone']);
  const server = await chatServer(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Set dressing').click();
  await button('Crypt').click();
  const hand = await creator(page, touch);
  await hand.down(await middle(page.locator('.ev').getByRole('button', { name: 'Gravestone', exact: true })));
  if (touch) await expect(page.locator('.ev .overlay .held')).toBeVisible();
  await hand.move(pointAt(await on(6, 7), touch, 'map'));
  await hand.up();
  await openConversation(page);
  /* The page read its history before the answer above was there. */
  await button('Retry history').click();
  await expect(chips(page)).toContainText('Gravestone');
  await expect(removePicture(page)).toBeVisible();
  const map = (await page.getByLabel('Map', { exact: true }).locator('visible=true').first().boundingBox())!;
  await say(page, 'Make this one taller');
  await expect(page.locator('#edit-chat').getByText('Answer 1.')).toBeVisible();
  expect(server.sent[0]).toMatchObject({ attachments: ['picture-1'], context: { scene: 'scene-1' } });
  const seen = await look(page, server.pictures[0]!);
  expect(Math.max(seen.width, seen.height)).toBeLessThanOrEqual(768);
  expect(seen.width / seen.height).toBeCloseTo(map.width / map.height, 1);
});

test('a place tapped in a game that cannot say what is there has its mark in the picture', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'a phone has no point button');
  let server!: Awaited<ReturnType<typeof chatServer>>;
  await openArena(page, {}, {}, async (opened) => void (server = await chatServer(opened)));
  await page.getByRole('button', { name: 'Point at something', exact: true }).click();
  const hand = await creator(page, false);
  await hand.tap(await cell(page, 2, 7));
  await expect(chips(page)).toContainText('Spot');
  await expect(removePicture(page)).toBeVisible();
  await say(page, 'What is this?');
  await expect(page.locator('#edit-chat').getByText('Answer 1.')).toBeVisible();
  const { context } = server.sent[0]!;
  expect(context.pointed).toMatchObject([{ mark: 1, screen: [0.31, 0.47] }]);
  /* Beside the number, in the dot's own blue. */
  const { colors } = await look(page, server.pictures[0]!, [0.31 - 10 / 768, 0.47], [0.5, 0.47]);
  expect(colors[0]![2]).toBeGreaterThan(200);
  expect(colors[1]![2]).toBeLessThan(200);
});
