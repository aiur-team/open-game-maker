import { Hono, type Context, type MiddlewareHandler } from 'hono';

import type { Principal, SourceOriginals } from '@ogm/contracts';

import { HttpError } from './errors.js';
import { sameSecret } from './internal-auth.js';
import { verifyJobToken } from './job-token.js';
import type { ApiBindings, AppDeps } from './types.js';
import { isAgentRoute, isQaPreviewRead } from './agent-routes.js';
import { legacyDrafts } from '../game-drafts/cleanup.js';
import { requireMeteredDispatch } from '../gameplay/policy.js';
import { requireCommandOwner } from '../commands/owner.js';
import { passesToStudio } from './studio-pass.js';
import { assetTokenPrincipal, isAssetOriginRequest } from '../artifacts/asset-token.js';

type ServiceName = Extract<Principal, { kind: 'service' }>['service'];
const SERVICES: readonly ServiceName[] = [
  'intake',
  'voice-host',
  'commit',
  'builder',
  'rooms',
  'repair',
  'asset-watch',
];

function bearer(c: Context): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
  return match ? match[1] : null;
}

// Resolves `c.var.principal`: the internal service token, then a gmj1 job token, then every
// registered resolver in order; anything else is anonymous (fail closed).
export function principalMiddleware(): MiddlewareHandler<ApiBindings> {
  return async (c, next) => {
    c.set('agentAuthenticated', false);
    c.set('sessionId', undefined);
    const deps = c.get('deps');
    const token = bearer(c);
    let principal: Principal | null = null;

    if (token !== null && sameSecret(token, deps.config.internalToken)) {
      const service = c.req.header('x-ogm-service') as ServiceName | undefined;
      if (!service || !SERVICES.includes(service)) throw new HttpError(401, 'invalid_service');
      principal = { kind: 'service', service };
    } else if (token?.startsWith('gmj1.')) {
      const claims = verifyJobToken(token, deps.config.jobTokenSecret);
      if (claims) principal = { kind: 'job', jobId: claims.jobId, gameId: claims.gameId };
    }

    c.set('assetAuthenticated', false);
    if (!principal && isAssetOriginRequest(deps.config, c.req.raw)) {
      const resolved = await assetTokenPrincipal(c, (headers) => resolvePrincipal(deps, headers, true));
      if (resolved) {
        principal = resolved.principal;
        c.set('sessionId', resolved.sessionId);
        c.set('assetAuthenticated', true);
        c.set('assetSessionHeaders', resolved.headers);
      }
    } else {
      for (const resolve of deps.registry.principalResolvers) {
        if (principal) break;
        principal = await resolve(c);
      }
    }

    c.set('principal', principal ?? { kind: 'anonymous' });
    if (c.req.method === 'POST' && /^\/api\/v1\/voice\/(?:token|dictation-token)$/u.test(c.req.path)) {
      requireMeteredDispatch(c);
    }
    /* Anyone who may play reads a game's previews (Kevin 2026-12-17); the handlers check Play access to the game. */
    const playerPreviewRead =
      principal?.kind === 'user' && principal.platformRole === 'none' && isQaPreviewRead(c.req.path, c.req.method);
    if (c.req.method !== 'OPTIONS' && isAgentRoute(c.req.path, c.req.method) && !playerPreviewRead) {
      if (!principal || principal.kind === 'anonymous') throw new HttpError(401, 'unauthenticated');
      if (principal.kind !== 'user' || principal.capability !== 'creator') throw new HttpError(403, 'forbidden');
      if (principal.platformRole === 'qa' && !isQaPreviewRead(c.req.path, c.req.method))
        throw new HttpError(403, 'forbidden');
      // This endpoint checks ownership before proof in requireCommandOwner.
      const ownerGuardedCommands =
        /* What prod passes on, the studio judges: it knows the owner of the instance. */
        !passesToStudio(deps.config) &&
        c.req.method === 'GET' &&
        ['/api/v1/me/commands', '/api/v1/me/tasks'].includes(c.req.path);
      if (ownerGuardedCommands) requireCommandOwner(c);
      else if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
      if (legacyDrafts(deps).length > 0) throw new HttpError(503, 'legacy_draft_cleanup_pending');
    }
    if (principal?.kind === 'user' && principal.platformRole === 'qa') {
      if (/^\/api\/v1\/games\/[^/]+\/branches\/[^/]+\/reapply\/[^/]+$/u.test(c.req.path))
        throw new HttpError(403, 'qa_read_only');
      const read = c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.method === 'OPTIONS';
      const grant =
        c.req.method === 'POST' &&
        (c.req.path === '/api/v1/artifacts/access' ||
          c.req.path === '/api/v1/artifacts/frame-bindings' ||
          c.req.path === '/api/v1/artifacts/frame-bindings/renew' ||
          /^\/api\/v1\/games\/[^/]+\/play-token$/u.test(c.req.path) ||
          (deps.config.allowLegacyFrameAssets === true && c.req.path === '/api/v1/artifacts/grant'));
      // Catalogue browse uses a POST body for its read-only filters.
      const catalogueBrowse = c.req.method === 'POST' && c.req.path === '/api/catalog/browser';
      const snapshot = c.req.method === 'POST' && /^\/api\/v1\/games\/[^/]+\/snapshots$/u.test(c.req.path);
      const ownName = c.req.method === 'PATCH' && c.req.path === '/api/v1/me/name';
      // Ending the session the request carries is the one way to shut off a leaked cookie before it expires.
      const signOut = c.req.method === 'POST' && c.req.path === '/auth/sign-out';
      if (!read && !grant && !catalogueBrowse && !snapshot && !ownName && !signOut)
        throw new HttpError(403, 'qa_read_only');
    }
    await next();
    if (principal?.kind === 'user') {
      c.header('x-ogm-user-id', principal.userId);
      c.header('x-ogm-capability', principal.capability);
      c.header('x-ogm-platform-role', principal.platformRole);
    }
  };
}

