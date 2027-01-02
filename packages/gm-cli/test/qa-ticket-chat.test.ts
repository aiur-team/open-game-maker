import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { ticketChat, ticketChatPassed } from '../src/qa-ticket-chat.js';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// A stand-in for the API's QA routes: it stores the upload, shows it on the message and records what the worker gets.
// `tamper` makes the worker receive other bytes than the thread shows; `mute` drops the verdict on the way.
function fakeApi({ tamper = false, mute = false, nonOwner = false } = {}) {
  let image = new Uint8Array();
  let sent: { text: string } | undefined;
  let answer: string | undefined;
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = url.pathname;
    if (path === '/internal/qa/ticket-chat-fixtures' && method === 'POST')
      return json({ gameId: 'g_qa', ticket: 'r-chat', decisionId: 'qa_r_chat' }, 201);
    if (path.startsWith('/internal/qa/ticket-chat-fixtures/') && method === 'GET')
      return json({
        received: [
          ...(sent
            ? [
                {
                  kind: 'message',
                  text: sent.text,
                  attachments: [{ mime_type: 'image/webp', sha256: tamper ? 'x' : sha(image) }],
                },
              ]
            : []),
          ...(answer ? [{ kind: 'answer', option: answer }] : []),
        ],
      });
    if (path.startsWith('/internal/qa/')) return json({ status: 'deleted' });
    if (path.endsWith('/conversation/uploads')) {
      image = new Uint8Array(await new Response(init!.body).arrayBuffer());
      return json({ id: 'a_1' }, 201);
    }
    if (path.endsWith('/conversation') && method === 'POST') {
      sent = JSON.parse(String(init!.body));
      return json({ status: 'sent' });
    }
    if (path.endsWith('/conversation'))
      return json({
        messages: sent ? [{ text: sent.text, images: [{ url: 'https://app.test/api/v1/blobs/sha256/ab?sig=1' }] }] : [],
      });
    if (path === '/api/v1/blobs/sha256/ab') return new Response(image, { headers: { 'content-type': 'image/webp' } });
    if (path === '/blobs/sha256/cd') return new Response('png', { headers: { 'content-type': 'image/png' } });
    if (path === '/api/v1/me/commands' && nonOwner) return json({ error: 'forbidden' }, 403);
    // The QA game is a test game: the owner's own list leaves it out, and its Commands are read by game id (#3005).
    if (path === '/api/v1/me/commands') return json({ commands: [] });
    if (path === '/api/v1/games/g_qa/commands')
      return json({
        commands: [
          {
            decision_id: 'qa_r_chat',
            version: 1,
            ticket: 'r-chat',
            options: [{ media: { url: 'https://app.test/blobs/sha256/cd' } }],
          },
        ],
      });
    if (path.endsWith('/answer')) {
      if (!mute) answer = JSON.parse(String(init!.body)).option_id;
      return json({ status: 'answered' });
    }
    return json({ error: 'not_found' }, 404);
  }) as typeof fetch;
  return fetcher;
}

const config = { api: 'http://api.test', internalToken: 't', cookie: { name: 's', value: 'v' }, run: 'r' };

describe('qa ticket-chat (#1417)', () => {
  it('passes when the words, the picture, the reply and the verdict all make the trip', async () => {
    const steps = await ticketChat(config, fakeApi());
    expect(steps.map((step) => [step.name, step.ok])).toEqual([
      ['send', true],
      ['thread', true],
      ['delivered', true],
      ['reply', true],
      ['verdict', true],
    ]);
    expect(ticketChatPassed(steps)).toBe(true);
  });

  it('checks creator delivery and the owner boundary without claiming a verdict', async () => {
    const steps = await ticketChat({ ...config, creatorOnly: true }, fakeApi({ nonOwner: true }));
    expect(steps.map((step) => [step.name, step.ok])).toEqual([
      ['send', true],
      ['thread', true],
      ['delivered', true],
      ['owner-boundary', true],
    ]);
    expect(ticketChatPassed(steps, true)).toBe(true);
    expect(ticketChatPassed(steps)).toBe(false);
    const unexpectedAccess = await ticketChat({ ...config, creatorOnly: true }, fakeApi());
    expect(ticketChatPassed(unexpectedAccess, true)).toBe(false);
  });

  it('fails when the worker receives a different picture than the creator sees', async () => {
    const steps = await ticketChat(config, fakeApi({ tamper: true }));
    expect(steps.find((step) => step.name === 'delivered')).toMatchObject({
      ok: false,
      failure: 'the worker received different image bytes than the thread shows',
    });
    expect(ticketChatPassed(steps)).toBe(false);
  });

  it('fails when the verdict never reaches the worker', async () => {
    const steps = await ticketChat(config, fakeApi({ mute: true }));
    expect(steps.at(-1)).toMatchObject({ name: 'verdict', ok: false });
    expect(ticketChatPassed(steps)).toBe(false);
  });
});
