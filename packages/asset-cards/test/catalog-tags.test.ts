import { describe, expect, it } from 'vitest';

import { buildCatalog, buildIndex, searchCatalog, searchCatalogPage } from '../src/index.js';
import { FIXTURE } from './helpers.js';

// Kevin (2026-11-28, #1540/#1549): "Tabletop assets" lists board-game, card and dice packs across every visual style,
// so the filter must follow the curated pack tags rather than a style or the card's own keywords.
describe('catalogue use tags', () => {
  async function catalogue() {
    const cards = await buildIndex(FIXTURE);
    const orc = cards.cards.find((card) => card.id.includes('character-orc'))!;
    const clone = (pack: string, style: string) => ({
      ...orc,
      id: `t1:${pack}/token@1.0`,
      resolved: { ...orc.resolved, style_family: style },
    });
    const dice = clone('kaykit-board-game-bits', 'chunky-low-poly');
    const cardsPack = clone('kenney-playing-cards-pack', 'flat-cartoon');
    cards.cards.push(dice, cardsPack);
    const built = buildCatalog(cards, [
      { id: 'kenney-mini-dungeon' },
      { id: 'kaykit-board-game-bits' },
      { id: 'kenney-playing-cards-pack' },
    ]);
    return { built, dice, cardsPack, orc };
  }

  it('gives each pack its curated tags', async () => {
    const { built } = await catalogue();
    const tags = (id: string) => built.packs.find((pack) => pack.id === id)?.tags;
    expect(tags('kaykit-board-game-bits')).toEqual(['use:tabletop']);
    expect(tags('kenney-mini-dungeon')).toEqual([]);
  });

  it('filters to tagged packs across styles and counts a tag facet', async () => {
    const { built, dice, cardsPack, orc } = await catalogue();
    const ids = searchCatalog(built, { tag: 'use:tabletop' }).map((asset) => asset.id);
    expect(ids).toEqual(expect.arrayContaining([dice.id, cardsPack.id]));
    expect(ids).not.toContain(orc.id);
    expect(new Set(searchCatalog(built, { tag: 'use:tabletop' }).map((asset) => asset.style))).toEqual(
      new Set(['chunky-low-poly', 'flat-cartoon']),
    );
    const page = searchCatalogPage(built, {}, 1);
    expect(page.facets.tag).toEqual({ 'use:tabletop': 2 });
    expect(
      searchCatalogPage(built, { tag: 'use:tabletop' }, 50)
        .assets.map((asset) => asset.id)
        .sort(),
    ).toEqual([dice.id, cardsPack.id].sort());
  });
});
