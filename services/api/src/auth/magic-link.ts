import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import type { MailSender } from './mail.js';

export const MAGIC_LINK_TTL_SEC = 15 * 60;

export function magicLinkSender(deps: {
  db: Db;
  mail: MailSender;
  log: (line: Record<string, unknown>) => void;
  previewOrigins: readonly string[];
}) {
  const { db, mail, log, previewOrigins } = deps;
  return async (
    { email, url, token }: { email: string; url: string; token: string },
    ctx?: { headers?: Headers },
  ): Promise<void> => {
    // A link asked for on a preview opens on that preview, so its session cookie lands where it was asked for.
    const origin = ctx?.headers?.get('origin');
    const { pathname, search } = new URL(url);
    const link = origin && previewOrigins.includes(origin) ? new URL(`${pathname}${search}`, origin).href : url;
    try {
      await mail.send({
        to: email,
        subject: 'Your Open Game Maker sign-in link',
        text: `Open this link to sign in (it works once, for 15 minutes):\n\n${link}\n`,
      });
    } catch {
      db.delete(schema.verification)
        .where(eq(schema.verification.identifier, `magic-link:${token}`))
        .run();
      log({ event: 'auth-magic-link-mail-failed', level: 'error' });
    }
  };
}
