import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { allowedAppOrigin } from './app-origin.js';
import { authorizedGrantRole } from './authorized-grant.js';
import { currentArtifactSession } from './current-session.js';
import { issueGrant } from './grants.js';
import { artifactEpoch } from './session-grants.js';

/** Keep the deployed web bundle working until the authenticated transport is deployed. */
export async function issueLegacyFrameGrant(
  c: Context<ApiBindings>,
  gameId: string,
  buildId: string,
  snapshotId?: string,
): Promise<string | null> {
  const deps = c.get('deps');
  const principal = c.get('principal');
  const site = c.req.header('sec-fetch-site');
  if (
    deps.config.allowLegacyFrameAssets !== true ||
    principal.kind !== 'user' ||
    (site && site !== 'same-origin') ||
    !allowedAppOrigin(deps, c.req.header('origin'))
  )
    return null;
  const userEpoch = artifactEpoch(deps.db, 'user', principal.userId);
  const gameEpoch = artifactEpoch(deps.db, 'game', gameId);
  const role = await authorizedGrantRole(deps, principal, gameId, buildId, c.req.raw.headers, { snapshotId });
  if (!role) return null;
  const token = await issueGrant(
    deps,
    gameId,
    buildId,
    principal.userId,
    c.req.raw.headers,
    role === 'player' ? role : undefined,
    role === 'player' ? snapshotId : undefined,
  );
  return currentArtifactSession(c) &&
    userEpoch === artifactEpoch(deps.db, 'user', principal.userId) &&
    gameEpoch === artifactEpoch(deps.db, 'game', gameId)
    ? token
    : null;
}
