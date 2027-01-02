import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { setAllowedRole } from '../src/auth/allow-list.js';
import { signIn } from './auth-helpers.js';
import { makeApp } from './helpers.js';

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

async function adminSession(made: Made, email = 'kit@example.com') {
  const { session } = await signIn(made.app, outbox(made.deps), email);
  setAllowedRole(made.deps.db, email, 'admin');
  return session;
}

/** Where the link of an invitation leads. */
function invitation(text: string) {
  const url = new URL(/https:\/\/\S+/.exec(text)![0]);
  return { path: url.pathname, ...Object.fromEntries(url.searchParams) };
}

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
