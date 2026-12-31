import type { CommitOp, MergePlan, OfferedSave, SavedClash } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { commitScene } from '@ogm/design-log';
import { and, eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { landMergePlan, previewMergePlan } from '../src/branches/merge.js';
import { mergedVersions } from '../src/branches/merged-versions.js';
import { acquireLease } from '../src/design/lease.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { resolveBranch } from '../src/design/store.js';
import { offerLander } from '../src/editor-commits/offers.js';
import { awaitCommit } from '../src/editor-commits/waiting.js';
import * as commits from '../src/game-source/commit-reads.js';
import { missingOffer, requireOffersBuilt } from '../src/releases/merged-offers.js';
import { savedSceneSettings } from '../src/scenes/settings.js';
import { blankScene, readScene, writeScene } from '../src/scenes/store.js';
import { asUser } from './helpers.js';
import { ownRepositories } from './own-repositories.js';
import { ids, now } from './release-fixtures.js';

const VERSION = 'd'.repeat(40);
const json = (value: unknown) => JSON.stringify(value);
const extra = (order: number) => {
  const blank = blankScene('spooky-night', 'crypt');
  return { ...blank, layers: { ...blank.layers, extra: { kind: 'objects' as const, order } } };
};

function crypt(): OfferedSave {
  const saved = commitScene({
    ...{ head: { rev: 0, doc: blankScene('spooky-night', 'crypt') }, log: [], baseRev: 0, doc: extra(3) },
    ...{ author: 'creator', source: 'editor', label: '', now: new Date('2026-10-01T00:00:00Z') },
  });
  if (!saved.ok) throw new Error('fixture');
  return {
    ...{ kind: 'scene', id: 'crypt', name: 'Old crypt' },
    files: [
      { path: 'scenes/crypt.scene.json', content: json(saved.head) },
      { path: 'scenes/crypt.revs.jsonl', content: `${json(saved.revision)}\n` },
      { path: 'scenes/crypt.settings.json', content: json({ name: 'Old crypt', fields: {}, inPool: true }) },
    ],
  };
}
const fast: OfferedSave = {
  ...{ kind: 'preset', id: 'fast', name: 'Fast' },
  files: [
    {
      path: 'editor/presets/fast.json',
      content: json({ list: 'arena/settings', label: 'Fast', body: { values: { speed: 9 } } }),
    },
  ],
};
const gone: OfferedSave = { kind: 'fight', id: 'spears', name: 'Spears', files: [] };

afterEach(() => {
  vi.restoreAllMocks();
});

/** A version that took an offer with these scenes, presets and fights, and hasn't been merged into Main. */
async function takenVersion(saves: OfferedSave[], saved: SavedClash[] = [], rebuild = false) {
  const context = await ownRepositories();
  const { app, deps, answers, offer, decide, commit } = context;
  const { source } = getDesignRuntime(deps);
  const saveNamed = (id: string, kind: 'preset' | 'fight', label: string) =>
    deps.db
      .insert(schema.editorSaved)
      .values({ gameId: ids.game, kind, id, label, body: '[]', createdBy: ids.user, updatedAt: now })
      .run();
  saveNamed('spears', 'fight', 'Spears');
  const { id } = (await (await offer()).json()) as { id: string };
  const { plan: taking } = (await (await decide(id, 'take')).json()) as { plan: MergePlan };
  const version = taking.targetBranchId;
  const lease = (branchId: string) => ({
    ...{ actor: ids.user, sessionId: 's' },
    token: acquireLease(deps.sqlite, { gameId: ids.game, branchId, userId: ids.user, sessionId: 's' }).token,
  });
  await previewMergePlan(deps.sqlite, source, ids.game, taking.id);
  await landMergePlan(deps.sqlite, source, ids.game, taking.id, lease(version));

  answers.land_offer = { ok: true, sha: 'b'.repeat(40), landing: { saved, saves, rebuild } };
  const post = async (path: string, body: object = {}) => {
    const response = await app.request(`/api/v1/games/${ids.game}/branches/main/merges${path}`, {
      ...{ method: 'POST', body: json(body) },
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    });
    return { status: response.status, body: (await response.json()) as MergePlan & { error?: string } };
  };
  const start = () => post('', { sourceBranchId: version });
  const land = async (planId: string) => {
    await post(`/${planId}/preview`);
    const { sessionId, token } = lease(ids.main);
    return post(`/${planId}/land`, { sessionId, token });
  };
  const named = (kind: 'preset' | 'fight', savedId: string) =>
    deps.db
      .select()
      .from(schema.editorSaved)
      .where(
        and(
          ...[eq(schema.editorSaved.gameId, ids.game), eq(schema.editorSaved.kind, kind)],
          eq(schema.editorSaved.id, savedId),
        ),
      )
      .get();
  const waiting = () =>
    deps.db
      .select()
      .from(schema.uncommittedSaves)
      .where(eq(schema.uncommittedSaves.gameId, ids.game))
      .all()
      .map(({ kind, id: saveId }) => `${kind}/${saveId}`)
      .sort();
  const merged = () =>
    mergedVersions(deps.sqlite, ids.main, 0, resolveBranch(deps.sqlite, ids.game, 'main').headRev).merged;
  const landings = () =>
    context.operations.filter((op): op is Extract<CommitOp, { kind: 'land_offer' }> => op.kind === 'land_offer');
  const tick = offerLander(deps, { commit: { execute: commit } });
  return { ...context, post, start, land, named, waiting, merged, landings, tick };
}

it('puts the offered scenes, presets and fights into the editor only with the merge into Main', async () => {
  const { deps, start, land, named, waiting, merged, landings, tick } = await takenVersion([crypt(), gone, fast]);
  const { status, body: plan } = await start();
  expect([status, plan.conflicts, plan.carries]).toEqual([201, [], { sha: VERSION }]);
  expect(landings()).toEqual([{ kind: 'land_offer', gameId: ids.game, sha: VERSION, check: true }]);
  expect([readScene(deps.db, ids.game, 'crypt'), named('preset', 'fast'), waiting()]).toEqual([
    undefined,
    undefined,
    [],
  ]);

  expect((await land(plan.id)).status).toBe(200);
  const scene = readScene(deps.db, ids.game, 'crypt')!;
  expect(scene.head.doc).toMatchObject({ game: 'castle-game', layers: { extra: { order: 3 } } });
  expect(savedSceneSettings(deps.db, ids.game, 'crypt')).toMatchObject({ name: 'Old crypt', inPool: true });
  expect(named('preset', 'fast')).toMatchObject({ label: 'Fast', deletedAt: null });
  expect(named('fight', 'spears')!.deletedAt).not.toBeNull();
  expect(waiting()).toEqual(['fight/spears', 'preset/fast', 'scene/crypt']);

  /* Until git has the files in Main too, no release may say that the version is merged. */
  expect(merged()).toBeUndefined();
  await tick();
  await tick();
  expect(landings().slice(2)).toEqual([{ kind: 'land_offer', gameId: ids.game, sha: VERSION }]);
  expect(merged()).toEqual([VERSION]);
});

it('asks about a scene that changed in Main meanwhile, saved here or in git, and keeps what its owner keeps', async () => {
  const clash: SavedClash = { kind: 'fight', id: 'spears', name: 'Spears', here: 'changed', offered: 'deleted' };
  const { deps, post, start, land, named } = await takenVersion([crypt(), gone, fast], [clash]);
  const save = (baseRev: number, order: number) =>
    writeScene(deps.db, ids.game, {
      ...{ doc: extra(order), baseRev, author: 'creator', source: 'editor', label: '', now: new Date(now) },
    });
  save(0, 7);
  const { body: plan } = await start();
  expect(plan.conflicts.map(({ saved }) => `${saved!.kind}/${saved!.id}`)).toEqual(['fight/spears', 'scene/crypt']);
  await post(`/${plan.id}/conflicts/${plan.conflicts[0]!.id}`, { resolution: 'theirs' });
  await post(`/${plan.id}/conflicts/${plan.conflicts[1]!.id}`, { resolution: 'ours' });
  expect((await land(plan.id)).status).toBe(200);
  expect(named('fight', 'spears')!.deletedAt).toBeNull();
  /* The owner's own scene stays in the history. */
  const scene = readScene(deps.db, ids.game, 'crypt')!;
  expect([scene.head.rev, scene.head.doc.layers.extra]).toMatchObject([2, { order: 3 }]);
});

it('lands nothing when Main changed after its owner chose, or can’t hold the files', async () => {
  const { deps, answers, start, land, named } = await takenVersion([fast]);
  const { body: plan } = await start();
  awaitCommit(deps.db, ids.game, 'preset', 'fast');
  expect(await land(plan.id)).toEqual({ status: 409, body: { error: 'target_moved' } });
  expect([named('preset', 'fast'), resolveBranch(deps.sqlite, ids.game, 'main').headRev]).toEqual([undefined, 0]);

  const verdict = { allowed: false, reasons: [{ code: 'path' as const, detail: 'both' }] };
  answers.land_offer = { ok: false, clashes: ['src/main.js'], verdict };
  expect(await start()).toEqual({ status: 409, body: { error: 'offer_code_clash', clashes: ['src/main.js'] } });
});

it('tells the operator at once, and only once, when what reached Main meanwhile clashes', async () => {
  const { deps, answers, commit, start, land } = await takenVersion([]);
  await land((await start()).body.id);
  const verdict = { allowed: false, reasons: [{ code: 'path' as const, path: 'src/main.js', detail: 'both' }] };
  answers.land_offer = { ok: false, clashes: ['src/main.js'], verdict };
  let clock = Date.now();
  const tell = vi.fn<(text: string) => Promise<boolean>>(async () => true);
  const tick = offerLander(deps, { commit: { execute: commit }, now: () => clock, tell });
  await tick();
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('clashes with Main'));
  clock += 61 * 60_000;
  await tick();
  expect(tell).toHaveBeenCalledOnce();
});

