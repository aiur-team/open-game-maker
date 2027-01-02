import { afterEach, describe, expect, it, vi } from 'vitest';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { ALLOW_LIST_SEEDED_KEY, listAllowedUsers, seedAllowList, setAllowedRole } from '../src/auth/allow-list.js';
import { NullRepoProvisioner } from '../src/games/repo-provisioner.js';
import { createGameRow } from '../src/games/games.js';
import { signIn } from './auth-helpers.js';
import { INTERNAL_TOKEN, makeApp } from './helpers.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Made = Awaited<ReturnType<typeof makeApp>>;

const outbox = (deps: Made['deps']) => () =>
  deps.sqlite.prepare('SELECT "to", text FROM mail_outbox ORDER BY created_at').all() as {
    to: string;
    text: string;
  }[];

const body = (value: unknown, init: RequestInit = {}): RequestInit => ({
  method: 'POST',
  ...init,
  headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  body: JSON.stringify(value),
});

/** Where the link of an invitation leads. */
function invitation(text: string) {
  const url = new URL(/https:\/\/\S+/.exec(text)![0]);
  return { path: url.pathname, ...Object.fromEntries(url.searchParams) };
}

async function adminSession(made: Made, email = 'kit@example.com') {
  const { session } = await signIn(made.app, outbox(made.deps), email);
  setAllowedRole(made.deps.db, email, 'admin');
  return session;
}

describe('the seed of the allow list', () => {
  it('writes the env lists once: maintainers become admins, the rest keep creation as makers', async () => {
    const made = await makeApp();

    expect(listAllowedUsers(made.deps.db).map((row) => [row.email, row.role, row.addedBy])).toEqual([
      ['kim@example.com', 'maker', 'env'],
      ['kit@example.com', 'maker', 'env'],
      ['sam@example.com', 'maker', 'env'],
    ]);
  });

  it('leaves rows an admin later changed alone when the env still lists the address', async () => {
    const made = await makeApp();
    setAllowedRole(made.deps.db, 'kim@example.com', 'admin');

    vi.stubEnv('OGM_ALLOWED_EMAILS', 'kim@example.com, later@example.com');
    vi.stubEnv('OGM_MAINTAINER_EMAILS', 'kit@example.com');
    const restarted = await makeApp();

    expect(seedAllowList(restarted.deps.db, { allowed: new Set(['later@example.com']), maintainers: new Set() })).toBe(
      0,
    );
    expect(restarted.deps.db.select().from(schema.appMeta).all()).toContainEqual({
      key: ALLOW_LIST_SEEDED_KEY,
      value: expect.any(String),
    });
    expect(listAllowedUsers(made.deps.db).map((row) => [row.email, row.role])).toEqual([
      ['kim@example.com', 'admin'],
      ['kit@example.com', 'maker'],
      ['sam@example.com', 'maker'],
    ]);
  });

  it('admits nobody and warns when both env lists are empty', async () => {
    vi.stubEnv('OGM_ALLOWED_EMAILS', '');
    vi.stubEnv('OGM_MAINTAINER_EMAILS', '');
    const made = await makeApp();

    expect(listAllowedUsers(made.deps.db)).toEqual([]);
    expect(made.deps.lines).toContainEqual({ event: 'auth-allow-list-empty', level: 'warn' });
  });
});

