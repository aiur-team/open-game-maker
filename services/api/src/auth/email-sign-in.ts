import { schema, type Db } from '@ogm/db';
import { emailOTP, magicLink } from 'better-auth/plugins';
import { inArray } from 'drizzle-orm';

import type { MailSender } from './mail.js';

export const MAGIC_LINK_TTL_SEC = 15 * 60;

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

/**
 * One email holds both ways in: the link, and a code to type where the link cannot open (an iPhone home-screen app
 * never receives links, #2948). The code has the link's lifetime and is sent under the same rate limits.
 */
export function emailSignInPlugins(deps: {
  db: Db;
  mail: MailSender;
  previewOrigins: string[];
  log: (line: Record<string, unknown>) => void;
}) {
  const { db, mail, previewOrigins, log } = deps;
  const codes = emailOTP({
    expiresIn: MAGIC_LINK_TTL_SEC,
    storeOTP: 'hashed',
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
      try {
        await mail.send({
          to: email,
          subject: 'Your Open Game Maker sign-in link',
          text: `Open this link to sign in (it works once, for 15 minutes):\n\n${link}\n\nOr enter this code on the sign-in screen: ${code}\n`,
        });
      } catch {
        const identifiers = [`magic-link:${token}`, `sign-in-otp-${email.toLowerCase()}`];
        db.delete(schema.verification).where(inArray(schema.verification.identifier, identifiers)).run();
        log({ event: 'auth-magic-link-mail-failed', level: 'error' });
      }
    },
  });
  return [links, codes] as const;
}
