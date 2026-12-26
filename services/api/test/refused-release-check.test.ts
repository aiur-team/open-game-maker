import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { FsBaseDocSource } from '../src/design/base-doc.js';
import { checkAfterRefusal } from '../src/releases/refused-release.js';
import { setReleaseRuntime } from '../src/releases/routes.js';
import { makeApp } from './helpers.js';
import { makeUpload } from './operator/release-check-fixture.js';
import { ids, setup } from './release-fixtures.js';

/* #3766: when a new version is not released, players stay on the live one while main has moved on. The health check
 * hears of it through an event, as it does when a game is opened to players. A release has an event of its own. */
async function publicGame() {
  const onBuildTested = vi.fn(async () => undefined);
  const { deps, runtime } = setup({ onBuildTested });
  const checkRights = vi.fn<typeof runtime.checkRights>(async () => []);
  setReleaseRuntime(deps, { ...runtime, checkRights, source: new FsBaseDocSource(deps.config.gamesRoot) });
  const change = (values: Partial<typeof schema.games.$inferInsert>) =>
    deps.db.update(schema.games).set(values).where(eq(schema.games.id, ids.game)).run();
  change({ visibility: 'listed', releaseState: 'released' });
  const upload = makeUpload(deps, (await makeApp(deps)).app);
  const refuse = () => {
    checkRights.mockResolvedValueOnce([{ code: 'rights', detail: 'not allowed' }] as never);
    return upload('b'.repeat(40), false, 422);
  };
  const asked = () => deps.db.select().from(schema.gameHealthEvents).all();
  return { deps, change, upload, refuse, asked, onBuildTested };
}

it('asks for a health check when the new release of a public game is refused', async () => {
  const { upload, refuse, asked } = await publicGame();
  await upload('a'.repeat(40));
  expect(asked()).toEqual([]);
  await refuse();
  expect(asked()).toMatchObject([{ gameId: ids.game, gameSlug: 'castle-game' }]);
});

it('asks for one when the publish is refused before main moves', async () => {
  const { deps, upload, asked } = await publicGame();
  await upload('a'.repeat(40));
  deps.config.gameReleaseCheck = true;
  await upload('b'.repeat(40), false, 422);
  expect(asked()).toHaveLength(1);
});

it('asks for one when the publish breaks off after main has moved', async () => {
  const { upload, asked, onBuildTested } = await publicGame();
  await upload('a'.repeat(40));
  onBuildTested.mockRejectedValueOnce(new Error('disk full'));
  await upload('b'.repeat(40));
  expect(asked()).toHaveLength(1);
});

it('asks for one when the job is stopped after main has moved', async () => {
  const { deps, upload, asked, onBuildTested } = await publicGame();
  await upload('a'.repeat(40));
  onBuildTested.mockImplementationOnce(async () => void deps.db.update(schema.jobs).set({ state: 'cancelled' }).run());
  expect(await upload('b'.repeat(40))).toMatchObject({ publishResult: 'skipped' });
  expect(asked()).toHaveLength(1);
});

it.each([
  ['a game that no player has a release of', { publishedReleaseId: null }],
  ['a game that is coming soon', { releaseState: 'coming_soon' as const }],
  ['a delisted game', { delistedAt: '2026-12-22T00:00:00.000Z' }],
  ['a test game', { test: true }],
])('asks for none for %s', async (_name, values) => {
  const { change, upload, refuse, asked } = await publicGame();
  await upload('a'.repeat(40));
  change(values);
  await refuse();
  expect(asked()).toEqual([]);
});

it('asks for none for a private game or a work branch', async () => {
  const { deps, change, upload, asked } = await publicGame();
  const { buildId } = await upload('a'.repeat(40));
  change({ visibility: 'private' });
  await upload('b'.repeat(40));
  change({ visibility: 'listed' });
  deps.db.update(schema.branches).set({ name: 'work' }).run();
  checkAfterRefusal(
    deps,
    ids.game,
    deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get()!.branchId,
  );
  expect(asked()).toEqual([]);
});
