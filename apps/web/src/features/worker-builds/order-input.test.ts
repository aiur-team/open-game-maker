import { expect, it } from 'vitest';
import { ACCESS, answer, LOOKALIKE, MALFORMED, OBSERVED, ORDERS } from './order-fixtures';
import { orderInput } from './order-input';

const read = (order: object, game = 'game-a') => orderInput(order, game, ACCESS);
const rows = (order: object) => read(order)?.snapshot.rows;
const queued = (id: string, number = Number(id)) => ({ id, number, title: `Step ${id}`, status: 'queued' });

it('keeps every step in the order given, with its rank', () => {
  const ranks = (order: object) => rows(order)?.map(({ id, rank }) => [id, rank]);
  expect(ranks(ORDERS['needs a later step'])).toEqual([
    ['10', 0],
    ['11', 1],
  ]);
  expect(ranks(ORDERS['changed rank'])).toEqual([
    ['11', 0],
    ['10', 1],
  ]);
});

it('keeps a step and the reference when its prerequisite is not in the answer, and does not call it readable', () => {
  const waves = [{ index: 1, tickets: ['10', '11'] }];
  for (const order of [ORDERS['prerequisite left out'], { ...ORDERS['prerequisite left out'], waves }]) {
    expect(rows(order)).toMatchObject([{ id: '10', needs: ['11'] }]);
    expect(read(order)?.reader.readable).toEqual(['10']);
  }
});

it('passes a loop on instead of refusing it', () => {
  expect(rows(ORDERS.loop)?.map(({ needs }) => needs)).toEqual([['11'], ['10']]);
});

it('says a step needs nothing only when the document lists dependencies and all its sources are known', () => {
  const needs = (order: object) => rows(order)?.map((row) => row.needs);
  expect(needs(answer([queued('10'), queued('11')]))).toEqual([null, null]);
  expect(needs(ORDERS['changed rank'])).toEqual([[], ['11']]);
  const sources = { ...ORDERS['changed rank'].sources, pack: { status: 'unknown' } };
  expect(needs({ ...ORDERS['changed rank'], sources })).toEqual([null, ['11']]);
});

it('takes a step without a ticket yet as an open one at the end of the plan', () => {
  const input = read(answer([{ ...queued('10'), needs: [], unfiled: ['Compose the music'] }, queued('11')]));
  const music = '10 Compose the music';
  expect(input?.snapshot.rows).toMatchObject([
    { id: '10', needs: [music] },
    { id: '11', needs: null },
    { id: music, rank: 2, needs: null, closed: false },
  ]);
  expect(input?.reader.readable).toEqual(['10', '11', music]);
  expect(input?.document.tickets.map(({ id }) => id)).toEqual(['10', '11']);
});

it('keeps what a step needs, and that it also needs something outside the list', () => {
  const step = (said: object) => ({ ...queued('10'), ...said });
  const needs = (said: object) => rows(answer([step(said), queued('11')]))?.[0]?.needs;
  expect(needs({ needs: ['11'], outside: true })).toEqual(['11', 'outside this list']);
  expect(needs({ needs: [], outside: true })).toEqual(['outside this list']);
  // Without a list nothing is known, whatever else is said.
  expect(needs({ outside: true })).toBeNull();
});

it("takes OGM's own word on what a step needs and how it ended, and hands on no merge as evidence", () => {
  const input = read(
    answer([
      { ...queued('10'), needs: ['11', '12'] },
      { ...queued('11'), status: 'failed', needs: [], closed: true, merged: true },
      { ...queued('13'), needs: 'broken' },
    ]),
  );
  expect(input?.snapshot.rows.map(({ needs, closed }) => [needs, closed])).toEqual([
    [['11', '12'], false],
    [[], true],
    [null, false],
  ]);
  expect(input?.own.get('11')?.facts).toEqual({
    closed: 'yes',
    landed: 'unknown',
    live: 'unknown',
  });
  expect(input?.snapshot.evidence).toBeUndefined();
});

it('hands on what the server says landed and is live, as seen when the plan was read', () => {
  const step = (id: string, said: object) => ({ ...queued(id), closed: true, needs: [], ...said });
  const input = read(
    answer([
      step('10', { landed: true, live: true }),
      step('11', { landed: true, live: false }),
      step('12', { landed: true }),
      step('13', {}),
    ]),
  );
  const { project, revision, grant, observedMs } = input!.snapshot;
  expect(input?.snapshot.evidence).toEqual({
    project,
    revision,
    grant,
    observedMs,
    landed: ['10', '11', '12'],
    live: ['10'],
  });
});

