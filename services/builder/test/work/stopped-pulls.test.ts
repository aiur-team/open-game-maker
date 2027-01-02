import { expect, it } from 'vitest';

import { createGitHubWorkRunner } from '../../src/work/github-runner.js';
import { fakeGitHub } from './fake-github.js';

const filing = { repo: 'owner/game', title: 'Blue trail', body: 'Make the trail blue.', labels: [] };

// #3682: a stopped request's open PR could still merge and ship.
it('closes the worker’s open PRs with a note, and no other', async () => {
  const github = fakeGitHub();
  const runner = createGitHubWorkRunner({
    issues: github.client,
    request: github.request,
    stopWorker: async ({ issue }) => void github.openPull(53, `aiur/${issue}-late`),
  });
  const ref = await runner.file({ ...filing, key: 'job-1' });
  github.openPull(50, `aiur/${ref.issue}`);
  github.openPull(51, `aiur/${ref.issue}0`);
  github.openPull(52, `aiur/${ref.issue}`, 'someone/fork');

  await runner.cancel(ref, 'The creator stopped this change.', 'cancel-1');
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
