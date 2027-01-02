import { expect, it } from 'vitest';
import type { AiurClient } from '@ogm/aiur-client';

import { createQaAiurClient, withQaAiur } from '../../src/qa/aiur.js';
import { asUser, INTERNAL_TOKEN, installUsers, makeApp, makeDeps } from '../helpers.js';

const OWNER = 'u_owner';

// The QA game is a test game (#2950). The full owner checks (`gm qa review-e2e`, `gm qa ticket-chat`) read its reviews
// by game id, so nothing has to name it in a person's own lists (#3005).
it('gives the instance owner the QA reviews by game id and names the game in no list', async () => {
  const deps = makeDeps();
  deps.aiurClientForGame = withQaAiur(
    deps.db,
    createQaAiurClient(deps.db, () => deps.blobStore),
    async (): Promise<AiurClient> => {
      throw new Error('real aiur reached');
    },
  );
  installUsers(deps, [
    { kind: 'user', userId: OWNER, email: 'owner@example.test', platformRole: 'admin', capability: 'creator' },
  ]);
  deps.config.instanceOwnerId = OWNER;
  const { app } = await makeApp(deps);
  const internal = async <T>(path: string, body: object) => {
    const response = await app.request(`/internal/qa${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify(body),
    });
    expect(response.ok, path).toBe(true);
    return (await response.json()) as T;
  };
  const read = async (path: string) => {
    const response = await app.request(`/api/v1${path}`, { headers: asUser(OWNER) });
    expect(response.status, path).toBe(200);
    return response.text();
  };
  const { gameId } = await internal<{ gameId: string }>('/session', { email: 'qa-health-maker@app.example.test' });
  const file = Buffer.from('media').toString('base64');
  const { roundId, decisionId } = await internal<{ roundId: string; decisionId: string }>('/review-fixtures', {
    run: 'run-1',
    media: { still: file, clip: file, audio: file },
  });

  expect(await read(`/games/${gameId}/commands`)).toContain(decisionId);
  expect(await read(`/games/${gameId}/review-rounds`)).toContain(roundId);
  for (const path of ['/me/commands', '/me/commands?includeQuestions=1', '/me/review-games', '/me/tasks', '/games']) {
    const body = await read(path);
    for (const hidden of [gameId, roundId, decisionId]) expect(body, path).not.toContain(hidden);
  }
});
