import type { GameSummary, JobView } from './types';

/** The library's order, on every screen that lists it. */
export function sortGames(games: GameSummary[], jobs: ReadonlyMap<string, JobView>): GameSummary[] {
  const comingSoon = (game: GameSummary) => Number(game.releaseState === 'coming_soon');
  const forkOnly = (game: GameSummary) => Number(Boolean(game.canFork) && game.releaseState !== 'coming_soon');
  return [...games].sort((left, right) => {
    // Games the viewer can only fork come last, after everything they can play or wait for.
    if (forkOnly(left) !== forkOnly(right)) return forkOnly(left) - forkOnly(right);
    // Ticket 3743: Coming soon games follow every game that is out, also when the player opened one before.
    if (comingSoon(left) !== comingSoon(right)) return comingSoon(left) - comingSoon(right);
    // Ticket 2267: the player's played games lead, last played first; games they never played follow, newest first.
    if (Boolean(left.lastPlayedAt) !== Boolean(right.lastPlayedAt)) return left.lastPlayedAt ? -1 : 1;
    const recency = (right.lastPlayedAt || right.createdAt).localeCompare(left.lastPlayedAt || left.createdAt);
    if (recency) return recency;
    const building = Number(jobs.has(right.id)) - Number(jobs.has(left.id));
    return building || right.createdAt.localeCompare(left.createdAt) || left.title.localeCompare(right.title);
  });
}
