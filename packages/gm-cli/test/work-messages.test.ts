import { afterEach, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/work/messages.js';
import { tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

function context(out: (line: string) => void): GmContext {
  const root = tempDir('gm-work-messages-');
  return {
    cwd: root,
    home: root,
    env: { OGM_INTERNAL_TOKEN: 'fixture-internal-token', OGM_API_PORT: '4222' },
    json: false,
    out,
    err: vi.fn(),
  } as unknown as GmContext;
}

// The ingest note names this command: it is the only way a worker sees what the creator asked.
it('reads a ticket’s app messages from the local API with the internal token', async () => {
  const fetch = vi.fn(async () =>
    Response.json({ messages: [{ key: 'turn-7', at: '2026-12-18T10:00:00.000Z', text: 'Make it blue' }] }),
  );
  vi.stubGlobal('fetch', fetch);
  const output: string[] = [];

  expect(
    await command.run(
      context((line) => output.push(line)),
      ['o/games#6'],
      {},
    ),
  ).toBe(0);
  expect(fetch).toHaveBeenCalledWith(
    'http://127.0.0.1:4222/internal/work/messages?repo=o%2Fgames&issue=6',
    expect.objectContaining({ headers: { 'x-ogm-internal': 'fixture-internal-token' } }),
  );
  expect(output).toEqual(['turn-7 2026-12-18T10:00:00.000Z\nMake it blue\n']);

  await command.run(context(vi.fn()), ['o/games#6'], { unread: true });
  expect(fetch).toHaveBeenLastCalledWith(
    'http://127.0.0.1:4222/internal/work/messages?repo=o%2Fgames&issue=6&unread=1',
    expect.anything(),
  );
});

it('refuses anything but one owner/name#issue ticket', async () => {
  await expect(command.run(context(vi.fn()), ['o/games'], {})).rejects.toThrow('<owner/name>#<issue>');
});
