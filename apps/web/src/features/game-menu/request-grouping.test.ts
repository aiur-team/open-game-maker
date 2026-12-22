import { expect, it } from 'vitest';
import { groupRequests } from './taskScopes';
import type { ReviewCard } from './model';

const cards: ReviewCard[] = [
  { key: 'g1:r1', title: 'Dungeon', sub: 'Round 1', target: { gameId: 'g1', ticket: '1', title: 'Dungeon' } },
  { key: 'g1:r2', title: 'Torch', sub: 'Round 2', target: { gameId: 'g1', ticket: '2', title: 'Torch' } },
  { key: 'g2:r1', title: 'Blob', sub: 'Round 1', target: { gameId: 'g2', ticket: '1', title: 'Blob' } },
];
const titles = new Map([
  ['g1', 'Goblin Cellar'],
  ['g2', 'Blobs'],
]);
it('groups the root request list by game rather than by the request category', () => {
  expect(
    groupRequests('all', undefined, [...cards].reverse(), [], [], titles).map((group) => [
      group.title,
      group.cards.length,
    ]),
  ).toEqual([
    ['Goblin Cellar', 2],
    ['Blobs', 1],
  ]);
});
it('keeps the editor and ticket request lists scoped to their own game and conversation', () => {
  expect(groupRequests('game', { gameId: 'g1' }, cards, [], [], titles)[0]?.cards.map((card) => card.title)).toEqual([
    'Dungeon',
    'Torch',
  ]);
  expect(
    groupRequests('chat', { gameId: 'g1', ticket: '1' }, cards, [], [], titles)[0]?.cards.map((card) => card.title),
  ).toEqual(['Dungeon']);
});
