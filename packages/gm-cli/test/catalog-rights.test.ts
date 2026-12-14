import { buildCatalog, buildIndex, resolve, type CardIndex } from '@ogm/asset-cards';
import type { AssetCard } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { rightsForCard } from '@ogm/asset-cards/lock-entry';
import { library } from './helpers.js';

describe('catalogue rights and gm assets why', () => {
  it.each(['no-ai', 'cc0', 'credit'] as const)('agrees for a %s pack', async (scenario) => {
    const fixture = await buildIndex(library());
    const template = fixture.collections['t1:kenney-mini-dungeon@2.0']!;
    const source = fixture.cards.find((card) => card.id.includes('character-orc'))!;
    const parent = structuredClone(template) as AssetCard;
    parent.id = `t1:${scenario}@1`;
    if (scenario === 'no-ai') {
      const rights = parent.rights!;
      const uses = rights.uses.filter((use) => use !== 'style-reference');
      rights.uses = uses;
      rights.basis.push({
        type: 'decision',
        uses,
        audience: rights.audience,
        redistribution: rights.redistribution,
        set_by: { role: 'admin' },
        date: '2026-11-28',
      });
    }
    if (scenario === 'credit') parent.rights!.attribution = 'Example artist';
    const child = { ...structuredClone(source), id: `t1:${scenario}/asset@1`, collection: parent.id } as AssetCard;
    child.rights = structuredClone(parent.rights!);
    child.rights.uses = ['in-game'];
    child.rights.redistribution = 'in-build';
    for (const basis of child.rights.basis) {
      basis.uses = ['in-game'];
      basis.redistribution = 'in-build';
    }
    const parents = { [parent.id]: parent };
    const collection = resolve(parent, parents);
    const card = resolve(child, parents);
    const index: CardIndex = { ...fixture, cards: [collection, card], collections: { [collection.id]: collection } };
    const asset = buildCatalog(index, [{ id: scenario }]).assets.find((entry) => entry.id === child.id)!;
    expect(asset.rights).toEqual(rightsForCard(card, index.collections));
    if (scenario === 'no-ai') expect(asset.rights.uses).not.toContain('style-reference');
    if (scenario === 'credit') expect(asset.rights.attribution).toBe('Example artist');
  });
});
