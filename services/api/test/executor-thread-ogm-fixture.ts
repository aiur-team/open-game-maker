import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, vi } from 'vitest';

import type { ExecutorConversation } from '../src/executor-thread/answer.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { asUser, installUsers, type makeApp, makeDeps } from './helpers.js';

// #3431: with aiur off the pinned chat bar and the Executor thread got `source: off` (and 502s before #3448), so a
// message Kevin sent reached no one. The thread is now the app's own: stored, answered at once, and what needs the
// Executor lands in its inbox file, whose watcher the Executor already runs.
export const ids = {
  owner: 'u_34310000-0000-4000-8000-000000000001',
  other: 'u_34310000-0000-4000-8000-000000000002',
};
export const element = { component: 'GameCard', label: 'Blobs', viewport: '390x844@3x', build: 'web-abc' };
type Page = {
  messages: { pos: number; role: string; text: string; request_id: number | null }[];
  next_after: number;
};

export function setup(answer?: ExecutorConversation['answer'], inbox: string | null = 'inbox.txt') {
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  deps.config.instanceOwnerId = ids.owner;
  const dir = testTempDir('ogm-3431-');
  if (inbox) deps.config.executorInbox = join(dir, inbox);
  installUsers(deps, [
    { kind: 'user', userId: ids.owner, platformRole: 'none', capability: 'creator', email: 'o@example.test' },
    { kind: 'user', userId: ids.other, platformRole: 'none', capability: 'creator', email: 'c@example.test' },
  ]);
  const model = answer ? vi.fn(answer) : undefined;
  if (model) deps.executorConversation = { answer: model };
  return { deps, model, inbox: deps.config.executorInbox };
}

export const send = (body: unknown, as = ids.owner) => ({
  method: 'POST',
  headers: { ...asUser(as), 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export async function messages(app: Awaited<ReturnType<typeof makeApp>>['app'], after = 0) {
  const response = await app.request(`/api/v1/me/executor/thread/messages?after=${after}`, {
    headers: asUser(ids.owner),
  });
  expect(response.status).toBe(200);
  const page = (await response.json()) as Page;
  // The web pages on next_after: the last listed position, or the cursor itself when nothing is new.
  expect(page.next_after).toBe(page.messages.at(-1)?.pos ?? after);
  return page.messages;
}

export const inboxLines = (path: string | undefined) =>
  path && existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
