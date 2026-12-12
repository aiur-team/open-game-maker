import { effectiveRights } from '@ogm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  buildCatalog,
  buildIndex,
  search,
  searchCatalogPage,
  spreadTies,
  type CardIndex,
  type ResolvedCard,
} from '../src/index.js';
import { FIXTURE } from './helpers.js';

const TILE = 't1:kenney-tiny-dungeon/tiles/tile-0097@1.0';

let base: ResolvedCard;

beforeAll(async () => {
  const index = await buildIndex(FIXTURE);
  base = index.cards.find((card) => card.id === TILE)!;
  const rights = effectiveRights(base.rights!.basis);
  base.resolved.rights = { uses: [...rights.uses], audience: rights.audience, redistribution: rights.redistribution };
});

function tile(pack: string, name: string, objects: string[] = []): ResolvedCard {
  const card = structuredClone(base);
  card.id = `t1:${pack}/tiles/${name}@1.0`;
  card.title = name;
  card.describe = { ...card.describe, objects };
  return card;
}

describe('spreadTies', () => {
  it('alternates packs inside a tie and keeps each pack in its own order', () => {
    const rows = [
      { rank: 2, pack: 'a', id: 'a-best' },
      { rank: 1, pack: 'a', id: 'a1' },
      { rank: 1, pack: 'a', id: 'a2' },
      { rank: 1, pack: 'a', id: 'a3' },
      { rank: 1, pack: 'b', id: 'b1' },
      { rank: 1, pack: 'c', id: 'c1' },
      { rank: 1, pack: 'b', id: 'b2' },
      { rank: 0, pack: 'b', id: 'b-worst' },
    ];
    const out = spreadTies(
      rows,
      (x, y) => x.rank === y.rank,
      (row) => row.pack,
    ).map((row) => row.id);
    expect(out).toEqual(['a-best', 'a1', 'b1', 'c1', 'a2', 'b2', 'a3', 'b-worst']);
  });

  it('never moves a result across a rank boundary', () => {
    const rows = [3, 3, 2, 2, 1].map((rank, at) => ({ rank, pack: at % 2 ? 'x' : 'y' }));
    const out = spreadTies(
      rows,
      (x, y) => x.rank === y.rank,
      (row) => row.pack,
    ).map((row) => row.rank);
    expect(out).toEqual([3, 3, 2, 2, 1]);
  });
});

describe('search spreads equal matches across packs', () => {
  it('shows every pack that has the word on the first page instead of the alphabetically first pack', () => {
    // Before #1665 ties fell back to id order: ten desert tiles, then fantasy, and the rural pack never on page one.
    const cards = [
      ...['bush-1', 'bush-2', 'bush-3', 'bush-4'].map((name) => tile('aa-desert', name)),
      ...['bush-1', 'bush-2'].map((name) => tile('mm-fantasy', name)),
      tile('zz-rural', 'bush-1'),
    ];
    const index: CardIndex = { version: 4, built: '', vocab: '', cards, collections: {}, soundSets: [], errors: [] };
    const firstThree = search(index, { words: ['bush'], limit: 3 }).map((card) => card.id.split('/')[0]);
    expect(firstThree).toEqual(['t1:aa-desert', 't1:mm-fantasy', 't1:zz-rural']);
  });

  it('still ranks a better match first, whatever its pack', () => {
    const cards = [tile('aa-desert', 'bush-1'), tile('aa-desert', 'bush-2'), tile('zz-rural', 'shrub-1', ['bush'])];
    const index: CardIndex = { version: 4, built: '', vocab: '', cards, collections: {}, soundSets: [], errors: [] };
    // Title and objects both say bush on the desert cards; the rural card only in objects, so it ranks below them.
    expect(search(index, { words: ['bush'] }).map((card) => card.id)).toEqual([
      't1:aa-desert/tiles/bush-1@1.0',
      't1:aa-desert/tiles/bush-2@1.0',
      't1:zz-rural/tiles/shrub-1@1.0',
    ]);
  });

  it('keeps a filter-only listing in id order', () => {
    const cards = [tile('aa-desert', 'bush-1'), tile('aa-desert', 'bush-2'), tile('zz-rural', 'bush-1')];
    const index: CardIndex = { version: 4, built: '', vocab: '', cards, collections: {}, soundSets: [], errors: [] };
    expect(search(index, { kind: 'sprite' }).map((card) => card.id)).toEqual(cards.map((card) => card.id));
  });
});

describe('catalogue search spreads ties and counts every match per pack', () => {
  it('streams a bounded first page with the same ranks, allowlist and complete pack counts', () => {
    const cards = [
      ...['bush-1', 'bush-2', 'bush-3', 'bush-4', 'bush-5'].map((name) => tile('aa-desert', name)),
      ...['bush-1', 'bush-2'].map((name) => tile('mm-fantasy', name)),
      tile('zz-rural', 'bush-1'),
      tile('zz-rural', 'shrub-1', ['bush']),
    ];
    const index: CardIndex = { version: 4, built: '', vocab: '', cards, collections: {}, soundSets: [], errors: [] };
    const catalogue = buildCatalog(index, [{ id: 'aa-desert' }, { id: 'mm-fantasy' }, { id: 'zz-rural' }]);
    const query = {
      words: 'bush',
      allowedPacks: ['aa-desert', 'zz-rural'],
      allowedIds: [cards[5]!.id],
      excludedIds: [cards[0]!.id],
    };
    const expected = searchCatalogPage(catalogue, query, 3, undefined, false);
    const streamed = searchCatalogPage(
      { ...catalogue, assets: [] },
      query,
      3,
      undefined,
      false,
      catalogue.assets.toReversed().values(),
    );
    expect(streamed).toEqual(expected);
    expect(streamed.assets.map((asset) => asset.pack.id)).toEqual(['aa-desert', 'mm-fantasy', 'zz-rural']);
    expect(streamed.matches).toEqual({ 'aa-desert': 4, 'mm-fantasy': 1, 'zz-rural': 2 });
  });

  it('alternates packs on the first page and reports what the page left out', async () => {
    const index = await buildIndex(FIXTURE);
    const original = index.cards.find((card) => card.id.includes('character-orc'))!;
    const prop = (pack: string, name: string) => ({
      ...original,
      id: `t1:${pack}/${name}@2.0`,
      title: `Needle ${name}`,
      subkind: 'prop',
    });
    index.cards = [
      ...['a', 'b', 'c', 'd'].map((name) => prop('kenney-mini-dungeon', name)),
      ...['a', 'b'].map((name) => prop('kenney-tiny-dungeon', name)),
    ];
    const catalogue = buildCatalog(index, [{ id: 'kenney-mini-dungeon' }, { id: 'kenney-tiny-dungeon' }]);
    const page = searchCatalogPage(catalogue, { words: 'needle', use: 'in-game' }, 3);
    expect(page.assets.map((asset) => asset.pack.id)).toEqual([
      'kenney-mini-dungeon',
      'kenney-tiny-dungeon',
      'kenney-mini-dungeon',
    ]);
    expect({ ...page.matches }).toEqual({ 'kenney-mini-dungeon': 4, 'kenney-tiny-dungeon': 2 });
  });
});
