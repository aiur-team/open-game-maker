import { describe, expect, it } from 'vitest';

import { PackTagsSchema, familyFor, loadPackTags, tagsOfPack } from '../src/index.js';

describe('pack use tags (#1540)', () => {
  it('gives tabletop packs from more than one visual style the tabletop tag', () => {
    const tabletop = loadPackTags()['use:tabletop'] ?? [];

    expect(tabletop).toContain('kaykit-board-game-bits');
    expect(new Set(tabletop.map((pack) => familyFor(pack)).filter(Boolean)).size).toBeGreaterThan(1);
  });

  it('reads a pack’s tags and gives an untagged pack none', () => {
    expect(tagsOfPack('kenney-domino-pack')).toEqual(['use:tabletop']);
    expect(tagsOfPack('kenney-mini-dungeon')).toEqual([]);
  });

  it('refuses a tag outside the vocabulary and a pack listed twice', () => {
    expect(PackTagsSchema.safeParse({ 'use:board-game': ['kaykit-board-game-bits'] }).success).toBe(false);
    expect(PackTagsSchema.safeParse({ 'use:tabletop': ['kenney-domino-pack', 'kenney-domino-pack'] }).success).toBe(
      false,
    );
  });
});
