import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/room.js';
import { withBrowser } from '../src/qa.js';
import { tempDir } from './helpers.js';

const qaRoom = vi.hoisted(() => vi.fn(async () => ({ clients: [], checks: [], unchecked: [], verdict: 'pass' })));
vi.mock('@ogm/gm-verify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/gm-verify')>()),
  qaRoom,
}));

vi.mock('../src/qa.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/qa.js')>()),
  withBrowser: vi.fn(() => {
    throw new Error('unexpected browser launch');
  }),
}));

it('requires a distinct storage state for each authenticated hosted room client', async () => {
  const cwd = tempDir();
  const env = join(cwd, 'env');
  mkdirSync(env);
  writeFileSync(
    join(env, 'api.env'),
    'OGM_GAMES_ORIGIN=https://games.example.test\nOGM_APP_ORIGIN=https://app.example.test\n',
  );
  writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n');
  writeFileSync(
    join(cwd, 'room.json'),
    JSON.stringify({
      name: 'room',
      kind: 'room',
      host: [{ do: 'click', text: 'Online' }],
      join: [{ do: 'goto', url: '{link}' }],
      seated: { do: 'expect', text: '{clients} players' },
      countdown: { do: 'expect', text: '3' },
      move: { steps: [{ do: 'press', key: 'ArrowLeft' }], expect: { do: 'expect', pixels: 'changed' } },
      rejoin: { do: 'expect', text: 'Back' },
    }),
  );
  const context = { cwd, env: { OGM_ENV_DIR: env }, out: vi.fn() } as GmContext;
  const flags = { url: 'https://games.example.test/g/game/build/', journey: 'room.json', clients: 2 };
  await expect(command.run(context, [], flags)).rejects.toThrow('distinct authorized storage state per client');
  await expect(command.run(context, [], { ...flags, 'storage-states': 'same.json,./same.json' })).rejects.toThrow(
    'distinct authorized storage state per client',
  );
  await expect(
    command.run(context, [], {
      ...flags,
      url: 'https://app.example.test/g/game',
      'storage-states': 'same.json,./same.json',
    }),
  ).rejects.toThrow('distinct authorized storage state per client');

  vi.mocked(withBrowser).mockImplementation((_ctx, run) => run({} as Parameters<typeof run>[0]));
  const sessions = { 'storage-states': 'host.json,guest.json' };
  await expect(command.run(context, [], { ...flags, ...sessions })).resolves.toBe(0);
  expect(qaRoom).toHaveBeenLastCalledWith(
    expect.anything(),
    'https://app.example.test/g/game?build=build',
    expect.anything(),
    expect.objectContaining({ frameSelection: { expectedBuildUrl: flags.url, allowLegacy: true } }),
  );

  const appUrl = 'https://app.example.test/g/game';
  await expect(command.run(context, [], { ...flags, ...sessions, url: appUrl })).resolves.toBe(0);
  const lastOptions = (qaRoom.mock.lastCall as unknown[] | undefined)?.[3];
  expect(lastOptions).not.toHaveProperty('frameSelection');
});
