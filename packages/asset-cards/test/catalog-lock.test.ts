import { describe, expect, it } from 'vitest';

import { buildCatalog, buildIndex, searchCatalog } from '../src/index.js';
import { FIXTURE } from './helpers.js';

describe('catalogue game-lock filter', () => {
  it('keeps Sprite Forge cards from an uncatalogued pack and admits them by their own set', async () => {
    const cards = await buildIndex(FIXTURE);
    const base = cards.cards.find((card) => card.id.includes('character-orc'))!;
    const made = {
      ...base,
      id: 't1:smallscaleint-generated/rock@1',
      title: 'Rock',
      generated: true,
      resolved: { ...base.resolved, set: 'smallscaleint', style_family: 'pixel-art' },
    };
    const index = buildCatalog({ ...cards, cards: [...cards.cards, made] }, [{ id: 'kenney-mini-dungeon' }]);
    const ids = (lock: Parameters<typeof searchCatalog>[1]) => searchCatalog(index, lock).map((asset) => asset.id);
    expect(ids({ words: 'rock', gameFamily: 'pixel-art', gameSets: ['smallscaleint'] })).toEqual([made.id]);
    expect(ids({ words: 'rock', gameFamily: 'pixel-art', gameSets: ['other-set'] })).toEqual([]);
    expect(ids({ words: 'orc', gameFamily: 'pixel-art' })).not.toContain(base.id);
    expect(ids({ words: 'orc', gameFamily: 'chunky-low-poly' })).toContain(base.id);
  });

  it('admits matching tools without exempting mixed collections from the set lock', async () => {
    const cards = await buildIndex(FIXTURE);
    const index = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
    const base = index.assets.find((asset) => asset.cardType !== 'collection')!;
    const pack = { ...base.pack, id: 'outside-pack' };
    const tool = { ...base, id: 't1:outside-pack/snow@1', kind: 'tool' as const, style: 'pixel-art', pack };
    const collection = { ...tool, id: 't1:outside-pack@1', cardType: 'collection' as const };
    index.assets.push(tool, collection);
    const ids = searchCatalog(index, { gameFamily: 'pixel-art', gameSets: ['kenney-pixel-platformer'] }).map(
      (asset) => asset.id,
    );
    expect(ids).toContain(tool.id);
    expect(ids).not.toContain(collection.id);
  });

  it('discovers a tool with unspecified compatibility regardless of its catalogue style', async () => {
    const cards = await buildIndex(FIXTURE);
    const base = cards.cards.find((card) => card.id.includes('character-orc'))!;
    const tool = {
      ...base,
      id: 't1:outside-pack/snow@1',
      kind: 'tool' as const,
      subkind: 'library',
      tool: {
        url: 'https://example.test/tool',
        capabilities: ['weather.snow'] as [string],
        runtime: ['browser'] as ['browser'],
      },
      resolved: { ...base.resolved, style_family: 'flat-cartoon' },
    };
    const index = buildCatalog({ ...cards, cards: [tool] }, [{ id: 'outside-pack' }]);
    const query = { kind: 'tool' as const, gameFamily: 'pixel-art', gameSets: ['kenney-pixel-platformer'] };
    expect(searchCatalog(index, query).map((asset) => asset.id)).toEqual([tool.id]);
    expect(searchCatalog(index, { ...query, style: 'pixel-art' })).toEqual([]);
    expect(searchCatalog(index, { ...query, style: 'flat-cartoon' }).map((asset) => asset.id)).toEqual([tool.id]);
  });
});
