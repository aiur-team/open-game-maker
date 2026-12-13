import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { allowanceRemaining } from '../src/budget/allowance.js';
import { dayKey } from '../src/budget/reset.js';
import { seededApp, X, Y } from './admin-fixture.js';
import { asUser, type TestUser } from './helpers.js';

type Deps = Awaited<ReturnType<typeof seededApp>>['deps'];
const NOW = new Date().toISOString();

function job(deps: Deps, id: string, state: typeof schema.jobs.$inferInsert.state, slot: 'new_game' | 'edit') {
  deps.db
    .insert(schema.jobs)
    .values({
      id,
      gameId: X.game,
      branchId: 'main',
      creatorId: X.creator.userId,
      kind: slot === 'new_game' ? 'new_game' : 'feature',
      complexity: 1,
      state,
      start: 'now',
      slot,
      plan: '{}',
      reservation: '{}',
      hardCapMicroUsd: 500_000,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
}

describe('admin settings and budget', () => {
  it('merges a settings patch and shows the platform cap on settings and budget', async () => {
    const { call } = await seededApp();
    const patched = await call(X.admin, 'PATCH', '/settings', {
      platformCapMicroUsd: 20_000_000,
      slots: { new_game: 1, edit: 2 },
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toEqual({
      resetZone: 'America/Los_Angeles',
      unitLabel: 'energy',
      microUsdPerUnit: 100_000,
      platformCapMicroUsd: 20_000_000,
      slots: { new_game: 1, edit: 2 },
      hardCapMultiplier: 1,
    });
    expect(await (await call(X.owner, 'GET', '/settings')).json()).toMatchObject({ platformCapMicroUsd: 20_000_000 });
    expect(await (await call(X.admin2, 'GET', '/budget')).json()).toMatchObject({ platformCapMicroUsd: 20_000_000 });
  });

  it('keeps an unset platform cap following the allowances when other settings change', async () => {
    const { call } = await seededApp();
    await call(X.admin, 'PATCH', '/settings', { unitLabel: 'stars' });
    const before = (await (await call(X.admin, 'GET', '/settings')).json()) as { platformCapMicroUsd: number };
    await call(X.admin, 'PUT', `/allowances/${X.player.userId}`, { dailyMicroUsd: 50_000_000 });
    const after = (await (await call(X.admin, 'GET', '/settings')).json()) as {
      platformCapMicroUsd: number;
      unitLabel: string;
    };
    expect(after).toMatchObject({ unitLabel: 'stars' });
    expect(after.platformCapMicroUsd).toBe(before.platformCapMicroUsd - 5_000_000 + 50_000_000);
  });

  it('keeps a pinned platform cap through later settings and allowance changes', async () => {
    const { call } = await seededApp();
    await call(X.admin, 'PATCH', '/settings', { platformCapMicroUsd: 20_000_000 });
    await call(X.admin, 'PATCH', '/settings', { unitLabel: 'stars' });
    await call(X.admin, 'PUT', `/allowances/${X.player.userId}`, { dailyMicroUsd: 50_000_000 });
    expect(await (await call(X.admin, 'GET', '/settings')).json()).toMatchObject({
      unitLabel: 'stars',
      platformCapMicroUsd: 20_000_000,
    });
  });

  it('rejects an unknown reset zone and accepts UTC', async () => {
    const { call } = await seededApp();
    expect((await call(X.admin, 'PATCH', '/settings', { resetZone: 'Mars/Olympus' })).status).toBe(400);
    expect((await call(X.admin, 'PATCH', '/settings', { resetZone: 'UTC' })).status).toBe(200);
    expect((await call(X.admin, 'PATCH', '/settings', { slots: { edit: 9 } })).status).toBe(400);
    expect((await call(X.admin, 'PATCH', '/settings', {})).status).toBe(400);
  });

  it('changes remaining when an allowance is set, as read back from the budget module', async () => {
    const { deps, call } = await seededApp();
    job(deps, 'j-spent', 'done', 'edit');
    deps.db
      .insert(schema.budgetLedger)
      .values({
        id: 'l-1',
        userId: X.creator.userId,
        jobId: 'j-spent',
        kind: 'usage',
        amountMicroUsd: 1_000_000,
        at: NOW,
        dayKey: dayKey(new Date(), 'America/Los_Angeles'),
      })
      .run();
    const defaults = { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' };
    const read = () => allowanceRemaining({ db: deps.db, userId: X.creator.userId, now: new Date(), defaults });
    expect(read().remainingMicroUsd).toBe(4_000_000);

    const put = await call(X.admin, 'PUT', `/allowances/${X.creator.userId}`, { dailyMicroUsd: 3_000_000 });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ dailyMicroUsd: 3_000_000, remainingMicroUsd: 2_000_000 });
    expect(read().remainingMicroUsd).toBe(2_000_000);
  });

  it('counts jobs in slot-holding states as in use and lists queued ones', async () => {
    const { deps, call } = await seededApp();
    job(deps, 'j-new', 'running', 'new_game');
    job(deps, 'j-edit-1', 'filed', 'edit');
    job(deps, 'j-edit-2', 'paused_budget', 'edit');
    job(deps, 'j-done', 'done', 'edit');
    job(deps, 'j-queued', 'queued', 'edit');
    const budget = (await (await call(X.admin, 'GET', '/budget')).json()) as Record<string, unknown>;
    expect(budget).toMatchObject({ inUse: { new_game: 1, edit: 2 }, queued: ['j-queued'] });
  });

  // Budgets are per account and slots belong to the instance (core#2272): a job on another family's game still
  // holds a slot and its spend still counts toward the platform's day.
  it('counts every account in slots, the day total and the default platform cap', async () => {
    const { deps, call } = await seededApp();
    job(deps, 'j-x', 'running', 'edit');
    deps.db
      .insert(schema.jobs)
      .values({
        id: 'j-y',
        gameId: Y.game,
        branchId: 'main',
        creatorId: Y.admin.userId,
        kind: 'feature',
        complexity: 1,
        state: 'filed',
        start: 'now',
        slot: 'edit',
        plan: '{}',
        reservation: '{}',
        hardCapMicroUsd: 500_000,
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
    for (const [id, userId, jobId] of [
      ['l-x', X.creator.userId, 'j-x'],
      ['l-y', Y.admin.userId, 'j-y'],
    ] as const) {
      deps.db
        .insert(schema.budgetLedger)
        .values({
          id,
          userId,
          jobId,
          kind: 'usage',
          amountMicroUsd: 1_000_000,
          at: NOW,
          dayKey: dayKey(new Date(), 'America/Los_Angeles'),
        })
        .run();
    }
    const budget = (await (await call(X.admin, 'GET', '/budget')).json()) as Record<string, unknown>;
    expect(budget).toMatchObject({ inUse: { new_game: 0, edit: 2 }, dayMicroUsd: 2_000_000 });
    // Six signed-up allow-list accounts at the 5 energy default allowance.
    expect(budget.platformCapMicroUsd).toBe(6 * 5_000_000);
  });

  it('lists signed-up allow-list accounts, matching email case, and nobody else', async () => {
    const { deps, call } = await seededApp();
    const at = new Date();
    deps.db
      .insert(schema.user)
      .values([
        {
          id: 'u-stranger',
          email: 'stranger@example.com',
          name: 'S',
          emailVerified: true,
          createdAt: at,
          updatedAt: at,
        },
        { id: 'u-mixed', email: 'Mixed@Example.com', name: 'M', emailVerified: true, createdAt: at, updatedAt: at },
      ])
      .run();
    deps.db
      .insert(schema.allowedUsers)
      .values([
        { email: 'mixed@example.com', role: 'maker', addedBy: X.owner.userId, addedAt: '2026-12-01T00:00:00.000Z' },
        { email: 'pending@example.com', role: 'maker', addedBy: X.owner.userId, addedAt: '2026-12-01T00:00:00.000Z' },
      ])
      .run();
    const budget = (await (await call(X.admin, 'GET', '/budget')).json()) as {
      accounts: { userId: string; email: string; role: string; dailyMicroUsd: number }[];
    };
    // Oldest allow-list entry first, then by email.
    expect(budget.accounts.map((account) => account.userId)).toEqual([
      X.admin2.userId,
      X.admin.userId,
      X.creator.userId,
      X.owner.userId,
      X.player.userId,
      Y.admin.userId,
      'u-mixed',
    ]);
    expect(budget.accounts.find((account) => account.userId === X.player.userId)).toEqual({
      userId: X.player.userId,
      email: X.player.email,
      role: 'player',
      dailyMicroUsd: 5_000_000,
      remainingMicroUsd: 5_000_000,
    });
    const allowances = (await (await call(X.admin, 'GET', '/allowances')).json()) as {
      allowances: { userId: string }[];
    };
    expect(allowances.allowances.map((allowance) => allowance.userId)).toEqual(
      budget.accounts.map((account) => account.userId),
    );
  });

  it('refuses an allowance for a user who is not an allow-list account', async () => {
    const { deps, call } = await seededApp();
    const at = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: 'u-stranger',
        email: 'stranger@example.com',
        name: 'S',
        emailVerified: true,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    const seen: string[] = [];
    deps.events.on('budget.changed', ({ userId }) => seen.push(userId));
    for (const userId of ['u-stranger', 'u-nobody']) {
      const put = await call(X.admin, 'PUT', `/allowances/${userId}`, { dailyMicroUsd: 1_000_000 });
      expect(put.status).toBe(404);
      expect(await put.json()).toMatchObject({ error: 'account_not_found' });
    }
    expect(deps.db.select().from(schema.allowances).all()).toEqual([]);
    expect(seen).toEqual([]);
  });
});

describe('admin games and mail', () => {
  it('keeps delist and relist admin-only, even for the game owner', async () => {
    const { call } = await seededApp();
    expect((await call(X.creator, 'POST', `/games/${X.game}/delist`)).status).toBe(403);
    expect((await call(X.admin, 'POST', `/games/${X.game}/delist`)).status).toBe(200);
    expect((await call(X.creator, 'POST', `/games/${X.game}/relist`)).status).toBe(403);
  });

  it('delists a member game from the picker; an admin may still edit it', async () => {
    const { app, call } = await seededApp();
    expect((await call(X.admin, 'POST', `/games/${X.game}/delist`)).status).toBe(200);
    const picker = (await (await app.request('/api/v1/games', { headers: asUser(X.player.userId) })).json()) as {
      games: { id: string }[];
    };
    expect(picker.games.map((game) => game.id)).not.toContain(X.game);
    expect((await app.request(`/api/v1/games/${X.game}`, { headers: asUser(X.creator.userId) })).status).toBe(200);
    expect(((await (await call(X.admin, 'GET', '/games')).json()) as { games: unknown[] }).games).toHaveLength(1);
    expect(
      ((await (await call(X.admin, 'GET', '/games?includeDelisted=1')).json()) as { games: unknown[] }).games,
    ).toHaveLength(2);
    const edit = await app.request(`/api/v1/games/${X.game}`, {
      method: 'PATCH',
      headers: { ...asUser(X.admin.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Taken over' }),
    });
    // Kevin 2026-12-09: admin sees and does everything, editing included.
    expect(edit.status).toBe(200);
    await call(X.admin, 'POST', `/games/${X.game}/relist`);
    expect(
      (
        (await (await app.request('/api/v1/games', { headers: asUser(X.player.userId) })).json()) as {
          games: { id: string }[];
        }
      ).games.map((game) => game.id),
    ).toContain(X.game);
  });

  it('lists the link an invite mailed until it is marked opened', async () => {
    const { app, call } = await seededApp();
    const invited = await app.request('/api/v1/invites', {
      method: 'POST',
      headers: { ...asUser(X.creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'play', email: 'Cousin@Example.com', gameId: X.game }),
    });
    expect(invited.status).toBe(201);
    type Mail = { id: string; to: string; text: string };
    const unopened = async () => {
      const response = await call(X.admin, 'GET', '/mail?unopened=1');
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      return ((await response.json()) as { mail: Mail[] }).mail;
    };
    const link = (await unopened()).find((mail) => mail.to === 'cousin@example.com');
    expect(link?.text).toMatch(/https:\/\/app\.example\.test\/welcome\?invite=[\w-]+$/u);
    expect((await call(X.admin, 'POST', `/mail/${link!.id}/opened`)).status).toBe(204);
    expect((await unopened()).map((mail) => mail.id)).not.toContain(link!.id);
    const opened = await call(X.admin, 'GET', `/mail/${link!.id}`);
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({
      message: { id: link!.id, openedAt: expect.any(String) },
    });

    const invites = (await (await call(X.admin, 'GET', '/invites')).json()) as { invitations: { id: string }[] };
    expect(invites.invitations).toHaveLength(2);
    expect((await call(X.admin, 'DELETE', `/invites/${X.invite}`)).status).toBe(204);
  });

  it('reads opened mail by ID after it falls outside the list limit', async () => {
    const { deps, call } = await seededApp();
    const message = {
      id: 'm-older',
      to: X.player.email.toUpperCase(),
      subject: 'Older message',
      text: 'Original plain text',
      createdAt: '2026-01-01T00:00:00.000Z',
      openedAt: NOW,
    };
    deps.db
      .insert(schema.mailOutbox)
      .values([
        { ...message, html: '<p>HTML is excluded from the admin outbox response.</p>' },
        ...Array.from({ length: 50 }, (_, index) => ({
          id: `m-newer-${index}`,
          to: X.player.email,
          subject: 'Newer message',
          text: 'Newer plain text',
          createdAt: '2026-02-01T00:00:00.000Z',
        })),
      ])
      .run();

    const list = await call(X.admin, 'GET', '/mail');
    const { mail } = (await list.json()) as { mail: { id: string }[] };
    expect(mail).toHaveLength(50);
    expect(mail.map(({ id }) => id)).not.toContain(message.id);

    const detail = await call(X.admin, 'GET', `/mail/${message.id}?unopened=1`);
    expect(detail.status).toBe(200);
    expect(detail.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await detail.json()).toEqual({ message });
  });

  it('refuses mail reads and writes when the signed-in admin has changed', async () => {
    const { app, call, deps } = await seededApp();
    const message = {
      id: 'm-other-admin',
      to: X.admin2.email,
      subject: 'Account mail',
      text: 'Private message',
      createdAt: NOW,
    };
    deps.db.insert(schema.mailOutbox).values(message).run();
    const headers = { ...asUser(X.admin2.userId), 'x-ogm-expected-user-id': X.admin.userId };

    for (const [method, path] of [
      ['GET', '/mail'],
      ['GET', `/mail/${message.id}`],
      ['POST', `/mail/${message.id}/opened`],
    ] as const) {
      const response = await app.request(`/api/v1/admin${path}`, { method, headers });
      expect(response.status, path).toBe(409);
      expect(await response.json()).toEqual({ error: 'admin_account_changed' });
      if (method === 'GET') expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    }

    const detail = await call(X.admin2, 'GET', `/mail/${message.id}`);
    expect(await detail.json()).toEqual({ message: { ...message, openedAt: null } });
  });

  // An admin reads mail by address (core#2272): their own, non-admin accounts' and unclaimed invitees', never another
  // admin's sign-in links or those of an account someone merely invited.
  it('never shows sign-in mail an admin may not read', async () => {
    const { deps, call } = await seededApp();
    const mail = (id: string, to: string) =>
      deps.db
        .insert(schema.mailOutbox)
        .values({ id, to, subject: 'Sign in', text: 'https://x/auth/magic', createdAt: NOW })
        .run();
    // X's creator invites X's owner to play, then X's owner signs in: the invitation must not expose that link.
    deps.db
      .insert(schema.invitations)
      .values({
        id: 'i-owner',
        kind: 'play',
        email: X.owner.email,
        tokenHash: 'hash-owner',
        gameId: X.game,
        inviterId: X.creator.userId,
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: NOW,
      })
      .run();
    // A listed admin who has not signed up yet: an invitation to that address must not expose their sign-in link.
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: 'new-admin@example.com', role: 'admin', addedBy: X.owner.userId, addedAt: NOW })
      .run();
    deps.db
      .insert(schema.invitations)
      .values({
        id: 'i-new-admin',
        kind: 'play',
        email: 'new-admin@example.com',
        tokenHash: 'hash-new-admin',
        gameId: X.game,
        inviterId: X.creator.userId,
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: NOW,
      })
      .run();
    mail('m-new-admin', 'new-admin@example.com');
    mail('m-owner', X.owner.email);
    mail('m-admin', X.admin.email);
    mail('m-admin2', X.admin2.email);
    mail('m-player', X.player.email);
    const ids = async (actor: TestUser) =>
      ((await (await call(actor, 'GET', '/mail')).json()) as { mail: { id: string }[] }).mail.map((row) => row.id);
    expect((await ids(X.admin)).sort()).toEqual(['m-admin', 'm-player', X.mail].sort());
    expect((await ids(Y.admin)).sort()).toEqual(['m-player', X.mail].sort());
    const expectMailNotFound = async (id: string) => {
      const detail = await call(X.admin, 'GET', `/mail/${id}`);
      expect(detail.status).toBe(404);
      expect(detail.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await detail.json()).toEqual({ error: 'mail_not_found' });
    };
    for (const id of ['m-owner', 'm-admin2', 'm-new-admin', 'm-unknown']) await expectMailNotFound(id);
    expect((await call(X.admin, 'POST', '/mail/m-owner/opened')).status).toBe(404);
    expect((await call(X.admin, 'POST', '/mail/m-admin2/opened')).status).toBe(404);

    // A revoked invitation's address stops being readable.
    await call(X.admin, 'DELETE', `/invites/${X.invite}`);
    expect(await ids(X.admin)).not.toContain(X.mail);
    await expectMailNotFound(X.mail);
  });
});
