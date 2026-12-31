import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { JobPlan } from '../src/jobs.js';
import { MAX_PLAN_STEPS, MAX_STEP_WAITS, OUTSIDE, ticketReference, withoutOutsideNames } from '../src/plan-steps.js';
import { AgreedScope } from '../src/scope.js';

const agreed = JSON.parse(
  readFileSync(new URL('../fixtures/scope/agreed.json', import.meta.url), 'utf8'),
) as AgreedScope;
const steps = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    ...agreed.tickets[0]!,
    key: `S${index + 1}`,
    dependsOn: index ? [`S${index}`] : [],
  }));

it('takes a plan up to one limit, and says in plain words when it is longer', () => {
  for (const schema of [AgreedScope, JobPlan]) {
    for (const count of [1, 12, 13, MAX_PLAN_STEPS])
      expect(schema.parse({ ...agreed, tickets: steps(count) }).tickets).toHaveLength(count);
    const over = schema.safeParse({ ...agreed, tickets: steps(MAX_PLAN_STEPS + 1) });
    expect(over.error?.issues[0]?.message).toBe(
      `A plan can have at most ${MAX_PLAN_STEPS} steps. Join small steps, or hand in the rest later.`,
    );
  }
  const waits = steps(MAX_STEP_WAITS + 1).map(({ key }) => key);
  const last = { ...steps(1)[0]!, key: 'last', dependsOn: waits };
  expect(AgreedScope.safeParse({ ...agreed, tickets: [last] }).error?.issues[0]?.message).toContain(
    `at most ${MAX_STEP_WAITS} others`,
  );
});

it('says the same limits on the page for agents', () => {
  const page = readFileSync(
    new URL('../../../skills/gm-new-game/references/hand-in.md', import.meta.url),
    'utf8',
  ).replace(/\s+/gu, ' ');
  expect(page).toContain(`the plan: 1 to ${MAX_PLAN_STEPS} tickets`);
  expect(page).toContain(`holds up to ${MAX_STEP_WAITS} entries`);
});

it('tells a ticket reference from the key of a step', () => {
  expect(ticketReference('#12')).toEqual({ number: 12 });
  expect(ticketReference('kit-ari/lantern.bay#7')).toEqual({ repo: 'kit-ari/lantern.bay', number: 7 });
  const longest = `${'a'.repeat(39)}/${'b'.repeat(100)}#1234567890`;
  expect(ticketReference(longest)).not.toBeNull();
  expect(AgreedScope.safeParse({ ...agreed, tickets: [{ ...steps(1)[0]!, dependsOn: [longest] }] }).success).toBe(true);
  const keys = ['T1', '12', '#', '#0', '#012', '# 12', '#12a', 'kit#12', '/bay#1', 'kit/#1', 'kit/..#1', 'a/b/c#1'];
  for (const key of [...keys, '-kit/bay#1', 'kit/bay', 'kit/bay#', 'kit/bay#1\n'])
    expect(ticketReference(key), key).toBeNull();
});

it('says only "outside" of tickets in another repository, not even how many', () => {
  const [step] = steps(1);
  const plan = { tickets: [step!, { ...step!, key: 'S2', dependsOn: ['kit/bay#7', 'S1', '#12', 'ari/cove#8'] }] };
  expect(withoutOutsideNames(plan).tickets.map(({ dependsOn }) => dependsOn)).toEqual([[], ['S1', '#12', OUTSIDE]]);
});
