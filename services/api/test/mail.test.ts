import { inspect } from 'node:util';

import type { Transporter } from 'nodemailer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AdminInboxMailSender, listOutbox, markOpened } from '../src/auth/mail-admin-inbox.js';
import { ResendMailSender } from '../src/auth/mail-resend.js';
import { SmtpMailSender } from '../src/auth/mail-smtp.js';
import { selectMailSender } from '../src/auth/mail.js';
import { requestMagicLink } from './auth-helpers.js';
import { makeApp, makeDeps } from './helpers.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const message = { to: 'kim@example.com', subject: 'Hi', text: 'https://makeopen.games/x' };

describe('MailSender', () => {
  it('defaults to the admin inbox when SMTP_URL is unset', () => {
    const { sqlite } = makeDeps();
    const selected = selectMailSender({}, sqlite);
    expect(selected.kind).toBe('admin-inbox');
    expect(selected.sender).toBeInstanceOf(AdminInboxMailSender);
  });

  it('selects SMTP when SMTP_URL is set', () => {
    const selected = selectMailSender(
      { SMTP_URL: 'smtp://127.0.0.1:2525', SMTP_FROM: 'ogm@example.com' },
      makeDeps().sqlite,
    );
    expect(selected.kind).toBe('smtp');
    expect(selected.sender).toBeInstanceOf(SmtpMailSender);
  });

  it('keeps a QA address on the admin inbox under SMTP, so the host can read its sign-in link', async () => {
    const { sqlite } = makeDeps();
    const sendMail = vi.fn().mockResolvedValue({ messageId: '<1@example.com>' });
    vi.spyOn(SmtpMailSender.prototype, 'send').mockImplementation(sendMail);
    const { sender } = selectMailSender({ SMTP_URL: 'smtp://127.0.0.1:2525', OGM_QA_EMAILS: 'QA@example.com' }, sqlite);
    await sender.send({ ...message, to: 'qa@example.com' });
    await sender.send(message);
    expect(listOutbox(sqlite).map((row) => row.to)).toEqual(['qa@example.com']);
    expect(sendMail).toHaveBeenCalledExactlyOnceWith(message);
    vi.restoreAllMocks();
  });

  it('selects Resend over SMTP when its key is set, still keeps QA mail inside, and needs a From address', async () => {
    const { sqlite } = makeDeps();
    const env = { RESEND_API_KEY: 're_test', SMTP_URL: 'smtp://127.0.0.1:2525', SMTP_FROM: 'ogm@example.com' };
    expect(selectMailSender(env, sqlite)).toEqual({ kind: 'resend', sender: expect.any(ResendMailSender) });
    await selectMailSender({ ...env, OGM_QA_EMAILS: 'kim@example.com' }, sqlite).sender.send(message);
    expect(listOutbox(sqlite)).toMatchObject([message]);
    expect(() => selectMailSender({ RESEND_API_KEY: 're_test' }, sqlite)).toThrow('RESEND_API_KEY needs SMTP_FROM');
  });

  it('admin inbox writes one mail_outbox row per send, listable and markable once', async () => {
    const { sqlite } = makeDeps();
    const { id } = await new AdminInboxMailSender(sqlite).send(message);
    expect(listOutbox(sqlite)).toMatchObject([{ id, ...message, html: null, opened_at: null }]);
    expect(markOpened(sqlite, id)).toBe(true);
    expect(markOpened(sqlite, id)).toBe(false);
    expect(listOutbox(sqlite, { unopened: true })).toEqual([]);
  });

  it('SMTP sends once through the transport with the From address', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: '<1@example.com>' });
    const sender = new SmtpMailSender('smtp://unused', 'ogm@example.com', { sendMail } as unknown as Transporter);
    expect(await sender.send(message)).toEqual({ id: '<1@example.com>' });
    expect(sendMail).toHaveBeenCalledExactlyOnceWith({ from: 'ogm@example.com', ...message });
  });
});

describe('ResendMailSender', () => {
  const key = 're_key_that_must_stay_secret';
  const from = 'Open Game Maker <ogm@example.com>';

  it('posts one mail and returns its id', async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json({ id: 'mail-1' }));
    expect(await new ResendMailSender(key, from, request).send(message)).toEqual({ id: 'mail-1' });
    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init).toMatchObject({ method: 'POST', headers: { authorization: `Bearer ${key}` } });
    expect(JSON.parse(String(init?.body))).toEqual({ from, ...message });
    expect(request).toHaveBeenCalledOnce();
  });

  const never: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)));
  it.each<[string, string, typeof fetch, string]>([
    [
      'a refusal',
      key,
      async () => Response.json({ name: 'validation_error', message: `${key} ${message.to}` }, { status: 401 }),
      'Resend refused the mail (401 validation_error)',
    ],
    ['an outage', key, async () => new Response('<html>', { status: 502 }), 'Resend refused the mail (502)'],
    ['an answer without an id', key, async () => Response.json({}), 'Resend refused the mail (200)'],
    // Building the request is where fetch refuses such a header, and quotes it.
    [
      'a broken key',
      `a\n${key}`,
      async (url, init) => Response.json(new Request(url, init)),
      'Resend did not answer (TypeError)',
    ],
    ['a slow answer', key, never, 'Resend did not answer (TimeoutError)'],
  ])(
    'rejects on %s, as SMTP does, and names neither the key nor the address',
    async (_case, badKey, request, reason) => {
      const failure: unknown = await new ResendMailSender(badKey, from, request, 20)
        .send(message)
        .catch((error) => error);
      expect(failure).toEqual(new Error(reason));
      expect(inspect(failure, { depth: 5 })).not.toMatch(/must_stay_secret|kim@example/);
    },
  );

  it('leaves no link or code behind when a sign-in mail is refused, and the page says the same as ever', async () => {
    vi.stubEnv('RESEND_API_KEY', key);
    vi.stubEnv('SMTP_FROM', from);
    vi.stubGlobal('fetch', async () => Response.json({ name: 'validation_error' }, { status: 403 }));
    const { app, deps } = await makeApp();
    const response = await requestMagicLink(app, message.to);
    expect(await response.json()).toEqual({
      status: true,
      message: 'If this address can sign in, a link is on its way',
    });
    expect(deps.sqlite.prepare('SELECT count(*) FROM verification').pluck().get()).toBe(0);
    expect(deps.lines).toContainEqual({ event: 'auth-magic-link-mail-failed', level: 'error' });
  });
});
