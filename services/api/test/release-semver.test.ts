import { describe, expect, it } from 'vitest';
import { ids, insertBuild, insertManualTransaction, now, publish, setGravity, setup } from './release-fixtures.js';
import { asUser, makeApp } from './helpers.js';
import { createVersionCounts } from '../src/branches/version-counts.js';
import { publish as publishRelease } from '../src/releases/service.js';

describe('release semver', () => {
  it('uses the strongest change classification in the preview and saved release', async () => {
    const { deps, source } = setup();
    deps.sqlite
      .prepare(
        "UPDATE games SET repo_visibility = 'public', github_owner = 'example', github_repo = 'game' WHERE id = ?",
      )
      .run(ids.game);
    insertBuild(deps, source);
    const { app } = await makeApp(deps);
    expect(await (await publish(app)).json()).toMatchObject({ version: '1.0.0' });

    const add = (id: string, kind: string, impact: string, text: string) =>
      deps.sqlite
        .prepare('INSERT INTO change_notes (id, game_id, kind, impact, text, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, ids.game, kind, impact, text, now);
    add('patch', 'fix', 'patch', 'Fixed the gate');
    let preview = await app.request(`/api/v1/games/${ids.game}/publish-preview?buildId=${ids.build}`, {
      headers: asUser(ids.user),
    });
    expect(await preview.json()).toMatchObject({ version: '1.0.1' });
    expect(await (await publish(app)).json()).toMatchObject({ version: '1.0.1' });

    add('minor', 'add', 'minor', 'Added forest levels');
    deps.sqlite
      .prepare('UPDATE change_notes SET url = ? WHERE id = ?')
      .run('https://github.com/example/game/pull/42', 'minor');
    expect(await (await publish(app)).json()).toMatchObject({
      version: '1.1.0',
      changelog: { items: [{ url: 'https://github.com/example/game/pull/42' }] },
    });
    add('major', 'add', 'major', 'Added a new game mode');
    add('patch2', 'fix', 'patch', 'Fixed a torch');
    preview = await app.request(`/api/v1/games/${ids.game}/publish-preview?buildId=${ids.build}`, {
      headers: asUser(ids.user),
    });
    expect(await preview.json()).toMatchObject({ version: '2.0.0' });
    expect(await (await publish(app)).json()).toMatchObject({
      version: '2.0.0',
      changelog: {
        items: [
          expect.objectContaining({ text: 'Added a new game mode', impact: 'major' }),
          expect.objectContaining({ text: 'Fixed a torch', impact: 'patch' }),
        ],
      },
    });
    await expect(createVersionCounts(deps.sqlite).publishCount(ids.game)).resolves.toBe(2);
  });
});

it('stores build notes on the release and does not repeat them when the same build is republished', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.sqlite.prepare('UPDATE builds SET release_notes_json = ? WHERE id = ?').run(
    JSON.stringify({
      baseReleaseId: null,
      baseSha: null,
      entries: [{ kind: 'add', impact: 'minor', text: 'Added the forest' }],
    }),
    ids.build,
  );
  const { app } = await makeApp(deps);
  expect(await (await publish(app)).json()).toMatchObject({
    changelog: { items: [{ kind: 'add', impact: 'minor', text: 'Added the forest' }] },
  });
  expect(await (await publish(app)).json()).toMatchObject({ version: '1.0.1', changelog: { items: [] } });
});

it('skips a legacy major reservation made by an older publisher', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  await publish(app);
  deps.sqlite.prepare('INSERT INTO release_tag_reservations (game_id, number) VALUES (?, ?)').run(ids.game, 2);
  deps.sqlite
    .prepare('INSERT INTO change_notes (id, game_id, kind, impact, text, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('major_legacy', ids.game, 'add', 'major', 'Added a new mode', now);
  expect(await (await publish(app)).json()).toMatchObject({ version: '3.0.0' });
});

