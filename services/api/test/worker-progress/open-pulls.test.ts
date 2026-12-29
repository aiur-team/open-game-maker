import { expect, it, vi } from 'vitest';

import { createOpenPullsReader } from '../../src/worker-progress/open-pulls.js';

const repo = { owner: 'Fixture', name: 'shared' };
const node = (number: number, rest: object = {}) => ({
  number,
  title: `Pull ${number}`,
  body: '',
  isDraft: false,
  mergeable: 'MERGEABLE',
  labels: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
  ...rest,
});
const checks = (state: string) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { state } } }] } });
const page = (nodes: object[], next: string | null = null, merged: object[] = []) =>
  Response.json({
    data: {
      repository: {
        open: { nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } },
        merged: { nodes: merged },
      },
    },
  });

it('reads every page once for simultaneous callers, with the tickets, checks and conflicts of each', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      page(
        [
          node(1, { body: 'Closes #7, #8\nRefs other/place#9', ...checks('FAILURE') }),
          node(2, { mergeable: 'CONFLICTING', labels: { nodes: [{ name: 'game:blobs' }] }, ...checks('SUCCESS') }),
        ],
        'next',
        // A round's `Refs` leaves its ticket unfinished: only a closing word says that the work merged.
        [{ body: 'Fixes #5' }, { body: 'Refs #6' }],
      ),
    )
    .mockResolvedValueOnce(page([node(3, { isDraft: true, ...checks('PENDING') })]));
  const read = createOpenPullsReader('token', fetcher);
  const [first, second] = await Promise.all([read(repo), read(repo)]);
  expect(second).toEqual(first);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(first).toMatchObject({
    stale: false,
    merged: [{ repo: 'fixture/shared', issue: 5 }],
    pulls: [
      {
        number: 1,
        checks: 'failed',
        refs: [
          { repo: 'fixture/shared', issue: 7 },
          { repo: 'fixture/shared', issue: 8 },
          { repo: 'other/place', issue: 9 },
        ],
      },
      { number: 2, checks: 'passed', conflicting: true, labels: ['game:blobs'] },
      { number: 3, checks: 'running', draft: true },
    ],
  });
});

it('keeps the last list, marked stale, while GitHub refuses', async () => {
  let now = 1;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(page([node(1)]))
    .mockResolvedValueOnce(new Response('', { status: 502 }));
  try {
    const read = createOpenPullsReader('token', fetcher);
    await read(repo);
    now += 60_001;
    expect(await read(repo)).toMatchObject({ stale: true, pulls: [{ number: 1 }] });
    expect(await read(repo)).toMatchObject({ stale: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});

it('fails on an answer without the repository', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ errors: [{}], data: { repository: null } }));
  await expect(createOpenPullsReader('token', fetcher)(repo)).rejects.toThrow('Invalid pull request response');
});
