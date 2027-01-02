import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { createCreatorEditRounds } from '../src/game-conversation/live-rounds.js';
import { previewDirectory } from '../src/previews/store.js';
import { authorizedPreview } from '../src/artifacts/authorized-preview.js';
import { createReadyReviewNotifier } from '../src/review-rounds/ready-notifications.js';
import { createReviewSync } from '../src/review-rounds/runner.js';
import { createPromotions } from '../src/review-rounds/promotion.js';
import { readPromotion } from '../src/review-rounds/promotion-store.js';
import { latestRoundForTicket } from '../src/review-rounds/store.js';
import { builtFiles } from './builds/fixtures.js';
import { keepPreview } from './previews/keep-preview.fixture.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

vi.mock('../src/gameplay/policy.js', async (original) => ({
  ...(await original<typeof import('../src/gameplay/policy.js')>()),
  paidApisDuringGameplay: () => false,
}));

const owner = 'u_52000000-0000-4000-8000-000000000001';
const gameId = 'g_52000000-0000-4000-8000-000000000002';
const conversation = `/api/v1/games/${gameId}/conversation/messages?branch=main`;
const rounds = `/api/v1/games/${gameId}/review-rounds`;
const proposal = {
  kind: 'feature',
  complexity: 1,
  plan: {
    title: 'Wider camp road',
    summary: 'Widen the road near the camp.',
    scope: { included: ['camp road'], excluded: [] },
    tickets: [{ key: 'road', skills: [], dependsOn: [], acceptanceCriteria: ['The bend is wider.'] }],
  },
} as const;
const homes: string[] = [];
afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'creator-edit-'));
  homes.push(home);
  const deps = makeDeps();
  deps.config.gameConversationEnabled = true;
  deps.config.chatFilesEdits = true;
  deps.config.instanceOwnerId = owner;
  deps.gameConversation = {
    answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal }),
  } satisfies GameConversationAdapter;
  const create = vi.fn(async () => ({ number: 12, url: 'https://github.com/example/games/issues/12' }));
  deps.registry.issueStateWriter = { setStateLabel: vi.fn(), create };
  deps.registry.trackerTicket = vi.fn(async () => ({
    ticket: '12',
    title: 'Wider camp road',
    labels: ['game:demo', 'lane:creator-edit'],
    closedAt: null,
    updatedAt: null,
    outcome: '',
    url: '',
  }));
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: owner,
      title: 'Demo',
      slug: 'demo',
      visibility: 'listed',
      repoVisibility: 'private',
      githubOwner: 'example',
      githubRepo: 'games',
      githubPath: 'games/demo',
      createdAt: '2026-12-17T00:00:00.000Z',
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const post = (url: string, body: unknown) =>
    app.request(url, {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  // The worker's granted workspace: the same layout `gm live-build` and the host grant write.
  const workspace = join(home, 'workspace');
  const live = join(workspace, 'games/demo/.gm/live');
  const grants = join(home, '.config/ogm/preview-repos', createHash('sha256').update('example/games').digest('hex'));
  await mkdir(join(grants, 'grants'), { recursive: true });
  await writeFile(join(grants, 'secret'), 'fixture-secret');
  await writeFile(
    join(grants, 'grants', `${createHash('sha256').update(workspace).digest('hex')}.json`),
    JSON.stringify({
      repo: 'example/games',
      ticket: '12',
      game: 'demo',
      workspace,
      grant: '11111111-1111-1111-1111-111111111111',
    }),
  );
  const generate = async (version: string) => {
    await mkdir(join(live, 'versions', version, 'design'), { recursive: true });
    await writeFile(join(live, 'versions', version, 'index.html'), '<title>Demo</title>');
    await writeFile(
      join(live, 'versions', version, 'design/design.json'),
      JSON.stringify({ schemaVersion: 1, globals: {}, entities: {} }),
    );
    await unlink(join(live, 'current')).catch(() => undefined);
    await symlink(`versions/${version}`, join(live, 'current'));
  };
  const capture = vi.fn(async (dist: string) => Buffer.from(`png of ${dist}`));
  const deliver = vi.fn(async () => undefined);
  const raise = createCreatorEditRounds(deps, { capture, home });
  const notifier = createReadyReviewNotifier(deps, {
    deliver,
    commands: async () => [],
    raiseRounds: async () => false,
  });
  // Production runs the scan beside each notifier pass; here one pass follows the settled scan.
  const notify = async () => {
    await raise();
    await notifier();
  };
  return { app, deps, post, create, generate, capture, deliver, notify, live };
}

it("files one ticket for the owner's change request with his words and what he had open", async () => {
  const { app, deps, post, create } = await setup();
  const request = {
    requestId: 'ask-1',
    message: 'Change this map: widen the road <here>',
    context: {
      ...{ v: 1, rev: 412, build: 'b_1', mode: 'edit', panel: 'map/crypt', scene: 'camp' },
      selected: [{ mark: 1, canvas: 'scene', id: 'object:road-2', kind: 'road' }],
      names: { road: 'Old road' },
    },
  };
  const sent = await post(conversation, request);
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  expect(turn.ticket).toEqual({ state: 'working', number: 12, url: 'https://github.com/example/games/issues/12' });
  expect(create).toHaveBeenCalledExactlyOnceWith('example/games', {
    title: 'Wider camp road',
    labels: ['game:demo', 'lane:creator-edit', 'phase:mock', 'model:low'],
    body: expect.stringContaining('> Change this map: widen the road &lt;here>'),
  });
  const body = (create.mock.calls[0] as unknown as [string, { body: string }])[1].body;
  expect(body).toContain('"scene": "camp"');
  expect(body).toContain('"id": "object:road-2"');
  expect(body).not.toContain('Old road');

  // A retried request and a history read reuse the ticket: no second ticket and no job.
  const retried = await (await post(conversation, request)).json();
  expect(retried).toMatchObject({ ticket: { number: 12 }, jobId: null });
  const history = await (await app.request(conversation, { headers: asUser(owner) })).json();
  expect(history.messages).toMatchObject([{ id: turn.id, ticket: { state: 'working', number: 12 } }]);
  expect(create).toHaveBeenCalledOnce();
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
});

// #5272: its card had nothing to play once the worker's folder was gone.
it('plays the version under review after the worker and its folder are gone', async () => {
  const { app, deps, post, generate, notify, live } = await setup();
  deps.registry.reviewHold = async () => false;
  await post(conversation, { requestId: 'ask-1', message: 'Change this map' });
  const version = '11111111-1111-4111-8111-111111111111';
  await generate(version);
  builtFiles(join(live, 'versions', version));
  const own = keepPreview(deps, gameId, '12', 'b'.repeat(40));
  await notify();
  await rm(live, { recursive: true });

  deps.reviewLiveVersion = () => Promise.reject(new Error('gone'));
  deps.reviewPlayGate = () => ({ state: 'pass' });
  const card = (await (await app.request(rounds, { headers: asUser(owner) })).json()).rounds[0];
  const buildId = new URL(card.sliceUrl).searchParams.get('build')!;
  const kept = previewDirectory(deps, gameId, buildId);
  expect(await readFile(join(kept, 'index.html'), 'utf8')).toContain('<title>');
  expect(card).toMatchObject({ playUrl: null, superseded: false });
  const principal = {
    kind: 'user',
    userId: owner,
    platformRole: 'none',
    capability: 'creator',
    email: 'owner@example.test',
  } as const;
  expect(await authorizedPreview(deps, principal, gameId, '12', buildId)).toBe(true);
  /* What the worker itself built for the ticket stays its newest preview. */
  const newest = join(deps.config.gamesRoot, '.previews', gameId, '12.json');
  expect(JSON.parse(await readFile(newest, 'utf8'))).toMatchObject({ buildId: own });
});

it('raises one card per live generation with a still and the live link, and a newer generation supersedes it', async () => {
  const { app, deps, post, generate, capture, deliver, notify, live } = await setup();
  await post(conversation, { requestId: 'ask-1', message: 'Change this map' });
  await notify();
  expect(deps.db.select().from(schema.reviewRounds).all()).toEqual([]);

  const first = '11111111-1111-4111-8111-111111111111';
  await generate(first);
  await notify();
  await notify();
  const [round] = deps.db.select().from(schema.reviewRounds).all();
  expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(1);
  expect(capture).toHaveBeenCalledExactlyOnceWith(join(live, 'versions', first));
  expect(JSON.parse(round!.media)).toEqual([
    { kind: 'build', ref: `live-${round!.id}` },
    { kind: 'still', ref: expect.stringMatching(/^sha256:/u), viewport: 'phone-portrait' },
  ]);
  expect(round).toMatchObject({ ticket: '12', phase: 'mock', category: 'art', verdict: null });
  expect(deliver).toHaveBeenCalledOnce();
  expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ userId: owner, kind: 'review.ready' }));
  const turn = (await (await app.request(conversation, { headers: asUser(owner) })).json()).messages[0];
  expect(turn.ticket.state).toBe('review');

  deps.reviewLiveVersion = async () => first;
  deps.reviewPlayGate = () => ({ state: 'pass', generation: first });
  const card = (await (await app.request(rounds, { headers: asUser(owner) })).json()).rounds[0];
  expect(card).toMatchObject({ id: round!.id, superseded: false, media: [{ kind: 'still' }] });
  expect(card.playUrl).toContain(`/live/demo/12?generation=${first}`);

  const second = '22222222-2222-4222-8222-222222222222';
  await generate(second);
  await notify();
  const after = deps.db.select().from(schema.reviewRounds).all();
  expect(after).toHaveLength(2);
  const newer = latestRoundForTicket(deps.db, gameId, '12')!;
  expect(newer.id).not.toBe(round!.id);
  expect(newer.round).toBe(2);
  const cards = (await (await app.request(rounds, { headers: asUser(owner) })).json()).rounds;
  expect(cards).toMatchObject([
    { id: newer.id, superseded: false },
    { id: round!.id, superseded: true },
  ]);
});