it('publishes only notes belonging to the selected job', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.sqlite
    .prepare('UPDATE builds SET job_id = ?, release_notes_json = ? WHERE id = ?')
    .run('job_shipped', JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [] }), ids.build);
  const add = deps.sqlite.prepare(
    'INSERT INTO change_notes (id, game_id, job_id, kind, impact, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  add.run('included', ids.game, 'job_shipped', 'fix', 'patch', 'Fixed the gate', now);
  add.run('unmerged', ids.game, 'job_other', 'add', 'major', 'Unreleased mode', now);
  const { app } = await makeApp(deps);
  expect(await (await publish(app)).json()).toMatchObject({
    version: '1.0.0',
    changelog: { items: [expect.objectContaining({ text: 'Fixed the gate' })] },
  });
  expect(deps.sqlite.prepare('SELECT release_id AS releaseId FROM change_notes WHERE id = ?').get('unmerged')).toEqual({
    releaseId: null,
  });
});

it('rebases overlapping builds by source identity without dropping the later change', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const first = { kind: 'add', impact: 'minor', source: 'pr:41', text: 'Added a forest' };
  const second = { kind: 'fix', impact: 'patch', source: 'pr:42', text: 'Fixed the gate' };
  const save = deps.sqlite.prepare('UPDATE builds SET release_notes_json = ?, git_sha = ? WHERE id = ?');
  save.run(JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [first] }), 'a'.repeat(40), ids.build);
  save.run(
    JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [first, second] }),
    'b'.repeat(40),
    ids.build2,
  );
  const { app } = await makeApp(deps);
  expect(await (await publish(app, ids.build)).json()).toMatchObject({ changelog: { items: [first] } });
  expect(await (await publish(app, ids.build2)).json()).toMatchObject({
    version: '1.0.1',
    changelog: { items: [second] },
  });
});

it('keeps distinct tickets with identical wording and removes private links', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  const entries = [
    {
      kind: 'fix',
      impact: 'patch',
      source: 'pr:1',
      text: 'Fixed a gate',
      url: 'https://github.com/example/game/pull/1',
    },
    {
      kind: 'fix',
      impact: 'patch',
      source: 'pr:2',
      text: 'Fixed a gate',
      url: 'https://github.com/example/game/pull/2?token=secret',
    },
  ];
  deps.sqlite
    .prepare('UPDATE builds SET release_notes_json = ? WHERE id = ?')
    .run(JSON.stringify({ baseReleaseId: null, baseSha: null, entries }), ids.build);
  const { app } = await makeApp(deps);
  const response = (await (await publish(app)).json()) as {
    changelog: { items: Array<{ text: string; url?: string }> };
  };
  expect(response.changelog.items).toHaveLength(2);
  expect(response.changelog.items.every((item) => item.url === undefined)).toBe(true);
});

it('only keeps canonical ticket links for the game public repository', async () => {
  const { deps, source } = setup();
  deps.sqlite
    .prepare("UPDATE games SET repo_visibility = 'public', github_owner = 'example', github_repo = 'game' WHERE id = ?")
    .run(ids.game);
  insertBuild(deps, source);
  const entries = [
    { kind: 'fix', source: 'pr:1', text: 'Fixed one', url: 'https://github.com/example/game/pull/1' },
    { kind: 'fix', source: 'pr:2', text: 'Fixed two', url: 'https://github.com/example/game/pull/2?token=private' },
    { kind: 'fix', source: 'pr:3', text: 'Fixed three', url: 'https://github.com/other/private/issues/3' },
  ];
  deps.sqlite
    .prepare('UPDATE builds SET release_notes_json = ? WHERE id = ?')
    .run(JSON.stringify({ baseReleaseId: null, baseSha: null, entries }), ids.build);
  const { app } = await makeApp(deps);
  const response = (await (await publish(app)).json()) as { changelog: { items: Array<{ url?: string }> } };
  expect(response.changelog.items.map((item) => item.url)).toEqual([
    'https://github.com/example/game/pull/1',
    undefined,
    undefined,
  ]);
});

it.each([
  ['nothing to say', []],
  ['a change from the editor', ['Gravity: 9.8 → 3']],
])('keeps a build’s notes when a release with %s shipped during the build', async (_what, texts) => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  if (texts.length) insertManualTransaction(deps, { id: ids.tx1, rev: 1, label: 'world.gravity', ...setGravity(3) });
  const note = { kind: 'fix', impact: 'patch', source: 'pr:1', text: 'Fixed a gate' };
  deps.sqlite
    .prepare('UPDATE builds SET release_notes_json = ? WHERE id = ?')
    .run(JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [note] }), ids.build2);
  const { app } = await makeApp(deps);
  const first = (await (await publish(app, ids.build)).json()) as { changelog: { items: { text: string }[] } };
  expect(first.changelog.items.map(({ text }) => text)).toEqual(texts);
  expect(await (await publish(app, ids.build2)).json()).toMatchObject({ changelog: { items: [note] } });
});

