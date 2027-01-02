import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { AiurClient, Decision, DecisionMedia } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { decidedPictures } from '../../src/tasks/task-picture.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// Aiur's own decision names the options only, so the answer route has to bring their pictures (issue 3758).
const ids = { user: 'u_37580000-0000-4000-8000-000000000001', game: 'g_37580000-0000-4000-8000-000000000001' };
const AT = '2027-01-02T10:00:00.000Z';
const PNG = new URL('../build-chat/fixtures/tiny.png', import.meta.url);

async function setup(client: object) {
  const deps = makeDeps();
  deps.config.instanceOwnerId = ids.user;
  const repository = { githubOwner: 'fixture', githubRepo: 'blobs', githubPath: 'games/blobs' };
  deps.db
    .insert(schema.games)
    .values({
      ...{ id: ids.game, ownerId: ids.user, title: 'Blobs', slug: 'blobs', createdAt: AT, ...repository },
      ...{ visibility: 'private', repoVisibility: 'private' },
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: ids.user, platformRole: 'none', capability: 'creator', email: 'creator@example.test' },
  ]);
  const ticket = { ticket: '12', title: 'Ticket', labels: ['game:blobs'], closedAt: null, updatedAt: AT };
  deps.registry.trackerTickets = async () => ({
    stale: false,
    tickets: [{ ...ticket, outcome: 'Closed', url: 'https://example.test/issue' }],
  });
  deps.aiurClientForGame = async () => client as AiurClient;
  return { deps, ...(await makeApp(deps)) };
}

const picture = (id: string): DecisionMedia => ({
  ...{ kind: 'image', mime_type: 'image/png', attachment_id: id, locator: { kind: 'attachment', attachment_id: id } },
  ...{ width: null, height: null, duration_ms: null, poster: null },
});
const decision = (options: Decision['options']): Decision => ({
  ...{ decision_id: 'dec_blobs', version: 1, ticket: { identifier: '12' }, kind: 'command', blocking: true, options },
  ...{ authority: 'supervisor_allowed', reversibility: 'reversible', question: 'How should the blobs rest?' },
  ...{ recommendation: null, answer: null, active_answer: null, created_at: AT, decision_status: 'open' },
  context: { short_summary: 'Blobs staging', long_context_markdown: CREATOR_AUDIENCE_MARKER },
});

it('keeps the picture of the option the creator chose, for the list of tasks (issue 3758)', async () => {
  const png = new Uint8Array(await readFile(PNG));
  const other = new Uint8Array([...png, 0]);
  const options = [
    { id: 'round', label: 'Round', media: [picture('a')] },
    { id: 'square', label: 'Square', media: [picture('b')] },
  ];
  const files: Record<string, Uint8Array> = { a: png, b: other };
  const { deps, app } = await setup({
    baseUrl: 'http://127.0.0.1:4100',
    decisions: async () => [decision(options)],
    decision: async () => decision(options),
    decisionMedia: async (_id: string, file: string) => ({ mime: 'image/png', body: new Response(files[file]).body! }),
    answerAsCreator: async () => undefined,
  });
  const response = await app.request(`/api/v1/games/${ids.game}/commands/dec_blobs/answer`, {
    method: 'POST',
    headers: { ...asUser(ids.user), cookie: 'session=test', 'content-type': 'application/json' },
    body: JSON.stringify({ option_id: 'square', version: 1, review: { likes: ['square'], dislikes: [] } }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const [kept] = decidedPictures(deps.db, ids.game, '12');
  const hash = `sha256:${createHash('sha256').update(other).digest('hex')}`;
  expect(kept).toMatchObject({ hash, from: 'chosen' });
});