it('sends a thumbs down with words to the worker through the rework delivery', async () => {
  const { app, post, deps, generate, notify } = await setup();
  await post(conversation, { requestId: 'ask-1', message: 'Change this map' });
  await generate('11111111-1111-4111-8111-111111111111');
  await notify();
  const round = latestRoundForTicket(deps.db, gameId, '12')!;
  const answered = await app.request(`${rounds}/${round.id}/answer`, {
    method: 'POST',
    headers: { ...asUser(owner), 'content-type': 'application/json' },
    body: JSON.stringify({ verdict: 'needs_work', note: 'Make the road wider still' }),
  });
  expect(answered.status).toBe(200);
  const rework = vi.fn().mockResolvedValue({});
  const ticketTranscript = vi.fn().mockResolvedValue({ events: [], nextCursor: null });
  const sync = createReviewSync({
    db: deps.db,
    issues: {
      held: vi.fn().mockResolvedValue(false),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
    },
    clientForGame: async () => ({ rework, ticketTranscript }) as unknown as AiurClient,
    log: () => {},
  });
  await sync();
  expect(rework).toHaveBeenCalledOnce();
  expect(JSON.stringify(rework.mock.calls[0])).toContain('Make the road wider still');
});

it('files nothing for a reply without a proposal or a turn on a draft branch', async () => {
  const { deps, post, create } = await setup();
  vi.mocked(deps.gameConversation!.answer).mockResolvedValueOnce({ reply: 'Hello!' });
  expect((await (await post(conversation, { requestId: 'hi', message: 'Hi' })).json()).ticket).toBeNull();
  deps.db
    .insert(schema.branches)
    .values({
      id: 'draft-id',
      name: 'draft',
      gitRef: 'draft',
      gameId,
      status: 'active',
      createdBy: owner,
      createdAt: '2026-12-17T00:00:00.000Z',
    })
    .run();
  const draft = conversation.replace('branch=main', 'branch=draft-id');
  expect((await (await post(draft, { requestId: 'ask-1', message: 'Change this map' })).json()).ticket).toBeNull();
  expect(create).not.toHaveBeenCalled();
});