it('refuses a build that was made before a rollback', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const { app } = await makeApp(deps);
  const first = (await (await publish(app, ids.build)).json()) as { id: string };
  const second = (await (await publish(app, ids.build2)).json()) as { id: string };
  const late = insertBuild(deps, source, { id: 'build_01H7KMW81X8QF3B2N5D6V9C0AZ' });
  const entries = [{ kind: 'fix', impact: 'patch', source: 'pr:1', text: 'Fixed a gate' }];
  deps.sqlite
    .prepare('UPDATE builds SET release_notes_json = ? WHERE id = ?')
    .run(JSON.stringify({ baseReleaseId: second.id, baseSha: null, entries }), late);
  const rollback = await app.request(`/api/v1/games/${ids.game}/rollback`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId: first.id }),
  });
  expect(rollback.status).toBe(201);
  expect(await (await publish(app, late)).json()).toEqual({ error: 'release_notes_stale' });
});

it('keeps an updated ticket note when an earlier revision shipped during the build', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const first = {
    kind: 'add',
    impact: 'minor',
    source: 'note:ticket42',
    revision: 'a'.repeat(64),
    text: 'Added a forest',
  };
  const revised = { ...first, revision: 'b'.repeat(64), text: 'Added forests and caves' };
  const save = deps.sqlite.prepare('UPDATE builds SET release_notes_json = ?, git_sha = ? WHERE id = ?');
  save.run(JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [first] }), 'a'.repeat(40), ids.build);
  save.run(JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [revised] }), 'b'.repeat(40), ids.build2);
  const { app } = await makeApp(deps);
  await publish(app, ids.build);
  expect(await (await publish(app, ids.build2)).json()).toMatchObject({
    version: '1.1.0',
    changelog: { items: [revised] },
  });
});

it('rejects stale changelog metadata before moving the design source', async () => {
  const { deps, source, operations } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const { app } = await makeApp(deps);
  expect((await publish(app, ids.build)).status).toBe(201);
  deps.sqlite.prepare('UPDATE builds SET release_notes_json = ? WHERE id = ?').run(
    JSON.stringify({
      baseReleaseId: 'missing_release',
      baseSha: null,
      entries: [{ kind: 'fix', text: 'Fixed a gate' }],
    }),
    ids.build2,
  );
  insertManualTransaction(deps, {
    id: ids.tx1,
    rev: 1,
    buildId: ids.build2,
    label: 'Change gravity',
    commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value: 3 }],
  });
  const before = operations.length;
  const response = await publish(app, ids.build2);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'release_notes_stale' });
  expect(operations).toHaveLength(before);
});

it.each([{ mode: 'automatic' as const }, { requireListed: true, activeJobId: ids.job }])(
  'refuses an automatic release from an old builder without changelog metadata (%j)',
  async (policy) => {
    const { deps, source, runtime } = setup();
    insertBuild(deps, source);
    deps.sqlite.prepare('UPDATE builds SET release_notes_json = NULL WHERE id = ?').run(ids.build);
    deps.sqlite.prepare("UPDATE games SET visibility = 'listed' WHERE id = ?").run(ids.game);
    await expect(
      publishRelease(deps, runtime, {
        gameId: ids.game,
        buildId: ids.build,
        actor: ids.user,
        ...policy,
      }),
    ).rejects.toMatchObject({ code: 'release_notes_missing' });
  },
);

it('does not offer a manually published release from an old checked worker build', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.sqlite.prepare('UPDATE builds SET job_id = ?, release_notes_json = NULL WHERE id = ?').run(ids.job, ids.build);
  const { app } = await makeApp(deps);
  const preview = await app.request(`/api/v1/games/${ids.game}/publish-preview?buildId=${ids.build}`, {
    headers: asUser(ids.user),
  });
  expect(preview.status).toBe(409);
  const response = await publish(app);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'release_notes_missing' });
});

