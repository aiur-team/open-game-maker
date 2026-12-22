import { createHmac } from 'node:crypto';

import { loadEnv } from '@ogm/config';

import type { AppDeps } from '../app/types.js';

/** How long a play token lets a frame read its build from the CDN. */
export const PLAY_TOKEN_TTL_SECONDS = 60 * 60;

/** The HMAC key shared with the games Worker. A short one could be guessed offline from any token, so it is none. */
export function playTokenSecret(deps: Pick<AppDeps, 'config'>): string | undefined {
  const secret =
    deps.config.playTokenSecret ??
    loadEnv('api', { OGM_PLAY_TOKEN_SECRET: { kind: 'secret', required: false } }).OGM_PLAY_TOKEN_SECRET;
  return secret && Buffer.byteLength(secret) >= 32 ? secret : undefined;
}

/**
 * `<base64url(JSON {g, v, u, exp})>.<base64url(HMAC-SHA256)>`, verified by the games Worker
 * (services/games-cdn/src/token.ts) with the same secret. The game's own code can read it, so `u` stands for the user
 * without naming the account.
 */
export function signPlayToken(
  secret: string,
  claims: { gameId: string; buildId: string; userId: string },
  nowSeconds: number,
): { token: string; exp: number } {
  const exp = nowSeconds + PLAY_TOKEN_TTL_SECONDS;
  const u = createHmac('sha256', secret).update(`user\n${claims.userId}`).digest('base64url').slice(0, 22);
  const body = Buffer.from(JSON.stringify({ g: claims.gameId, v: claims.buildId, u, exp })).toString('base64url');
  return { token: `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`, exp };
}
