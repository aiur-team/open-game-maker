import type { BetterAuthOptions } from 'better-auth';
import { APIError } from 'better-auth/api';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { AGENT_PROOF_PATHS, recordAgentProof } from './agent-proof.js';
import { refusedQaSignIn } from './qa-guard.js';

type AuthOwnership = {
  db: Db;
  isAllowed: (email: string) => boolean;
  log: (line: Record<string, unknown>) => void;
};

export const signInNotAllowed = () =>
  new APIError('FORBIDDEN', { message: 'sign in is not allowed', code: 'SIGN_IN_NOT_ALLOWED' });

export function databaseHooks({ db, isAllowed, log }: AuthOwnership): BetterAuthOptions['databaseHooks'] {
  return {
    user: {
      create: {
        before: async (user) => {
          if (!isAllowed(user.email)) throw signInNotAllowed();
          return { data: user };
        },
      },
    },
    session: {
      create: {
        before: async (session, context) => {
          const user = db
            .select({ email: schema.user.email })
            .from(schema.user)
            .where(eq(schema.user.id, session.userId))
            .get();
          if (!user || !isAllowed(user.email)) throw signInNotAllowed();
          // Every sign-in route has a request path; the internal mint has none.
          if (context?.path && refusedQaSignIn(db, log, user.email, context.path)) throw signInNotAllowed();
        },
        after: async (session, ctx) => {
          if (AGENT_PROOF_PATHS.has(ctx?.path ?? '')) {
            recordAgentProof(db, session.id, session.userId);
          }
        },
      },
    },
  };
}
