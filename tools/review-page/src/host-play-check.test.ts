import { expect, it, vi } from 'vitest';

const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile, execFileSync: vi.fn() }));
import { hostPlayCheck } from './host-play-check.ts';

const config = {
  command: '/usr/bin/gm',
  origins: ['https://app.example.test'],
  liveStorageState: '/private/session.json',
};
const url = 'https://app.example.test/live/game/12?scenario=one';

it('checks configured links with a bounded phone check and rejects unverified results', async () => {
  const pass = {
    url,
    browser: 'webkit',
    verdict: 'pass',
    sessionVerified: true,
    durationMs: 60_000,
    generation: '00000000-0000-0000-0000-000000000000',
    viewport: { width: 390, height: 844, deviceScaleFactor: 3, hasTouch: true },
  };
  execFile.mockImplementationOnce((_program, _args, _options, callback) =>
    callback(null, { stdout: JSON.stringify(pass) }),
  );
  const verify = hostPlayCheck(config);
  expect(await verify({ url })).toBe(`${url}&generation=${pass.generation}`);
  expect(execFile).toHaveBeenCalledWith(
    'timeout',
    [
      '--kill-after=5s',
      '120s',
      config.command,
      'qa',
      'review-play',
      url,
      '--json',
      '--require-session',
      '--storage-state',
      config.liveStorageState,
    ],
    expect.any(Object),
    expect.any(Function),
  );
  expect(await verify({ url: 'https://elsewhere.example/live/game/12?scenario=one' })).toBeUndefined();
  execFile.mockImplementationOnce((_program, _args, _options, callback) =>
    callback(null, { stdout: JSON.stringify({ ...pass, sessionVerified: false }) }),
  );
  expect(await verify({ url })).toBeUndefined();
});
