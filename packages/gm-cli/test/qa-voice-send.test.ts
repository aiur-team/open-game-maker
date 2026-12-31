import { describe, expect, it, vi } from 'vitest';

import { sendDictation, ticketChatPaths, withVoiceSaid } from '../src/qa-voice-send.js';

type Args = Parameters<typeof sendDictation>;
const origin = 'https://app.example.test';
const paths = ticketChatPaths('qa-game', '879', 'j_qa-job');

function fakeSend(sent: { path: string; status: number; body: string } | null, alert = '') {
  const tap = vi.fn(async () => {});
  const response = sent && {
    url: () => `${origin}${sent.path}`,
    request: () => ({ method: () => 'POST' }),
    ok: () => sent.status < 400,
    status: () => sent.status,
    text: async () => sent.body,
  };
  const page = {
    waitForResponse: vi.fn(async (matches: (item: unknown) => boolean) => {
      if (!response || !matches(response)) throw new Error('page.waitForResponse: Timeout 1000ms exceeded');
      return response;
    }),
  };
  const alerts = { count: async () => (alert ? 1 : 0), first: () => ({ innerText: async () => alert }) };
  const container = { locator: (selector: string) => (selector === '[role="alert"]' ? alerts : null) };
  const run = () =>
    sendDictation(page as unknown as Args[0], container as unknown as Args[1], { tap } as unknown as Args[2], paths, 1);
  return { run, tap };
}

// The voice QA check (#3303): Activity may send ticket chat through the fixture's job chat, and a failed send must
// name its error; on preview a 500 was reported only as a 30 s response timeout.
describe('voice QA send', () => {
  it('waits on the ticket conversation and the job chat', async () => {
    for (const path of paths) {
      const { run, tap } = fakeSend({ path, status: 200, body: '{}' });
      await expect(run()).resolves.toMatchObject({ url: expect.any(Function) });
      expect(tap).toHaveBeenCalledOnce();
    }
    await expect(fakeSend({ path: '/api/v1/jobs/j_other/chat', status: 200, body: '{}' }).run()).rejects.toThrow(
      'no send reached',
    );
  });

  it('reports the status and body of a failed send', async () => {
    const { run } = fakeSend({ path: '/api/v1/jobs/j_qa-job/chat', status: 500, body: '{"error":"internal_error"}' });
    await expect(run()).rejects.toThrow(
      'the dictated message send to /api/v1/jobs/j_qa-job/chat answered 500: {"error":"internal_error"}',
    );
  });

  it('reports what the chat showed when no send reached the awaited routes', async () => {
    const { run } = fakeSend(null, 'Message not sent. (send: api_500)');
    await expect(run()).rejects.toThrow('the chat showed "Message not sent. (send: api_500)"');
  });

  it('adds what the chat and the voice service said to a step that timed out, and only then', async () => {
    const chat = (alert: string) =>
      ({
        locator: () => ({ count: async () => (alert ? 1 : 0), first: () => ({ innerText: async () => alert }) }),
      }) as unknown as Parameters<typeof withVoiceSaid>[1];
    const timeout = Object.assign(new Error('element is not visible'), { name: 'TimeoutError' });
    const frames = ['{"type":"state","state":"listening"}', 'not json', '{"type":"error","code":"rate_limited"}'];
    const failed = await withVoiceSaid(timeout, chat('Voice stopped. (dictation: mic_lost)'), [frames]);
    expect((failed as Error).message).toBe(
      'element is not visible\nthe chat showed "Voice stopped. (dictation: mic_lost)"; the voice service sent errors: rate_limited',
    );
    const silent = await withVoiceSaid(timeout, chat(''), [undefined]);
    expect((silent as Error).message).toContain('the chat showed no error; the voice service sent no error');
    const named = new Error('the reply was cut off');
    await expect(withVoiceSaid(named, chat('Offline'), [frames])).resolves.toBe(named);
  });
});
