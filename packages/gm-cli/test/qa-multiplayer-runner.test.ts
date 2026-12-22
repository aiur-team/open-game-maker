import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeEach, expect, it, vi } from 'vitest';

import type { MultiplayerJourney, Pair, QaBrowser } from '../src/qa-multiplayer-types.js';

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
vi.mock('@ogm/gm-verify', () => ({ sideBySide: mocks.sideBySide, rendererString: async () => 'Test GPU' }));

import { withinDeadline } from '../src/qa-multiplayer-record.js';
import { qaMultiplayer } from '../src/qa-multiplayer.js';

function browserFixture(closeError = false, route = vi.fn()): Pair<QaBrowser> {
  const create = async () => {
    const page = {
      setDefaultTimeout: vi.fn(),
      on: vi.fn(),
      frames: () => [{ url: () => 'https://games.test/d/g_1/build_01TEST/token/index.html' }],
      screenshot: async ({ path }: { path: string }) => writeFileSync(path, 'still'),
      screencast: { start: mocks.startRecording, stop: mocks.stopRecording },
    };
    return {
      route,
      newPage: async () => page,
      close: vi.fn(async () => {
        if (closeError) throw new Error('close failed');
      }),
    };
  };
  const browser = { newContext: vi.fn(create) } as unknown as QaBrowser;
  return [browser, browser];
}

const options = () => ({
  origin: 'http://127.0.0.1:4317',
  accountDomain: 'example.test',
  proxy: 'http://127.0.0.1:12345',
  slug: 'blobs',
  roles: ['maker', 'player'] as const,
  states: ['maker.json', 'player.json'],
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
  expect(recordings).toEqual([join(result.out, 'player-1.webm'), join(result.out, 'player-2.webm')]);
  expect(recordings.map((path) => existsSync(path))).toEqual([true, true]);
  expect(mocks.startRecording).toHaveBeenCalledWith(
    expect.objectContaining({ fps: 60, size: { width: 780, height: 1688 } }),
  );
  expect(journey.play).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
    match: 0,
    reload: false,
    players: 2,
    first: 0,
  });
  expect(result).toMatchObject({ build: 'build_01TEST', renderers: ['Test GPU', 'Test GPU'] });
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
  expect(readdirSync(result.out).filter((file) => /webm|mp4/u.test(file))).toEqual([]);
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
    expect(readdirSync(result!.out).filter((file) => /webm|mp4/u.test(file))).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps no recordings of a match that failed or could not be encoded', async () => {
  const played = vi.fn(async () => ({
    attacks: [attack, attack] as Pair<typeof attack>,
    ended: [true, true] as Pair<boolean>,
  }));
  mocks.sideBySide.mockImplementationOnce((_videos: string[], path: string) => {
    writeFileSync(path, 'incomplete clip');
    throw new Error('encoder failed');
  });
  const unencoded = await qaMultiplayer(browserFixture(), {
    ...options(),
    journey: { install: vi.fn(), play: played },
  });
  played.mockRejectedValueOnce(new Error('the room closed'));
  const lost = await qaMultiplayer(browserFixture(), { ...options(), journey: { install: vi.fn(), play: played } });
  for (const result of [unencoded, lost]) {
    expect(result.verdict).toBe('fail');
    expect(readdirSync(result.out).filter((file) => /webm|mp4/u.test(file))).toEqual([]);
  }
});

it('fails when a browser does not close', async () => {
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    play: vi.fn(async () => ({ attacks: [attack, attack], ended: [true, true] })),
  };
  const result = await qaMultiplayer(browserFixture(true), { ...options(), journey });
  expect(result.checks.filter((check) => !check.ok).map((check) => check.name)).toEqual(['browsers closed']);
});

it('plays a rematch in the same room for the other side and records it apart', async () => {
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    start: vi.fn(),
    rematch: vi.fn(),
    play: vi.fn(async (_pages, { match }) => ({ attacks: [attack, attack], ended: [true, true], facts: { match } })),
  };
  const result = await qaMultiplayer(browserFixture(), { ...options(), journey, rematch: true });
  expect(result.verdict).toBe('pass');
  expect(mocks.joinRoom).toHaveBeenCalledOnce();
  expect(journey.start).toHaveBeenCalledOnce();
  expect(vi.mocked(journey.play).mock.calls.map(([, played]) => played.match)).toEqual([0, 1]);
  expect(result.matches.map(({ facts }) => facts)).toEqual([{ match: 0 }, { match: 1 }]);
  /* The first recording has stopped before the lobby, which shows the room's code, opens again. */
  expect(mocks.stopRecording.mock.invocationCallOrder[1]).toBeLessThan(
    vi.mocked(journey.rematch!).mock.invocationCallOrder[0]!,
  );
  expect(
    readdirSync(result.out)
      .filter((file) => file.startsWith('rematch'))
      .sort(),
  ).toEqual([
    'rematch-player-1.png',
    'rematch-player-1.webm',
    'rematch-player-2.png',
    'rematch-player-2.webm',
    'rematch.mp4',
  ]);
});

