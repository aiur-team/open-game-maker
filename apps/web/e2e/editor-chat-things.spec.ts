import { expect, test } from '@playwright/test';

import { arenaGame, card, cell, choose, creator, openArena } from './support/editor-arena';

// #4482: the chat colours and moves the one thing that is meant, at once, and Undo takes it back.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

const headers = { 'x-ogm-user-id': 'u1' };
type Sent = { requestId: string; message: string; context: { selected?: { mark: number; id: string }[] } };

test('of two goblins the chat makes the tapped one blue, and moves it beside the other', async ({ page }, info) => {
  const touch = info.project.name === 'phone';
  let other = '';
  let seq = 0;
  const reports: unknown[] = [];
  await openArena(page, {}, {}, async (opened) => {
    await opened.route('**/api/v1/games/game/conversation/messages**', (route, request) => {
      if (request.method() !== 'POST') {
        const takes = ['context', 'changes', 'things', 'show'];
        return route.fulfill({ headers, json: { messages: [], nextAfter: 0, takes } });
      }
      const body = request.postDataJSON() as Sent;
      if (request.url().includes('/change')) {
        reports.push(body);
        return route.fulfill({ headers, json: {} });
      }
      const ids = body.context.selected!.map(({ id }) => id);
      const at = new Date().toISOString();
      const none = { stopJobId: null, proposal: null, jobId: null, admissionError: null, changed: null, show: null };
      const turn = { id: `turn_${++seq}`, seq, sentAt: at, repliedAt: at, attachments: [], reply: 'Here you go.' };
      if (body.message.startsWith('where')) {
        const show = [{ ids: [other], canvas: 'arena', label: 'Goblin Scout' }];
        return route.fulfill({ headers, json: { ...body, ...turn, ...none, change: null, show } });
      }
      const step = body.message.includes('blue')
        ? { look: { tint: '#2f6bff' } }
        : { move: true, near: { marks: [2] }, nearId: other };
      const change = [{ who: { marks: [1] }, label: 'Goblin Brute', ids, ...step }];
      return route.fulfill({ headers, json: { ...body, ...turn, ...none, change } });
    });
  });
  const hand = await creator(page, touch);
  const arena = async () => (await arenaGame(page)).arena ?? [];
  /* On a phone the drawer covers the lower rows, on desktop the panel the right columns. */
  const far = touch ? ([5, 4] as const) : ([2, 10] as const);
  for (const [index, [name, at]] of (
    [
      ['Goblin Brute', [2, 4]],
      ['Goblin Scout', far],
    ] as const
  ).entries()) {
    await card(page, name).click();
    await hand.tap(await cell(page, ...at));
    await expect.poll(async () => (await arena()).length).toBe(index + 1);
    await choose(page, 'Select');
    await hand.tap(await cell(page, 3.6, touch ? 4 : 7));
  }
  const [brute, scout] = await arena();
  other = scout!.id;
  await hand.tap(await cell(page, 2, 4));
  await expect.poll(async () => (await arenaGame(page)).selected).toEqual([brute!.id]);

  const box = page.locator('aiur-composer textarea').filter({ visible: true });
  const say = async (words: string) => {
    await box.fill(words);
    await box.press('Enter');
  };
  const chat = page.locator('#edit-chat');
  const undo = chat.getByRole('button', { name: 'Undo', exact: true });
  const tints = async () => (await arena()).map(({ thing }) => thing?.tint);
  const still = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

  await say('make that one blue');
  await expect.poll(tints).toEqual(['#2f6bff', undefined]);
  await expect(chat.getByText('Goblin Brute:')).toBeVisible();
  await expect(undo).toBeInViewport({ ratio: 1 });
  await still('blue');
  await undo.click();
  await expect.poll(tints).toEqual([undefined, undefined]);

  await say('move it beside the scout');
  await expect(chat.getByText('Moved Goblin Brute')).toBeVisible();
  const place = async () => (await arena())[0]!.position;
  const steps = async () => {
    const [x, , z] = await place();
    return Math.max(Math.abs(x - far[0]), Math.abs(z - far[1]));
  };
  await expect.poll(steps).toBeLessThanOrEqual(2);
  expect((await arena())[1]).toEqual(scout);
  await still('moved');
  await undo.click();
  await expect.poll(place).toEqual(brute!.position);
  expect(reports).toMatchObject([
    { changed: [{ did: 'look', ids: [brute!.id] }] },
    { changed: [{ did: 'move', ids: [brute!.id] }] },
  ]);

  /* #4461: a button under the answer rings the one it means, and changes nothing. */
  await say('where is the scout');
  await chat.getByRole('button', { name: 'Goblin Scout' }).click();
  await expect(page.locator('.selring[data-hailed]')).toBeInViewport();
  await still('ringed');
  expect(await arena()).toEqual([brute, scout]);
});
