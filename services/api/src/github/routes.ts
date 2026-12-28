import { Hono } from 'hono';
import { z } from 'zod';

import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, eq, ne } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { commitService } from '../app/commit-service.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { CommitServiceInstallationLookup, GitHubOAuthUnavailableError } from './installations.js';

export const prefix = '/api/v1';

export function setup(deps: AppDeps): void {
  const commit = commitService(deps);
  if (commit) deps.registry.githubInstallations ??= new CommitServiceInstallationLookup(commit);
}

// The installation id GitHub appends to the App's setup URL and the OAuth code it appends beside it. The login is
// never taken from the browser; the code is what proves the signed-in creator controls that GitHub account.
const connectBody = z
  .object({
    installationId: z.string().regex(/^[1-9][0-9]{0,14}$/u),
    code: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/u),
  })
  .strict();

const routes = new Hono<ApiBindings>()
  .get('/github/connection', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const connections = schema.githubConnections;
    const forUser = eq(connections.userId, principal.userId);
    const readConnection = () => deps.db.select().from(connections).where(forUser).get();
    const connection = readConnection();
    if (!connection) {
      // Only a clear "no" hides the way to connect: an outage of the commit service passes.
      const available = await deps.registry.githubInstallations?.available?.().catch(() => true);
      return c.json({ connected: false, ...(available === false ? { available } : {}) });
    }

    // A stored row goes stale when the App is uninstalled or access is revoked, and a renamed account keeps the
    // old login. Revalidate so the screen stops claiming "Connected" while provisioning would fail.
    const lookup = deps.registry.githubInstallations;
    if (!lookup) return c.json({ connected: true, login: connection.login });

    let login: string | null | undefined;
    try {
      login = await lookup.revalidate(connection.installationId);
    } catch (error) {
      // A GitHub or commit-service outage must not read as "you disconnected": report the stored connection.
      deps.log({ event: 'github-connection-revalidate-failed', error: (error as Error).message });
    }
    if (login !== undefined && login !== connection.login) {
      // The creator may have reconnected while GitHub checked the old installation.
      const checkedConnection = and(
        forUser,
        eq(connections.installationId, connection.installationId),
        eq(connections.connectedAt, connection.connectedAt),
      );
      if (login === null) deps.db.delete(connections).where(checkedConnection).run();
      else
        deps.db
          .update(connections)
          .set({ login })
          .where(and(checkedConnection, eq(connections.login, connection.login)))
          .run();
    }
    const current = readConnection();
    return c.json(current ? { connected: true, login: current.login } : { connected: false });
  })
  .post('/github/connect', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    requireAuthorization(authorize(actorFromPrincipal(principal), 'game.create', {}));
    // Check the client session against the authenticated principal before spending the OAuth code.
    const expectedUserId = c.req.header('x-ogm-expected-user-id');
    if (expectedUserId !== undefined && expectedUserId !== principal.userId) {
      throw new HttpError(409, 'github_account_changed');
    }
    const { installationId, code } = await parseBody(c, connectBody);
    const deps = c.get('deps');
    const lookup = deps.registry.githubInstallations;
    if (!lookup) throw new HttpError(503, 'github_lookup_unavailable');

    let login: string | null;
    try {
      login = await lookup.loginFor(installationId, code);
    } catch (error) {
      deps.log({ event: 'github-installation-lookup-failed', error: (error as Error).message });
      if (error instanceof GitHubOAuthUnavailableError) throw new HttpError(503, 'github_oauth_unavailable');
      throw new HttpError(502, 'github_lookup_failed');
    }
    // A code the user spent already, or one that does not list this installation, is answered as not found so a
    // stranger cannot tell "exists but is not yours" from "does not exist".
    if (login === null) throw new HttpError(404, 'github_installation_not_found');

    // An installation id travels through the browser, so one already linked to another creator is refused.
    const claimed = deps.db
      .select({ userId: schema.githubConnections.userId })
      .from(schema.githubConnections)
      .where(
        and(
          eq(schema.githubConnections.installationId, installationId),
          ne(schema.githubConnections.userId, principal.userId),
        ),
      )
      .get();
    if (claimed) throw new HttpError(409, 'github_installation_in_use');

    const connectedAt = new Date().toISOString();
    deps.db
      .insert(schema.githubConnections)
      .values({ userId: principal.userId, login, installationId, connectedAt })
      .onConflictDoUpdate({ target: schema.githubConnections.userId, set: { login, installationId, connectedAt } })
      .run();
    return c.json({ connected: true, login });
  });

export default routes;
