import type { GameEventKind } from '@ogm/contracts/browser';

import type { AchievementUpdate } from './achievements-api';

export type { GameEventKind };

export function handleGameEvent(
  kind: GameEventKind,
  payload: unknown,
  build: 'draft' | 'published',
  toast: (message: string) => void,
): void {
  if (kind !== 'achievement') return;
  const title = achievementTitle(payload);
  if (title === undefined) return;
  toast(build === 'draft' ? `${title} (test)` : title);
}

function achievementTitle(payload: unknown): string | undefined {
  if (typeof payload === 'string' && payload.trim() !== '') return payload.trim();
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  const value = typeof record.title === 'string' ? record.title : record.key;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export function parseAchievementUpdate(payload: unknown): AchievementUpdate | undefined {
  const event = typeof payload === 'string' ? { key: payload } : payload;
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return undefined;
  const { op, key, value } = event as Record<string, unknown>;
  if (typeof key !== 'string' || key.trim() === '' || key.length > 64) return undefined;
  if (op === undefined || op === 'award') return { op: 'award', key };
  if (op === 'progress' && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return { op, key, value };
  }
  return undefined;
}