// A chat answer alone must never create work: filing waits for the work seam (#3432) to turn it on.
it("files no ticket for the owner's proposal unless chat filing is on, and starts its job instead", async () => {
  const { deps, post, create } = await setup();
  deps.config.chatFilesEdits = undefined;
  const sent = await (await post(conversation, { requestId: 'ask-1', message: 'Change this map' })).json();
  expect(sent).toMatchObject({
    proposal: { plan: { title: 'Wider camp road' } },
    ticket: null,
    jobId: expect.any(String),
  });
  expect(create).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.jobs).all()).toMatchObject([{ id: sent.jobId }]);
});

it('files the ticket on a retry after the tracker refused it', async () => {
  const { post, create } = await setup();
  create.mockRejectedValueOnce(new Error('tracker down'));
  const request = { requestId: 'ask-1', message: 'Change this map' };
  expect((await (await post(conversation, request)).json()).ticket).toBeNull();
  expect((await (await post(conversation, request)).json()).ticket).toMatchObject({ state: 'working', number: 12 });
  expect(create).toHaveBeenCalledTimes(2);
});

it('publishes a ticket receipt to history that was read while filing', async () => {
  const { app, post, create } = await setup();
  let finish!: (ticket: { number: number; url: string }) => void;
  create.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const pending = post(conversation, { requestId: 'ask-1', message: 'Change this map' });
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  const history = await (await app.request(conversation, { headers: asUser(owner) })).json();
  expect(history.messages).toMatchObject([{ reply: 'On it.', ticket: { state: 'filing', number: null } }]);
  expect(history.answering).toEqual([history.messages[0].id]);
  finish({ number: 12, url: 'https://github.com/example/games/issues/12' });
  expect((await (await pending).json()).ticket).toMatchObject({ state: 'working', number: 12 });
  const after = await (
    await app.request(`${conversation}&after=${history.nextAfter}`, {
      headers: asUser(owner),
    })
  ).json();
  expect(after.messages).toMatchObject([{ id: history.messages[0].id, ticket: { state: 'working', number: 12 } }]);
  expect(after.answering).toEqual([]);
});

