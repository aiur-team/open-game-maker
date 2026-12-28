import { afterEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '../../app/query';
import { buildChatJob } from './test-fixtures';
import { fetchMyJobs, myJobsQueryKey, refreshJobsForNotification } from './jobs';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('build chat jobs', () => {
  it('invalidates the jobs query once for a build notification', () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    refreshJobsForNotification('build.done');
    refreshJobsForNotification('intake.report');

    expect(invalidate).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: myJobsQueryKey });
  });

  it('keeps successful game jobs when another game request fails', async () => {
    const job = buildChatJob();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/v1/games') {
          return json({
            games: [
              { id: 'g_good', title: 'Good game', ownerId: job.creatorId },
              { id: 'g_bad', title: 'Bad game', ownerId: job.creatorId },
            ],
          });
        }
        if (url.endsWith('gameId=g_good')) return json({ jobs: [job] });
        return json({ error: 'unavailable' }, 503);
      }),
    );

    await expect(fetchMyJobs(job.creatorId)).resolves.toEqual({
      games: [
        { id: 'g_good', title: 'Good game', ownerId: job.creatorId },
        { id: 'g_bad', title: 'Bad game', ownerId: job.creatorId },
      ],
      jobs: [job],
      incomplete: true,
    });
  });

  it('keeps the known tasks of a game whose list gets no answer, until that list is refused', async () => {
    const [good, slow, sold] = ['g_good', 'g_slow', 'g_sold'].map((gameId) => buildChatJob({ id: gameId, gameId }));
    const { creatorId } = good!;
    let answer = async (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/v1/games')
        return json({ games: ['g_good', 'g_slow'].map((id) => ({ id, title: id, ownerId: creatorId })) });
      return url.endsWith('gameId=g_good') ? json({ jobs: [good] }) : answer();
    });
    const known = { games: [], jobs: [good!, slow!, sold!] };
    const tasks = async () => (await fetchMyJobs(creatorId, undefined, known)).jobs.map(({ id }) => id).sort();

    expect(await tasks()).toEqual(['g_good', 'g_slow']);
    answer = async () => json({ error: 'internal' }, 500);
    expect(await tasks()).toEqual(['g_good', 'g_slow']);
    answer = async () => json({ error: 'forbidden' }, 403);
    expect(await tasks()).toEqual(['g_good']);
  });

  // An administrator keeps their tasks in a game that now belongs to somebody else (#4503).
  it('reads the tasks an administrator started in a game somebody else owns', async () => {
    const mine = buildChatJob({ id: 'mine', gameId: 'g_other' });
    const theirs = buildChatJob({ id: 'theirs', gameId: 'g_other', creatorId: 'owner' });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) =>
      String(input) === '/api/v1/games'
        ? json({ games: [{ id: 'g_other', ownerId: 'owner', canManageAccess: true }] })
        : json({ jobs: [mine, theirs] }),
    );
    expect((await fetchMyJobs(mine.creatorId)).jobs.map(({ id }) => id)).toEqual(['mine']);
  });

  it('does not request a playable game’s internal jobs from a player account', async () => {
    const fetchMock = vi.fn(async () => json({ games: [{ id: 'g_other', ownerId: 'creator', title: 'Game' }] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchMyJobs('player')).resolves.toEqual({
      games: [{ id: 'g_other', ownerId: 'creator', title: 'Game' }],
      jobs: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
