import { describe, expect, it } from 'vitest';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { asUser } from '../helpers.js';
import { BUILD_HASH, ids, reportsApp } from '../reports-helpers.js';

const AT = '2026-12-06T10:00:00.000Z';
const report = { gameId: ids.game, buildHash: BUILD_HASH, text: 'The jump is too slow' };

// The report fixture's people, listed, plus one QA account that plays the owner's game.
async function setup() {
  const env = await reportsApp();
  const { app, deps } = env;
  const email = 'qa-health-player@app.example.test';
  deps.db.update(schema.user).set({ email }).where(eq(schema.user.id, ids.player)).run();
  deps.db
    .update(schema.allowedUsers)
    .set({ email, addedBy: 'qa-health' })
    .where(eq(schema.allowedUsers.email, 'p@example.test'))
    .run();
  const get = async <T>(path: string, user: string) => {
    const response = await app.request(path, { headers: asUser(user) });
    expect(response.status, path).toBe(200);
    return (await response.json()) as T;
  };
  return { ...env, get };
}

describe('QA accounts in people lists', () => {
  it('are in no user list, access picker, allowance list or invitation list', async () => {
    const { deps, get } = await setup();
    deps.db
      .insert(schema.invitations)
      .values(
        [
          ['i_qa_to', 'qa-health-player@app.example.test', ids.admin],
          ['i_qa_from', 'friend@example.test', ids.player],
          ['i_person', 'other@example.test', ids.admin],
        ].map(([id, email, inviterId]) => ({
          id: id!,
          email: email!,
          inviterId: inviterId!,
          kind: 'play' as const,
          gameId: ids.game,
          tokenHash: id!,
          createdAt: AT,
          expiresAt: '2027-01-01T00:00:00.000Z',
        })),
      )
      .run();
    const people = ['a@example.test', 'o@example.test', 'x@example.test'];
    const qa = 'qa-health-player@app.example.test';
    const users = await get<{ users: { email: string }[] }>('/api/v1/admin/users', ids.admin);
    expect(users.users.map((user) => user.email)).toEqual(expect.arrayContaining(people));
    expect(users.users.map((user) => user.email)).not.toContain(qa);
    const access = await get<{ users: { email: string }[] }>(`/api/v1/games/${ids.game}/access`, ids.owner);
    expect(access.users.map((user) => user.email)).toEqual(expect.arrayContaining(people));
    expect(access.users.map((user) => user.email)).not.toContain(qa);
    const allowances = await get<{ allowances: { userId: string }[] }>('/api/v1/admin/allowances', ids.admin);
    expect(allowances.allowances.map((row) => row.userId)).not.toContain(ids.player);
    for (const path of ['/api/v1/invites', '/api/v1/admin/invites']) {
      const invites = await get<{ invitations: { id: string }[] }>(path, ids.admin);
      expect(invites.invitations.map((invite) => invite.id)).toEqual(['i_person']);
    }
  });

  it('never put a bug report in front of a real owner or agent', async () => {
    const { deps, post, get } = await setup();
    const { reportId } = (await (await post(report, ids.player)).json()) as { reportId: string };
    const row = () => deps.db.select().from(schema.reports).where(eq(schema.reports.id, reportId)).get()!;
    expect(row()).toMatchObject({ approval: 'archived', route: 'stored' });
    const commands = () =>
      get<{ commands: unknown[] }>(`/api/v1/games/${ids.game}/commands`, ids.owner).then((body) => body.commands);
    expect(await commands()).toEqual([]);
    // A report filed before this change is still pending: it is not a card either.
    deps.db.update(schema.reports).set({ approval: 'pending' }).where(eq(schema.reports.id, reportId)).run();
    expect(await commands()).toEqual([]);
  });
});