describe('/api/v1/admin/users', () => {
  it('gives a newly invited player the listed games without granting private ones', async () => {
    const made = await makeApp();
    const admin = await adminSession(made);
    const owner = made.deps.db.select().from(schema.user).where(eq(schema.user.email, 'kit@example.com')).get()!;
    const create = (title: string) =>
      createGameRow(made.deps.db, {
        ownerId: owner.id,
        title,
        repoVisibility: 'private',
      });
    const first = create('First');
    made.deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, first.id)).run();
    const other = create('Other');
    const added = await made.app.request('/api/v1/admin/users', {
      ...body({ email: 'player@example.com', role: 'player' }),
      headers: { cookie: admin },
    });
    expect(added.status).toBe(201);
    const second = create('Second');
    const access = await made.app.request(`/api/v1/games/${first.id}/access`, { headers: { cookie: admin } });
    expect(((await access.json()) as { users: { email: string; access: string }[] }).users).toContainEqual(
      expect.objectContaining({ email: 'player@example.com', access: 'play' }),
    );
    const setAccess = (gameId: string, access: 'hide' | 'play') =>
      made.app.request(`/api/v1/games/${gameId}/access/player%40example.com`, {
        ...body({ access }, { method: 'PUT' }),
        headers: { cookie: admin },
      });
    expect((await setAccess(second.id, 'hide')).status).toBe(200);
    const player = await signIn(made.app, outbox(made.deps), 'player@example.com');
    const headers = { cookie: player.session };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>app</html>')));
    expect((await made.app.request(`/api/v1/games/${second.id}`, { headers })).status).toBe(403);
    expect((await setAccess(second.id, 'play')).status).toBe(200);
    const list = await made.app.request('/api/v1/games', { headers });
    expect(((await list.json()) as { games: { id: string }[] }).games.map((game) => game.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    for (const game of [first, second])
      expect((await made.app.request(`/api/v1/games/${game.id}`, { headers })).status).toBe(200);
    for (const game of [first, second])
      expect((await made.app.request(`/api/v1/web-shell/g/${game.id}`, { headers })).status).toBe(200);
    // A private game the player was given no access to stays out of reach.
    expect((await made.app.request(`/api/v1/games/${other.id}`, { headers })).status).toBe(404);
    expect((await setAccess(first.id, 'hide')).status).toBe(200);
    expect((await made.app.request(`/api/v1/games/${first.id}`, { headers })).status).toBe(403);
    expect((await made.app.request(`/api/v1/web-shell/g/${first.id}`, { headers })).status).toBe(403);
  });
  it('keeps a player out of user management', async () => {
    const made = await makeApp();
    const player = await signIn(made.app, outbox(made.deps), 'kim@example.com');

    const listed = await made.app.request('/api/v1/admin/users', { headers: { cookie: player.session } });
    const added = await made.app.request('/api/v1/admin/users', {
      ...body({ email: 'new@example.com', role: 'player' }),
      headers: { cookie: player.session },
    });

    expect(listed.status).toBe(403);
    expect(added.status).toBe(403);
    expect(listAllowedUsers(made.deps.db)).toHaveLength(3);
  });

  it('lists every allowed address with its role, then adds, re-roles and removes one', async () => {
    const made = await makeApp();
    const admin = await adminSession(made);
    const headers = { cookie: admin };

    const listed = await made.app.request('/api/v1/admin/users', { headers });
    const rows = ((await listed.json()) as { users: { email: string; role: string; lastSignInAt: string | null }[] })
      .users;
    expect(listed.status).toBe(200);
    expect(rows.map((row) => [row.email, row.role])).toEqual([
      ['kim@example.com', 'maker'],
      ['kit@example.com', 'admin'],
      ['sam@example.com', 'maker'],
    ]);
    expect(rows[1].lastSignInAt).toEqual(expect.any(String));

    const added = await made.app.request('/api/v1/admin/users', {
      ...body({ email: ' New@Testers.example ', role: 'player' }),
      headers,
    });
    expect(added.status).toBe(201);
    expect(((await added.json()) as { user: { email: string; role: string; addedBy: string } }).user).toMatchObject({
      email: 'new@testers.example',
      role: 'player',
      addedBy: expect.stringMatching(/^u_/),
    });

    const patched = await made.app.request('/api/v1/admin/users/new%40testers.example', {
      ...body({ role: 'maker' }, { method: 'PATCH' }),
      headers,
    });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { user: { role: string } }).user.role).toBe('maker');

    const duplicate = await made.app.request('/api/v1/admin/users', {
      ...body({ email: 'kim@example.com', role: 'admin' }),
      headers,
    });
    expect(duplicate.status).toBe(409);

    const removed = await made.app.request('/api/v1/admin/users/kim%40example.com', { method: 'DELETE', headers });
    expect(removed.status).toBe(204);
    expect(listAllowedUsers(made.deps.db).map((row) => row.email)).toEqual([
      'kit@example.com',
      'sam@example.com',
      'new@testers.example',
    ]);
  });

  it('mails an added address its invitation and mails it again on resend, for the role it has then', async () => {
    const made = await makeApp();
    const admin = await adminSession(made);
    const headers = { cookie: admin };

    await made.app.request('/api/v1/admin/users', {
      ...body({ email: 'tester@example.com', role: 'player' }),
      headers,
    });
    const first = outbox(made.deps)().filter((mail) => mail.to === 'tester@example.com');
    expect(first).toHaveLength(1);
    expect(invitation(first[0].text)).toEqual({ path: '/signin', invite: 'player', next: '/games' });
    setAllowedRole(made.deps.db, 'tester@example.com', 'admin');

    const resent = await made.app.request('/api/v1/admin/users/tester%40example.com/invite', {
      ...body({}),
      headers,
    });
    const unlisted = await made.app.request('/api/v1/admin/users/stranger%40example.com/invite', {
      ...body({}),
      headers,
    });

    expect(resent.status).toBe(200);
    const mails = outbox(made.deps)().filter((mail) => mail.to === 'tester@example.com');
    expect(mails).toHaveLength(2);
    expect(invitation(mails[1].text)).toEqual({ path: '/signin', invite: 'admin', next: '/games' });
    expect(unlisted.status).toBe(404);
  });

  // The allow list is the account (core#2272): a new maker first sees what they are invited to and signs in there
  // (#4009), and no member invitation is minted for them to accept.
  it('mails a newly added maker the page that names their role, with nothing in the link that signs in', async () => {
    const made = await makeApp();
    const admin = await adminSession(made);
    const response = await made.app.request('/api/v1/admin/users', {
      ...body({ email: 'new-maker@example.com', role: 'maker' }),
      headers: { cookie: admin },
    });
    expect(response.status).toBe(201);
    const mail = outbox(made.deps)().find((entry) => entry.to === 'new-maker@example.com')!;
    expect(mail.text).toContain('You’re invited to make games');
    expect(invitation(mail.text)).toEqual({ path: '/signin', invite: 'maker', next: '/games' });
    const secrets = made.deps.db.select().from(schema.verification).all();
    expect(secrets.filter((secret) => JSON.stringify(secret).includes('new-maker'))).toEqual([]);
    expect(made.deps.db.select().from(schema.invitations).all()).toHaveLength(0);
  });

  it('removes the added address when its mail cannot be sent', async () => {
    const made = await makeApp();
    const admin = await adminSession(made);
    vi.spyOn(made.deps.registry.mailSender!, 'send').mockRejectedValueOnce(new Error('no mail'));
    const result = await made.app.request('/api/v1/admin/users', {
      ...body({ email: 'failure@example.com', role: 'maker' }),
      headers: { cookie: admin },
    });
    expect(result.status).toBe(502);
    expect(listAllowedUsers(made.deps.db).some((row) => row.email === 'failure@example.com')).toBe(false);
  });

  it('ends the removed user’s session and refuses to remove the caller', async () => {
    const made = await makeApp();
    const admin = await adminSession(made);
    const headers = { cookie: admin };
    const player = await signIn(made.app, outbox(made.deps), 'kim@example.com');

    // `/api/v1/me` answers only for a live session, so it stands in for "is this cookie still good".
    expect((await made.app.request('/api/v1/me', { headers: { cookie: player.session } })).status).toBe(200);

    const removed = await made.app.request('/api/v1/admin/users/kim%40example.com', { method: 'DELETE', headers });
    const after = await made.app.request('/api/v1/me', { headers: { cookie: player.session } });
    const sessions = made.deps.sqlite
      .prepare('SELECT count(*) FROM session JOIN user ON user.id = session.user_id WHERE user.email = ?')
      .pluck()
      .get('kim@example.com');
    const self = await made.app.request('/api/v1/admin/users/kit%40example.com', { method: 'DELETE', headers });

    expect(removed.status).toBe(204);
    expect(after.status).toBe(401);
    expect(sessions).toBe(0);
    expect(self.status).toBe(409);
  });
});

