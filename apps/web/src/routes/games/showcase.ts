import { gameTagColor } from '../../components/glass/game-tag-colors';
import records from './showcase-data.json';
import type { GameSummary } from './types';

export type Showcase = {
  displayTags: Array<{ key: string; label: string; kind: string; color: string }>;
  id: string;
  title: string;
  font: string;
  color: string;
  badge: string;
  tagline: string;
  genres: string[];
  vibe: string[];
  art: string;
  players: string;
  world: string;
  controls: string;
  rating: number | null;
  votes: string;
  plays: string;
  updated: string;
  version: string;
  played: string;
};

// Only explicit prototype entries can carry curated data. Real games are already complete API rows.
export function mergeShowcase(games: GameSummary[]): GameSummary[] {
  return games.map((game) => {
    if (!game.id.startsWith('showcase:')) return game;
    const record = records.find((record) => game.id === `showcase:${record.id}`);
    if (!record) return game;
    const displayTags = record.displayTags.map((tag) => ({
      ...tag,
      color: gameTagColor(tag.key) ?? 'var(--aqua-b)',
    }));
    return { ...game, showcase: { ...record, displayTags } };
  });
}
