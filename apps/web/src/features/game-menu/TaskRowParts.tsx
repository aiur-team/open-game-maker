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

export function WaitAge({ age }: { age: string | undefined }) {
  if (!age) return null;
  return (
    <span className="studio-review-age">
      <svg
        viewBox="0 0 24 24"
        width="13"
        height="13"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5v4.8l3 1.8" />
      </svg>
      {age}
    </span>
  );
}

export function DismissIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
