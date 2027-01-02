import { expect, it } from 'vitest';

import { insertJob, NOW } from './budget/fixture.js';
import { creator, ids } from './design-route-fixtures.js';
import { context, faster, path, proposal, setup } from './game-conversation-change-fixtures.js';
import { asUser } from './helpers.js';

const speed = { control: 'hero.speed', suggest: 4 };
const chief = { mark: 1, canvas: 'arena', id: 'foe-1', kind: 'chief' };
const names = { chief: 'Goblin Chief' };
const asked = (message: string, over: object = {}) => ({ message, show: true, ...over });

// #4461: "where do I change that?" ended in words.
it('keeps the buttons of an answer that points, and has them after a reload', async () => {
  const show = [speed, { marks: [1] }, { panel: 'hero/moves' }];
  const { app, run, send } = await setup({ reply: 'Try a faster hero.', show });
  const turn = await (await send(asked('He is so slow', { context: { ...context, selected: [chief], names } }))).json();
  expect(turn).toMatchObject({
    change: null,
    show: [
      { ...speed, label: 'Speed' },
      { ids: ['foe-1'], canvas: 'arena', label: 'Goblin Chief' },
      { panel: 'hero/moves', label: 'Moves' },
    ],
  });
  expect(run.mock.calls[0]![0]).toContain('"step":0.5,"panel":"hero/moves"}');
  expect(run.mock.calls[0]![0]).toContain('{"panel":"hero/moves","label":"Moves"}');
  const history = await (await app.request(`${path}?branch=main`, { headers: asUser(creator.userId) })).json();
  expect(history.messages).toEqual([turn]);
});

// A button that opens nothing is worse than none.
it.each([
  ['a setting that is not declared', { control: 'admin.x' }],
  ['a setting that no panel has', { control: 'other.n1' }],
  ['a value outside its range', { control: 'hero.speed', suggest: 9 }],
  ['a value of another kind', { control: 'hero.speed', suggest: 'fast' }],
  ['a thing with no such number', { marks: [4] }],
  ['a panel that is not there', { panel: 'hero/hats' }],
])('leaves out %s and keeps the rest of the answer', async (_name, wrong) => {
  const { run, send } = await setup({ reply: 'In Moves.', show: [wrong, speed] });
  const turn = await (await send(asked('Where?', { context: { ...context, selected: [chief] } }))).json();
  expect(turn).toMatchObject({ reply: 'In Moves.', show: [{ ...speed, label: 'Speed' }] });
  expect(run).toHaveBeenCalledOnce();
});

it('has no buttons beside a change or work, nor for a page that cannot show them', async () => {
  const show = [speed];
  const beside = async (answer: object, over: object = {}) => {
    const { run, send } = await setup({ reply: 'Yes.', show, ...answer });
    return { turn: await (await send(asked('Where?', over))).json(), prompt: run.mock.calls[0]![0] };
  };
  expect((await beside({ change: faster })).turn).toMatchObject({ show: null, change: [{ control: 'hero.speed' }] });
  expect((await beside({ proposal })).turn.show).toBeNull();
  const old = await beside({}, { show: undefined });
  expect(old.turn.show).toBeNull();
  expect(old.prompt).not.toContain('PANELS');
});

it('suggests switching something off, and keeps the value where a setting is named twice', async () => {
  const show = [speed, { control: 'hero.speed' }, { control: 'hero.glow', suggest: false }];
  const { send } = await setup({ reply: 'Without the glow?', show });
  expect((await (await send(asked('Too bright'))).json()).show).toEqual([
    { ...speed, label: 'Speed' },
    { control: 'hero.glow', suggest: false, label: 'Glow' },
  ]);
  const filled = await setup({ reply: 'In Moves.', show: [{ control: 'hero.speed', suggest: false }] });
  expect((await (await filled.send(asked('Where?'))).json()).show).toEqual([{ control: 'hero.speed', label: 'Speed' }]);
});

it('has no buttons in a task’s chat', async () => {
  const { deps, run, send } = await setup({ reply: 'In Moves.', show: [speed] });
  const ended = { terminalAt: NOW.toISOString(), releasedAt: NOW.toISOString() };
  insertJob(deps, { id: 'j_done', gameId: ids.game, creatorId: creator.userId, state: 'done', ...ended });
  const turn = await (await send(asked('Where?'), 'branch=main&job=j_done')).json();
  expect(turn).toMatchObject({ reply: 'In Moves.', show: null });
  expect(run.mock.calls[0]![0]).not.toContain('PANELS');
});
