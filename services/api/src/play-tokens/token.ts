import { createHmac } from 'node:crypto';

/** How long a play token lets a frame read its build from the CDN. */
export const PLAY_TOKEN_TTL_SECONDS = 60 * 60;

/**
 * `<base64url(JSON {g, v, u, exp})>.<base64url(HMAC-SHA256)>`, verified by the games Worker
 * (services/games-cdn/src/token.ts) with the same secret.
 */
export function signPlayToken(
  secret: string,
  claims: { gameId: string; buildId: string; userId: string },
  nowSeconds: number,
): { token: string; exp: number } {
  const exp = nowSeconds + PLAY_TOKEN_TTL_SECONDS;
  const body = Buffer.from(JSON.stringify({ g: claims.gameId, v: claims.buildId, u: claims.userId, exp })).toString(
    'base64url',
  );
  return { token: `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`, exp };
}
