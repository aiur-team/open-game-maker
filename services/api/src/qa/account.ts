import { createHmac } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { normalizeEmail } from '../auth/access.js';
import type { Auth } from '../auth/auth.js';
import { createGameRow } from '../games/games.js';
import { readQaState, writeQaState, type QaState } from './state.js';

// The QA account is created here and nowhere else, so it can never be a person's account: an address that already
// signs in (or a maintainer's) is refused, and only one QA account exists. It is a maker that owns one private game,
// so its session reaches that game and nothing of anyone else's.
export async function ensureQaAccount(
  db: Db,
  auth: Auth,
  input: { email: string; maintainers: ReadonlySet<string> },
): Promise<QaState> {
  const email = normalizeEmail(input.email);
  const existing = readQaState(db);
  if (existing) {
    if (existing.email !== email) throw new HttpError(409, 'qa_account_exists');
    const game = db
      .select({ id: schema.games.id })
      .from(schema.games)
      .where(eq(schema.games.id, existing.gameId))
      .get();
    if (!game) throw new HttpError(409, 'qa_game_missing');
    return existing;
  }
  if (input.maintainers.has(email)) throw new HttpError(409, 'qa_email_in_use');
  const taken =
    db
      .select({ email: schema.allowedUsers.email })
      .from(schema.allowedUsers)
      .where(eq(schema.allowedUsers.email, email))
      .get() ?? db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email)).get();
  if (taken) throw new HttpError(409, 'qa_email_in_use');

  db.insert(schema.allowedUsers)
    .values({ email, role: 'maker', addedBy: 'qa', addedAt: new Date().toISOString() })
    .run();
  // A step that fails takes the earlier ones with it, so the next run starts clean instead of finding the address
  // taken. Deleting the user removes its sessions.
  let userId: string | undefined;
  try {
    const ctx = await auth.$context;
    userId = (await ctx.internalAdapter.createUser({ email, name: 'QA', emailVerified: true }, { method: 'admin' })).id;
    const game = createGameRow(db, { ownerId: userId, title: 'QA Review', repoVisibility: 'private' });
    const state: QaState = { userId, email, gameId: game.id, decisions: [], received: [] };
    writeQaState(db, state);
    return state;
  } catch (error) {
    db.transaction((tx) => {
      if (userId) {
        tx.delete(schema.games).where(eq(schema.games.ownerId, userId)).run();
        tx.delete(schema.user).where(eq(schema.user.id, userId)).run();
      }
      tx.delete(schema.allowedUsers).where(eq(schema.allowedUsers.email, email)).run();
    });
    throw error;
  }
}

// A Better Auth session for the QA user and its cookie, signed the way Better Auth signs it, so a headless browser can
// carry it as storage state. The token itself is the secret: callers store it and never print it.
export async function mintQaSession(auth: Auth, userId: string) {
  const ctx = await auth.$context;
  const session = await ctx.internalAdapter.createSession(userId);
  if (!session) throw new HttpError(500, 'qa_session_failed');
  const signature = createHmac('sha256', ctx.secret).update(session.token).digest('base64');
  return {
    cookie: {
      name: ctx.authCookies.sessionToken.name,
      value: encodeURIComponent(`${session.token}.${signature}`),
    },
    expiresAt: new Date(session.expiresAt).toISOString(),
  };
}
