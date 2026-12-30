import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { setAllowedRole } from '../../src/auth/allow-list.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from '../helpers.js';

const user = (last: number, platformRole: TestUser['platformRole'], email: string): TestUser => ({
  kind: 'user',
  userId: `u_48000000-0000-4000-8000-00000000000${last}`,
  platformRole,
  capability: 'creator',
  email,
});
const owner = user(1, 'none', 'owner@example.test');
const admin = user(2, 'admin', 'admin@example.test');
const GAME = 'g_48000000-0000-4000-8000-000000000001';
const AT = '2026-12-29T00:00:00.000Z';

async function setup() {
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  deps.registry.principalResolvers.push(async (c) => {
    c.set('sessionId', c.req.header('x-test-session'));
    return null;
  });
  installUsers(deps, [owner, admin]);
  seedAccounts(deps, [owner, admin]);
  const repo = { githubOwner: 'fixture', githubRepo: 'shared' };
  const shown = { visibility: 'private', repoVisibility: 'private' } as const;
  deps.db
    .insert(schema.games)
    .values({ id: GAME, ownerId: owner.userId, title: 'Game', slug: 'forest', createdAt: AT, ...repo, ...shown })
    .run();
  const row = { ticket: '12', title: 'Road', labels: ['game:forest'], closedAt: null, updatedAt: AT };
  const ticket = { ...row, outcome: '', url: '' };
  deps.registry.trackerTickets = async (_repo, state) => ({ stale: false, tickets: state === 'open' ? [ticket] : [] });
  deps.registry.trackerTicket = async () => ticket;
  deps.registry.ticketConversation = async () => [
    { text: 'The first line', at: '2026-12-29T01:00:00.000Z' },
    { text: 'The newest line', at: '2026-12-29T02:00:00.000Z' },
  ];
  const { app } = await makeApp(deps);
  const page = async (who: TestUser, before?: string, session = 'first') => {
    const query = `limit=1${before ? `&before=${encodeURIComponent(before)}` : ''}`;
    const response = await app.request(`/api/v1/games/${GAME}/tickets/12/conversation?${query}`, {
      headers: { ...asUser(who.userId), ...(session && { 'x-test-session': session }) },
    });
    const body = (await response.json()) as {
      access_generation?: string;
      older?: string;
      messages?: { text: string }[];
    };
    return { status: response.status, access: body.access_generation, body };
  };
  return { deps, page };
}

it('names the same access on the newest page and on an older one', async () => {
  const { page } = await setup();
  const newest = await page(owner);
  const older = await page(owner, newest.body.older);
  expect([newest, older].map(({ body }) => body.messages?.map(({ text }) => text))).toEqual([
    ['The newest line'],
    ['The first line'],
  ]);
  expect(newest.access).toMatch(/^[\w-]{43}$/u);
  expect(older.access).toBe(newest.access);
});

// Pages from before and after must not be joined: what the reader may see can have changed in between.
it('names another access once a role was taken away and given back, and gives a refused reader nothing', async () => {
  const { deps, page } = await setup();
  const newest = await page(admin);
  expect(newest.status).toBe(200);
  setAllowedRole(deps.db, admin.email, 'player');
  for (const refused of [await page(admin), await page(admin, newest.body.older)]) {
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body).not.toHaveProperty('messages');
    expect(refused.body).not.toHaveProperty('access_generation');
  }
  setAllowedRole(deps.db, admin.email, 'admin');
  const older = await page(admin, newest.body.older);
  expect(older.status).toBe(200);
  expect(older.access).toMatch(/^[\w-]{43}$/u);
  expect(older.access).not.toBe(newest.access);
});

// The access changes while the page is being read: the page must carry the value from before.
it('names the access from before the page was read', async () => {
  const { deps, page } = await setup();
  const before = await page(owner);
  const read = deps.registry.ticketConversation!;
  deps.registry.ticketConversation = async (...args) => {
    const row = { gameId: GAME, email: owner.email, access: 'edit' as const, updatedBy: 'prod', updatedAt: AT };
    deps.db.insert(schema.gameAccess).values(row).run();
    return read(...args);
  };
  const during = await page(owner);
  deps.registry.ticketConversation = read;
  expect(during.access).toBe(before.access);
  expect((await page(owner)).access).not.toBe(before.access);
});

it('says nothing without a session', async () => {
  const { page } = await setup();
  const answer = await page(owner, undefined, '');
  expect(answer.status).toBe(200);
  expect(answer.body).not.toHaveProperty('access_generation');
});
