import { createHash } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { emailOTP, magicLink } from 'better-auth/plugins';
import { and, eq, like, or } from 'drizzle-orm';

import type { MailSender } from './mail.js';
import { clientIp, type createRateLimiter } from './rate-limit.js';

export const MAGIC_LINK_TTL_SEC = 15 * 60;

const hashCode = (code: string) => createHash('sha256').update(code).digest('base64url');

// The code is only ever created for the sign-in email, so the plugin's other routes (its own send, password reset,
// email change) stay closed: each would be a way past the magic-link send limits.
export const DISABLED_EMAIL_OTP_PATHS = [
  '/email-otp/send-verification-otp',
  '/email-otp/check-verification-otp',
  '/email-otp/verify-email',
  '/email-otp/request-password-reset',
  '/email-otp/reset-password',
  '/forget-password/email-otp',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
];

// Three wrong guesses burn a code, so one client may not keep burning other people's.
function codeTryLimit(allow: ReturnType<typeof createRateLimiter>) {
  return {
    id: 'ogm-code-try-limit',
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/sign-in/email-otp',
          handler: createAuthMiddleware(async (ctx) => {
            if (!allow(clientIp(ctx.headers ?? new Headers()))) {
              throw new APIError('TOO_MANY_REQUESTS', { message: 'too many sign-in codes', code: 'RATE_LIMITED' });
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/**
 * One email holds both ways in: the link, and a code to type where the link cannot open (an iPhone home-screen app
 * never receives links, #2948). The code has the link's lifetime and is sent under the same rate limits.
 */
export function emailSignInPlugins(deps: {
  db: Db;
  mail: MailSender;
  previewOrigins: string[];
  codeTry: ReturnType<typeof createRateLimiter>;
  log: (line: Record<string, unknown>) => void;
}) {
  const { db, mail, previewOrigins, log, codeTry } = deps;
  const codes = emailOTP({
    expiresIn: MAGIC_LINK_TTL_SEC,
    storeOTP: { hash: async (code) => hashCode(code) },
    sendVerificationOTP: async () => {
      throw new Error('sign-in codes are only sent with the sign-in link');
    },
  });
  const links = magicLink({
    expiresIn: MAGIC_LINK_TTL_SEC,
    sendMagicLink: async ({ email, url, token }, ctx) => {
      if (!ctx) throw new Error('sign-in email needs a request');
      // A link asked for on a preview opens on that preview, so its session cookie lands where it was asked for.
      const origin = ctx.headers?.get('origin');
      const { pathname, search } = new URL(url);
      const link = origin && previewOrigins.includes(origin) ? new URL(`${pathname}${search}`, origin).href : url;
      const code = await codes.endpoints.createVerificationOTP({
        body: { email, type: 'sign-in' },
        context: ctx.context,
      });
      const inline = Boolean(ctx.headers?.get('x-ogm-expected-user-id'));
      try {
        await mail.send({
          to: email,
          subject: inline ? 'Your Open Game Maker confirmation code' : 'Your Open Game Maker sign-in link',
          text: inline
            ? `Enter this code in your Open Game Maker chat to confirm your sign-in: ${code}\n\nIt works once, for 15 minutes.\n`
            : `Open this link to sign in (it works once, for 15 minutes):\n\n${link}\n\nOr enter this code on the sign-in screen: ${code}\n`,
        });
        // A chat confirmation only needs the mailed code. Discard the unused magic-link credential.
        if (inline)
          db.delete(schema.verification)
            .where(eq(schema.verification.identifier, `magic-link:${token}`))
            .run();
      } catch {
        // Only this request's link and code: another request for the same address may have been delivered.
        const { identifier, value } = schema.verification;
        const thisCode = and(eq(identifier, `sign-in-otp-${email.toLowerCase()}`), like(value, `${hashCode(code)}:%`));
        db.delete(schema.verification)
          .where(or(eq(identifier, `magic-link:${token}`), thisCode))
          .run();
        log({ event: 'auth-magic-link-mail-failed', level: 'error' });
      }
    },
  });
  return [links, codes, codeTryLimit(codeTry)] as const;
}
