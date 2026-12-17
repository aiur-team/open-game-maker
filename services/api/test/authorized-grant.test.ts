import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';
import { authorizedGrant } from '../src/artifacts/authorized-grant.js';
import * as grants from '../src/artifacts/grants.js';
import * as authRoutes from '../src/auth/routes.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

afterEach(() => vi.restoreAllMocks());

it('rechecks the session and permission without minting a URL grant', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source, { id: ids.build });
  const principal = {
    kind: 'user',
    userId: ids.user,
    displayName: 'Owner',
    platformRole: 'none',
    capability: 'creator',
  } as const;
  const headers = new Headers({ cookie: 'session=owner' });
  const getSession = vi.fn().mockResolvedValue({ user: { id: ids.user } });
  vi.spyOn(authRoutes, 'authContextFor').mockReturnValue({ auth: { api: { getSession } } } as unknown as NonNullable<
    ReturnType<typeof authRoutes.authContextFor>
  >);
  const issue = vi.spyOn(grants, 'issueGrant').mockRejectedValue(new Error('must not mint'));
  expect(await authorizedGrant(deps, principal, ids.game, ids.build, headers)).toBe(true);
  expect(getSession).toHaveBeenCalledWith({ headers, query: { disableRefresh: true } });
  expect(issue).not.toHaveBeenCalled();
  getSession.mockResolvedValueOnce(null);
  expect(await authorizedGrant(deps, principal, ids.game, ids.build, headers)).toBe(false);
  getSession.mockResolvedValueOnce({ user: { id: 'different' } });
  expect(await authorizedGrant(deps, principal, ids.game, ids.build, headers)).toBe(false);
  getSession.mockImplementationOnce(async () => {
    deps.db.update(schema.games).set({ ownerId: 'another-user' }).where(eq(schema.games.id, ids.game)).run();
    return { user: { id: ids.user } };
  });
  expect(await authorizedGrant(deps, principal, ids.game, ids.build, headers)).toBe(false);
});
