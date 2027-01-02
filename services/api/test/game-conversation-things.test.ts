import { expect, it, vi } from 'vitest';

import { createHeadlessConversation } from '../src/game-conversation/headless.js';
import { creator, ids, setup as setupDesign } from './design-route-fixtures.js';
import { asUser } from './helpers.js';

// #4482: the chat changes one placed thing, a kind or a tag with the editor's own actions.
const path = `/api/v1/games/${ids.game}/conversation/messages`;
const context = {
  ...{ v: 1, rev: 0, build: ids.build, mode: 'edit' },
  selected: [{ mark: 1, canvas: 'arena', id: 'p2', kind: 'imp' }],
  names: { imp: 'Imp' },
} as const;
const blue = [{ who: { marks: [1] }, look: { tint: '#2f6bff' } }];

async function setup(change: unknown = blue) {
  const { app, deps } = await setupDesign();
  const run = vi.fn(async (prompt: string) => ({ text: JSON.stringify({ reply: 'Blue.', change }), prompt }));
  deps.config.gameConversationEnabled = true;
  deps.config.gameConversationChanges = true;
  deps.gameConversation = createHeadlessConversation({
    transports: [{ name: 'fake', run }],
    facts: async () => ({ title: 'Example' }),
    charge: vi.fn(),
    log: vi.fn(),
  });
  const post = (url: string, body: object) =>
    app.request(url, {
      method: 'POST',
      headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const send = async (over: object = {}) =>
    (
      await post(`${path}?branch=main`, {
        requestId: 'a',
        message: 'make that one blue',
        context,
        changes: true,
        ...over,
      })
    ).json();
  const report = (id: string, body: object) => post(`${path}/${id}/change?branch=main`, body);
  return { run, send, report };
}

it('keeps one step for the marked thing, with the id it had, only for a page that can make it', async () => {
  const { run, send } = await setup();
  const turn = await send({ things: true });
  expect(turn.change).toEqual([{ ...blue[0], label: 'Imp', ids: ['p2'] }]);
  expect(run.mock.calls[0]![0]).toContain('Placed things change at once too.');

  const older = await setup();
  expect((await older.send()).change ?? []).toEqual([]);
  expect(older.run.mock.calls[0]![0]).not.toContain('Placed things');
});

it('puts copies beside another selected thing by its id', async () => {
  const two = { ...context, selected: [...context.selected, { mark: 2, canvas: 'arena', id: 'door', kind: 'gate' }] };
  const { send } = await setup([{ copy: { times: 2 }, who: { marks: [1] }, near: { marks: [2] } }]);
  expect((await send({ things: true, context: two })).change).toMatchObject([{ ids: ['p2'], nearId: 'door' }]);
});

// #4467: "make 1 like 2" about things pointed at in the running game: the numbers are the pointed ones.
it('reads a mark from what was pointed at, which the prompt calls "this"', async () => {
  const pointed = {
    ...{ v: 1, rev: 0, build: ids.build, mode: 'edit' },
    pointed: [
      { mark: 1, spot: [2, 0, 3], screen: [0.25, 0.5] },
      { mark: 2, canvas: 'arena', id: 'p7', kind: 'imp' },
    ],
    names: { imp: 'Imp' },
  };
  const { run, send } = await setup([{ who: { marks: [2] }, remove: true }]);
  expect((await send({ things: true, context: pointed })).change).toMatchObject([{ ids: ['p7'], label: 'Imp' }]);
  expect(run.mock.calls[0]![0]).toContain('mean "pointed" where there is one');
});

it('keeps nothing for a mark that was not selected, or for a step beside another', async () => {
  expect((await (await setup([{ who: { marks: [2] }, remove: true }])).send({ things: true })).change).toEqual([]);
  expect(
    (await (await setup([...blue, { who: { kind: 'imp' }, remove: true }])).send({ things: true })).change,
  ).toEqual([]);
});

it('takes one report of what the step did, and no report of settings', async () => {
  const { send, report } = await setup();
  const turn = await send({ things: true });
  expect((await report(turn.id, { changed: [{ control: 'hero.speed', from: 1, to: 2 }] })).status).toBe(409);
  const did = { did: 'look', ids: ['p2'], field: 'tint', to: '#2f6bff' };
  const reported = await report(turn.id, { changed: [did] });
  expect(reported.status).toBe(200);
  expect((await reported.json()).changed).toEqual([did]);
});

it('moves a thing only beside another selected one', async () => {
  const two = { ...context, selected: [...context.selected, { mark: 2, canvas: 'arena', id: 'door', kind: 'gate' }] };
  const there = { move: true, who: { marks: [1] }, near: { marks: [2] } };
  const { run, send } = await setup([there]);
  expect((await send({ things: true, context: two })).change).toMatchObject([{ ids: ['p2'], nearId: 'door' }]);
  expect(run.mock.calls[0]![0]).toContain('"move": true');
  const nowhere = await setup([{ move: true, who: { marks: [1] } }]);
  expect((await nowhere.send({ things: true, context: two })).change).toEqual([]);
});
