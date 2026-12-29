import { migrate, openDb } from '@ogm/db';
import { expect, it } from 'vitest';

import { createWorkEventLog } from '../../src/work/events.js';
import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { fakeGitHub } from './fake-github.js';

const repo = 'owner/game';
const [KIM, SAM] = ['agent:kim', 'agent:sam'];

async function setup(labels: string[] = ['agent:todo', 'agent:queued']) {
  const github = fakeGitHub();
  const { db, sqlite } = openDb(':memory:');
  migrate({ sqlite });
  const events = createWorkEventLog(db);
  const runner = createGitHubWorkRunner({ issues: github.client, request: github.request, events });
  const ref = await runner.file({ repo, title: 'Higher jump', body: 'Asked for.', labels: ['game:blobs'], key: 'job' });
  github.edit(ref.issue, (issue) => void issue.labels.push(...labels));
  const issue = () => github.issues.get(ref.issue)!;
  return { github, runner, ref, issue, events };
}

it('gives a waiting ticket to one agent, so the studio no longer launches it', async () => {
  const { runner, ref, issue } = await setup();
  expect(await runner.claimedBy!(ref)).toBeUndefined();
  const both = await Promise.all([runner.claim!(ref, KIM), runner.claim!(ref, SAM)]);
  expect(both).toEqual(['claimed', 'taken']);
  expect(issue().labels.sort()).toEqual(['agent:in-progress', 'game:blobs', 'source:app', 'worker:external']);
  expect(await runner.claim!(ref, KIM)).toBe('claimed');
  expect(await runner.claimedBy!(ref)).toBe(KIM);
  expect((await runner.read(ref)).state).toBe('in_progress');
  expect(await runner.claimedBy!(ref)).toBe(KIM);
});

it.each([
  [['agent:in-progress'], 'taken'],
  [['agent:todo', 'agent:parked'], 'taken'],
  [['pc:todo'], 'taken'],
  [['agent:todo', 'hold:art'], 'held'],
  [['agent:todo', 'hold'], 'held'],
  [['agent:paused'], 'held'],
  [[], 'claimed'],
  /* Kept from the studio since it was filed, and nobody has it yet. */
  [['worker:external'], 'claimed'],
] as const)('answers for a ticket with %j: %s', async (labels, answer) => {
  const { runner, ref, issue } = await setup([...labels]);
  const before = [...issue().labels];
  expect(await runner.claim!(ref, KIM)).toBe(answer);
  if (answer !== 'claimed') expect(issue().labels).toEqual(before);
});

it('closes a ticket as completed for its holder only, and leaves it free when it is opened again', async () => {
  const { github, runner, ref, issue } = await setup();
  expect(await runner.finish!(ref, KIM)).toBe('not_claimed');
  await runner.claim!(ref, KIM);
  expect(await runner.finish!(ref, SAM)).toBe('not_claimed');
  expect(issue().state).toBe('open');
  expect(await runner.finish!(ref, KIM)).toBe('finished');
  expect(issue()).toMatchObject({ state: 'closed', state_reason: 'completed', labels: ['game:blobs', 'source:app'] });
  expect((await runner.read(ref)).outcome).toBe('delivered');
  expect(await runner.finish!(ref, KIM)).toBe('finished');
  expect(await runner.finish!(ref, SAM)).toBe('closed');
  expect(await runner.claim!(ref, SAM)).toBe('closed');
  github.reopen(ref.issue);
  expect(await runner.finish!(ref, KIM)).toBe('not_claimed');
  expect(await runner.claim!(ref, SAM)).toBe('claimed');
});

it('keeps a ticket that was for an agent from outside away from the studio when it is opened again', async () => {
  const { runner, ref, issue } = await setup(['worker:external']);
  await runner.claim!(ref, KIM);
  await runner.finish!(ref, KIM);
  expect(issue().labels.sort()).toEqual(['game:blobs', 'source:app', 'worker:external']);
});

it('does not call cancelled work finished, and loses the claim when the studio takes the ticket back', async () => {
  const cancelled = await setup();
  await cancelled.runner.claim!(cancelled.ref, KIM);
  await cancelled.runner.cancel(cancelled.ref, 'Not wanted.', 'cancel-1');
  expect(await cancelled.runner.finish!(cancelled.ref, KIM)).toBe('closed');

  const { github, runner, ref } = await setup();
  await runner.claim!(ref, KIM);
  github.edit(ref.issue, (issue) => void (issue.labels = ['game:blobs', 'agent:in-progress']));
  expect(await runner.claimedBy!(ref)).toBeUndefined();
  expect(await runner.finish!(ref, KIM)).toBe('not_claimed');
  expect(await runner.claim!(ref, KIM)).toBe('taken');
});
