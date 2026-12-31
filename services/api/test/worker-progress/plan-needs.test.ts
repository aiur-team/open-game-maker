import { MAX_PLAN_STEPS } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { ids, ticket, REQUEST, STEP, FINISHED, ISSUES, setup, type Filed } from './planned-game.js';

// An outside agent's plan has an order, and the plan's answer said nothing of it (#4797).
it('says which steps a step waits for, and leaves that out when it does not know', async () => {
  const step = (key: string, dependsOn: string[]) => ({ ...ticket(key, ['It works']), dependsOn });
  const handedIn: Filed = {
    ...STEP,
    id: 'j_outside',
    kind: 'new_game',
    key: null,
    worker: 'external',
    plan: {
      ...STEP.plan,
      tickets: [
        step('art', []),
        step('level', ['art']),
        { ...step('music', []), title: 'Compose the music' },
        step('boss', ['level', 'music']),
        step('credits', ['level', 'typo']),
      ],
    },
    // `music` is not filed yet, nothing knows `typo`, and a later revision of the plan dropped `old`.
    issues: [
      ['new-game', 59],
      ['level', 62],
      ['art', 63],
      ['boss', 64],
      ['old', 70],
      ['credits', 71],
    ],
  };
  const { get } = await setup([handedIn], { ...ISSUES, 63: FINISHED });
  const { tickets } = (await get('/build-order/plan')).body;
  const said = tickets.map(({ id, needs, unfiled, outside }: Record<string, unknown>) => [id, needs, unfiled, outside]);
  expect(said).toEqual([
    ['62', ['63'], undefined, undefined],
    ['63', [], undefined, undefined],
    ['64', ['62'], ['Compose the music'], undefined],
    ['70', undefined, undefined, undefined],
    ['71', undefined, undefined, undefined],
  ]);
  // A step an outside agent planned reads the same on its own page.
  expect((await get('/tickets/63/detail')).body.status).toBe('closed');
});

// #4883: whoever sees this game may not be allowed to see where the other ticket is.
it('says nothing of a prerequisite in another repository but that there is one', async () => {
  const step = (key: string, dependsOn: string[], title: string) => ({
    ...ticket(key, ['It works']),
    dependsOn,
    title,
  });
  const steps = (hidden: string[]): Filed => ({
    ...STEP,
    id: 'j_outside',
    kind: 'new_game',
    key: null,
    worker: 'external',
    plan: {
      ...STEP.plan,
      tickets: [
        step('art', [], 'Paint'),
        ...hidden.map((key) => step(key, [], `Title of ${key}`)),
        step('level', ['art', ...hidden], 'Level'),
      ],
    },
    issues: [
      ['level', 62],
      ['art', 63],
    ],
  });
  const plan = async (hidden: string[]) => {
    const { deps, get } = await setup([steps(hidden)]);
    hidden.forEach((key, index) =>
      deps.db
        .insert(schema.jobTickets)
        .values({ jobId: 'j_outside', key, issueNumber: 48_151 + index, repo: 'hidden-owner/hidden-repo', sig: 's' })
        .run(),
    );
    expect((await get('/build-order/plan', ids.other)).status).toBe(404);
    return (await get('/build-order/plan')).body;
  };
  const one = await plan(['hidden-one']);
  expect(one.tickets).toMatchObject([
    { id: '62', needs: ['63'], outside: true },
    { id: '63', needs: [] },
  ]);
  expect(one.tickets[1]).not.toHaveProperty('outside');
  expect(JSON.stringify(one)).not.toMatch(/hidden|4815/u);
  // Not how many there are, either.
  const two = await plan(['hidden-one', 'hidden-two']);
  expect(two.tickets).toEqual(one.tickets);
});

it("does not take the request that blocks a planner's step for a step", async () => {
  const { get } = await setup([REQUEST, STEP]);
  expect((await get('/build-order/plan')).body.tickets).toMatchObject([{ id: '62', needs: [], closed: false }]);
});

