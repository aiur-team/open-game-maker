import type { MailMessage, MailSender } from './mail.js';

/** Mail over Resend's HTTPS API, for a host that blocks SMTP, as Railway does. Its errors never hold the key or the mail. */
export class ResendMailSender implements MailSender {
  private readonly from: string;

  constructor(
    private readonly key: string,
    from: string | undefined,
    private readonly request: typeof fetch = fetch,
    private readonly timeoutMs = 15_000,
  ) {
    if (!from) throw new Error('RESEND_API_KEY needs SMTP_FROM, the address that mail comes from');
    this.from = from;
  }

  async send(m: MailMessage): Promise<{ id: string }> {
    const response = await this.request('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: this.from, ...m }),
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch((error: unknown) => {
      // Only the kind of failure: fetch quotes a header it cannot send, and that header is the key.
      throw new Error(`Resend did not answer (${error instanceof Error ? error.name : 'unknown'})`);
    });
    const answer = (await response.json().catch(() => null)) as { id?: string; name?: string } | null;
    if (!response.ok || !answer?.id) {
      throw new Error(`Resend refused the mail (${[response.status, answer?.name].filter(Boolean).join(' ')})`);
    }
    return { id: answer.id };
  }
}
