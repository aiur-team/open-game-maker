import { readFileSync } from 'node:fs';

import { expect, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { listSince } from '../../src/build-chat/store.js';
import type { DraftConversation, DraftReply } from '../../src/new-game/draft-conversation.js';

// The New Game talk step with aiur off (#3435): the draft is a conversation this API answers, never a ticket.
export const user = {
  kind: 'user' as const,
  userId: 'u_draft-owner',
  platformRole: 'none' as const,
  capability: 'creator' as const,
  email: 'owner@example.test',
};
export const choices = {
  genre: 'platformer',
  vibe: 'cozy',
  family: 'chunky-low-poly',
  world: 'floating islands',
  players: 'single',
  pov: 'isometric',
};
export const agreedBody = JSON.parse(
  readFileSync(new URL('../../../../packages/contracts/fixtures/scope/agreed.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;
// The server owns the draft's id and revision; the model writes the rest.
delete agreedBody.session_id;
delete agreedBody.revision;
export const headers = asUser(user.userId);

export async function setup(replies: DraftReply[] = []) {
  const deps = makeDeps();
  installUsers(deps, [user]);
  deps.registry.chatJobs = createChatJobDirectory(deps.db);
  const answer = vi.fn<DraftConversation['answer']>(async () => replies.shift() ?? { reply: 'Tell me more.' });
  deps.draftConversation = { answer };
  const close = vi.fn().mockResolvedValue(undefined);
  deps.registry.draftScopeAssistant = { close, transcript: vi.fn().mockResolvedValue([]) };
  const { app } = await makeApp(deps);
  const requestStart = () =>
    app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
  const start = async () => {
    const response = await requestStart();
    expect(response.status).toBe(201);
    return (await response.json()) as { draftId: string; jobId: string };
  };
  const say = (jobId: string, text: string) =>
    app.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/chat`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  const agentTexts = (jobId: string) =>
    listSince(deps.sqlite, jobId, 0)
      .filter((row) => row.actor === 'agent')
      .map((row) => row.text);
  return { deps, app, answer, close, requestStart, start, say, agentTexts };
}