it('tries the merge in git until it works, and tells the operator once after an hour', async () => {
  const { deps, answers, commit, start, land, merged } = await takenVersion([]);
  const { body: plan } = await start();
  await land(plan.id);
  const verdict = { allowed: false, reasons: [{ code: 'denylist' as const, detail: 'main moved' }] };
  answers.land_offer = { ok: false, verdict };
  let clock = Date.now();
  const tell = vi.fn(async () => true);
  const tick = offerLander(deps, { commit: { execute: commit }, now: () => clock, tell });
  await tick();
  expect(tell).not.toHaveBeenCalled();
  for (let hour = 0; hour < 2; hour++) {
    clock += 61 * 60_000;
    await tick();
  }
  expect(tell).toHaveBeenCalledOnce();
  expect(merged()).toBeUndefined();
  delete answers.land_offer;
  clock += 61 * 60_000;
  await tick();
  expect(merged()).toEqual([VERSION]);
});

it('lets a release go out only with a build that has the offer’s code', async () => {
  const { deps, start, land, tick } = await takenVersion([], [], true);
  const built = 'c'.repeat(40);
  const place = vi.spyOn(commits, 'readCommitPlace').mockResolvedValue({ onMain: true, after: false });
  const missing = () => missingOffer(deps, { gameId: ids.game, gitSha: built });
  expect(await missing()).toBeUndefined();
  await land((await start()).body.id);
  expect(await missing()).toBe('offer_waiting');
  await tick();
  expect(await missing()).toBe('offer_needs_build');
  expect(place).toHaveBeenLastCalledWith(deps, ids.game, built, 'b'.repeat(40));
  await expect(requireOffersBuilt(deps, { gameId: ids.game, gitSha: built })).rejects.toMatchObject({
    code: 'offer_needs_build',
  });

  place.mockResolvedValue({ onMain: true, after: true });
  expect(await missing()).toBeUndefined();
  place.mockRejectedValue(new Error('not asked again'));
  expect(await missing()).toBeUndefined();
});

it('needs no build for an offer of scenes alone', async () => {
  const { deps, start, land } = await takenVersion([crypt()]);
  await land((await start()).body.id);
  expect(await missingOffer(deps, { gameId: ids.game, gitSha: 'c'.repeat(40) })).toBeUndefined();
});
