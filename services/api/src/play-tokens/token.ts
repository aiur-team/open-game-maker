import { createHmac } from 'node:crypto';

/**
 * How long a play token lets a frame read its build from the CDN. The Worker cannot ask whether access still stands, so
 * this is also how long somebody who lost it can go on. A running game gets a new one (packages/host/src/asset-navigate-cdn.ts).
 */
export const PLAY_TOKEN_TTL_SECONDS = 10 * 60;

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
