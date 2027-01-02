import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, onTestFinished, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import artifactRoutes from '../src/artifacts/routes.js';
import { addAllowedUser, setAllowedRole } from '../src/auth/allow-list.js';
import { getsTaskAnswer } from '../src/game-conversation/task-turns.js';
import { queueReviewReminders } from '../src/review-rounds/reminders.js';
import { postRound } from '../src/review-rounds/store.js';
import { signIn } from './auth-helpers.js';
import { asUser, installUsers, makeApp, seedAccounts, type TestUser } from './helpers.js';
import { ids as release, insertBuild, setup as setupRelease } from './release-fixtures.js';
import { crash, ids, reportsApp } from './reports-helpers.js';

// A game can belong to someone else while an administrator keeps the same rights (#4503). Everyone below meets the same
// routes: the owner and the administrator get the same answer, and nobody else gains anything.
const maker = 'u_70000000-0000-4000-8000-000000000011';
const editor = 'u_70000000-0000-4000-8000-000000000012';
const user = (userId: string, email: string): TestUser => ({
  kind: 'user',
  userId,
  platformRole: 'none',
  capability: 'creator',
  email,
});
const others = [maker, editor, ids.player];

async function setup() {
  const env = await reportsApp();
  const { deps, app } = env;
  // The administrator runs the instance; the game belongs to another maker.
  deps.config.instanceOwnerId = ids.admin;
  const added = [user(maker, 'maker@example.test'), user(editor, 'editor@example.test')];
  installUsers(deps, added);
  seedAccounts(deps, added);
  deps.db.update(schema.games).set({ publishedReleaseId: 'release-1' }).where(eq(schema.games.id, ids.game)).run();
  deps.db
    .insert(schema.gameAccess)
    .values({
      gameId: ids.game,
      email: 'editor@example.test',
      access: 'edit',
      updatedBy: ids.owner,
      updatedAt: '2026-12-27',
    })
    .run();
  const call = (as: string, method: string, path: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method,
      headers: { ...asUser(as), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const jobs = () => deps.db.select().from(schema.jobs).all();
  return { ...env, call, jobs };
}

it('lets the owner and an administrator, and nobody else, manage who may play or edit', async () => {
  const { call } = await setup();
  const path = `/games/${ids.game}/access`;
  for (const as of [ids.owner, ids.admin]) {
    expect((await call(as, 'GET', path)).status, as).toBe(200);
    expect((await call(as, 'PUT', `${path}/maker%40example.test`, { access: 'play' })).status, as).toBe(200);
    expect(await (await call(as, 'GET', `/games/${ids.game}`)).json(), as).toMatchObject({ canManageAccess: true });
  }
  for (const as of others) {
    expect((await call(as, 'GET', path)).status, as).toBe(403);
    expect((await call(as, 'PUT', `${path}/maker%40example.test`, { access: 'edit' })).status, as).toBe(403);
    expect(await (await call(as, 'GET', `/games/${ids.game}`)).json(), as).toMatchObject({ canManageAccess: false });
  }
  const listed = async (as: string) => {
    const { games } = (await (await call(as, 'GET', '/games')).json()) as {
      games: { id: string; canManageAccess: boolean }[];
    };
    return games.find(({ id }) => id === ids.game)?.canManageAccess;
  };
  expect(await Promise.all([ids.owner, ids.admin, ...others].map(listed))).toEqual([true, true, false, false, false]);
});

it('does not let a game’s owner take an administrator’s rights away', async () => {
  const { call, deps } = await setup();
  const path = `/games/${ids.privateGame}/access/a%40example.test`;
  const refused = await call(ids.owner, 'PUT', path, { access: 'hide' });
  expect([refused.status, await refused.json()]).toEqual([409, expect.objectContaining({ error: 'admin_immutable' })]);
  // A row from before they were an administrator does not count either.
  deps.sqlite
    .prepare("INSERT OR REPLACE INTO game_access VALUES (?, 'a@example.test', 'hide', ?, '2026-12-01')")
    .run(ids.privateGame, ids.owner);
  expect(await (await call(ids.admin, 'GET', `/games/${ids.privateGame}`)).json()).toMatchObject({
    canEdit: true,
    canManageAccess: true,
  });
});

it('answers the chat of the owner and an administrator, each in their own thread and on their own count', async () => {
  const { call, deps } = await setup();
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  deps.gameConversation = { answer };
  deps.config.gameConversationEnabled = true;
  const path = `/games/${ids.game}/conversation/messages`;
  for (const url of [path, `${path}?branch=main`]) {
    for (const as of [ids.owner, ids.admin])
      expect((await call(as, 'POST', url, { requestId: `r-${as}`, message: `from ${as}` })).status, as).toBe(200);
    for (const as of others)
      expect((await call(as, 'POST', url, { requestId: 'r', message: 'Hi' })).status, as).toBe(403);
    // Neither reads what the other wrote.
    const { messages } = (await (await call(ids.owner, 'GET', url)).json()) as { messages: { message: string }[] };
    expect(messages.map(({ message }) => message)).toEqual([`from ${ids.owner}`]);
  }
  const turns = deps.db.select().from(schema.gameConversationTurns).all();
  expect(turns.map((turn) => [turn.userId, turn.message])).toEqual(
    [ids.owner, ids.admin, ids.owner, ids.admin].map((as) => [as, `from ${as}`]),
  );
});

it('starts the work an administrator asks for in the chat in the administrator’s name', async () => {
  const { call, deps, jobs } = await setup();
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'fixture', githubRepo: 'game', slug: 'game' })
    .where(eq(schema.games.id, ids.game))
    .run();
  const proposal = {
    kind: 'feature',
    complexity: 1,
    plan: {
      title: 'Add a lantern',
      summary: 'Light.',
      scope: { included: ['a lantern'], excluded: [] },
      tickets: [{ key: 'lantern', skills: ['gm-verify'], dependsOn: [], acceptanceCriteria: ['it glows'] }],
    },
  };
  deps.gameConversation = { answer: vi.fn().mockResolvedValue({ reply: 'On it.', proposal }) };
  deps.config.gameConversationEnabled = true;
  const sent = await call(ids.admin, 'POST', `/games/${ids.game}/conversation/messages?branch=main`, {
    requestId: 'lantern',
    message: 'Add a lantern',
  });
  expect(await sent.json()).toMatchObject({ admissionError: null, jobId: expect.any(String) });
  expect(jobs().map((job) => [job.creatorId, job.gameId])).toEqual([[ids.admin, ids.game]]);
  // The task's own chat answers the same two people.
  const jobId = jobs()[0]!.id;
  expect([ids.owner, ids.admin, ...others].map((as) => getsTaskAnswer(deps, as, jobId))).toEqual([
    true,
    true,
    false,
    false,
    false,
  ]);
  // The right goes with the role, not with the account.
  setAllowedRole(deps.db, 'a@example.test', 'maker');
  expect(getsTaskAnswer(deps, ids.admin, jobId)).toBe(false);
});

