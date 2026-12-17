import { describe, expect, it } from 'vitest';

import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

// `gm qa voice-e2e` opens the QA voice fixture from Activity, which sends through the fixture job's chat. That send
// must store and answer a contract-valid message; a `j_qa-voice-<run>` job id answered 500 on preview (#3303).
describe('QA voice fixture job chat', () => {
  it('accepts a creator message in the seeded job chat', async () => {
    const deps = makeDeps();
    deps.registry.chatJobs = createChatJobDirectory(deps.db);
    const { app } = await makeApp(deps);
    const internal = (path: string, body: unknown) =>
      app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
        body: JSON.stringify(body),
      });
    const session = (await (
      await internal('/internal/qa/session', { email: 'qa-health-maker@app.example.test' })
    ).json()) as { cookie: { name: string; value: string } };
    const { jobId } = (await (await internal('/internal/qa/voice-fixtures', { run: 'run-1' })).json()) as {
      jobId: string;
    };
    const sent = await app.request(`/api/v1/jobs/${jobId}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${session.cookie.name}=${session.cookie.value}` },
      body: JSON.stringify({ text: 'Make the sky blue' }),
    });
    expect(sent.status).toBe(201);
    expect(await sent.json()).toMatchObject({ job_id: jobId, actor: 'creator', text: 'Make the sky blue' });
  });
});
