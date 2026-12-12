import { describe, expect, it } from 'vitest';

import {
  AssetDecisions,
  assetDecisionResolver,
  assetDislikesForDecisions,
  changedSelectionDecisions,
  updateAssetDecisions,
} from '../src/asset-decisions.js';

describe('game asset decisions', () => {
  it('keeps the latest explicit state with its time, note, and source card', () => {
    const first = {
      id: 't1:pack/track@1',
      state: 'disliked' as const,
      at: '2026-12-11T20:00:00.000Z',
      decidedBy: 'creator',
      note: 'Too loud',
      sourceCard: 'review-42',
    };
    const second = { ...first, state: 'allowed' as const, at: '2026-12-11T21:00:00.000Z' };
    expect(updateAssetDecisions({ version: 1, assets: [first] }, [second])).toEqual({ version: 1, assets: [second] });
  });

  it('rejects duplicate IDs and invalid timestamps', () => {
    const item = { id: 'a', state: 'not-yet', at: '2026-12-11T20:00:00.000Z', decidedBy: 'creator' };
    expect(AssetDecisions.safeParse({ version: 1, assets: [item, item] }).success).toBe(false);
    expect(AssetDecisions.safeParse({ version: 1, assets: [{ ...item, at: 'yesterday' }] }).success).toBe(false);
  });

  it('resolves pack allowances and exclusions without discarding a recorded dislike', () => {
    const id = 't1:pack/track@1';
    const dislike = {
      id,
      state: 'disliked' as const,
      at: '2026-12-11T20:00:00.000Z',
      decidedBy: 'creator',
      note: 'Too loud',
      sourceCard: 'review-42',
    };
    const list = { version: 1 as const, assets: [] };
    const allowed = { version: 1 as const, packs: [{ id: 'pack', addedBy: 'creator' }], excluded: [] };
    const excluded = { ...allowed, excluded: [id] };
    const decisions = { version: 1 as const, assets: [dislike] };
    expect(assetDecisionResolver(list, allowed, decisions)(id, 'pack')).toMatchObject({ state: 'allowed', at: null });
    expect(assetDecisionResolver(list, excluded, decisions)(id, 'pack')).toEqual(dislike);
    const removal = { id, state: 'not-yet' as const, at: dislike.at, decidedBy: 'agent' };
    expect(changedSelectionDecisions(list, list, excluded, excluded, [removal])).toEqual([]);
    expect(changedSelectionDecisions(list, list, allowed, excluded, [removal])).toEqual([removal]);
  });

  it('projects prior dislikes without an invented actor and honors explicit states', () => {
    const old = { id: 'old', at: '2026-12-10T20:00:00Z', source: 'Game assets', note: 'Too loud' };
    const list = { version: 1 as const, assets: [] };
    const rules = { version: 1 as const, packs: [], excluded: [] };
    const time = '2026-12-11T21:00:00+01:00';
    const notYet = { id: 'old', state: 'not-yet' as const, at: time, decidedBy: 'editor' };
    const disliked = { ...notYet, id: 'new', state: 'disliked' as const, note: 'Poor fit' };
    const canonical = { version: 1 as const, assets: [notYet, disliked] };
    expect(assetDecisionResolver(list, rules, { version: 1, assets: [] }, [old])('old', undefined)).toEqual({
      id: 'old',
      state: 'disliked',
      at: old.at,
      note: old.note,
      sourceCard: null,
      decidedBy: null,
    });
    expect(assetDecisionResolver(list, rules, canonical, [old])('old', undefined)).toMatchObject({
      state: 'not-yet',
      decidedBy: 'editor',
    });
    expect(assetDislikesForDecisions([old], canonical)).toEqual([
      { id: 'new', at: '2026-12-11T20:00:00.000Z', note: 'Poor fit', source: 'Asset decision' },
    ]);
  });

  it.each([1, 2, 3])('records a removal from an allowed pack for tier %i', (tier) => {
    const id = `t${tier}:pack/track@1`;
    const list = { version: 1 as const, assets: [] };
    const allowed = { version: 1 as const, packs: [{ id: 'pack', addedBy: 'creator' }], excluded: [] };
    const excluded = { ...allowed, excluded: [id] };
    const removal = { id, state: 'not-yet' as const, at: '2026-12-11T20:00:00.000Z', decidedBy: 'agent' };
    expect(changedSelectionDecisions(list, list, allowed, excluded, [removal])).toEqual([removal]);
  });
});
