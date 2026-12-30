import { migrate, openDb } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { createWorkEventLog } from '../../src/work/events.js';
import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { fakeGitHub } from './fake-github.js';

const repo = 'owner/game';
const filing = { repo, title: 'Make the jump higher', body: 'The creator asked for it.', labels: ['game:blobs'] };

function setup() {
  const github = fakeGitHub();
  const { db, sqlite } = openDb(':memory:');
  migrate({ sqlite });
  const events = createWorkEventLog(db);
  return { github, events, runner: createGitHubWorkRunner({ issues: github.client, request: github.request, events }) };
}

// Only what GitHub names as the cause of the close is proof (#4838); any pull request may mention a ticket.
describe('what proves that a closed ticket landed', () => {
  const merged = {
    __typename: 'PullRequest',
    merged: true,
    mergedAt: '2026-12-18T00:59:00Z',
    baseRefName: 'main',
    mergeCommit: { oid: 'abc' },
    baseRepository: { nameWithOwner: 'owner/game' },
  };
  const proof = { commit: 'abc', branch: 'main', at: '2026-12-18T00:59:00Z' };
  async function closed(closer?: Record<string, unknown>, state_reason = 'completed') {
    const made = setup();
    const ref = await made.runner.file({ ...filing, key: 'job-1' });
    made.github.linkPr(ref.issue, 50, true);
    made.github.edit(ref.issue, (issue) => Object.assign(issue, { state: 'closed', state_reason, closer }));
    return { ...made, ref };
  }

  it.each([
    ['the merge that closed it', merged, proof],
    [
      'a commit that closed it',
      { __typename: 'Commit', oid: 'def', repository: { nameWithOwner: 'owner/game' } },
      { ...proof, commit: 'def', at: '2026-12-18T01:00:00Z' },
    ],
    ['no merge that only mentions it', undefined, undefined],
    ['no merge into another branch', { ...merged, baseRefName: 'next' }, undefined],
    ['no merge in another repository', { ...merged, baseRepository: { nameWithOwner: 'owner/other' } }, undefined],
    ['no pull request that was not merged', { ...merged, merged: false, mergeCommit: null }, undefined],
  ])('takes %s', async (_what, closer, expected) => {
    const { runner, ref } = await closed(closer);
    const facts = await runner.read(ref);
    expect(facts.outcome).toBe('delivered');
    expect(facts.landed).toEqual(expected);
  });

  it('never says it of a cancelled ticket that a merged pull request names', async () => {
    const { runner, ref } = await closed(merged, 'not_planned');
    const facts = await runner.read(ref);
    expect(facts).toMatchObject({ outcome: 'cancelled', pr: { merged: true } });
    expect(facts).not.toHaveProperty('landed');
  });

  it('keeps it with the close in the history', async () => {
    const { runner, ref, events } = await closed(merged);
    await runner.read(ref);
    expect(events.list(ref, 'ticket.closed').at(-1)?.detail).toMatchObject({ landed: proof });
  });

  it('still reads the ticket when GitHub does not say, and asks again later', async () => {
    const { github, ref } = await closed(merged);
    let isDown = true;
    const runner = createGitHubWorkRunner({
      issues: github.client,
      request: async (route, parameters) => {
        if (isDown && route === 'POST /graphql') throw new Error('no answer');
        return github.request(route, parameters);
      },
    });
    vi.useFakeTimers();
    try {
      expect(await runner.read(ref)).not.toHaveProperty('landed');
      isDown = false;
      expect(await runner.read(ref)).not.toHaveProperty('landed');
      vi.advanceTimersByTime(5 * 60_000);
      expect(await runner.read(ref)).toMatchObject({ landed: proof });
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks GitHub once whether a version contains a commit', async () => {
    const compared: unknown[] = [];
    const status: Record<string, string> = { 'old...head': 'ahead', 'new...head': 'behind', 'side...head': 'diverged' };
    const runner = createGitHubWorkRunner({
      issues: setup().github.client,
      request: async (_route, { basehead }) => {
        compared.push(basehead);
        return { status: 200, headers: {}, data: { status: status[String(basehead)] } };
      },
    });
    const ask = (commit: string) => runner.contains!(repo, commit, 'head');
    expect([await ask('old'), await ask('new'), await ask('side'), await ask('head'), await ask('old')]).toEqual([
      true,
      false,
      false,
      true,
      true,
    ]);
    expect(compared).toEqual(['old...head', 'new...head', 'side...head']);
    await expect(ask('lost')).rejects.toThrow();
  });
});
