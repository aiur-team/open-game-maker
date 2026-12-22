import type { BetterAuthOptions } from 'better-auth';
import { APIError, getSessionFromCtx, type createAuthMiddleware } from 'better-auth/api';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { AGENT_PROOF_PATHS, confirmAgentProof, recordAgentProof, renewAgentProof } from './agent-proof.js';
import { normalizeEmail } from './access.js';
import type { AuthEnv } from './env.js';
import { refusedQaSignIn } from './qa-guard.js';

type AuthOwnership = {
  db: Db;
  isAllowed: (email: string) => boolean;
  log: (line: Record<string, unknown>) => void;
};

export const signInNotAllowed = () =>
  new APIError('FORBIDDEN', { message: 'sign in is not allowed', code: 'SIGN_IN_NOT_ALLOWED' });

export const accountChanged = () =>
  new APIError('CONFLICT', { message: 'The signed-in account changed', code: 'ACCOUNT_CHANGED' });

// A Google sign-in is eligible for agent proof only with a verified provider mailbox. Better Auth refuses OAuth
// sign-in when the mapped mailbox is absent. Restrict the policy to Google so host-internal account creation works.
export function verifiedGoogleProvider(env: AuthEnv): NonNullable<BetterAuthOptions['socialProviders']> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return {};
  return {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      mapProfileToUser: (profile) => ({ email: profile.email_verified === true ? profile.email : null }),
    },
  };
}

const inlineProofPath = (path: string) => path === '/sign-in/email-otp' || path === '/passkey/verify-authentication';
type AuthHookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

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
          const expected = context?.headers?.get('x-ogm-expected-user-id');
          if (expected && expected !== session.userId) throw accountChanged();
        },
        after: async (session, ctx) => {
          // Inline verification uses a temporary session solely to complete Better Auth's credential check.
          if (ctx && inlineProofPath(ctx.path) && ctx.headers?.get('x-ogm-expected-user-id')) return;
          const googleSignIn =
            (ctx?.path === '/callback/:id' && ctx.params?.id === 'google') ||
            ctx?.path === '/callback/google' ||
            (ctx?.path === '/sign-in/social' && ctx.body?.provider === 'google');
          if (AGENT_PROOF_PATHS.has(ctx?.path ?? '') || googleSignIn) {
            recordAgentProof(db, session.id, session.userId);
          }
        },
      },
      update: {
        after: async (session) => {
          if (session) renewAgentProof(db, session.id, session.userId, session.expiresAt);
        },
      },
    },
  };
}

// A confirmation initiated in chat is for the account that owns the pending message.
// Ordinary sign-ins omit the expected account header and still work without an existing session.
export async function guardAccountSession(ctx: Parameters<typeof getSessionFromCtx>[0]): Promise<void> {
  if (ctx.path === '/sign-out') {
    const expectedSessionId = ctx.headers?.get('x-ogm-expected-session-id');
    if (expectedSessionId) {
      // Read the same cookie as Better Auth's sign-out route. A revoked session can be signed out again.
      const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
      const session = token && (await ctx.context.internalAdapter.findSession(token));
      if (session && session.session.id !== expectedSessionId)
        throw new APIError('CONFLICT', { code: 'SESSION_CHANGED', message: 'The signed-in session changed' });
    }
  }
  const expected = ctx.headers?.get('x-ogm-expected-user-id');
  if (!expected) return;
  const emailPath = ctx.path === '/sign-in/magic-link' || ctx.path === '/sign-in/email-otp';
  const passkeyPath =
    ctx.path === '/passkey/generate-authenticate-options' || ctx.path === '/passkey/verify-authentication';
  if (!emailPath && !passkeyPath) return;
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true, disableRefresh: true });
  if (!session || session.user.id !== expected) throw accountChanged();
  if (emailPath && normalizeEmail(String(ctx.body?.email ?? '')) !== normalizeEmail(session.user.email)) {
    throw accountChanged();
  }
}

// Better Auth has successfully checked the code or passkey and created a session. Preserve the original session so
// the editor's session-keyed data and pending chat draft remain mounted. Never deliver the temporary credential.
export function finishInlineConfirmation(db: Db, ctx: AuthHookContext) {
  const expected = ctx.headers?.get('x-ogm-expected-user-id');
  if (!expected || !inlineProofPath(ctx.path) || ctx.context.returned instanceof APIError) return;
  const original = ctx.context.session;
  const temporary = ctx.context.newSession;
  if (!temporary) throw accountChanged();
  // These headers belong to the temporary sign-in. Remove them before the bearer plugin can expose its token.
  ctx.context.responseHeaders?.delete('set-cookie');
  ctx.responseHeaders?.delete('set-cookie');
  ctx.context.setNewSession(null);
  if (!original || original.user.id !== expected || temporary.user.id !== expected) {
    db.delete(schema.session).where(eq(schema.session.id, temporary.session.id)).run();
    throw accountChanged();
  }
  if (!confirmAgentProof(db, original.session.id, temporary.session.id, expected)) throw accountChanged();
  const result = ctx.context.returned as { user: typeof temporary.user };
  return ctx.json({ user: result.user, confirmed: true });
}