// The QA administrator's account has the admin role, but it only looks (#2953).
it('gives the QA administrator no owner rights', async () => {
  const { call, deps, post, jobs } = await setup();
  deps.db
    .update(schema.allowedUsers)
    .set({ addedBy: 'qa-health' })
    .where(eq(schema.allowedUsers.email, 'a@example.test'))
    .run();
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  deps.gameConversation = { answer };
  deps.config.gameConversationEnabled = true;
  const games = `/games/${ids.game}`;
  expect((await call(ids.admin, 'PUT', `${games}/access/maker%40example.test`, { access: 'edit' })).status).toBe(403);
  const sent = await call(ids.admin, 'POST', `${games}/conversation/messages`, { requestId: 'r', message: 'Hi' });
  expect(sent.status).toBe(403);
  expect(answer).not.toHaveBeenCalled();
  expect((await post(crash(), ids.admin)).status).toBe(201);
  expect(jobs()).toEqual([]);
  deps.config.instanceOwnerId = ids.owner;
  for (const path of ['/me/commands', '/me/tasks']) expect((await call(ids.admin, 'GET', path)).status, path).toBe(403);
});

it('repairs a bug an administrator files at once, booked on them and not on the owner', async () => {
  const { post, jobs } = await setup();
  for (const as of [maker, ids.player]) await post(crash(), as);
  expect(jobs()).toEqual([]);
  expect(await (await post(crash(), ids.admin)).json()).toMatchObject({ route: 'game_repair' });
  expect(jobs().map((job) => job.creatorId)).toEqual([ids.admin]);
});

it('shows an administrator the report cards and books the repair on whoever approves', async () => {
  const { call, post, jobs } = await setup();
  const { reportId } = (await (await post({ ...crash(), text: 'Stuck' }, ids.player)).json()) as { reportId: string };
  const { commands } = (await (await call(ids.admin, 'GET', `/games/${ids.game}/commands`)).json()) as {
    commands: { decision_id: string }[];
  };
  expect(commands.map(({ decision_id }) => decision_id)).toEqual([`report:${reportId}`]);
  const path = `/games/${ids.game}/commands/${encodeURIComponent(`report:${reportId}`)}/answer`;
  for (const as of others)
    expect((await call(as, 'POST', path, { version: 1, option_id: 'approve' })).status, as).toBe(403);
  expect((await call(ids.admin, 'POST', path, { version: 1, option_id: 'approve' })).status).toBe(200);
  expect(jobs().map((job) => job.creatorId)).toEqual([ids.admin]);
});

