import type { WorkFacts, WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { setAllowedRole } from '../../src/auth/allow-list.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from '../helpers.js';

const user = (last: number, platformRole: TestUser['platformRole'], email: string): TestUser => ({
  kind: 'user',
  userId: `u_48090000-0000-4000-8000-00000000000${last}`,
  platformRole,
  capability: 'creator',
  email,
});
const owner = user(1, 'none', 'owner@example.test');
const admin = user(2, 'admin', 'admin@example.test');
const GAME = 'g_48090000-0000-4000-8000-000000000001';
const AT = '2026-12-30T00:00:00.000Z';
const HASH = /^[\w-]{43}$/u;

type Answer = {
  workers?: { ticket: string; title: string; generation?: string }[];
  access_generation?: string;
  revision?: string;
};

/** A game with two open tickets, read through the work runner. `openings` is what the tracker says of each. */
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
  const tickets = ['12', '13'].map((ticket) => ({
    ticket,
    title: `Road ${ticket}`,
    labels: ['game:forest', 'agent:todo'],
    closedAt: null,
    updatedAt: AT,
    outcome: '',
    url: '',
  }));
  deps.registry.trackerTickets = async () => ({ stale: false, tickets });
  const openings: Record<number, number | undefined> = { 12: 1, 13: 2 };
  const reads: number[] = [];
  const read = async ({ issue }: { issue: number }): Promise<WorkFacts> => {
    reads.push(issue);
    const generation = openings[issue];
    const facts = { state: 'open', held: false, blocked: false, reasons: [], updatedAt: AT } as const;
    return { ...facts, reasons: [], ...(generation && { generation }) };
  };
  const runner = { read } as unknown as WorkRunner;
  deps.registry.workRunner = runner;
  const { app } = await makeApp(deps);
  const list = async (who: TestUser = owner, session = 'first') => {
    const response = await app.request(`/api/v1/games/${GAME}/workers`, {
      headers: { ...asUser(who.userId), ...(session && { 'x-test-session': session }) },
    });
    return { status: response.status, body: (await response.json()) as Answer };
  };
  return { deps, list, openings, tickets, reads, runner };
}
const generations = ({ workers }: Answer) => workers?.map(({ ticket, generation }) => [ticket, generation]);

it('says which opening each ticket is, the access and the state of the work, from the reads it already makes', async () => {
  const { list, reads } = await setup();
  const { status, body } = await list();
  expect(status).toBe(200);
  expect(generations(body)).toEqual([
    ['12', '1'],
    ['13', '2'],
  ]);
  expect(body.access_generation).toMatch(HASH);
  expect(body.revision).toMatch(HASH);
  expect(reads).toEqual([12, 13]);
});

it('leaves out the opening the tracker did not say, and the access without a session', async () => {
  const { list, openings } = await setup();
  openings[13] = undefined;
  const { body } = await list(owner, '');
  expect(body.workers![0]).toHaveProperty('generation', '1');
  expect(body.workers![1]).not.toHaveProperty('generation');
  expect(body).not.toHaveProperty('access_generation');
});

it('keeps the revision while nothing changed, and changes it with the work', async () => {
  const { list, openings, tickets } = await setup();
  const { revision } = (await list()).body;
  expect((await list()).body.revision).toBe(revision);
  tickets[0]!.title = 'Road, wider';
  const renamed = (await list()).body.revision;
  openings[12] = 2;
  const reopened = (await list()).body.revision;
  expect(new Set([revision, renamed, reopened]).size).toBe(3);
});

it('gives a refused reader none of it, and another access once the role is back', async () => {
  const { deps, list } = await setup();
  const before = await list(admin);
  setAllowedRole(deps.db, admin.email, 'player');
  const refused = await list(admin);
  expect(refused.status).toBeGreaterThanOrEqual(400);
  for (const part of ['workers', 'access_generation', 'revision']) expect(refused.body).not.toHaveProperty(part);
  setAllowedRole(deps.db, admin.email, 'admin');
  const after = await list(admin);
  expect(after.body.access_generation).toMatch(HASH);
  expect(after.body.access_generation).not.toBe(before.body.access_generation);
  expect(after.body.revision).toBe(before.body.revision);
});

it('names the access from before the read', async () => {
  const { deps, list, runner } = await setup();
  const before = (await list()).body.access_generation;
  const read = runner.read;
  let changed = false;
  runner.read = async (ref) => {
    const row = { gameId: GAME, email: owner.email, access: 'edit' as const, updatedBy: 'prod', updatedAt: AT };
    if (!changed) deps.db.insert(schema.gameAccess).values(row).run();
    changed = true;
    return read(ref);
  };
  expect((await list()).body.access_generation).toBe(before);
  expect((await list()).body.access_generation).not.toBe(before);
});
