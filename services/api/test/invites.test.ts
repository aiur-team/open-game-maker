import { schema } from '@ogm/db';
import type { MailSender } from '../src/app/registry.js';
import { describe, expect, it } from 'vitest';

import { actorFromPrincipal } from '../src/accounts/actor.js';
import { createInvitation } from '../src/invites/invites.js';
import { hashOf } from '../src/invites/tokens.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T00:00:00.000Z';
const admin: TestUser = {
  kind: 'user',
  userId: 'u-admin',
  displayName: 'Admin',
  email: 'admin@example.com',
  platformRole: 'admin',
  capability: 'creator',
};
const creator: TestUser = {
  kind: 'user',
  userId: 'u-creator',
  displayName: 'Creator',
  email: 'creator@example.com',
  platformRole: 'none',
  capability: 'creator',
};
const invitee: TestUser = {
  kind: 'user',
  userId: 'u-invitee',
  displayName: 'Invitee',
  email: 'invitee@example.com',
  platformRole: 'none',
  capability: 'player',
};
const otherMaker: TestUser = {
  kind: 'user',
  userId: 'u-other',
  displayName: 'Other Maker',
  email: 'other@example.com',
  platformRole: 'none',
  capability: 'creator',
};
const editor: TestUser = {
  kind: 'user',
  userId: 'u-editor',
  displayName: 'Editor',
  email: 'editor@example.com',
  platformRole: 'none',
  capability: 'creator',
};
const wrongUser: TestUser = {
  kind: 'user',
  userId: 'u-wrong',
  displayName: 'Wrong User',
  email: 'wrong@example.com',
  platformRole: 'none',
  capability: 'player',
};

class RecordingMailSender implements MailSender {
  readonly messages: { to: string; subject: string; text: string }[] = [];
  async send(message: { to: string; subject: string; text: string }): Promise<void> {
    this.messages.push(message);
  }
}

function setup() {
  const deps = makeDeps();
  installUsers(deps, [admin, creator, otherMaker, editor, invitee, wrongUser]);
  const mail = new RecordingMailSender();
  deps.registry.mailSender = mail;
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-private',
      ownerId: creator.userId,
      title: 'Private Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  // The editor holds Edit access to the private game; Edit access is matched through the account's user row.
  deps.db
    .insert(schema.user)
    .values({
      id: editor.userId,
      email: editor.email,
      name: editor.displayName,
      emailVerified: true,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: 'g-private', email: editor.email, access: 'edit', updatedBy: creator.userId, updatedAt: now })
    .run();
  return { deps, mail };
}

