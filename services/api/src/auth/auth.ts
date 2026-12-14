import { randomUUID } from 'node:crypto';

import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { bearer } from 'better-auth/plugins';
import { eq } from 'drizzle-orm';

import { schema, type Db } from '@ogm/db';

import { normalizeEmail } from './access.js';
import { DISABLED_EMAIL_OTP_PATHS, emailSignInPlugins } from './email-sign-in.js';
import type { AuthEnv } from './env.js';
import type { MailSender } from './mail.js';
import { clientIp, createRateLimiter } from './rate-limit.js';
import { recordAgentProof } from './agent-proof.js';

export { MAGIC_LINK_TTL_SEC } from './email-sign-in.js';
export const MAGIC_LINK_RESPONSE = {
  status: true,
  message: 'If this address can sign in, a link is on its way',
} as const;
type AuthLogLevel = 'debug' | 'info' | 'warn' | 'error';

export function createAuthLogger(log: (line: Record<string, unknown>) => void) {
  return {
    log: (level: AuthLogLevel, ...unsafe: unknown[]) => {
      void unsafe;
      log({ event: 'better-auth', level });
    },
  };
}

const PASSKEY_SIGN_IN_PATHS = new Set([
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
  '/passkey/authenticate',
]);

// Sign-ins that prove the mailbox or a passkey.
const AGENT_PROOF_PATHS = new Set(['/magic-link/verify', '/sign-in/email-otp', '/passkey/verify-authentication']);

const signInNotAllowed = () =>
  new APIError('FORBIDDEN', { message: 'sign in is not allowed', code: 'SIGN_IN_NOT_ALLOWED' });

// The two surfaces the API uses; the full inferred type drags in WebAuthn types this package cannot name.
export interface Auth {
  handler(request: Request): Promise<Response>;
  api: {
    getSession(input: { headers: Headers }): Promise<{
      user: { id: string; name: string; email: string; emailVerified?: boolean };
      session: { id: string };
    } | null>;
  };
  // The QA account (#859) is created and signed in on the host, with no mail round trip.
  $context: Promise<{
    secret: string;
    authCookies: { sessionToken: { name: string } };
    internalAdapter: {
      createUser(
        user: { email: string; name: string; emailVerified: boolean },
        source: { method: string },
      ): Promise<{ id: string }>;
      createSession(userId: string): Promise<{ token: string; expiresAt: Date } | null>;
    };
  }>;
}

/** Preview origins from a space-separated list, like OGM_APP_ORIGIN on the games host; anything that is not a bare HTTP(S) origin is refused at boot. */
export function parsePreviewOrigins(list: string | undefined): string[] {
  return (list ?? '')
    .split(/\s+/u)
    .filter(Boolean)
    .map((item) => {
      const url = URL.canParse(item) ? new URL(item) : undefined;
      if (!url || !['http:', 'https:'].includes(url.protocol) || url.origin !== item.replace(/\/$/u, ''))
        throw new Error('OGM_PREVIEW_ORIGINS must list HTTP(S) origins');
      return url.origin;
    });
}

export function createAuth(deps: {
  db: Db;
  env: AuthEnv;
  mail: MailSender;
  // Read at call time: an address added or removed in the app changes the next request, not the next boot.
  isAllowed: (email: string) => boolean;
  log: (line: Record<string, unknown>) => void;
}): Auth {
  const { db, env, mail, isAllowed, log } = deps;
  const appOrigin = new URL(env.OGM_APP_ORIGIN).origin;
  const previewOrigins = parsePreviewOrigins(env.OGM_PREVIEW_ORIGINS);
  const magicLinkPerIp = createRateLimiter(10);
  const magicLinkPerEmail = createRateLimiter(10);
  // Three wrong guesses burn a code, so one client may not keep burning other people's.
  const codeTriesPerIp = createRateLimiter(10);
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
      : {};

  return betterAuth({
    appName: 'Open Game Maker',
    baseURL: appOrigin,
    basePath: '/auth',
    secret: env.OGM_SESSION_SECRET,
    trustedOrigins: [appOrigin, ...previewOrigins],
    database: drizzleAdapter(db, {
      provider: 'sqlite',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        passkey: schema.passkey,
      },
    }),
    emailAndPassword: { enabled: false },
    disabledPaths: DISABLED_EMAIL_OTP_PATHS,
    user: {
      additionalFields: { nameSetupRequired: { type: 'boolean', required: false, input: false, defaultValue: true } },
    },
    session: { expiresIn: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
    socialProviders: google,
    plugins: [
      ...emailSignInPlugins({ db, mail, previewOrigins, log }),
      // HTTPS previews use the app's passkeys as related origins: the web deploy lists them in /.well-known/webauthn.
      passkey({
        rpID: new URL(appOrigin).hostname,
        rpName: 'Open Game Maker',
        origin: [appOrigin, ...previewOrigins.filter((origin) => origin.startsWith('https:'))],
      }),
      bearer(),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/magic-link') {
          const email = normalizeEmail(String((ctx.body as { email?: unknown } | undefined)?.email ?? ''));
          if (!magicLinkPerIp(clientIp(ctx.headers ?? new Headers())) || !magicLinkPerEmail(email)) {
            throw new APIError('TOO_MANY_REQUESTS', { message: 'too many sign-in links', code: 'RATE_LIMITED' });
          }
          if (!isAllowed(email)) return ctx.json(MAGIC_LINK_RESPONSE);
        }
        if (ctx.path === '/sign-in/email-otp' && !codeTriesPerIp(clientIp(ctx.headers ?? new Headers()))) {
          throw new APIError('TOO_MANY_REQUESTS', { message: 'too many sign-in codes', code: 'RATE_LIMITED' });
        }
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
        // Signing in with a passkey has no session yet: only registration and passkey management need one.
        // The session-create hook below still refuses a passkey sign-in for an address off the allow-list.
        if (ctx.path.startsWith('/passkey/') && !PASSKEY_SIGN_IN_PATHS.has(ctx.path)) {
          const session = await getSessionFromCtx(ctx, { disableCookieCache: true, disableRefresh: true });
          if (!session || !isAllowed(session.user.email)) throw signInNotAllowed();
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/magic-link' && !(ctx.context.returned instanceof APIError)) {
          return ctx.json(MAGIC_LINK_RESPONSE);
        }
      }),
    },
    databaseHooks: {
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
          before: async (session) => {
            const user = db
              .select({ email: schema.user.email })
              .from(schema.user)
              .where(eq(schema.user.id, session.userId))
              .get();
            if (!user || !isAllowed(user.email)) throw signInNotAllowed();
          },
          after: async (session, ctx) => {
            if (AGENT_PROOF_PATHS.has(ctx?.path ?? '')) {
              recordAgentProof(db, session.id, session.userId);
            }
          },
        },
      },
    },
    advanced: {
      database: { generateId: ({ model }) => (model === 'user' ? `u_${randomUUID()}` : randomUUID()) },
    },
    telemetry: { enabled: false },
    // Better Auth interpolates request values into messages, so only retain the stable severity.
    logger: createAuthLogger(log),
  });
}
