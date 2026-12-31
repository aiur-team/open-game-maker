import type { SavedClash } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { resolveBranch } from '../src/design/store.js';
import { offerLander } from '../src/editor-commits/offers.js';
import { awaitCommit } from '../src/editor-commits/waiting.js';
import * as commits from '../src/game-source/commit-reads.js';
import { missingOffer, requireOffersBuilt } from '../src/releases/merged-offers.js';
import { savedSceneSettings } from '../src/scenes/settings.js';
import { readScene, writeScene } from '../src/scenes/store.js';
import { ids, now } from './release-fixtures.js';
import { crypt, extra, fast, gone, takenVersion, VERSION } from './taken-version.js';

afterEach(() => {
  vi.restoreAllMocks();
});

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
