import { expect, it } from 'vitest';
import { buildIndex } from '../src/build.js';
import { prepareCatalogRanks } from '../src/catalog-rank.js';
import { prepareSearchRank } from '../src/search.js';
import { FIXTURE } from './helpers.js';

it('preserves rank results across refreshes and invalidates changed cards', async () => {
  const index = await buildIndex(FIXTURE);
  const card = index.cards.find((entry) => entry.id.includes('character-orc'))!;
  index.cards = [card];
  const first = await prepareCatalogRanks(index);
  expect(first.get(card)).toEqual(prepareSearchRank(card, new Set()));
  const unchanged = await prepareCatalogRanks(index);
  expect(unchanged.get(card)).toBe(first.get(card));
  const changed = { ...card, title: 'Changed Dragon' };
  index.cards = [changed];
  const second = await prepareCatalogRanks(index);
  expect(second.get(changed)).toEqual(prepareSearchRank(changed, new Set()));
  expect(second.get(changed)).not.toEqual(first.get(card));
}, 30_000);

it('invalidates unchanged character ranks when animated rig membership changes', async () => {
  const index = await buildIndex(FIXTURE);
  const source = index.cards.find((entry) => entry.id.includes('character-orc'))!;
  const character = { ...source, kind: 'model', subkind: 'character', rig: { rig_id: 'rig:test' } } as typeof source;
  const animation = { ...source, id: 't1:animation@test', anim: { target_rig_id: 'rig:test' } } as typeof source;
  index.cards = [character];
  const before = await prepareCatalogRanks(index);
  index.cards = [character, animation];
  const after = await prepareCatalogRanks(index);
  expect(after.get(character)).toEqual(prepareSearchRank(character, new Set(['rig:test'])));
  expect(after.get(character)?.tier).toBeGreaterThan(before.get(character)!.tier);
}, 30_000);
