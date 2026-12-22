import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import type { Auth } from './auth.js';
import { isQaEmail, QA_SESSION_TTL_MS } from './qa-accounts.js';

// All a QA session may do with Better Auth's own routes: the rest would list, renew or change the account.
const QA_AUTH_PATHS = new Set(['/auth/get-session', '/auth/sign-out']);

/** True, and logged, when the address is a QA account's: those sign in only through the host's internal endpoint. */
export function refusedQaSignIn(db: Db, log: (line: Record<string, unknown>) => void, email: string, reason: string) {
  if (!isQaEmail(db, email)) return false;
  log({ event: 'qa-sign-in-refused', level: 'warn', reason });
  return true;
}

/** Better Auth extends a session on use, so a QA session's age is checked from when it was minted, on both surfaces. */
export function guardQaSessions(db: Db, auth: Pick<Auth, 'handler' | '$context' | 'api'>): Auth {
  const getSession: Auth['api']['getSession'] = async (input) => {
    const found = await auth.api.getSession(input);
    if (!found || Date.now() - found.session.createdAt.getTime() < QA_SESSION_TTL_MS) return found;
    if (!isQaEmail(db, found.user.email)) return found;
    db.delete(schema.session).where(eq(schema.session.id, found.session.id)).run();
    return null;
  };
  return {
    async handler(request) {
      const found = await getSession({ headers: request.headers });
      if (found && isQaEmail(db, found.user.email) && !QA_AUTH_PATHS.has(new URL(request.url).pathname))
        return Response.json({ code: 'SIGN_IN_NOT_ALLOWED', message: 'sign in is not allowed' }, { status: 403 });
      return auth.handler(request);
    },
    $context: auth.$context,
    api: { getSession },
  };
}
