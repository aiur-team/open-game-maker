import type { CommitOp, CommitResult } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { resolveBranch } from '../src/design/store.js';
import { filesOf } from '../src/editor-commits/files.js';
import { offerLander } from '../src/editor-commits/offers.js';
import { editorCommitter } from '../src/editor-commits/worker.js';
import { missingOffer } from '../src/releases/merged-offers.js';
import { decideScene, savedSceneSettings } from '../src/scenes/settings.js';
import { readScene, writeScene } from '../src/scenes/store.js';
import { viewer } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';
import { crypt, extra, fast, gone, takenVersion, VERSION } from './taken-version.js';

const FILE = 'src/main.js';
const both: CommitResult = {
  ...{ ok: false, clashes: [FILE] },
  verdict: { allowed: false, reasons: [{ code: 'path', path: FILE, detail: 'both' }] },
};

afterEach(() => {
  vi.restoreAllMocks();
});

/** An offer that was merged into Main here, and clashes there in git with newer code. */
async function clashing(saves = [crypt(), gone, fast]) {
  const world = await takenVersion(saves, [], true);
  const { app, deps, answers, commit, start, land } = world;
  /** Before the merge the game has a crypt of its own, which players have. */
  const ownCrypt = () => {
    const by = { author: 'creator', source: 'editor' as const, label: '', now: new Date(now) };
    writeScene(deps.db, ids.game, { doc: extra(7), baseRev: 0, ...by });
    decideScene(deps.db, ids.game, 'crypt', { name: 'My crypt', inPool: true });
    deps.sqlite.prepare(`UPDATE scene_settings SET checked_rev = 1 WHERE scene = 'crypt'`).run();
  };
  const merge = async () => {
    const { body: plan } = await start();
    for (const { id } of plan.conflicts) await world.post(`/${plan.id}/conflicts/${id}`, { resolution: 'ours' });
    expect((await land(plan.id)).status).toBe(200);
    return plan.id;
  };
  const get = async (path: string, user = ids.user) => {
    const response = await app.request(`/api/v1/games/${ids.game}${path}`, { headers: asUser(user) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const listed = async () => (await get('/clashing-offers')).body.offers;
  const missing = () => missingOffer(deps, { gameId: ids.game, gitSha: 'c'.repeat(40) });
  /** Main in git changed so that nothing clashes, or never did. */
  const joins = (sha = 'b'.repeat(40)) => {
    answers.land_offer = { ok: true, sha, landing: { saved: [], saves, rebuild: true } };
  };
  const clash = async () => {
    const id = await merge();
    answers.land_offer = both;
    await world.tick();
    return id;
  };
  /** The next answer to `land_offer` comes when it is given. */
  const held = () => {
    let answer!: (result: CommitResult | Error) => void;
    const waits = new Promise<CommitResult | Error>((resolve) => (answer = resolve));
    const usual = commit.getMockImplementation()!;
    commit.mockImplementation(async (op: CommitOp) => {
      if (op.kind !== 'land_offer') return usual(op);
      world.operations.push(op);
      commit.mockImplementation(usual);
      const result = await waits;
      if (result instanceof Error) throw result;
      return result;
    });
    return answer;
  };
  const tries = () => world.landings().filter(({ check }) => !check).length;
  return { ...world, ownCrypt, merge, get, listed, missing, joins, clash, held, tries };
}

it('shows the owner which files clash, and undoes the merge so that everything is as before it', async () => {
  const world = await clashing();
  const { deps, version, start, merge, undo, named, waiting, merged, tries, tick } = world;
  const fight = named('fight', 'spears');
  const planId = await world.clash();
  expect(await world.listed()).toEqual([
    { planId, targetBranchId: ids.main, version: resolveBranch(deps.sqlite, ids.game, version).name, files: [FILE] },
  ]);
  expect((await world.get('/clashing-offers', viewer.userId)).status).toBeGreaterThanOrEqual(403);
  expect((await world.get(`/branches/main/merges/${planId}`)).body.carries).toMatchObject({ clashes: [FILE] });
  expect(await world.missing()).toBe('offer_clashes');
  world.joins();
  expect(await start()).toEqual({ status: 409, body: { error: 'offer_clashes_with_main' } });

  expect((await undo(planId)).status).toBe(200);
  expect([readScene(deps.db, ids.game, 'crypt'), savedSceneSettings(deps.db, ids.game, 'crypt')]).toEqual([
    undefined,
    undefined,
  ]);
  expect([named('preset', 'fast'), named('fight', 'spears'), waiting()]).toEqual([undefined, fight, []]);
  expect([await world.listed(), await world.missing(), merged()]).toEqual([[], undefined, undefined]);
  const before = tries();
  await tick();
  expect(tries()).toBe(before);

  /* Its version can be merged again, and then it arrives. */
  expect(resolveBranch(deps.sqlite, ids.game, version).status).toBe('active');
  await merge();
  await tick();
  expect([merged(), named('preset', 'fast')!.label]).toEqual([[VERSION], 'Fast']);
});

it('gives a scene back with its settings and its check, and keeps what somebody changed since', async () => {
  const { deps, ownCrypt, clash, undo, named, waiting } = await clashing();
  ownCrypt();
  /* Main in git has it. */
  deps.sqlite.prepare('DELETE FROM uncommitted_saves').run();
  const planId = await clash();
  const scene = () => readScene(deps.db, ids.game, 'crypt')!.head;
  expect([scene().doc.layers.extra, savedSceneSettings(deps.db, ids.game, 'crypt')!.name]).toMatchObject([
    { order: 3 },
    'Old crypt',
  ]);
  deps.sqlite.prepare(`UPDATE editor_saved SET label = 'Faster', updated_at = 'later' WHERE id = 'fast'`).run();
  expect(await undo(planId)).toMatchObject({ status: 200, body: { kept: ['Fast'] } });
  expect(scene().doc.layers.extra).toMatchObject({ order: 7 });
  expect(waiting()).toEqual(['preset/fast']);
  expect(savedSceneSettings(deps.db, ids.game, 'crypt')).toMatchObject({ name: 'My crypt', checkedRev: scene().rev });
  expect(named('preset', 'fast')!.label).toBe('Faster');
});

it.each([
  ['whose creator has saved it', true, ['Old crypt'], 7],
  ['that no creator has saved', false, [], undefined],
])(
  "undoes a merge without taking an agent's draft of a scene %s for the creator's",
  async (_name, own, kept, order) => {
    const { deps, ownCrypt, clash, undo } = await clashing();
    if (own) ownCrypt();
    const by = { author: 'agent:7' as const, source: 'cli' as const, label: '', now: new Date(now) };
    const draft = extra(7);
    const layers = { ...draft.layers, more: { kind: 'objects' as const, order: 9 } };
    writeScene(deps.db, ids.game, { doc: { ...draft, layers }, baseRev: own ? 1 : 0, ...by });
    const before = readScene(deps.db, ids.game, 'crypt');
    const committed = () => {
      const { files } = filesOf(deps.db, { gameId: ids.game, kind: 'scene', id: 'crypt' });
      const head = files.find(({ path }) => path.endsWith('crypt.scene.json'));
      return head && (JSON.parse(head.content) as { doc: ReturnType<typeof extra> }).doc.layers;
    };
    expect(committed()?.extra.order).toBe(order);
    expect(await undo(await clash())).toMatchObject({ status: 200, body: kept.length ? { kept } : {} });
    expect(committed()?.extra.order).toBe(order);
    expect(committed() ?? {}).not.toHaveProperty('more');
    const after = readScene(deps.db, ids.game, 'crypt')!;
    if (own) expect(after.log[1]!.author).toBe('agent:7');
    else expect(after).toEqual(before);
  },
);

it("leaves an agent's draft where it is when the offer changed only the scene's settings", async () => {
  const settingsOnly = { ...crypt(), files: crypt().files.filter(({ path }) => path.endsWith('settings.json')) };
  const { deps, clash, undo } = await clashing([settingsOnly]);
  const by = { source: 'editor' as const, label: '', now: new Date(now) };
  writeScene(deps.db, ids.game, { doc: extra(7), baseRev: 0, author: 'creator', ...by });
  writeScene(deps.db, ids.game, { doc: extra(3), baseRev: 1, author: 'agent:7', ...by });
  const before = readScene(deps.db, ids.game, 'crypt');
  const { status, body } = await undo(await clash());
  expect([status, body]).toEqual([200, { rev: expect.any(Number) }]);
  expect(readScene(deps.db, ids.game, 'crypt')).toEqual(before);
});

it('commits no part of an offer to Main before git has all of it', async () => {
  const { deps, commit, operations, clash, joins, tick, waiting } = await clashing();
  await clash();
  const save = editorCommitter(deps, { commit: { execute: commit }, tell: async () => true });
  const saves = () => operations.filter(({ kind }) => kind === 'save_editor_files').length;
  await save();
  expect([saves(), waiting().length]).toEqual([0, 3]);
  joins();
  await offerLander(deps, { commit: { execute: commit } })();
  await tick();
  await save();
  expect([saves() > 0, waiting()]).toEqual([true, []]);
});

it('undoes nothing while git merges, and merges nothing that was undone', async () => {
  const { merge, held, undo, tick, tries, merged } = await clashing();
  const planId = await merge();
  const answer = held();
  const landing = tick();
  expect(await undo(planId)).toEqual({ status: 409, body: { error: 'offer_waits_for_main' } });
  answer(both);
  await landing;
  expect((await undo(planId)).status).toBe(200);
  const before = tries();
  await tick();
  expect([tries(), merged()]).toEqual([before, undefined]);
});

it('refuses to undo what git merged, also when that answer got lost', async () => {
  const { merge, held, joins, undo, post, tries, merged } = await clashing();
  const planId = await merge();
  const answer = held();
  const first = post(`/${planId}/retry`);
  await vi.waitFor(() => expect(tries()).toBe(1));
  answer(new Error('timed out'));
  await first;
  expect(await undo(planId)).toEqual({ status: 409, body: { error: 'offer_waits_for_main' } });
  joins();
  await post(`/${planId}/retry`);
  expect(merged()).toEqual([VERSION]);
  expect(await undo(planId)).toEqual({ status: 409, body: { error: 'merge_brought_offer' } });
});

it('merges it once when its owner tries again after Main was changed', async () => {
  const { deps, commit, clash, joins, held, post, tries, merged, listed, missing } = await clashing();
  const planId = await clash();
  expect((await post(`/${planId}/retry`)).body.carries).toMatchObject({ clashes: [FILE] });
  joins();
  const [answer, before] = [held(), tries()];
  const retried = post(`/${planId}/retry`);
  await vi.waitFor(() => expect(tries()).toBe(before + 1));
  const landing = offerLander(deps, { commit: { execute: commit } })();
  answer({ ok: true, sha: 'b'.repeat(40) });
  expect((await retried).body.carries).toEqual({ sha: VERSION, onMain: 'b'.repeat(40), rebuild: true, saves: true });
  await landing;
  await post(`/${planId}/retry`);
  expect([tries(), merged(), await listed()]).toEqual([before + 1, [VERSION], []]);
  expect(await missing().catch(() => 'asked git')).not.toBe('offer_clashes');
});

it('tells the operator of a clash that nobody settled for an hour, once', async () => {
  const { deps, commit, clash } = await clashing([]);
  await clash();
  let clock = Date.now();
  const tell = vi.fn<(text: string) => Promise<boolean>>(async () => true);
  const tick = offerLander(deps, { commit: { execute: commit }, now: () => clock, tell });
  await tick();
  expect(tell).not.toHaveBeenCalled();
  for (let hour = 0; hour < 2; hour++) {
    clock += 61 * 60_000;
    await tick();
  }
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('clashed with Main'));
});
