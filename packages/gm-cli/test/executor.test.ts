import { afterEach, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/executor/index.js';
import { tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const API = 'http://127.0.0.1:4222/internal/executor-thread';

async function run(args: string[], response: Response) {
  const root = tempDir('gm-executor-');
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => response);
  vi.stubGlobal('fetch', fetch);
  const output: string[] = [];
  const ctx = {
    cwd: root,
    home: root,
    env: { OGM_INTERNAL_TOKEN: 'fixture-internal-token', OGM_API_PORT: '4222' },
    json: false,
    out: (line: string) => output.push(line),
    err: vi.fn(),
  } as unknown as GmContext;
  const code = await command.run(ctx, args, {});
  const [url, init] = fetch.mock.calls[0]!;
  expect(init.headers).toMatchObject({ 'x-ogm-internal': 'fixture-internal-token' });
  return { code, output, url, method: init.method, body: init.body && JSON.parse(init.body as string) };
}

// #3955: the coordinator on the host reads and answers the owner's waiting messages, and says what is worked on.
it('lists the waiting messages with their number, context and pictures', async () => {
  const messages = [
    {
      pos: 4,
      created_at: '2026-12-29T10:00:00.000Z',
      text: 'Make it blue',
      context: '[Sent from Open Game Maker: screen /games]',
      attachments: ['sha256:abc'],
    },
  ];
  const listed = await run(['waiting'], Response.json({ messages }));
  expect([listed.url, listed.method]).toEqual([`${API}/waiting`, 'GET']);
  expect(listed.output).toEqual([
    '4 2026-12-29T10:00:00.000Z\nMake it blue\n[Sent from Open Game Maker: screen /games]\n[attachments: sha256:abc]\n',
  ]);
  expect((await run(['waiting'], Response.json({ messages: [] }))).output).toEqual(['no message is waiting']);
});

it('answers one message and sets the note on current work', async () => {
  const answered = await run(['answer', '4', 'It is blue now.'], Response.json({}, { status: 201 }));
  expect(answered).toMatchObject({
    code: 0,
    url: `${API}/messages`,
    method: 'POST',
    body: { text: 'It is blue now.', reply_to: 4 },
  });
  const noted = await run(['status', 'Fixing the lobby.'], Response.json({}));
  expect(noted).toMatchObject({ code: 0, url: `${API}/status`, method: 'PUT', body: { text: 'Fixing the lobby.' } });
});

it('fails on an unknown message and refuses a call without its text', async () => {
  await expect(run(['answer', '9', 'x'], Response.json({ error: 'not_found' }, { status: 404 }))).rejects.toThrow(
    'no message 9',
  );
  for (const args of [[], ['answer', '4'], ['answer', 'four', 'x'], ['status'], ['status', ' '], ['waiting', 'x']])
    await expect(run(args, Response.json({}))).rejects.toThrow('gm help executor');
});
