import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { beforeEach, expect, it, vi } from 'vitest';

import type { MultiplayerJourney, QaBrowser } from '../src/qa-multiplayer-types.js';

const mocks = vi.hoisted(() => ({
  joinRoom: vi.fn(),
  startRecording: vi.fn<(options: { path: string }) => Promise<void>>(),
  stopRecording: vi.fn(),
  sideBySide: vi.fn(),
}));
vi.mock('../src/qa-multiplayer-room.js', async (original) => ({
  ...(await original<typeof import('../src/qa-multiplayer-room.js')>()),
  joinMultiplayerRoom: mocks.joinRoom,
}));
vi.mock('@ogm/gm-verify', () => ({ sideBySide: mocks.sideBySide }));

import { qaMultiplayer, withinDeadline } from '../src/qa-multiplayer.js';

function browserFixture(closeError = false): QaBrowser {
  const create = async () => {
    const page = {
      setDefaultTimeout: vi.fn(),
      on: vi.fn(),
      screenshot: async ({ path }: { path: string }) => writeFileSync(path, 'still'),
      screencast: { start: mocks.startRecording, stop: mocks.stopRecording },
    };
    return {
      newPage: async () => page,
      close: vi.fn(async () => {
        if (closeError) throw new Error('close failed');
      }),
    };
  };
  return { newContext: vi.fn(create) } as unknown as QaBrowser;
}

const options = () => ({
  origin: 'http://127.0.0.1:4317',
  accountDomain: 'example.test',
  proxy: 'http://127.0.0.1:12345',
  slug: 'blobs',
  states: ['maker.json', 'player.json'] as [string, string],
  out: mkdtempSync(join(tmpdir(), 'multiplayer-runner-')),
});
const attack = { id: 'epoch:1:1:attack', from: 0, to: 1 };

beforeEach(() => {
  mocks.joinRoom.mockReset();
  mocks.startRecording.mockReset();
  mocks.startRecording.mockImplementation(async ({ path }) => writeFileSync(path, 'recording'));
  mocks.stopRecording.mockReset();
  mocks.sideBySide.mockReset();
  mocks.sideBySide.mockImplementation((_videos: string[], output: string) => writeFileSync(output, 'clip'));
});

it('writes a passing report only after both account, match and capture checks succeed', async () => {
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    play: vi.fn(async () => ({ attacks: [attack, attack], ended: [true, true] })),
  };
  const browser = browserFixture();
  const result = await qaMultiplayer(browser, { ...options(), journey });
  expect(result.verdict).toBe('pass');
  const recordings = mocks.startRecording.mock.calls.map(([recording]) => recording.path);
  expect(recordings.map((path) => existsSync(dirname(path)))).toEqual([false, false]);
  expect(result.checks.map((check) => check.name)).toContain('crossed attack and both end screens');
  expect(mocks.joinRoom).toHaveBeenCalledOnce();
  for (const start of mocks.startRecording.mock.invocationCallOrder) {
    expect(start).toBeGreaterThan(mocks.joinRoom.mock.invocationCallOrder[0]!);
    expect(start).toBeLessThan(vi.mocked(journey.play).mock.invocationCallOrder[0]!);
  }
  expect(mocks.stopRecording).toHaveBeenCalledTimes(2);
  expect(mocks.sideBySide).toHaveBeenCalledExactlyOnceWith(recordings, join(result.out, 'match.mp4'), true);
  const report = JSON.parse(readFileSync(join(result.out, 'report.json'), 'utf8')) as {
    verdict: string;
    checks: unknown[];
  };
  expect(report.verdict).toBe('pass');
  expect(report.checks).toEqual(result.checks);
});

it('fails closed and does not write sensitive browser errors when the room does not start', async () => {
  mocks.joinRoom.mockRejectedValue(new Error('secret-cookie /join/private-token'));
  const journey: MultiplayerJourney = { install: vi.fn(), play: vi.fn() };
  const result = await qaMultiplayer(browserFixture(), { ...options(), journey });
  expect(result.verdict).toBe('fail');
  expect(journey.play).not.toHaveBeenCalled();
  expect(mocks.startRecording).not.toHaveBeenCalled();
  const report = readFileSync(join(result.out, 'report.json'), 'utf8');
  expect(report).not.toContain('secret-cookie');
  expect(report).not.toContain('private-token');
});

it('fails the run if an attack did not cross, even if both end screens appeared', async () => {
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    play: vi.fn(async () => ({ attacks: [attack, { ...attack, id: 'other' }], ended: [true, true] })),
  };
  const result = await qaMultiplayer(browserFixture(), { ...options(), journey });
  expect(result.verdict).toBe('fail');
  expect(result.checks.find((check) => check.name === 'crossed attack and both end screens')?.ok).toBe(false);
});

it('fails a stalled game journey instead of waiting indefinitely', async () => {
  const stalled = withinDeadline(new Promise(() => {}), 5);
  await expect(stalled).rejects.toThrow('journey timed out');
});

it('fails before playing if either browser cannot start recording', async () => {
  mocks.startRecording.mockRejectedValueOnce(new Error('recorder unavailable'));
  const journey: MultiplayerJourney = { install: vi.fn(), play: vi.fn() };
  const browser = browserFixture();
  const result = await qaMultiplayer(browser, { ...options(), journey });
  expect(result.verdict).toBe('fail');
  expect(journey.play).not.toHaveBeenCalled();
  expect(mocks.sideBySide).not.toHaveBeenCalled();
  const videoDir = dirname(mocks.startRecording.mock.calls[1]![0].path);
  expect(existsSync(videoDir)).toBe(false);
});

it('reports a capture failure when a recorder stalls during finalization', async () => {
  vi.useFakeTimers();
  try {
    mocks.stopRecording.mockReturnValueOnce(new Promise(() => {}));
    const journey: MultiplayerJourney = {
      install: vi.fn(),
      play: vi.fn(async () => ({ attacks: [attack, attack], ended: [true, true] })),
    };
    const run = qaMultiplayer(browserFixture(), { ...options(), journey });
    await vi.runAllTimersAsync();
    const result = await Promise.race([run, Promise.resolve(undefined)]);
    expect(result?.verdict).toBe('fail');
    expect(mocks.sideBySide).not.toHaveBeenCalled();
    expect(existsSync(dirname(mocks.startRecording.mock.calls[0]![0].path))).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('removes private recordings when the browser fails to close or encoding fails', async () => {
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    play: vi.fn(async () => ({ attacks: [attack, attack], ended: [true, true] })),
  };
  for (const closeError of [true, false]) {
    if (!closeError)
      mocks.sideBySide.mockImplementation((_videos: string[], path: string) => {
        writeFileSync(path, 'incomplete clip');
        throw new Error('encoder failed');
      });
    mocks.startRecording.mockClear();
    const browser = browserFixture(closeError);
    const result = await qaMultiplayer(browser, { ...options(), journey });
    const videoDir = dirname(mocks.startRecording.mock.calls[0]![0].path);
    expect(result.verdict).toBe('fail');
    expect(existsSync(videoDir)).toBe(false);
    expect(existsSync(join(result.out, 'match.mp4'))).toBe(false);
  }
});
