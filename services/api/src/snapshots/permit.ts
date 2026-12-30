import { createHmac, timingSafeEqual } from 'node:crypto';
import { sha256Canonical } from '@ogm/design-log';
import type { DesignDoc } from '@ogm/contracts';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { authContextFor } from '../auth/routes.js';
import { isSnapshotReleaseAvailable } from './playable-build.js';

const PERMIT_LIFETIME_MS = 7 * 24 * 60 * 60_000;
const PermitSchema = z.strictObject({
  gameId: z.string(),
  buildId: z.string(),
  session: z.string(),
  designHash: z.string(),
  releaseId: z.string().nullable(),
  issuedAt: z.number(),
  expiresAt: z.number(),
});
type Design = { rev: number; buildId: string; doc: DesignDoc };

function signature(deps: AppDeps, value: string): string {
  return createHmac('sha256', deps.config.jobTokenSecret)
    .update('snapshot-permit-v1:')
    .update(value)
    .digest('base64url');
}

async function sessionBinding(deps: AppDeps, headers: Headers, userId: string): Promise<string | undefined> {
  const session = await authContextFor(deps)?.auth.api.getSession({ headers, query: { disableRefresh: true } });
  if (!session || session.user.id !== userId) return undefined;
  return createHmac('sha256', deps.config.jobTokenSecret)
    .update('snapshot-session-v1:')
    .update(session.session.id)
    .digest('base64url');
}

/** Minted only while the exact player-visible design is current; it carries no game data or session token. */
export async function issueSnapshotPermit(
  deps: AppDeps,
  gameId: string,
  userId: string,
  headers: Headers,
  design: Design,
  releaseId: string | null,
  issuedAt: number,
) {
  const binding = await sessionBinding(deps, headers, userId);
  if (!binding) return undefined;
  const payload = Buffer.from(
    JSON.stringify({
      gameId,
      buildId: design.buildId,
      session: binding,
      designHash: sha256Canonical(design),
      releaseId,
      issuedAt,
      expiresAt: issuedAt + PERMIT_LIFETIME_MS,
    }),
  ).toString('base64url');
  return `${payload}.${signature(deps, payload)}`;
}

/** Verify the current session, the mounted design and subsequent takedowns before preserving an older build. */
export async function verifySnapshotPermit(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  userId: string,
  headers: Headers,
  permit: string,
  design: Design,
) {
  if (permit.length > 2048) return undefined;
  const parts = permit.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined;
  const actual = Buffer.from(parts[1]);
  const expected = Buffer.from(signature(deps, parts[0]));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined;
  try {
    const data = PermitSchema.parse(JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')));
    if (
      data.gameId !== gameId ||
      data.buildId !== buildId ||
      design.buildId !== buildId ||
      data.expiresAt <= Date.now() ||
      data.session !== (await sessionBinding(deps, headers, userId)) ||
      data.designHash !== sha256Canonical(design)
    )
      return undefined;
    const game = deps.sqlite
      .prepare<[string], { published_release_id: string | null; delisted_at: string | null }>(
        'SELECT published_release_id, delisted_at FROM games WHERE id = ?',
      )
      .get(gameId);
    if (!game || game.delisted_at || (deps.config.artifactReleaseGate && !game.published_release_id)) return undefined;
    if (!isSnapshotReleaseAvailable(deps, gameId, buildId, data.releaseId, new Date(data.issuedAt).toISOString()))
      return undefined;
    return { playableDesign: design, ...(data.releaseId ? { playableReleaseId: data.releaseId } : {}) };
  } catch {
    return undefined;
  }
}