/** Re-resolve saved credentials (from a URL grant) exactly as a request carrying them would be. */
export async function resolvePrincipal(
  deps: AppDeps,
  headers: Headers,
  keepSessionExpiry = false,
): Promise<Principal | null> {
  let principal: Principal | null = null;
  const app = new Hono<ApiBindings>();
  app.use(async (c, next) => {
    c.set('deps', deps);
    c.set('keepSessionExpiry', keepSessionExpiry);
    await next();
  });
  app.use(principalMiddleware());
  app.get('/', (c) => {
    principal = c.get('principal');
    return c.body(null);
  });
  await app.request('http://127.0.0.1/', { headers });
  return principal;
}

export function requirePrincipal<K extends Exclude<Principal['kind'], 'anonymous'>>(
  c: Context<ApiBindings>,
  kinds: readonly K[],
): Extract<Principal, { kind: K }> {
  const principal = c.get('principal');
  if (principal.kind === 'anonymous') throw new HttpError(401, 'unauthenticated');
  if (!(kinds as readonly string[]).includes(principal.kind)) throw new HttpError(403, 'forbidden');
  return principal as Extract<Principal, { kind: K }>;
}

/**
 * Routes for people who make games: makers, maintainers and admins. An invited editor is a maker, because an account that
 * becomes a player loses its edit access (auth/allow-list.ts).
 */
export function makersOnly(): MiddlewareHandler<ApiBindings> {
  return async (c, next) => {
    if (c.req.method !== 'OPTIONS') {
      const { capability, platformRole } = requirePrincipal(c, ['user']);
      if (capability !== 'creator' && platformRole !== 'admin' && platformRole !== 'maintainer')
        throw new HttpError(403, 'forbidden');
    }
    await next();
  };
}

/**
 * The one decision about which originals an agent may read: those whose licence lets files be passed on. Previews always
 * may leave, and so do the files inside a game's build, which whoever may play it gets. The instance's own setting for it (#4694) belongs here.
 */
export function originalsFor(principal: Principal): SourceOriginals {
  return principal.kind === 'user' && principal.agent ? 'free' : 'all';
}

export function requireOriginalForAgent(c: Context<ApiBindings>, redistribution: string | undefined): void {
  if (originalsFor(c.get('principal')) === 'free' && redistribution !== 'free')
    throw new HttpError(403, 'asset_original_restricted');
}