async function createInvite(
  app: Awaited<ReturnType<typeof makeApp>>['app'],
  user: TestUser,
  body: Record<string, unknown>,
) {
  return app.request('/api/v1/invites', {
    method: 'POST',
    headers: { ...asUser(user.userId), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function invitationUrl(mail: RecordingMailSender): URL {
  const url = /https?:\/\/\S+$/.exec(mail.messages.at(-1)?.text ?? '')?.[0];
  if (!url) throw new Error('invite URL missing from mail');
  return new URL(url);
}

function tokenFrom(mail: RecordingMailSender): string {
  const link = invitationUrl(mail);
  const token = link.searchParams.get('invite') ?? /^\/join\/([A-Za-z0-9_-]+)$/.exec(link.pathname)?.[1];
  if (!token) throw new Error('invite token missing from mail');
  return token;
}

const play = (email = invitee.email) => ({ kind: 'play', email, gameId: 'g-private' });

describe('invitation routes', () => {
  it('emails a welcome link, lists the play invite as pending, and grants the game on acceptance', async () => {
    const { deps, mail } = setup();
    const { app } = await makeApp(deps);
    const created = await createInvite(app, creator, play());
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const pending = await app.request('/api/v1/admin/invites', { headers: asUser(admin.userId) });
    expect(pending.status).toBe(200);
    expect(await pending.json()).toMatchObject({
      invitations: [{ id, email: invitee.email, kind: 'play', acceptedAt: null, revokedAt: null }],
    });
    expect(deps.db.select().from(schema.gameGrants).all()).toEqual([]);

    expect(mail.messages).toHaveLength(1);
    expect(mail.messages[0]?.to).toBe(invitee.email);
    const link = invitationUrl(mail);
    expect(link.origin).toBe(deps.config.appOrigin);
    expect(link.pathname).toBe('/welcome');
    const token = link.searchParams.get('invite');
    expect(token).toBeTruthy();

    const accepted = await app.request(`/api/v1/invites/${token}/accept`, {
      method: 'POST',
      headers: asUser(invitee.userId),
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ kind: 'play', gameId: 'g-private' });
    expect(deps.db.select().from(schema.gameGrants).get()).toMatchObject({
      gameId: 'g-private',
      userId: invitee.userId,
      sourceInviteId: id,
    });
  });

  it('adds the invitee to the allow list on acceptance, so they stay signed in after the invitation closes', async () => {
    const { deps, mail } = setup();
    const { app } = await makeApp(deps);
    expect((await createInvite(app, creator, play())).status).toBe(201);
    const response = await app.request(`/api/v1/invites/${tokenFrom(mail)}/accept`, {
      method: 'POST',
      headers: asUser(invitee.userId),
    });
    expect(response.status).toBe(200);
    expect(deps.db.select().from(schema.allowedUsers).all()).toContainEqual(
      expect.objectContaining({ email: invitee.email, role: 'player' }),
    );
  });

  // Members are gone with families (core#2272): an account comes from the allow list, never from an invitation.
  it('refuses a member invitation, even from an admin', async () => {
    const { deps } = setup();
    const { app } = await makeApp(deps);
    const response = await createInvite(app, admin, { kind: 'member', email: invitee.email, capability: 'creator' });
    expect(response.status).toBe(400);
    expect(deps.db.select().from(schema.invitations).all()).toEqual([]);
  });

  // Play access is the game's to give: a maker cannot hand out play on a private game they neither own nor edit.
  it('lets the owner, an editor or an admin invite to play, and refuses any other maker', async () => {
    const { deps } = setup();
    const { app } = await makeApp(deps);
    const refused = await createInvite(app, otherMaker, play());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'not_owner' });
    expect((await createInvite(app, creator, play('a@example.com'))).status).toBe(201);
    expect((await createInvite(app, editor, play('b@example.com'))).status).toBe(201);
    expect((await createInvite(app, admin, play('c@example.com'))).status).toBe(201);
    expect((await createInvite(app, admin, { ...play('d@example.com'), gameId: 'g-missing' })).status).toBe(404);
    expect(deps.db.select().from(schema.invitations).all()).toHaveLength(3);
    // Play access to the game is not enough to give it away.
    deps.db.update(schema.gameAccess).set({ access: 'play' }).run();
    expect((await createInvite(app, editor, play('e@example.com'))).status).toBe(403);
  });

  it('refuses a player inviting to play', async () => {
    const { deps } = setup();
    const { app } = await makeApp(deps);
    const response = await createInvite(app, invitee, play('friend@example.com'));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'not_allowed' });
  });

  // Older play invitations emailed a join link. Those links still grant access to the intended invitee.
  it('accepts a play invitation from the legacy join route', async () => {
    const { deps, mail } = setup();
    const { app } = await makeApp(deps);
    await createInvite(app, creator, play());
    const token = tokenFrom(mail);
    expect((await app.request(`/api/v1/join/${token}`, { headers: asUser(wrongUser.userId) })).status).toBe(403);
    const joined = await app.request(`/api/v1/join/${token}`, { headers: asUser(invitee.userId) });
    expect(joined.status).toBe(200);
    expect(await joined.json()).toEqual({ kind: 'play', gameId: 'g-private' });
    expect(deps.db.select().from(schema.gameGrants).get()).toMatchObject({
      gameId: 'g-private',
      userId: invitee.userId,
    });
  });

  it('does not consume a play invitation as a pinned game room', async () => {
    const { deps, mail } = setup();
    const { app } = await makeApp(deps);
    await createInvite(app, creator, play());
    const token = tokenFrom(mail);
    const response = await app.request(`/api/v1/join/${token}?gameId=g-1&branchId=b-1&buildId=build-1`, {
      headers: asUser(invitee.userId),
    });
    expect(response.status).toBe(400);
    expect(deps.db.select().from(schema.invitations).get()?.acceptedAt).toBeNull();
  });

  it('stores only a hash and closes the invitation once accepted', async () => {
    const { deps, mail } = setup();
    const { app } = await makeApp(deps);
    const before = Date.now();
    const created = await createInvite(app, creator, play());
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; expiresAt: string };
    expect(Date.parse(body.expiresAt) - before).toBeGreaterThanOrEqual(72 * 60 * 60 * 1000 - 1_000);
    expect(Date.parse(body.expiresAt) - before).toBeLessThanOrEqual(72 * 60 * 60 * 1000 + 1_000);
    const token = tokenFrom(mail);
    const stored = deps.db.select().from(schema.invitations).get();
    expect(stored?.tokenHash).toBe(hashOf(token));
    expect(stored?.tokenHash).not.toContain(token);

    const accept = (user: TestUser) =>
      app.request(`/api/v1/invites/${token}/accept`, { method: 'POST', headers: asUser(user.userId) });
    const accepted = await accept(invitee);
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ kind: 'play', gameId: 'g-private' });
    expect(deps.lines.some((line) => JSON.stringify(line).includes(token))).toBe(false);
    expect(deps.lines).toContainEqual(
      expect.objectContaining({ event: 'request', path: '/api/v1/invites/:token/accept' }),
    );
    expect(deps.db.select().from(schema.gameGrants).get()).toMatchObject({
      gameId: 'g-private',
      userId: invitee.userId,
    });
    // Reopening the mail link goes back to the game rather than failing; nobody else can use it.
    const reopened = await accept(invitee);
    expect(reopened.status).toBe(200);
    expect(await reopened.json()).toEqual({ kind: 'play', gameId: 'g-private' });
    expect((await accept(wrongUser)).status).toBe(403);
  });

  it('binds acceptance to the signed-in user email and rejects expired tokens', async () => {
    const { deps, mail } = setup();
    const { app } = await makeApp(deps);
    await createInvite(app, creator, play());
    const token = tokenFrom(mail);
    const mismatch = await app.request(`/api/v1/invites/${token}/accept`, {
      method: 'POST',
      headers: asUser(wrongUser.userId),
    });
    expect(mismatch.status).toBe(403);
    expect(await mismatch.json()).toEqual({ error: 'invite_email_mismatch' });

    deps.sqlite
      .prepare('UPDATE invitations SET expires_at = ? WHERE token_hash = ?')
      .run('2020-01-01T00:00:00.000Z', hashOf(token));
    const expired = await app.request(`/api/v1/invites/${token}/accept`, {
      method: 'POST',
      headers: asUser(invitee.userId),
    });
    expect(expired.status).toBe(410);
    expect(await expired.json()).toEqual({ error: 'invite_gone' });
  });

  // An account lists and revokes only what it sent; an admin sees and revokes every invitation.
  it('lists each inviter its own invitations, an admin all of them, and revokes for the inviter or an admin', async () => {
    const { deps } = setup();
    const { app } = await makeApp(deps);
    await createInvite(app, creator, play('a@example.com'));
    await createInvite(app, editor, play('b@example.com'));
    const [mine, theirs] = ['a@example.com', 'b@example.com'].map((email) =>
      deps.db
        .select()
        .from(schema.invitations)
        .all()
        .find((row) => row.email === email)!,
    );
    const list = async (user: TestUser) =>
      (
        (await (await app.request('/api/v1/invites', { headers: asUser(user.userId) })).json()) as {
          invitations: { id: string; familyId?: unknown; capability?: unknown }[];
        }
      ).invitations;
    expect((await list(creator)).map((row) => row.id)).toEqual([mine!.id]);
    expect(await list(otherMaker)).toEqual([]);
    expect(await list(invitee)).toEqual([]);
    expect((await list(admin)).map((row) => row.id).sort()).toEqual([mine!.id, theirs!.id].sort());
    expect((await list(admin))[0]).not.toHaveProperty('familyId');
    expect((await list(admin))[0]).not.toHaveProperty('capability');

    const revoke = (user: TestUser, id: string) =>
      app.request(`/api/v1/invites/${id}`, { method: 'DELETE', headers: asUser(user.userId) });
    expect((await revoke(creator, theirs!.id)).status).toBe(404);
    expect((await revoke(creator, mine!.id)).status).toBe(204);
    expect((await revoke(admin, theirs!.id)).status).toBe(204);
    expect(
      deps.db
        .select()
        .from(schema.invitations)
        .all()
        .every((row) => row.revokedAt !== null),
    ).toBe(true);
  });

  // Only the room route makes room invitations, after checking the host; the generic route would let anyone mint an
  // invitation, and an open invitation lets its address sign in.
  it('refuses a room invitation on the generic route', async () => {
    const { deps } = setup();
    const { app } = await makeApp(deps);
    const input = { kind: 'room', email: 'outsider@example.com', gameId: 'g-private', roomId: 'room-1' };
    expect((await createInvite(app, invitee, input)).status).toBe(400);
    expect((await createInvite(app, admin, input)).status).toBe(400);
    expect(deps.db.select().from(schema.invitations).all()).toEqual([]);
  });

  // A room host need not own the game: the play-access rule is for play invitations only.
  it('returns the room target after a room invitation from a non-owner is accepted', async () => {
    const { deps, mail } = setup();
    const { app } = await makeApp(deps);
    await createInvitation(deps, actorFromPrincipal(otherMaker), {
      kind: 'room',
      email: invitee.email,
      gameId: 'g-private',
      roomId: 'room-1',
    });
    const accepted = await app.request(`/api/v1/invites/${tokenFrom(mail)}/accept`, {
      method: 'POST',
      headers: asUser(invitee.userId),
    });
    expect(await accepted.json()).toEqual({ kind: 'room', gameId: 'g-private', roomId: 'room-1' });
  });

  it('removes an unusable invitation when mail delivery fails', async () => {
    const { deps } = setup();
    deps.registry.mailSender = {
      send: async (message) => {
        throw new Error(`mail offline: ${message.text}`);
      },
    };
    const { app } = await makeApp(deps);
    const response = await createInvite(app, creator, play());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'mail_failed' });
    expect(deps.db.select().from(schema.invitations).all()).toEqual([]);
    expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'invite-mail-failed', reason: 'send_failed' }));
    expect(deps.lines.some((line) => JSON.stringify(line).includes('/welcome?invite='))).toBe(false);
  });

  it('allows ten invitations per inviter in a rolling day and rejects the eleventh', async () => {
    const { deps } = setup();
    const { app } = await makeApp(deps);
    for (let index = 0; index < 10; index += 1) {
      expect((await createInvite(app, creator, play(`person-${index}@example.com`))).status).toBe(201);
    }
    const limited = await createInvite(app, creator, play('person-10@example.com'));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: 'invite_rate_limited' });
  });
});