describe('roles at the API boundary', () => {
  it('refuses game creation from a player and admits a maker', async () => {
    const made = await makeApp();
    const provisioner = new NullRepoProvisioner();
    made.deps.registry.repoProvisioner = provisioner;
    setAllowedRole(made.deps.db, 'kim@example.com', 'player');
    const player = await signIn(made.app, outbox(made.deps), 'kim@example.com');
    const maker = await signIn(made.app, outbox(made.deps), 'sam@example.com');
    const create = { ...body({ title: 'Puzzle', repoVisibility: 'private' }) };

    const fromPlayer = await made.app.request('/api/v1/games', { ...create, headers: { cookie: player.session } });
    const fromMaker = await made.app.request('/api/v1/games', { ...create, headers: { cookie: maker.session } });

    expect(fromPlayer.status).toBe(403);
    // Role authorization admits the maker; the game lands as a folder in the instance repository.
    expect(fromMaker.status).toBe(201);
    expect(provisioner.calls).toEqual([
      { id: expect.stringMatching(/^g_/), title: 'Puzzle', slug: 'puzzle', visibility: 'private' },
    ]);
  });
});

describe('weekly user budgets', () => {
  it('lets an admin set limits before first sign-in and refuses a player', async () => {
    const made = await makeApp();
    const admin = await adminSession(made);
    const player = await signIn(made.app, outbox(made.deps), 'kim@example.com');
    const url = '/api/v1/admin/users/sam%40example.com/weekly-budget';
    const update = { newGames: 0 };
    const denied = await made.app.request(url, {
      ...body(update, { method: 'PUT' }),
      headers: { cookie: player.session },
    });
    expect(denied.status).toBe(403);
    const saved = await made.app.request(url, { ...body(update, { method: 'PUT' }), headers: { cookie: admin } });
    expect(saved.status).toBe(200);
    const listed = await made.app.request('/api/v1/admin/users', { headers: { cookie: admin } });
    const result = (await listed.json()) as { users: { email: string; weeklyBudget: typeof update }[] };
    expect(result.users.find((user) => user.email === 'sam@example.com')?.weeklyBudget).toEqual(update);
  });
});

it('prevents changing or removing the QA user while its probe is active', async () => {
  const made = await makeApp();
  const admin = await adminSession(made);
  const internal = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
  const session = await made.app.request('/internal/qa/session', {
    method: 'POST',
    headers: internal,
    body: JSON.stringify({ email: 'qa-health-maker@app.example.test' }),
  });
  expect(session.status).toBe(200);
  const begun = await made.app.request('/internal/qa/energy-budget/begin', { method: 'POST', headers: internal });
  const { id } = (await begun.json()) as { id: string };
  const budget = await made.app.request('/api/v1/admin/users/qa-health-maker%40app.example.test/weekly-budget', {
    ...body({ newGames: 1 }, { method: 'PUT' }),
    headers: { cookie: admin, 'content-type': 'application/json' },
  });
  const remove = await made.app.request('/api/v1/admin/users/qa-health-maker%40app.example.test', {
    method: 'DELETE',
    headers: { cookie: admin },
  });
  expect([budget.status, remove.status]).toEqual([409, 409]);
  expect(
    (
      await made.app.request('/internal/qa/energy-budget/end', {
        method: 'POST',
        headers: internal,
        body: JSON.stringify({ id }),
      })
    ).status,
  ).toBe(204);
}, 120_000);
