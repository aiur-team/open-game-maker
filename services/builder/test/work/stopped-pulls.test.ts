import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createGitHubWorkRunner, HALF_STOPPED } from '../../src/work/github-runner.js';
import { fakeGitHub } from './fake-github.js';

// #3682: a stopped request's open PR could still merge and ship.
const filing = { repo: 'owner/game', title: 'Blue trail', body: 'Make the trail blue.', labels: [] };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('closes the worker’s open PRs with a note, and no other', async () => {
  const github = fakeGitHub();
  let down = false;
  const runner = createGitHubWorkRunner({
    issues: github.client,
    request: async (route, parameters) => {
      if (down) throw new Error('github down');
      return github.request(route, parameters);
    },
  });
  const ref = await runner.file({ ...filing, key: 'job-1' });
  github.openPull(50, `aiur/${ref.issue}`);
  github.openPull(51, `aiur/${ref.issue}0`);
  github.openPull(52, `aiur/${ref.issue}`, 'someone/fork');

  await runner.cancel(ref, 'The creator stopped this change.', 'cancel-1');
  // A worker that was told to stop opens one more before it ends, and GitHub fails once just then.
  github.openPull(53, `aiur/${ref.issue}-late`);
  down = true;
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  down = false;
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect([...github.pulls.values()].map(({ number, state }) => [number, state])).toEqual([
    [50, 'closed'],
    [51, 'open'],
    [52, 'open'],
    [53, 'closed'],
  ]);
  expect(github.pulls.get(50)!.comments).toEqual([expect.stringContaining('The creator stopped this change.')]);
});

it('leaves the ticket open when its PR cannot be closed, so that Stop can be pressed again', async () => {
  const github = fakeGitHub();
  let down = true;
  const runner = createGitHubWorkRunner({
    issues: github.client,
    request: async (route, parameters) => {
      if (down && route.startsWith('PATCH /repos/{owner}/{repo}/pulls')) throw new Error('github down');
      return github.request(route, parameters);
    },
  });
  const ref = await runner.file({ ...filing, key: 'job-1' });
  github.openPull(50, `aiur/${ref.issue}`);

  await expect(runner.cancel(ref, 'Stopped.', 'cancel-1')).rejects.toThrow('github down');
  expect(github.issues.get(ref.issue)!.state).toBe('open');
  down = false;
  expect(await runner.cancel(ref, 'Stopped.', 'cancel-1')).toMatchObject({ applied: true });
  expect(github.pulls.get(50)).toMatchObject({ state: 'closed', comments: [expect.any(String)] });
});

it('says that it closed a PR when the ticket cannot be closed after it', async () => {
  const github = fakeGitHub();
  const issues = { ...github.client, setStateLabel: () => Promise.reject(new Error('github down')) };
  const runner = createGitHubWorkRunner({ issues, request: github.request });
  const ref = await runner.file({ ...filing, key: 'job-1' });
  github.openPull(50, `aiur/${ref.issue}`);
  await expect(runner.cancel(ref, 'Stopped.', 'cancel-1')).rejects.toMatchObject({ name: HALF_STOPPED });
});

it('has stopped nothing when the PR merged in the same moment', async () => {
  const github = fakeGitHub();
  const runner = createGitHubWorkRunner({
    issues: github.client,
    request: async (route, parameters) =>
      route.startsWith('PATCH /repos/{owner}/{repo}/pulls')
        ? { status: 200, data: { state: 'closed', merged_at: '2026-12-18T00:00:00Z' }, headers: {} }
        : github.request(route, parameters),
  });
  const ref = await runner.file({ ...filing, key: 'job-1' });
  github.openPull(50, `aiur/${ref.issue}`);
  expect(await runner.cancel(ref, 'Stopped.', 'cancel-1')).toMatchObject({ applied: false });
  expect(github.pulls.get(50)!.comments).toEqual([]);
  expect(github.issues.get(ref.issue)!.state).toBe('open');
});
