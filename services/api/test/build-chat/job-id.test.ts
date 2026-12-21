import { describe, expect, it } from 'vitest';

import { listSince } from '../../src/build-chat/store.js';
import { as, chatJob, jobTable, makeChatApp } from './setup.js';

// Every chat message names its job in the contract's form. A job found under any other id stored the post and then
// failed to answer it with a 500 (#3303: the old QA voice fixture's `j_qa-voice-<run>`).
describe('build chat job ids', () => {
  it('refuses a job id outside the chat contract before storing a message', async () => {
    const badId = 'j_qa-voice-run-1';
    const { app, deps } = await makeChatApp(jobTable(chatJob({ jobId: badId })));
    const response = await app.request(`/api/v1/jobs/${badId}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...as('owner') },
      body: JSON.stringify({ text: 'make the door red' }),
    });
    expect(response.status).toBe(404);
    expect(listSince(deps.sqlite, badId, 0)).toEqual([]);
  });
});