it('reminds the owner and the administrator who can answer, not every administrator', async () => {
  const { deps } = await setup();
  addAllowedUser(deps.db, { email: 'second@example.test', role: 'admin', addedBy: ids.admin });
  deps.db.update(schema.games).set({ slug: 'game' }).where(eq(schema.games.id, ids.game)).run();
  const round = {
    gameId: ids.game,
    track: 'art',
    phase: 'concept' as const,
    category: 'art' as const,
    round: 1,
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-01-01T00:00:00Z',
  };
  postRound(deps.db, { ...round, id: 'one', ticket: '42' });
  const remind = (day: string) =>
    queueReviewReminders(deps.db, deps.sqlite, Date.parse(day), undefined, deps.config.instanceOwnerId).map(
      (notification) => notification.userId,
    );
  expect(remind('2026-01-02T00:00:00Z')).toEqual([ids.owner, ids.admin]);
  expect(remind('2026-01-03T00:00:00Z')).toEqual([]);
  // An instance owner who is no administrator gets nothing for a game that is not theirs.
  setAllowedRole(deps.db, 'a@example.test', 'maker');
  postRound(deps.db, { ...round, id: 'two', round: 2, ticket: '43' });
  expect(remind('2026-01-04T00:00:00Z')).toEqual([ids.owner]);
});

it('opens the released version of a listed coming soon game for its owner, and for no other maker or player', async () => {
  const { deps, source } = setupRelease();
  const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  insertBuild(deps, source, { id: buildId });
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'snap_soon',
      gameId: release.game,
      branchId: release.main,
      buildId,
      headRev: 0,
      sha256: 'b'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: '2026-12-27T00:00:00.000Z',
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'rel_soon',
      gameId: release.game,
      seq: 1,
      version: '1.0.0',
      buildId,
      snapshotId: 'snap_soon',
      gitTag: 'castle-game/v1.0.0',
      kind: 'publish',
      changelogJson: '{}',
      publishedBy: release.user,
      publishedAt: '2026-12-27T00:00:00.000Z',
    })
    .run();
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', releaseState: 'coming_soon', publishedReleaseId: 'rel_soon' })
    .where(eq(schema.games.id, release.game))
    .run();
  installUsers(deps, [
    user(release.user, 'creator@example.test'),
    user(maker, 'maker@example.test'),
    { ...user(ids.player, 'p@example.test'), capability: 'player' },
  ]);
  const app = createApp(deps);
  app.route('/api/v1/artifacts', artifactRoutes);
  const open = async (as: string) =>
    (
      await app.request('/api/v1/artifacts/access', {
        method: 'POST',
        headers: { ...asUser(as), 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: release.game, buildId }),
      })
    ).status;
  expect([await open(release.user), await open(maker), await open(ids.player)]).toEqual([200, 404, 404]);
});

it('keeps an administrator an administrator when the operator also names them a maintainer', async () => {
  vi.stubEnv('OGM_MAINTAINER_EMAILS', 'other@example.com, Kim@Example.com');
  onTestFinished(() => void vi.unstubAllEnvs());
  const { app, deps } = await makeApp();
  app.get('/api/v1/zz-test/whoami', (c) => c.json(c.get('principal')));
  const outbox = () =>
    deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const { session } = await signIn(app, outbox, 'kim@example.com');
  const role = async () => (await app.request('/api/v1/zz-test/whoami', { headers: { cookie: session } })).json();
  setAllowedRole(deps.db, 'kim@example.com', 'admin');
  // A maintainer may not edit somebody else's game, so that role must not hide this one.
  expect(await role()).toMatchObject({ platformRole: 'admin' });
  setAllowedRole(deps.db, 'kim@example.com', 'maker');
  expect(await role()).toMatchObject({ platformRole: 'maintainer' });
});

// #4820: only the owner and an administrator see these in the Versions window. Hiding them is not what holds the line.
it('refuses publish, roll back and merge to everyone who may not change the game', async () => {
  const { call, deps } = await setup();
  deps.db
    .insert(schema.gameAccess)
    .values({
      gameId: ids.game,
      email: 'maker@example.test',
      access: 'play',
      updatedBy: ids.owner,
      updatedAt: '2026-12-27',
    })
    .run();
  const merges = `/games/${ids.game}/branches/main/merges`;
  const requests: [method: string, path: string, body?: unknown][] = [
    ['GET', `/games/${ids.game}/publish-preview?buildId=build-1`],
    ['POST', `/games/${ids.game}/publish`, { buildId: 'build-1', changelog: { summary: 'New', items: [] } }],
    ['GET', `/games/${ids.game}/rollback-preview?releaseId=release-1`],
    ['POST', `/games/${ids.game}/rollback`, { releaseId: 'release-1' }],
    ['POST', merges, { sourceBranchId: 'forest' }],
    ['POST', `${merges}/plan/conflicts/one`, { resolution: 'ours' }],
    ['POST', `${merges}/plan/resolve-all`, { resolution: 'theirs' }],
    ['POST', `${merges}/plan/preview`],
    ['POST', `${merges}/plan/land`, { sessionId: 'window', token: 1 }],
    ['POST', `${merges}/plan/abandon`],
  ];
  const statuses = (as: string) =>
    Promise.all(requests.map(async ([method, path, body]) => (await call(as, method, path, body)).status));
  // One may play every listed game, the other was invited to play this one.
  for (const as of [ids.player, maker]) expect(await statuses(as), as).toEqual(requests.map(() => 403));
  for (const as of [ids.owner, ids.admin]) expect(await statuses(as), as).not.toContain(403);
});
