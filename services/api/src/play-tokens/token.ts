import { createHmac } from 'node:crypto';

import { sameSecret } from '../app/internal-auth.js';

/**
 * How long a play token lets a frame read its build from the CDN. The Worker cannot ask whether access still stands, so
 * this is also how long somebody who lost it can go on. A running game gets a new one (packages/host/src/asset-navigate-cdn.ts).
 */
export const PLAY_TOKEN_TTL_SECONDS = 10 * 60;

type Player = { gameId: string; buildId: string; userId: string };

const hmac = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest('base64url');
const userCode = (secret: string, userId: string) => hmac(secret, `user\n${userId}`).slice(0, 22);

/**
 * `<base64url(JSON {g, v, u, exp})>.<base64url(HMAC-SHA256)>`, verified by the games Worker
 * (services/games-cdn/src/token.ts) with the same secret. The game's own code can read it, so `u` stands for the user
 * without naming the account.
 */
export function signPlayToken(secret: string, claims: Player, nowSeconds: number): { token: string; exp: number } {
  const exp = nowSeconds + PLAY_TOKEN_TTL_SECONDS;
  const u = userCode(secret, claims.userId);
  const body = Buffer.from(JSON.stringify({ g: claims.gameId, v: claims.buildId, u, exp })).toString('base64url');
  return { token: `${body}.${hmac(secret, body)}`, exp };
}

/** Whether `token` was signed here for this player and build, however long ago. */
export function heldPlayToken(secret: string, player: Player, token: string): boolean {
  const [body = '', signature = ''] = token.split('.');
  if (!sameSecret(signature, hmac(secret, body))) return false;
  const { g, v, u } = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
  return g === player.gameId && v === player.buildId && u === userCode(secret, player.userId);
}
