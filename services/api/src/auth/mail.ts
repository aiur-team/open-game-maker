import type { Sqlite } from '@ogm/db';

import { normalizeEmail, parseEmailList } from './access.js';
import { AdminInboxMailSender } from './mail-admin-inbox.js';
import { ResendMailSender } from './mail-resend.js';
import { SmtpMailSender } from './mail-smtp.js';

export type MailMessage = { to: string; subject: string; text: string; html?: string };

export interface MailSender {
  send(m: MailMessage): Promise<{ id: string }>;
}

// Resend's HTTPS API when RESEND_API_KEY is set, else SMTP when SMTP_URL is; otherwise every mail lands in the admin inbox
// (D-MAIL). Mail to an OGM_QA_EMAILS address always lands there, so the host can read the QA account's sign-in link
// (ops/bin/ogm-qa-signin).
export function selectMailSender(
  env: { RESEND_API_KEY?: string; SMTP_URL?: string; SMTP_FROM?: string; OGM_QA_EMAILS?: string },
  sqlite: Sqlite,
): { sender: MailSender; kind: 'resend' | 'smtp' | 'admin-inbox' } {
  const inbox = new AdminInboxMailSender(sqlite);
  let outside: MailSender;
  if (env.RESEND_API_KEY) outside = new ResendMailSender(env.RESEND_API_KEY, env.SMTP_FROM);
  else if (env.SMTP_URL) outside = new SmtpMailSender(env.SMTP_URL, env.SMTP_FROM);
  else return { sender: inbox, kind: 'admin-inbox' };
  const kind = env.RESEND_API_KEY ? 'resend' : 'smtp';
  const qa = parseEmailList(env.OGM_QA_EMAILS);
  if (qa.size === 0) return { sender: outside, kind };
  return { sender: { send: (m) => (qa.has(normalizeEmail(m.to)) ? inbox : outside).send(m) }, kind };
}
