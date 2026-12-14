import { expect, it } from 'vitest';
import { buildIndex } from '../src/index.js';
import { buildCatalog, buildCatalogAsync, prepareCatalogAsync, searchCatalog } from '../src/catalog.js';
import { FIXTURE } from './helpers.js';
import { cooperativeSort } from '../src/cooperative-sort.js';

it('sorts large batches stably while yielding to other work', async () => {
  const input = Array.from({ length: 2048 }, (_, n) => ({ key: n % 3, order: n }));
  let finished = false;
  const pending = cooperativeSort(input, (a, b) => a.key - b.key).then((result) => {
    finished = true;
    return result;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(finished).toBe(false);
  expect(await pending).toEqual([...input].sort((a, b) => a.key - b.key));
});

it('yields while projecting and indexing without changing catalogue search results', async () => {
  const cards = await buildIndex(FIXTURE);
  const original = cards.cards.find((entry) => entry.id.includes('character-orc'))!;
  cards.cards = Array.from({ length: 1024 }, (_, n) => ({ ...original, id: original.id.replace('@', `-${n}@`) }));
  const inputs = [{ id: 'kenney-mini-dungeon' }];
  const sync = buildCatalog(cards, inputs);
  let finished = false;
  const pending = buildCatalogAsync(cards, inputs).then((result) => {
    finished = true;
    return result;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(finished).toBe(false);
  const asynchronous = await pending;
  finished = false;
  const indexing = prepareCatalogAsync(asynchronous).then(() => {
    finished = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(finished).toBe(false);
  await indexing;
  expect(searchCatalog(asynchronous, { words: 'orc' }).map((asset) => asset.id)).toEqual(
    searchCatalog(sync, { words: 'orc' }).map((asset) => asset.id),
  );
}, 30_000);

it('yields while resolving a large stale index and keeps its results', async () => {
  const { resolveIndexCards } = await import('../src/build.js');
  const source = await buildIndex(FIXTURE);
  const original = source.cards.find((entry) => entry.id.includes('character-orc'))!;
  const cards = Array.from({ length: 512 }, (_, n) => ({ ...original, id: original.id.replace('@', `-${n}@`) }));
  let finished = false;
  const pending = resolveIndexCards(cards, new WeakMap(), []).then((result) => {
    finished = true;
    return result;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(finished).toBe(false);
  const result = await pending;
  expect(result.cards).toHaveLength(cards.length);
  expect(result.vocab).toBe(original.vocab);
});
