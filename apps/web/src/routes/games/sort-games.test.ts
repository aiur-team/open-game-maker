import { expect, it } from 'vitest';

import { sortGames } from './sort-games';
import type { GameSummary } from './types';

const game = (id: string, created: string, played?: string, releaseState: GameSummary['releaseState'] = 'released') =>
  ({ id, title: id, createdAt: created, lastPlayedAt: played ?? null, releaseState }) as GameSummary;

const order = (games: GameSummary[]) => sortGames(games, new Map()).map(({ id }) => id);

it('puts Coming soon games after a game nobody has played, also one opened recently', () => {
  expect(
    order([
      game('soon-opened', '2026-10-02', '2026-11-20', 'coming_soon'),
      game('soon-new', '2026-11-19', undefined, 'coming_soon'),
      game('unplayed', '2026-10-01'),
      game('played', '2026-10-03', '2026-11-03'),
    ]),
  ).toEqual(['played', 'unplayed', 'soon-opened', 'soon-new']);
});
