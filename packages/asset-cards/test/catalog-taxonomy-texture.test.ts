import { expect, it } from 'vitest';

import { buildCatalog, buildIndex, catalogTaxonomy, catalogTaxonomyPage, catalogTaxonomyTree } from '../src/index.js';
import { sourceFileKind } from '../src/catalog-kind.js';
import { FIXTURE } from './helpers.js';

it('includes texture cards in the taxonomy tree and its paginated assets', async () => {
  const cards = await buildIndex(FIXTURE);
  const card = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
  card.kind = 'texture';
  card.subkind = 'material';
  const catalogue = buildCatalog(cards, [{ id: 'kenney-mini-dungeon' }]);
  const asset = catalogue.assets.find((entry) => entry.id === card.id);
  expect(asset?.kind).toBe('texture');
  const assignment = catalogTaxonomy(asset!);
  expect(assignment.type).toBe('visual');
  const options = { allowedIds: [card.id], allowedPacks: [] };
  const tree = await catalogTaxonomyTree(catalogue, options);
  expect(tree.total).toBe(1);
  const page = await catalogTaxonomyPage(
    catalogue,
    options,
    {
      type: 'visual',
      pack: 'kenney-mini-dungeon',
      look: assignment.look ?? 'unknown',
      family: assignment.family ?? 'unknown',
      content: assignment.content ?? 'unknown',
    },
    100,
  );
  expect(page.assets.map((entry) => entry.id)).toContain(card.id);
  let nodes = tree.nodes;
  let count = 0;
  for (const id of [
    'visual',
    assignment.look ?? 'unknown',
    assignment.family ?? 'unknown',
    assignment.content ?? 'unknown',
    'kenney-mini-dungeon',
  ]) {
    const node = nodes.find((entry) => entry.id === id);
    expect(node).toBeDefined();
    count = node!.count;
    nodes = node!.children;
  }
  expect(count).toBe(1);
  expect(page.assets).toHaveLength(1);
}, 120_000);

it.each(['.aif', '.aiff', '.opus'])('includes uncarded %s audio in the catalogue', (extension) => {
  expect(sourceFileKind(`tracks/theme${extension}`, { id: 'music-pack' })).toBe('music');
});
