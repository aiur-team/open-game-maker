import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'u-owner',
  displayName: 'Owner',
  email: 'owner@example.com',
  platformRole: 'admin',
  capability: 'creator',
};

describe('accounts routes', () => {
  it('updates only the signed-in account name and rejects blank names', async () => {
    const deps = makeDeps();
    installUsers(deps, [owner]);
    deps.db
      .insert(schema.user)
      .values({
        id: owner.userId,
        name: 'Before',
        nameSetupRequired: true,
        email: owner.email,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    const { app } = await makeApp(deps);
    const update = (name: string) =>
      app.request('/api/v1/me/name', {
        method: 'PATCH',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
    expect((await update(owner.email.toUpperCase())).status).toBe(400);
    expect(deps.db.select().from(schema.user).get()?.nameSetupRequired).toBe(true);
    expect((await update('  Uncle Kit  ')).status).toBe(200);
    expect(deps.db.select().from(schema.user).get()?.name).toBe('Uncle Kit');
    expect(deps.db.select().from(schema.user).get()?.nameSetupRequired).toBe(false);
    expect((await update('  ')).status).toBe(400);
    expect(deps.db.select().from(schema.user).get()?.name).toBe('Uncle Kit');
    expect(
      (
        await app.request('/api/v1/me/name', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Other' }),
        })
      ).status,
    ).toBe(401);
  });

  // Families are gone (core#2272): an account is its allow-list role, so there is nothing to create, list or report.
  it('has no family routes and no family in /me', async () => {
    const deps = makeDeps();
    installUsers(deps, [owner]);
    const { app } = await makeApp(deps);

    const created = await app.request('/api/v1/families', {
      method: 'POST',
      headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Our House' }),
    });
    expect(created.status).toBe(404);
    expect((await app.request('/api/v1/families/f-1/members', { headers: asUser(owner.userId) })).status).toBe(404);

    const me = await app.request('/api/v1/me', { headers: asUser(owner.userId) });
    expect(await me.json()).toEqual({
      user: { id: owner.userId, email: owner.email },
      name: owner.displayName,
      nameSetupRequired: false,
      platformRole: 'admin',
      capability: 'creator',
      requireGameGrants: false,
      commandOwner: true,
    });
  });

  // #1782: the menu skips Command reads for everyone else, so players never poll /me/commands into a 403.
  it('tells the instance owner and every administrator, and nobody else, that they may read Commands', async () => {
    const deps = makeDeps();
    const member: TestUser = { ...owner, userId: 'u-member', email: 'member@example.com', platformRole: 'none' };
    const maker: TestUser = { ...member, userId: 'u-maker', email: 'maker@example.com' };
    installUsers(deps, [owner, member, maker]);
    deps.config.instanceOwnerId = member.userId;
    const { app } = await makeApp(deps);
    const flag = async (userId: string) =>
      ((await (await app.request('/api/v1/me', { headers: asUser(userId) })).json()) as { commandOwner: boolean })
        .commandOwner;
    expect(await flag(owner.userId)).toBe(true);
    expect(await flag(member.userId)).toBe(true);
    expect(await flag(maker.userId)).toBe(false);
  });
});
