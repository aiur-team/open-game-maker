import { expect, it } from 'vitest';

import type { DesignDoc, GameManifest, OverrideKey, WorkingSet } from '@ogm/contracts';

import { reapply } from '../src/reapply.js';
import { ids } from './helpers.js';

const control = {
  id: 'enemy.speed',
  label: 'Speed',
  scope: 'global',
  path: '/globals/enemy.speed',
  widget: { kind: 'count', min: 0, max: 100, semantics: 'param' },
  default: 1,
};
const manifest = { controls: [control], overrides: { aliases: {}, retired: [] } } as unknown as GameManifest;
const baseDoc: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
const key = `enemy.speed@${ids.entity}` as OverrideKey;

/* The card asked "Yours: 2" or "New" about an enemy that the new build had never heard of (#5277). */
it('asks nothing about a thing that only its maker placed', () => {
  const thing = { entityId: ids.entity, prefab: 'enemy', txId: ids.tx };
  const workingSet: WorkingSet = {
    ...{ gameId: ids.game, branchId: ids.branch, buildId: ids.build, headRev: 2 },
    entries: {
      [key]: {
        ...{ key, controlId: 'enemy.speed', targetId: ids.entity, value: 2, baseValueAtEdit: 1 },
        ...{ txId: ids.tx, rev: 2, status: 'carried' },
      },
    },
    entityOps: { [ids.entity]: { ...thing, kind: 'create', parent: 'level_1', props: { 'enemy.speed': 1 } } },
  };
  const { report, rebased } = reapply({
    from: { buildId: ids.build, baseDoc, manifest },
    to: { buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ', baseDoc, manifest },
    ...{ workingSet, targetControls: [] },
  });
  expect(report).toMatchObject({ carried: [key], conflicts: [], needsChoice: [], dropped: [] });
  expect(rebased.entries[key]?.value).toBe(2);
});

/* The card said "1 change no longer fits" about an enemy that its maker had taken away (#5277). */
it('says nothing of the edits of a thing that its maker took away', () => {
  const thing = { id: ids.entity, prefab: 'enemy', level: 'level_1', origin: 'build' as const, props: {} };
  const had = { ...baseDoc, entities: { [ids.entity]: thing } };
  const entry = { key, controlId: 'enemy.speed', targetId: ids.entity, value: 2, baseValueAtEdit: 1 };
  const run = (entityOps: WorkingSet['entityOps'], from: DesignDoc) =>
    reapply({
      from: { buildId: ids.build, baseDoc: from, manifest },
      to: { buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ', baseDoc, manifest },
      workingSet: {
        ...{ gameId: ids.game, branchId: ids.branch, buildId: ids.build, headRev: 2, entityOps },
        entries: { [key]: { ...entry, txId: ids.tx, rev: 2, status: 'carried' } },
      },
      targetControls: [],
    });
  const taken = run({ [ids.entity]: { kind: 'delete', entityId: ids.entity, txId: ids.tx } }, had);
  expect(taken).toMatchObject({ report: { dropped: [] }, gone: [key] });
  expect(run({}, baseDoc)).toMatchObject({ report: { dropped: [] }, gone: [key] });
  expect(run({}, had)).toMatchObject({ report: { dropped: [{ key, reason: 'target_removed' }] }, gone: [] });
});

it("says what is lost of a thing that the maker placed, once a release has made it the game's own", () => {
  const create = { entityId: ids.entity, parent: 'level_1', prefab: 'enemy', props: {}, txId: ids.tx };
  const entries = {
    [key]: { ...{ key, controlId: 'enemy.speed', targetId: ids.entity, value: 2 }, baseValueAtEdit: 1 },
  };
  const edits = {
    entries: { [key]: { ...entries[key]!, txId: ids.tx, rev: 2, status: 'carried' as const } },
    entityOps: { [ids.entity]: { ...create, kind: 'create' as const } },
  };
  const { report } = reapply({
    from: { buildId: ids.build, baseDoc, manifest },
    to: { buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ', baseDoc, manifest },
    workingSet: { ...{ gameId: ids.game, branchId: ids.branch, buildId: ids.build, headRev: 2 }, ...edits },
    earlier: { edits: [edits], source: 0 },
    targetControls: [],
  });
  expect(report.dropped).toEqual([{ key, reason: 'target_removed' }]);
});