it("reports a journey's own problems and does not start a rematch after one", async () => {
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    rematch: vi.fn(),
    play: vi.fn(async () => ({
      attacks: [attack, attack],
      ended: [true, true],
      problems: ['the screens disagree about a round or the winner'],
    })),
  };
  const result = await qaMultiplayer(browserFixture(), { ...options(), journey, rematch: true });
  expect(result.checks.find((check) => !check.ok)?.detail).toBe('the screens disagree about a round or the winner');
  expect(journey.rematch).not.toHaveBeenCalled();
});

it("keeps a remote player off this machine's proxy and still refuses public hosts", async () => {
  const route = vi.fn();
  const blocked = { count: 0 };
  const [host] = browserFixture();
  const [player] = browserFixture(false, route);
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    play: vi.fn(async () => {
      const [matches, handle] = route.mock.calls[0]!;
      expect(matches(new URL('http://127.0.0.1:4317/api'))).toBe(false);
      expect(matches(new URL('https://weaver.makeopen.games/'))).toBe(true);
      await handle({ abort: vi.fn() });
      return { attacks: [attack, attack] as Pair<typeof attack>, ended: [true, true] as Pair<boolean> };
    }),
  };
  const result = await qaMultiplayer([host, player], { ...options(), journey, blocked, remote: true });
  expect(vi.mocked(host.newContext).mock.calls[0]![0]).toHaveProperty('proxy');
  expect(vi.mocked(player.newContext).mock.calls[0]![0]).not.toHaveProperty('proxy');
  expect(mocks.startRecording.mock.calls[1]![0]).toMatchObject({ size: { width: 390, height: 844 } });
  expect(result.checks.find((check) => check.name === 'no public app traffic')?.ok).toBe(false);
});

it('shares the code of its room and tells the journey how many players to expect', async () => {
  const roomFile = join(mkdtempSync(join(tmpdir(), 'multiplayer-room-')), 'room-code');
  mocks.joinRoom.mockImplementation(async (_pages: unknown, { share }: { share(code: string): void }) =>
    share('Ab3_-x'),
  );
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    play: vi.fn(async () => ({ attacks: [attack, attack], ended: [true, true] })),
  };
  await qaMultiplayer(browserFixture(), { ...options(), journey, players: 4, roomFile });
  expect(readFileSync(roomFile, 'utf8')).toBe('Ab3_-x\n');
  expect(statSync(roomFile).mode & 0o777).toBe(0o600);
  expect(mocks.joinRoom).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ players: 4, first: 0 }));
  expect(journey.play).toHaveBeenCalledWith(expect.anything(), { match: 0, reload: false, players: 4, first: 0 });
});

it('joins with the code another machine sends, uses it once, and numbers its players after that machine', async () => {
  const roomFile = join(mkdtempSync(join(tmpdir(), 'multiplayer-room-')), 'room-code');
  const journey: MultiplayerJourney = {
    install: vi.fn(),
    play: vi.fn(async () => ({ attacks: [attack, attack], ended: [true, true] })),
  };
  const run = qaMultiplayer(browserFixture(), { ...options(), journey, players: 4, join: true, roomFile });
  setTimeout(() => writeFileSync(roomFile, 'Ab3_-x\n'), 50);
  const result = await run;
  expect(result.verdict).toBe('pass');
  expect(existsSync(roomFile)).toBe(false);
  expect(mocks.joinRoom).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ players: 4, first: 2, code: 'Ab3_-x' }),
  );
  expect(readdirSync(result.out).filter((file) => file.endsWith('.webm'))).toEqual(['player-3.webm', 'player-4.webm']);
  expect(readFileSync(join(result.out, 'report.json'), 'utf8')).not.toContain('Ab3_-x');
});