// With aiur off, a filed change request must also be queued, or no worker ever picks it up (#3428).
it('files through the work runner and queues the ticket, keeping the one ticket when queueing fails', async () => {
  const { deps, post, create } = await setup();
  const start = vi.fn().mockRejectedValueOnce(new Error('labels down'));
  const file = vi.fn(async ({ repo }: { repo: string }) => ({ repo, issue: 12 }));
  deps.registry.workRunner = { start, file, message: vi.fn(), cancel: vi.fn(), read: vi.fn() };
  const sent = await post(conversation, { requestId: 'ask-1', message: 'Change this map' });
  expect((await sent.json()).ticket).toMatchObject({ state: 'working', number: 12 });
  expect(file).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ repo: 'example/games', labels: expect.arrayContaining(['game:demo']) }),
  );
  expect(start).toHaveBeenCalledExactlyOnceWith(
    { repo: 'example/games', issue: 12 },
    expect.stringMatching(/^creator-edit-/),
  );
  expect(create).not.toHaveBeenCalled();
});

// A create whose acknowledgment was lost must not file a second ticket on the retry (#3432 repro): the retry files
// under the same key, which the runner answers from the issue carrying that key's marker.
it('retries a filing whose outcome is unknown under the same runner key', async () => {
  const { deps, post } = await setup();
  const file = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { name: 'OutcomeUnknownError' }))
    .mockResolvedValueOnce({ repo: 'example/games', issue: 12 });
  const start = vi.fn().mockResolvedValue({});
  deps.registry.workRunner = { start, file, message: vi.fn(), cancel: vi.fn(), read: vi.fn() };
  const request = { requestId: 'ask-1', message: 'Change this map' };
  expect((await (await post(conversation, request)).json()).ticket).toBeNull();
  expect((await (await post(conversation, request)).json()).ticket).toMatchObject({ number: 12 });
  expect(file).toHaveBeenCalledTimes(2);
  expect(file.mock.calls[1]![0].key).toBe(file.mock.calls[0]![0].key);
});

it('raises the card without a still when the capture fails, and none after approval', async () => {
  const { app, deps, post, generate, capture, notify } = await setup();
  capture.mockRejectedValueOnce(new Error('capture timed out'));
  await post(conversation, { requestId: 'ask-1', message: 'Change this map' });
  await generate('11111111-1111-4111-8111-111111111111');
  await notify();
  const round = latestRoundForTicket(deps.db, gameId, '12')!;
  expect(JSON.parse(round.media)).toEqual([{ kind: 'build', ref: `live-${round.id}` }]);
  const approved = await app.request(`${rounds}/${round.id}/answer`, {
    method: 'POST',
    headers: { ...asUser(owner), 'content-type': 'application/json' },
    body: JSON.stringify({ verdict: 'approved' }),
  });
  expect(approved.status).toBe(200);
  await generate('22222222-2222-4222-8222-222222222222');
  await notify();
  expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(1);
});

it('runs another notifier pass as soon as the scan beside it posts a round', async () => {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: owner,
      title: 'Demo',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: '2026-12-17T00:00:00.000Z',
    })
    .run();
  const commands = vi.fn(async () => []);
  const raiseRounds = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  await createReadyReviewNotifier(deps, { deliver: vi.fn(), commands, raiseRounds })();
  // The pass the scan's new round triggers, beyond the interval's own pass.
  await vi.waitFor(() => expect(commands).toHaveBeenCalledTimes(2));
});

it('queues one promotion when the creator approves the edit, however often it is seen (#3326)', async () => {
  const { app, post, deps, generate, notify } = await setup();
  await post(conversation, { requestId: 'ask-1', message: 'Change this map' });
  await generate('11111111-1111-4111-8111-111111111111');
  await notify();
  const round = latestRoundForTicket(deps.db, gameId, '12')!;
  for (let attempt = 0; attempt < 2; attempt++)
    await app.request(`${rounds}/${round.id}/answer`, {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'application/json' },
      body: JSON.stringify({ verdict: 'approved' }),
    });
  // The worker has not opened its PR yet, so the promotion waits at its first step.
  const github = vi.fn(async () => []);
  const run = createPromotions(deps, { github, gm: vi.fn() });
  await run();
  await run();
  expect(readPromotion(deps.db, gameId, '12')).toMatchObject({ roundId: round.id, step: 'queued', sha: round.sha });
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .filter((row) => row.key.startsWith('creator-promotion:')),
  ).toHaveLength(1);
  const card = await app.request(`${rounds}/${round.id}/promotion`, { headers: asUser(owner) });
  expect(await card.json()).toEqual({ promotion: { step: 'queued' } });
});
