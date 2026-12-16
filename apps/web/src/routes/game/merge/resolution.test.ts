import { describe, expect, it } from 'vitest';

import type { MergeConflict, MergePlan } from '@ogm/contracts/browser';

import { allMine, canLand, canPreview, isOffer, reduceResolutions, withOffer } from './resolution';

const conflict = (id: string, resolution?: MergeConflict['resolution']): MergeConflict => ({
  id,
  path: `/entities/${id}/x`,
  entityId: id,
  controlId: 'x',
  kind: 'both_changed',
  ours: { path: `/entities/${id}/x`, before: 0, after: 1, txId: `ours_${id}` },
  theirs: { path: `/entities/${id}/x`, before: 0, after: 2, txId: `theirs_${id}` },
  ...(resolution === undefined ? {} : { resolution }),
});

const plan = (overrides: Partial<MergePlan> = {}): MergePlan => ({
  id: 'plan_one',
  gameId: 'game_one',
  sourceBranchId: 'branch_source',
  targetBranchId: 'branch_main',
  baseRev: 2,
  auto: [],
  conflicts: [conflict('first'), conflict('second')],
  code: 'clean',
  status: 'resolving',
  ...overrides,
});

describe('merge resolution rules', () => {
  it('resolves every conflict to mine and waits for every choice before preview', () => {
    const current = plan();
    const mine = allMine(current.conflicts);

    expect(mine).toEqual({ first: 'theirs', second: 'theirs' });
    expect(canPreview(current, { first: 'ours' })).toBe(false);
    expect(canPreview(current, mine)).toBe(true);
  });

  it('keeps a custom scalar through the reducer and only lands previewing plans', () => {
    const custom = reduceResolutions({}, { type: 'set', conflictId: 'first', resolution: { value: 7 } });

    expect(custom.first).toEqual({ value: 7 });
    expect(canLand(plan({ status: 'resolving', previewBuildId: 'build_preview' }))).toBe(false);
    expect(canLand(plan({ status: 'previewing', previewBuildId: 'build_preview' }))).toBe(true);
  });
});

// core#2340: a fork's offer plays inside this game, so its side of a card is this game's doc with the offer on it.
describe('offered changes', () => {
  it('knows an offer by its source game', () => {
    expect(isOffer(plan(), 'game_one')).toBe(false);
    expect(isOffer(plan({ sourceGameId: 'game_copy' }), 'game_one')).toBe(true);
  });

  it("puts the offer's automatic changes and its side of each card on this game's doc", () => {
    const doc = {
      schemaVersion: 1,
      globals: { gravity: 12 },
      entities: { a: { id: 'a', prefab: 'door', level: 'l', origin: 'creator' as const, props: { x: 2 } } },
    };
    const offered = withOffer(doc, {
      auto: [{ op: 'add', path: ['globals', 'speed'], value: 3 }],
      conflicts: [{ ...conflict('a'), path: '/entities/a/props/x' }],
    });
    expect(offered.globals).toEqual({ gravity: 12, speed: 3 });
    expect(offered.entities.a?.props).toEqual({ x: 1 });
    expect(doc.entities.a.props).toEqual({ x: 2 });
  });
});
