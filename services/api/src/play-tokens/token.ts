import { createHmac } from 'node:crypto';

import { loadEnv } from '@ogm/config';

import { sameSecret } from '../app/internal-auth.js';
import type { AppDeps } from '../app/types.js';

/** 2100-01-01: a card pass ends only when the secret changes. */
const CARD_PASS_EXP = 4_102_444_800;

/**
 * How long a play token lets a frame read its build from the CDN. The Worker cannot ask whether access still stands, so
 * this is also how long somebody who lost it can go on. A running game gets a new one (packages/host/src/asset-navigate-cdn.ts).
 */
export const PLAY_TOKEN_TTL_SECONDS = 10 * 60;

type Player = { gameId: string; buildId: string; userId: string };

/** The HMAC key shared with the games Worker. A short one could be guessed offline from any token, so it is none. */
export function playTokenSecret(deps: Pick<AppDeps, 'config'>): string | undefined {
  const secret =
    deps.config.playTokenSecret ??
    loadEnv('api', { OGM_PLAY_TOKEN_SECRET: { kind: 'secret', required: false } }).OGM_PLAY_TOKEN_SECRET;
  return secret && Buffer.byteLength(secret) >= 32 ? secret : undefined;
}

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

function readToken(secret: string, token: string): Record<string, unknown> | null {
  const [body = '', signature = ''] = token.split('.');
  if (!sameSecret(signature, hmac(secret, body))) return null;
  return JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
}

/** Whether `token` was signed here for this player and build, however long ago. */
export function heldPlayToken(secret: string, player: Player, token: string): boolean {
  const claims = readToken(secret, token);
  return claims?.g === player.gameId && claims.v === player.buildId && claims.u === userCode(secret, player.userId);
}

/** Whether `token` opens this build now: the games Worker's own check (services/games-cdn/src/token.ts). */
export function playTokenOpens(
  secret: string,
  { gameId, buildId }: Omit<Player, 'userId'>,
  token: string,
  nowSeconds: number,
): boolean {
  const claims = readToken(secret, token);
  return claims?.g === gameId && claims.v === buildId && typeof claims.exp === 'number' && claims.exp > nowSeconds;
}

/**
 * The pass for one picture of a game's card (#3723): a play token with `card` in place of the game and the file's name in
 * place of the build. It is part of the picture's address, and a browser loads a picture again when its address changes,
 * so the same picture always gets the same pass. The pass opens only bytes that its holder was allowed to download, and
 * the file's name is their hash, so a pass that ended would take nothing back.
 */
export function signCardPass(secret: string, file: string): string {
  const body = Buffer.from(JSON.stringify({ g: 'card', v: file, u: '', exp: CARD_PASS_EXP })).toString('base64url');
  return `${body}.${hmac(secret, body)}`;
}
