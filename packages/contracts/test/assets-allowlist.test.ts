import { expect, it } from 'vitest';
import {
  AssetAllowlist,
  AssetPackRules,
  serializeAssetAllowlist,
  updateAssetPackRules,
} from '../src/assets-allowlist.js';

it('keeps the legacy allowlist readable when pack rules are stored separately', () => {
  const legacy = AssetAllowlist.parse({ version: 1, assets: [{ id: 'one', addedBy: 'creator' }] });
  expect(JSON.parse(serializeAssetAllowlist(legacy))).toEqual(legacy);
  expect(() => AssetAllowlist.parse({ ...legacy, packs: [] })).toThrow();
});

it('updates pack rules and asset exceptions without expanding the pack', () => {
  const initial = AssetPackRules.parse({ version: 1, packs: [], excluded: [] });
  const added = updateAssetPackRules(initial, {
    packAdditions: [{ id: 'atlas', addedBy: 'creator' }],
    exclusions: ['atlas/one'],
  });
  expect(added).toEqual({ version: 1, packs: [{ id: 'atlas', addedBy: 'creator' }], excluded: ['atlas/one'] });
  expect(updateAssetPackRules(added, { packRemovals: ['atlas'], restore: ['atlas/one'] })).toEqual(initial);
});
