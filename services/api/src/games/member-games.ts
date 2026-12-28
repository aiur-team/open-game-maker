import { loadEnv } from '@ogm/config';

/** Private games every signed-in account may play, as if granted: ids in this host's env, never in the repo. */
export function memberGames(): string[] {
  const { OGM_MEMBER_GAMES: ids = '' } = loadEnv('api', { OGM_MEMBER_GAMES: { kind: 'string', required: false } });
  return ids.split(/[\s,]+/u).filter(Boolean);
}
