import { expect, it } from 'vitest';

import { hasAgentProof } from '../src/auth/agent-proof.js';
import { createAuth } from '../src/auth/auth.js';
import { loadAuthEnv } from '../src/auth/env.js';
import { signIn } from './auth-helpers.js';
import { makeApp } from './helpers.js';

it('aligns surviving legacy proofs to their valid session on startup', async () => {
  const { app, deps } = await makeApp();
  const mail = () => deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid').all() as { text: string }[];
  await signIn(app, mail, 'kim@example.com');
  const session = deps.sqlite.prepare('SELECT id, user_id, expires_at FROM session').get() as {
    id: string;
    user_id: string;
    expires_at: number;
  };
  deps.sqlite
    .prepare('UPDATE verification SET expires_at = ? WHERE identifier = ?')
    .run(Date.now() - 1, `ogm-agent-session:${session.id}`);

  createAuth({
    db: deps.db,
    env: loadAuthEnv(),
    isAllowed: () => true,
    log: deps.log,
    mail: { send: async () => ({ id: 'm' }) },
  });
  expect(
    deps.sqlite
      .prepare('SELECT expires_at FROM verification WHERE identifier = ?')
      .get(`ogm-agent-session:${session.id}`),
  ).toEqual({ expires_at: session.expires_at });
  expect(hasAgentProof(deps.db, session.id, session.user_id)).toBe(true);
  expect(hasAgentProof(deps.db, session.id, session.user_id, new Date(session.expires_at))).toBe(false);
  deps.sqlite.prepare('DELETE FROM session WHERE id = ?').run(session.id);
  expect(hasAgentProof(deps.db, session.id, session.user_id)).toBe(false);
});