it('never takes 11 and team/11 for one step', () => {
  const input = read(LOOKALIKE);
  expect(input?.snapshot.rows).toEqual([
    { id: 'team/11', rank: 0, needs: [], closed: true },
    { id: '11', rank: 1, needs: [], closed: false },
    { id: '10', rank: 2, needs: ['11'], closed: false },
  ]);
  expect(input?.reader.readable).toEqual(['team/11', '11', '10']);
  // Without 11 itself, team/11 does not stand in for it.
  const tickets = LOOKALIKE.tickets.filter(({ id }) => id !== '11');
  const waves = [{ index: 1, tickets: tickets.map(({ id }) => id) }];
  const absent = read({ ...LOOKALIKE, tickets, waves });
  expect(absent?.snapshot.rows.at(-1)).toMatchObject({ id: '10', needs: ['11'] });
  expect(absent?.reader.readable).toEqual(['team/11', '10']);
});

it('keeps a group and its work apart when they share a ticket number', () => {
  const order = answer([queued('group', 11), queued('work', 11)]);
  expect(rows(order)?.map(({ id }) => id)).toEqual(['group', 'work']);
});

it.each([
  ['done', 'yes', true],
  ['closed', 'yes', true],
  ['not_planned', 'yes', true],
  ['running', 'no', false],
  ['failed', 'unknown', undefined],
  ['unknown', 'unknown', undefined],
  ['a new word', 'unknown', undefined],
])('takes no merge, release or playable build from the status %s', (status, closed, sent) => {
  const input = read(answer([{ ...queued('11'), status }]));
  expect(input?.own.get('11')?.facts).toEqual({
    closed,
    landed: 'unknown',
    live: 'unknown',
  });
  expect(input?.snapshot.rows[0]?.closed).toBe(sent);
  expect(input?.snapshot.evidence).toBeUndefined();
});

it('says when the tracker was read, not when the answer was written, and compares nothing without a time', () => {
  expect(read(ORDERS['needs a later step'])?.snapshot.observedMs).toBe(Date.parse(OBSERVED));
  expect(read(ORDERS['old copy'])?.snapshot.observedMs).toBe(Date.parse('2026-11-01T00:00:00Z'));
  const sources = { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } };
  expect(read(answer([], [], { generated_at: 'yesterday', sources }))).toBeUndefined();
});

it('takes the access the plan was read under from the plan, never from the reader', () => {
  const input = orderInput(ORDERS.loop, 'game-a', 'access-2');
  expect([input?.snapshot.grant, input?.reader.grant]).toEqual([ACCESS, 'access-2']);
  expect(read({ ...ORDERS.loop, access_generation: undefined })).toBeUndefined();
});

it('gives an order a new revision when anything compared changes, not when it is read again', () => {
  const revision = (order: object, game?: string) => read(order, game)?.snapshot.revision;
  const first = answer([queued('10')], [], { root: { plan_version: 3 } });
  const changed = (step: object) => ({ ...first, tickets: [{ ...queued('10'), ...step }] });
  expect(revision({ ...first, generated_at: '2026-12-29T13:00:00Z' })).toBe(revision(first));
  const revisions = [
    revision(first),
    revision(first, 'game-b'),
    revision({ ...first, root: { plan_version: 4 } }),
    revision(changed({ needs: [] })),
    revision(changed({ closed: true })),
    revision({ ...first, edges: [{ kind: 'gates', from: '10', to: 'art' }] }),
    revision(ORDERS['needs a later step']),
    revision(ORDERS['changed rank']),
  ];
  expect(new Set(revisions).size).toBe(revisions.length);
});

it('keeps the gates a step waits for on our side, also one that is not in the answer', () => {
  const edges = ['art', 'gone'].map((to) => ({ kind: 'gates', from: '10', to }));
  const input = read(answer([queued('10')], edges, { gates: [{ key: 'art', status: 'open' }] }));
  expect(input?.own.get('10')?.holds).toEqual([
    { key: 'art', status: 'open' },
    { key: 'gone', status: 'unknown' },
  ]);
  expect(input?.snapshot.rows[0]?.needs).toBeNull();
});

it('scopes the same ticket number to its game', () => {
  const pins = ['game-a', 'game-b'].map((game) => read(ORDERS.loop, game));
  expect(pins.map((input) => [input?.snapshot.project, input?.reader.project])).toEqual([
    ['game-a', 'game-a'],
    ['game-b', 'game-b'],
  ]);
});

it.each(Object.entries(MALFORMED))('gives nothing for %s', (_name, order) => {
  expect(read(order)).toBeUndefined();
});