// #4851: a plan could not hold more than 12 steps.
it('shows every wait of a plan at the limit', async () => {
  const waits = Array.from({ length: MAX_PLAN_STEPS }, (_, index) =>
    [index - 1, index - 7].filter((need) => need >= 0),
  );
  const issue = (index: number) => 1001 + index;
  const handedIn: Filed = {
    ...STEP,
    id: 'j_outside',
    kind: 'new_game',
    key: null,
    worker: 'external',
    plan: {
      ...STEP.plan,
      tickets: waits.map((needs, index) => ({
        ...ticket(`S${index}`, ['It works']),
        dependsOn: needs.map((need) => `S${need}`),
      })),
    },
    issues: waits.map((_, index) => [`S${index}`, issue(index)]),
  };
  const issues = Object.fromEntries(
    waits.map((_, index) => [issue(index), { title: `Step ${index}`, labels: ['game:firefly'] }]),
  );
  const { get } = await setup([handedIn], issues);
  const { tickets } = (await get('/build-order/plan')).body;
  expect(tickets.map(({ id, needs }: Record<string, unknown>) => [id, needs])).toEqual(
    waits.map((needs, index) => [String(issue(index)), needs.map((need) => String(issue(need)))]),
  );
});

// An outside agent can name a ticket of another repository that no job of ours filed (#4797).
it('says only outside of a ticket in another repository that has no record here', async () => {
  const step = (key: string, dependsOn: string[]) => ({ ...ticket(key, ['It works']), dependsOn });
  const handedIn: Filed = {
    ...STEP,
    id: 'j_outside',
    kind: 'new_game',
    key: null,
    worker: 'external',
    plan: {
      ...STEP.plan,
      tickets: [
        step('art', []),
        step('level', ['art', 'Kim/hidden-game#48151', 'kim/hidden-game#48152']),
        step('boss', ['art', 'kim/hidden-game#']),
        step('music', ['Fixture/shared#48153']),
        step('song', ['art', 'kim/hidden-game#62']),
      ],
    },
    issues: [
      ['level', 62],
      ['art', 63],
      ['boss', 64],
      ['music', 70],
      ['song', 71],
    ],
  };
  const { get } = await setup([handedIn]);
  const { body } = await get('/build-order/plan');
  const said = body.tickets.map(({ id, needs, outside }: Record<string, unknown>) => [id, needs, outside]);
  expect(said).toEqual([
    ['62', ['63'], true],
    ['63', [], undefined],
    // Mistyped, so not known to be outside. A ticket of this repository that is not a step is outside the plan.
    ['64', undefined, undefined],
    ['70', [], true],
    // The other repository's 62 is not the 62 here.
    ['71', ['63'], true],
  ]);
  expect(JSON.stringify(body)).not.toMatch(/kim|hidden|4815/iu);
});

// #4851: a later plan can wait for a step of an earlier one, which has only its ticket's number.
it('takes a ticket of this repository for the step it is, and says outside of any other', async () => {
  const step = (key: string, dependsOn: string[]) => ({ ...ticket(key, ['It works']), dependsOn });
  const handedIn: Filed = {
    ...STEP,
    id: 'j_outside',
    kind: 'new_game',
    key: null,
    worker: 'external',
    plan: {
      ...STEP.plan,
      tickets: [
        step('art', []),
        step('level', ['#63']),
        step('boss', ['art', '#63', 'fixture/Shared#62']),
        step('music', ['#62', '#48154', 'kim/hidden-game#63']),
      ],
    },
    issues: [
      ['level', 62],
      ['art', 63],
      ['boss', 64],
      ['music', 70],
    ],
  };
  const { get } = await setup([handedIn]);
  const { body } = await get('/build-order/plan');
  expect(body.tickets.map(({ id, needs, outside }: Record<string, unknown>) => [id, needs, outside])).toEqual([
    ['62', ['63'], undefined],
    ['63', [], undefined],
    ['64', ['63', '62'], undefined],
    ['70', ['62'], true],
  ]);
  expect(JSON.stringify(body)).not.toMatch(/kim|hidden|4815/iu);
});
