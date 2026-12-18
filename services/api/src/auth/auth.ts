import { randomUUID } from 'node:crypto';

import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { bearer } from 'better-auth/plugins';

import { schema, type Db } from '@ogm/db';

import { normalizeEmail } from './access.js';
import type { AuthEnv } from './env.js';
import type { MailSender } from './mail.js';
import { clientIp, createRateLimiter } from './rate-limit.js';
import { DISABLED_EMAIL_OTP_PATHS, emailSignInPlugins, MAGIC_LINK_TTL_SEC } from './magic-link.js';
import { databaseHooks } from './ownership-hooks.js';
import { appPasskey, guardPasskeyManagement } from './app-passkey.js';
import { guardQaSessions, refusedQaSignIn } from './qa-guard.js';

export { MAGIC_LINK_TTL_SEC };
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

// The two surfaces the API uses; the full inferred type drags in WebAuthn types this package cannot name.
export interface Auth {
  handler(request: Request): Promise<Response>;
  api: {
    getSession(input: { headers: Headers; query?: { disableRefresh?: boolean } }): Promise<{
      user: { id: string; name: string; email: string; emailVerified?: boolean };
      session: { id: string; createdAt: Date };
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
      createSession(userId: string): Promise<{ id: string; token: string; expiresAt: Date } | null>;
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

type AuthDeps = {
  db: Db;
  env: AuthEnv;
  mail: MailSender;
  // Read at call time: an address added or removed in the app changes the next request, not the next boot.
  isAllowed: (email: string) => boolean;
  log: (line: Record<string, unknown>) => void;
};

type RateLimit = ReturnType<typeof createRateLimiter>;
type AuthLimits = { magicLinkPerIp: RateLimit; magicLinkPerEmail: RateLimit; codeTry: RateLimit };

export function createAuth(deps: AuthDeps): Auth {
  const limits = {
    magicLinkPerIp: createRateLimiter(10),
    magicLinkPerEmail: createRateLimiter(10),
    codeTry: createRateLimiter(10),
  };
  const proxy = createAuthInstance(deps, limits);
  // A passkey is bound to one relying party, and Safari refuses another host's rpId, so each HTTPS preview signs in
  // with passkeys of its own (#3400). The rest of auth is the same on every instance.
  const previews = parsePreviewOrigins(deps.env.OGM_PREVIEW_ORIGINS)
    .filter((origin) => origin.startsWith('https:'))
    .map((origin) => ({
      origin,
      host: new URL(origin).host,
      auth: createAuthInstance(deps, limits, undefined, origin),
    }));
  // A same-origin GET carries no Origin header; the preview proxy names its host in X-Forwarded-Host.
  const previewFor = (request: Request) => {
    if (!new URL(request.url).pathname.startsWith('/auth/passkey/')) return undefined;
    const origin = request.headers.get('origin');
    const host = request.headers.get('x-forwarded-host');
    return previews.find((preview) => (origin ? preview.origin === origin : preview.host === host))?.auth;
  };
  const publicApi = deps.env.publicApi;
  const direct = publicApi && createAuthInstance(deps, limits, publicApi);
  const publicHost = publicApi && new URL(publicApi.origin).host;
  return {
    ...proxy,
    // The public reverse proxy preserves Host; the preview proxy uses the loopback API host.
    handler: (request) =>
      (direct && new URL(request.url).host === publicHost ? direct : (previewFor(request) ?? proxy)).handler(request),
  };
}

function createAuthInstance(
  deps: AuthDeps,
  { magicLinkPerIp, magicLinkPerEmail, codeTry }: AuthLimits,
  publicApi?: NonNullable<AuthEnv['publicApi']>,
  passkeyOrigin?: string,
): Auth {
  const { db, env, mail, isAllowed, log } = deps;
  const appOrigin = new URL(env.OGM_APP_ORIGIN).origin;
  const previewOrigins = parsePreviewOrigins(env.OGM_PREVIEW_ORIGINS);
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
      : {};
  const auth = betterAuth({
    appName: 'Open Game Maker',
    baseURL: publicApi?.origin ?? appOrigin,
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
      ...emailSignInPlugins({ db, mail, previewOrigins: publicApi ? [] : previewOrigins, log, codeTry }),
      passkeyOrigin ? appPasskey(passkeyOrigin, []) : appPasskey(appOrigin, previewOrigins),
      bearer(),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/magic-link') {
          const email = normalizeEmail(String((ctx.body as { email?: unknown } | undefined)?.email ?? ''));
          if (!magicLinkPerIp(clientIp(ctx.headers ?? new Headers())) || !magicLinkPerEmail(email)) {
            throw new APIError('TOO_MANY_REQUESTS', { message: 'too many sign-in links', code: 'RATE_LIMITED' });
          }
          // QA accounts sign in only through the host's internal endpoint.
          if (refusedQaSignIn(db, log, email, 'magic_link')) {
            return ctx.json(MAGIC_LINK_RESPONSE);
          }
          if (!isAllowed(email)) return ctx.json(MAGIC_LINK_RESPONSE);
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
        if (ctx.path.startsWith('/passkey/')) await guardPasskeyManagement(ctx, isAllowed);
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/magic-link' && !(ctx.context.returned instanceof APIError)) {
          return ctx.json(MAGIC_LINK_RESPONSE);
        }
      }),
    },
    databaseHooks: databaseHooks(deps),
    advanced: {
      ...(publicApi && { useSecureCookies: true, crossSubDomainCookies: { enabled: true, domain: publicApi.domain } }),
      database: { generateId: ({ model }) => (model === 'user' ? `u_${randomUUID()}` : randomUUID()) },
    },
    telemetry: { enabled: false },
    // Better Auth interpolates request values into messages, so only retain the stable severity.
    logger: createAuthLogger(log),
  });

  return guardQaSessions(db, auth);
}
