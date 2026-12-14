import { describe, expect, it, vi } from 'vitest';

import { EXIT } from '../src/command.js';
import { frameFailures, isFrameRefusal, observeFrame, type FrameObservation } from '../src/qa-frame-check.js';
import { gm } from './helpers.js';

const seen = (over: Partial<FrameObservation>): FrameObservation => ({
  app: 'https://app.example',
  landed: 'https://app.example',
  drew: true,
  refusals: [],
  ...over,
});

// 2026-11-23: a second app domain the games host would not frame showed Try again in every game (#1297).
describe('frame check verdict', () => {
  it('accepts the expected legacy frame only during staged rollout', async () => {
    const legacy = `https://games.example/d/game/build/${'x'.repeat(43)}/index.html`;
    let frame = legacy;
    let contentType = 'text/html';
    const game = {
      waitForURL: vi.fn(async (matches: (url: URL) => boolean) => {
        if (!matches(new URL(frame))) throw new Error('unexpected game frame');
      }),
      waitForFunction: vi.fn(async (drew: () => boolean) => {
        vi.stubGlobal('document', { contentType, body: { childElementCount: 1 } });
        try {
          if (!drew()) throw new Error('game document did not draw');
        } finally {
          vi.unstubAllGlobals();
        }
      }),
    };
    const page = {
      on: vi.fn(),
      goto: vi.fn(),
      url: () => 'https://app.example/g/game?build=build',
      locator: () => ({ first: () => ({ elementHandle: async () => ({ contentFrame: async () => game }) }) }),
    };
    const context = { addCookies: vi.fn(), newPage: vi.fn().mockResolvedValue(page), close: vi.fn() };
    const browser = { newContext: vi.fn().mockResolvedValue(context) } as unknown as Parameters<typeof observeFrame>[0];
    const hosted = {
      url: 'https://app.example/g/game?build=build',
      cookie: { name: 'session', value: 'secret', url: 'https://app.example' },
    };
    const check = (requireAuthenticated = false) =>
      observeFrame(browser, 'https://app.example', 'https://games.example/g/game/build/', 1000, {
        ...hosted,
        requireAuthenticated,
      });
    expect((await check()).drew).toBe(true);
    expect((await check(true)).drew).toBe(false);
    frame = legacy.replace('games.example', 'other.example');
    expect((await check()).drew).toBe(false);
    frame = legacy.replace('/game/build/', '/game/other/');
    expect((await check()).drew).toBe(false);
    frame = legacy;
    contentType = 'text/plain';
    expect((await check()).drew).toBe(false);
  });

  it('checks the signed-in shell on an alias using the real authenticated frame', async () => {
    const game = {
      waitForURL: vi.fn().mockResolvedValue(undefined),
      waitForFunction: vi.fn().mockResolvedValue(undefined),
    };
    const page = {
      on: vi.fn(),
      goto: vi.fn().mockResolvedValue(undefined),
      url: () => 'https://app.example/g/game?build=build',
      locator: () => ({ first: () => ({ elementHandle: async () => ({ contentFrame: async () => game }) }) }),
    };
    const context = { addCookies: vi.fn(), newPage: vi.fn().mockResolvedValue(page), close: vi.fn() };
    const browser = { newContext: vi.fn().mockResolvedValue(context) } as unknown as Parameters<typeof observeFrame>[0];
    const hosted = {
      url: 'https://app.example/g/game?build=build',
      cookie: { name: 'session', value: 'secret', url: 'https://app.example' },
    };
    const result = await observeFrame(
      browser,
      'https://alias.example',
      'https://games.example/g/game/build/',
      1000,
      hosted,
    );
    expect(page.goto).toHaveBeenCalledWith('https://alias.example/g/game?build=build', expect.anything());
    expect(context.addCookies).toHaveBeenCalledWith([hosted.cookie]);
    expect(result).toMatchObject({ drew: true, landed: 'https://app.example' });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('never installs the QA cookie when an alias does not redirect to the configured app', async () => {
    const page = {
      on: vi.fn(),
      goto: vi.fn().mockResolvedValue(undefined),
      url: () => 'https://attacker.example/g/game',
    };
    const context = { addCookies: vi.fn(), newPage: vi.fn().mockResolvedValue(page), close: vi.fn() };
    const browser = { newContext: vi.fn().mockResolvedValue(context) } as unknown as Parameters<typeof observeFrame>[0];
    const hosted = {
      url: 'https://app.example/g/game?build=build',
      cookie: { name: 'session', value: 'secret', url: 'https://app.example' },
    };
    const result = await observeFrame(
      browser,
      'https://attacker.example',
      'https://games.example/g/game/build/',
      1000,
      hosted,
    );
    expect(context.addCookies).not.toHaveBeenCalled();
    expect(result).toMatchObject({ drew: false, landed: 'https://attacker.example' });
    expect(context.close).toHaveBeenCalledOnce();
  });
  it('passes a drawn frame on the app origin and on an alias that redirected to it', () => {
    expect(frameFailures(seen({}))).toEqual([]);
    expect(frameFailures(seen({ app: 'https://bare.example' }), 'https://app.example')).toEqual([]);
  });

  it('fails a refused or empty frame, and a domain that never loaded', () => {
    const refused =
      'Refused to load https://games.example/a.html because it does not appear in the frame-ancestors directive';
    expect(frameFailures(seen({ drew: false, refusals: [refused] }))).toEqual([
      `refused: ${refused}`,
      'the game frame stayed empty',
    ]);
    expect(frameFailures(seen({ landed: null, drew: false, error: 'net::ERR_NAME_NOT_RESOLVED' }))).toEqual([
      'did not load: net::ERR_NAME_NOT_RESOLVED',
    ]);
  });

  // An alias that serves the app itself frames fine when the games host lists it, yet auth and rooms do not trust it.
  it('fails an alias that stays on its own origin instead of redirecting', () => {
    const alias = seen({ app: 'https://bare.example', landed: 'https://bare.example' });
    expect(frameFailures(alias, 'https://app.example')).toEqual([
      'stayed on https://bare.example instead of redirecting to https://app.example',
    ]);
  });

  it("counts only refused frames, not the game's own CSP lines", () => {
    expect(isFrameRefusal("Refused to frame 'https://g.example/' because an ancestor violates frame-ancestors")).toBe(
      true,
    );
    expect(isFrameRefusal("Refused to display 'https://g.example/' in a frame because it set 'X-Frame-Options'")).toBe(
      true,
    );
    expect(isFrameRefusal("Refused to load the image 'https://cdn.example/a.png' because it violates img-src")).toBe(
      false,
    );
    expect(isFrameRefusal("Refused to connect to 'wss://x' because it violates the Content Security Policy")).toBe(
      false,
    );
  });
});

describe('gm qa frame-check usage', () => {
  it('needs one frame url and at least one http(s) app origin', async () => {
    for (const argv of [
      ['qa', 'frame-check', '--app', 'https://app.example'],
      ['qa', 'frame-check', 'https://games.example/g/a/b/'],
      ['qa', 'frame-check', 'https://games.example/g/a/b/', '--app', 'file:///etc'],
      ['qa', 'frame-check', 'https://games.example/g/a/b/', '--app', 'https://app.example', '--timeout', '0'],
    ]) {
      const result = await gm(argv);
      expect([argv.join(' '), result.code]).toEqual([argv.join(' '), EXIT.usage]);
    }
  }, 60_000);
});
