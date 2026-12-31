import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import type { TrackerTicket } from '../../src/worker-progress/tracker.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const OWNER = 'u_41060000-0000-4000-8000-000000000001';
const GAME = 'g_41060000-0000-4000-8000-000000000001';
const AT = '2026-12-24T00:00:00.000Z';

// Intake files the tickets of a game in its own repository where the work launcher looks (#4106).
it('reads the tickets of a game in its own repository from the instance repository', async () => {
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  installUsers(deps, [
    { kind: 'user', userId: OWNER, platformRole: 'none', capability: 'creator', email: 'o@example.test' },
  ]);
  deps.db
    .insert(schema.games)
    .values({
      id: GAME,
      ownerId: OWNER,
      title: 'Blobs',
      slug: 'blobs',
      githubOwner: 'solo-owner',
      githubRepo: 'solo-game',
      githubPath: '',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: AT,
    })
    .run();
  const ticket = (id: string, title: string, state: 'open' | 'closed'): TrackerTicket => ({
    ticket: id,
    title,
    labels: ['game:blobs', ...(state === 'open' ? ['agent:in-progress'] : [])],
    closedAt: state === 'closed' ? AT : null,
    updatedAt: AT,
    outcome: 'Completed',
    url: `https://github.com/fixture/shared/issues/${id}`,
  });
  const read = vi.fn(
    async (ref: WorkRef) =>
      ({
        state: ref.issue === 11 ? 'in_progress' : 'closed',
        ...(ref.issue === 11 ? {} : { outcome: 'delivered' }),
        updatedAt: AT,
      }) as unknown as WorkFacts,
  );
  deps.registry.workRunner = {
    read,
    message: vi.fn(),
    file: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn(),
  } as unknown as WorkRunner;
  deps.registry.trackerTicket = async () => null;
  const { owner, name } = deps.config.instanceRepo;
  deps.registry.trackerTickets = vi.fn(async (repo, state) => {
    if (repo.owner !== owner || repo.name !== name) throw new Error('404');
    return {
      tickets: [state === 'open' ? ticket('11', 'Fix solo crash', 'open') : ticket('12', 'Old solo fix', 'closed')],
      stale: false,
    };
  });
  const { app } = await makeApp(deps);
  const get = async (path: string) => {
    const response = await app.request(`/api/v1/games/${GAME}${path}`, { headers: asUser(OWNER) });
    return { status: response.status, body: await response.json() };
  };
  expect(await get('/workers')).toMatchObject({
    status: 200,
    body: { trackerStale: false, workers: [{ ticket: '11', title: 'Fix solo crash' }] },
  });
  expect(read).toHaveBeenCalledWith({ repo: `${owner}/${name}`, issue: 11 });
  expect((await get('/tickets/completed')).body).toMatchObject({
    stale: false,
    tickets: [{ ticket: '12', title: 'Old solo fix' }],
  });
  const detail = await get('/tickets/11/detail');
  expect(detail.status).toBe(200);
  // Which opening of the ticket this is: passed on when the runner knows it, never made up (#4811).
  expect(detail.body).not.toHaveProperty('generation');
  read.mockResolvedValue({ state: 'in_progress', updatedAt: AT, generation: 2 } as WorkFacts);
  expect((await get('/tickets/11/detail')).body.generation).toBe('2');
});