it('removes old public links after a repository becomes private and changes the public cache key', async () => {
  const { deps, source } = setup();
  deps.sqlite
    .prepare(
      "UPDATE games SET visibility = 'listed', repo_visibility = 'public', github_owner = 'example', github_repo = 'game' WHERE id = ?",
    )
    .run(ids.game);
  insertBuild(deps, source);
  deps.sqlite
    .prepare('INSERT INTO change_notes (id, game_id, kind, source, url, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('note', ids.game, 'fix', 'pr:42', 'https://github.com/example/game/pull/42', 'Fixed the gate', now);
  const { app } = await makeApp(deps);
  await publish(app);
  const endpoint = `/api/v1/games/${ids.game}/published`;
  const before = await app.request(endpoint, { headers: asUser(ids.user) });
  expect(await before.json()).toMatchObject({
    changelog: { items: [{ url: 'https://github.com/example/game/pull/42' }] },
  });
  const etag = before.headers.get('etag')!;
  deps.sqlite.prepare("UPDATE games SET repo_visibility = 'private' WHERE id = ?").run(ids.game);
  const after = await app.request(endpoint, { headers: { ...asUser(ids.user), 'if-none-match': etag } });
  expect(after.status).toBe(200);
  const body = (await after.json()) as { changelog: { items: Array<Record<string, unknown>> } };
  expect(body.changelog.items[0]).not.toHaveProperty('url');
  expect(body.changelog.items[0]).not.toHaveProperty('source');
  expect(body.changelog.items[0]).not.toHaveProperty('revision');
  const list = (await (
    await app.request(`/api/v1/games/${ids.game}/releases`, { headers: asUser(ids.user) })
  ).json()) as { releases: Array<{ changelog: { items: Array<Record<string, unknown>> } }> };
  expect(list.releases[0]!.changelog.items[0]).not.toHaveProperty('url');
});

it('records the restore commit as the source of a rollback release', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  const first = (await (await publish(app)).json()) as { id: string };
  await publish(app);
  const response = await app.request(`/api/v1/games/${ids.game}/rollback`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId: first.id }),
  });
  expect(response.status).toBe(201);
  const restored = (await response.json()) as { id: string };
  expect(deps.sqlite.prepare('SELECT source_sha AS sha FROM releases WHERE id = ?').get(restored.id)).toEqual({
    sha: 'd'.repeat(40),
  });
});

it('rebases overlapping builds along the live lineage after health recovery rewinds a release', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  insertBuild(deps, source, { id: 'build_repaired' });
  insertBuild(deps, source, { id: 'build_later' });
  const { app } = await makeApp(deps);
  const first = (await (await publish(app, ids.build)).json()) as { id: string };
  const failed = { kind: 'fix', impact: 'patch', source: 'pr:bad', text: 'Failed update' };
  const repaired = { kind: 'add', impact: 'minor', source: 'pr:good', text: 'Added the forest' };
  const later = { kind: 'fix', impact: 'patch', source: 'pr:later', text: 'Fixed the gate' };
  const save = deps.sqlite.prepare('UPDATE builds SET release_notes_json = ?, git_sha = ? WHERE id = ?');
  save.run(JSON.stringify({ baseReleaseId: first.id, baseSha: null, entries: [failed] }), 'b'.repeat(40), ids.build2);
  expect((await publish(app, ids.build2)).status).toBe(201);
  deps.sqlite.prepare('UPDATE games SET published_release_id = ? WHERE id = ?').run(first.id, ids.game);
  save.run(
    JSON.stringify({ baseReleaseId: first.id, baseSha: null, entries: [repaired] }),
    'c'.repeat(40),
    'build_repaired',
  );
  expect((await publish(app, 'build_repaired')).status).toBe(201);
  save.run(
    JSON.stringify({ baseReleaseId: first.id, baseSha: null, entries: [repaired, later] }),
    'd'.repeat(40),
    'build_later',
  );
  const result = await publish(app, 'build_later');
  expect(result.status).toBe(201);
  expect(await result.json()).toMatchObject({ changelog: { items: [later] } });
});
