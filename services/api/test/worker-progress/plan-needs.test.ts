import { MAX_PLAN_STEPS } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { ids, ticket, REQUEST, STEP, FINISHED, ISSUES, LANDED, setup, type Filed } from './planned-game.js';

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
    // Mistyped, so it names nothing.
    ['64', undefined, undefined],
    // This repository has no such ticket, which reads like one that may not be seen.
    ['70', [], true],
    // The other repository's 62 is not the 62 here.
    ['71', ['63'], true],
  ]);
  expect(JSON.stringify(body)).not.toMatch(/kim|hidden|4815/iu);
});

// #5029: one ticket of the game's own repository that is no step hid every wait of the step that names it.
it('names a ticket outside the plan only when the task page would show it, beside the steps it knows', async () => {
  const waits: [key: string, issue: number, dependsOn: string[]][] = [
    ['art', 63, []],
    ['known', 201, ['art', '#63']],
    ['own', 202, ['art', '#80']],
    ['hidden', 203, ['art', '#71']],
    ['missing', 204, ['art', '#48151']],
    ['mixed', 205, ['#80', 'fixture/Shared#80', '#71', '#48151', '#201', 'kim/hidden-game#1']],
    ['ended', 206, ['#81', '#82', '#83']],
    ['mistyped', 207, ['art', '#80', 'typo']],
  ];
  const handedIn: Filed = {
    ...STEP,
    id: 'j_outside',
    kind: 'new_game',
    key: null,
    worker: 'external',
    plan: { ...STEP.plan, tickets: waits.map(([key, , dependsOn]) => ({ ...ticket(key, ['It works']), dependsOn })) },
    issues: waits.map(([key, issue]) => [key, issue]),
  };
  const labels = ['game:firefly'];
  const { deps, get, read } = await setup([handedIn], {
    ...Object.fromEntries(waits.map(([key, issue]) => [issue, { title: `Step ${key}`, labels }])),
    71: ISSUES[71]!,
    80: { title: 'Ending scene', labels },
    81: { ...FINISHED, title: 'Moss floor' },
    82: { ...FINISHED, ...LANDED, title: 'Lantern light' },
    83: { ...FINISHED, title: 'Echo' },
  });
  const facts = read.getMockImplementation()!;
  read.mockImplementation(async (ref) => {
    if (ref.issue === 83) throw new Error('no answer');
    return facts(ref);
  });
  const { body } = await get('/build-order/plan');
  const ending = { title: 'Ending scene', closed: false };
  const said = body.tickets.map(({ id, needs, beyond, outside }: Record<string, unknown>) => [
    id,
    needs,
    beyond,
    outside,
  ]);
  expect(said).toEqual([
    ['63', [], undefined, undefined],
    ['201', ['63'], undefined, undefined],
    ['202', ['63'], [ending], undefined],
    // Another game's ticket and one that does not exist read the same.
    ['203', ['63'], undefined, true],
    ['204', ['63'], undefined, true],
    ['205', ['201'], [ending], true],
    // Closed without proof, proven, and closed without an answer about it: only the second one says so.
    [
      '206',
      [],
      [
        { title: 'Moss floor', closed: true },
        { title: 'Lantern light', closed: true, landed: true },
        { title: 'Echo' },
      ],
      undefined,
    ],
    ['207', undefined, undefined, undefined],
  ]);
  expect(JSON.stringify(body)).not.toMatch(/Another game|dusk|kim|hidden-game|4815|#71/iu);
  // No worker facts are asked about a ticket that is open or that may not be seen.
  const steps = waits.map(([, issue]) => issue);
  expect(read.mock.calls.map(([{ issue }]) => issue).filter((issue) => !steps.includes(issue))).toEqual([81, 82, 83]);

  // Without an answer of the tracker nothing says whose ticket it is.
  deps.registry.trackerTickets = vi.fn().mockRejectedValue(new Error('no answer'));
  deps.registry.trackerTicket = vi.fn().mockRejectedValue(new Error('no answer'));
  const later = (await get('/build-order/plan')).body.tickets;
  expect(later.find(({ id }: { id: string }) => id === '202')).toMatchObject({ needs: ['63'], outside: true });
  expect(JSON.stringify(later)).not.toContain('Ending scene');
});

it('reads no ticket but its steps when the plan names none', async () => {
  const { deps, get, read } = await setup([STEP]);
  const row = vi.spyOn(deps.registry, 'trackerTicket');
  await get('/build-order/plan');
  expect(read.mock.calls.map(([{ issue }]) => issue)).toEqual([62]);
  expect(row).not.toHaveBeenCalled();
});
