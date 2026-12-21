import { expect, it } from 'vitest';

import { listSince } from '../../src/build-chat/store.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { as, chatJob, jobTable, makeChatApp, users } from './setup.js';

it('refuses writes when a draft was deleted after the chat directory resolved it', async () => {
  const draftId = 'd_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
  const jobId = `draft:${draftId}`;
  const jobs = jobTable(chatJob({ jobId, gameId: draftId, kind: 'scope' }));
  const { app, deps } = await makeChatApp(jobs, undefined, false);
  expect(gameDrafts.get(deps.db, draftId)).toMatchObject({
    creatorId: users.owner.userId,
    ticketRepo: `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`,
    ticketNumber: 142,
    status: 'open',
  });
  const resolved = jobs.directory.get;
  jobs.directory.get = async (id) => {
    const job = await resolved(id);
    gameDrafts.delete(deps.db, draftId);
    return job;
  };
  const response = await app.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...as('owner') },
    body: JSON.stringify({ text: 'Add a dragon.' }),
  });
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ error: 'draft_not_found' });
  expect(listSince(deps.sqlite, jobId, 0)).toEqual([]);
});
