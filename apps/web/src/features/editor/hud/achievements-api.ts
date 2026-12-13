import type { AchievementDef } from '@ogm/contracts/browser';

import { api } from '../../../lib/api/client';

export type AchievementUpdate = { op: 'award'; key: string } | { op: 'progress'; key: string; value: number };

export type PlayerAchievement = Pick<AchievementDef, 'key' | 'title' | 'description' | 'icon' | 'hidden'> & {
  retired: boolean;
  target: number | null;
  progress: number;
  earned: boolean;
  awardedAt: string | null;
};

function achievementsPath(gameId: string): string {
  return `/games/${encodeURIComponent(gameId)}/achievements`;
}

export async function persistAchievement(gameId: string, releaseId: string, update: AchievementUpdate): Promise<void> {
  const { op, ...data } = update;
  await api(`${achievementsPath(gameId)}/${op}`, { method: 'POST', json: { ...data, releaseId } });
}

export async function getEarnedAchievements(gameId: string): Promise<PlayerAchievement[]> {
  const { achievements } = await api<{ achievements: PlayerAchievement[] }>(achievementsPath(gameId));
  return achievements.filter(({ earned }) => earned);
}
