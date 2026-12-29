import { createHash, randomUUID } from 'node:crypto';

import type { Principal } from '@ogm/contracts';
import type { Context } from 'hono';

import { readSigned, sign } from '../artifacts/asset-token.js';
import type { ApiBindings, AppDeps } from './types.js';

// Who asks, said by prod to the studio (#4734), with a key that serves nothing else.
export const STATEMENT_HEADER = 'x-ogm-studio-statement';
const LABEL = 'studio-statement-v1';
const TTL_MS = 60_000;

type Role = Extract<Principal, { kind: 'user' }>['platformRole'];
/** `fresh`: this person proved who they are on the session they use on prod (auth/agent-proof.ts). */
export type StudioStatement = { sub: string; role: Role; fresh: boolean };

/** The one request a statement is for: its method, path and query, at the studio both sides are set to. */
const requestDigest = (method: string, target: string, studioApiUrl: string) =>
  createHash('sha256')
    .update(`${method} ${new URL(studioApiUrl).origin} ${target}`)
    .digest('base64url');

export function signStatement(
  key: string,
  studioApiUrl: string,
  { method, target, ...who }: StudioStatement & { method: string; target: string },
  nowMs = Date.now(),
): string {
  const claims = {
    ...who,
    request: requestDigest(method, target, studioApiUrl),
    exp: nowMs + TTL_MS,
    nonce: randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${encoded}.${sign(key, LABEL, encoded)}`;
}

// ponytail: the used ones are kept in memory, as the API is a single process; a restart forgets at most two minutes.
const used = new WeakMap<AppDeps, Map<string, number>>();

/** Studio: the statement this request carries, once. Null for anything prod did not sign for exactly this request. */
export function takeStatement(c: Context<ApiBindings>): StudioStatement | null {
  const deps = c.get('deps');
  const { production, studioApiUrl, identitySource, studioStatementKey } = deps.config;
  const header = c.req.header(STATEMENT_HEADER);
  // Only a studio whose accounts are a copy of prod's knows prod's user ids.
  if (!header || production || !studioApiUrl || identitySource !== 'prod' || !studioStatementKey) return null;
  const claims = readSigned(studioStatementKey, LABEL, header) as
    (StudioStatement & { request: string; exp: number; nonce: string }) | null;
  const now = Date.now();
  // Two minutes at most, so that a clock that runs ahead does not make one that lasts.
  if (!claims || !(claims.exp > now && claims.exp <= now + 2 * TTL_MS)) return null;
  // The address is this side's own setting: a Host header says what its sender likes.
  const { pathname, search } = new URL(c.req.url);
  if (claims.request !== requestDigest(c.req.method, pathname + search, studioApiUrl)) return null;
  const nonces = used.get(deps) ?? new Map<string, number>();
  used.set(deps, nonces);
  for (const [nonce, exp] of nonces) if (exp <= now) nonces.delete(nonce);
  if (nonces.has(claims.nonce)) return null;
  nonces.set(claims.nonce, claims.exp);
  return { sub: claims.sub, role: claims.role, fresh: claims.fresh };
}
