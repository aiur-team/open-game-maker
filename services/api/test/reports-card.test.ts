import { GameCommand, type ReportApproval } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { asUser } from './helpers.js';
import { BUILD_HASH, ids, reportsApp } from './reports-helpers.js';

type Card = { report: ReportApproval };
const hint = { gameId: ids.game, buildHash: BUILD_HASH, text: 'The jump is too slow' };
async function setup() {
  const env = await reportsApp();
  const { app, deps, post } = env;
  const cards = async () => {
    const response = await app.request(`/api/v1/games/${ids.game}/commands`, { headers: asUser(ids.owner) });
    const data = (await response.json()) as { commands: unknown[] };
    return data.commands.map((card) => GameCommand.parse(card)) as Card[];
  };
  const fileWithBundle = async () => ((await (await post(hint)).json()) as { reportId: string }).reportId;
  const answer = (decisionId: string, body: unknown) =>
    app.request(`/api/v1/games/${ids.game}/commands/${encodeURIComponent(decisionId)}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asUser(ids.owner) },
      body: JSON.stringify({ version: 1, ...(body as object) }),
    });
  const jobs = () => deps.db.select().from(schema.jobs).all();
  return { ...env, cards, fileWithBundle, answer, jobs };
}

it('separates the player description from an older play-menu log', async () => {
  const { post, cards } = await setup();
  const text = [
    'The door is stuck.\n\nIt happens after I pick up the key.',
    'Snapshot: https://example.test/g/cellar?build=build_1&snapshot=snap_1\ntime 2026-12-14T12:00:00.000Z\ngame cellar\nbuild build_1\nmode play\nscreen 390x844\nagent Mozilla/5.0 (iPhone) Version/18.0 Mobile/15E148 Safari/604.1\nbridge ready\ndropped 0',
  ].join('\n\n');
  expect((await post({ ...hint, text })).status).toBe(201);
  const [card] = (await cards()) as Card[];
  expect(card!.report).toMatchObject({
    text: 'The door is stuck.\n\nIt happens after I pick up the key.',
    mode: 'play',
    device: 'iPhone, Safari',
    build_label: 'Build unknown',
  });
  expect(card!.report.diagnostics).toEqual(
    expect.arrayContaining([
      { key: 'Snapshot', value: 'https://example.test/g/cellar?build=build_1&snapshot=snap_1' },
      { key: 'screen', value: '390x844' },
    ]),
  );
});

it('identifies the reporter and distinguishes latest, older and unknown builds', async () => {
  const { deps, post, cards } = await setup();
  const at = '2026-12-14T12:00:00.000Z';
  deps.db.update(schema.user).set({ name: 'Maya' }).where(eq(schema.user.id, ids.player)).run();
  deps.db
    .insert(schema.branches)
    .values({
      id: 'branch_main',
      gameId: ids.game,
      name: 'main',
      gitRef: 'main',
      latestBuildId: 'build_latest',
      status: 'active',
      createdBy: ids.owner,
      createdAt: at,
    })
    .run();
  for (const [id, sha] of [
    ['build_latest', BUILD_HASH],
    ['build_old', 'b'.repeat(64)],
    ['build_same_commit', BUILD_HASH],
  ]) {
    deps.db
      .insert(schema.builds)
      .values({
        id: id!,
        gameId: ids.game,
        branchId: 'branch_main',
        gitSha: sha!,
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'hash',
        status: 'tested',
        artifact: 'present',
        artifactPath: id!,
        createdAt: at,
      })
      .run();
  }
  for (const [index, buildHash] of [BUILD_HASH, 'b'.repeat(64), 'c'.repeat(64), 'build_same_commit'].entries()) {
    expect((await post({ ...hint, screenshot: undefined, text: `Problem ${index}`, buildHash })).status).toBe(201);
  }
  const reports = ((await cards()) as Card[]).map((card) => card.report);
  expect(reports.map(({ build_label }) => build_label)).toEqual([
    'Latest build',
    'Older build',
    'Build unknown',
    'Older build',
  ]);
  expect(reports[0]!.reporter).toEqual({ role: 'player', name: 'Maya' });
});

// Kevin 12-18: owners archive a report; there is no "ask the player for more info" round trip (#3386).
it('archives a report off the owner list without telling the reporter or starting a repair', async () => {
  const { fileWithBundle, cards, answer, app, jobs } = await setup();
  const reportId = await fileWithBundle();
  expect((await answer(`report:${reportId}`, { option_id: 'archive' })).status).toBe(200);
  expect((await answer(`report:${reportId}`, { option_id: 'archive' })).status).toBe(409);
  expect(await cards()).toEqual([]);
  const response = await app.request('/api/v1/notifications?unread=1', { headers: asUser(ids.player) });
  expect(await response.json()).toEqual([]);
  expect(jobs()).toHaveLength(0);
});

// The web deploys separately from the API: an older bundle still answers Decline or Needs info, and must not get stuck.
it.each(['decline', 'needs_info'])('archives an answer of %s from an older web bundle without a notice', async (id) => {
  const { deps, fileWithBundle, cards, answer, app } = await setup();
  const reportId = await fileWithBundle();
  const response = await answer(`report:${reportId}`, { option_id: id, review: { likes: [id], dislikes: [] } });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ option_id: 'archive' });
  expect(deps.db.select().from(schema.reports).where(eq(schema.reports.id, reportId)).get()!.approval).toBe('archived');
  expect(await cards()).toEqual([]);
  expect(await (await app.request('/api/v1/notifications?unread=1', { headers: asUser(ids.player) })).json()).toEqual(
    [],
  );
});

it('does not disclose an email-valued name', async () => {
  const { deps, fileWithBundle, cards } = await setup();
  deps.db.update(schema.user).set({ name: 'P@EXAMPLE.TEST' }).where(eq(schema.user.id, ids.player)).run();
  await fileWithBundle();
  expect((await cards())[0]!.report.reporter).toEqual({ role: 'player' });
});

it('fences a report inbox read to the account that requested it', async () => {
  const { fileWithBundle, app } = await setup();
  await fileWithBundle();
  const path = `/api/v1/games/${ids.game}/commands`;
  const changed = await app.request(path, { headers: { ...asUser(ids.owner), 'x-ogm-expected-user-id': ids.player } });
  expect(changed.status).toBe(409);
  expect(await changed.json()).toMatchObject({ error: 'command_account_changed' });
  const owner = await app.request(path, { headers: { ...asUser(ids.owner), 'x-ogm-expected-user-id': ids.owner } });
  expect(owner.status).toBe(200);
  expect(owner.headers.get('cache-control')).toBe('private, no-store');
});
