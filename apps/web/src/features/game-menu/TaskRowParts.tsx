import type { HTMLAttributes } from 'react';
import type { TaskScope } from './taskScopes';
import type { TaskImage } from './taskImages';

export type TaskRowShared = {
  scope: TaskScope;
  multipleGames: boolean;
  gameTitles: ReadonlyMap<string, string | undefined>;
  gameCovers: ReadonlyMap<string, string | null | undefined>;
  taskImages: ReadonlyMap<string, TaskImage>;
  now: number;
  busy: boolean;
  pending: boolean;
  hasToast: boolean;
  readOnlyReviewGames: readonly string[];
  swipe?: { key: string; offset: number };
  inboxSwipe(key: string, dismiss: () => void): HTMLAttributes<HTMLDivElement>;
};

export function taskGameName(id: string, titles: ReadonlyMap<string, string | undefined>, fallback?: string) {
  return titles.get(id) || fallback || (id.startsWith('core') ? 'Open Game Maker' : id);
}
