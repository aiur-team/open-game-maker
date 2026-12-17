import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Browser } from 'playwright';
import { qaOpen } from '../src/qa/open.js';

function frameElement() {
  return {
    boundingBox: async () => ({ x: 0, y: 0, width: 800, height: 600 }),
    evaluate: async (fn: () => unknown) => (String(fn).includes('getComputedStyle') ? [0, 0, 0, 0] : undefined),
    getAttribute: async () => null,
  };
}

it.each([
  { frameRenderer: 'GPU', blockedByLoading: false, verdict: 'pass', failures: [] },
  { frameRenderer: 'no WebGL', blockedByLoading: false, verdict: 'fail', failures: ['no WebGL'] },
  { frameRenderer: 'GPU', blockedByLoading: true, verdict: 'fail', failures: ['loading layer stayed visible'] },
] as const)(
  'checks the hosted iframe renderer $frameRenderer and any requested loading wait ($blockedByLoading)',
  async ({ frameRenderer, blockedByLoading, verdict, failures }) => {
    const game = {
      url: () => 'https://games.example.test/frame-bootstrap/game/build/index.html',
      evaluate: vi
        .fn()
        .mockImplementation(async (fn: () => unknown) => (String(fn).includes('createElement') ? frameRenderer : true)),
      frameElement: vi.fn().mockResolvedValue(frameElement()),
    };
    const wrongGame = {
      url: () => 'https://games.example.test/frame-bootstrap/game/other/index.html',
      evaluate: vi.fn().mockRejectedValue(new Error('must not inspect a different build')),
    };
    const page = {
      goto: vi.fn().mockResolvedValue({ ok: () => true }),
      on: vi.fn(),
      frames: () => [wrongGame, game],
      locator: vi.fn(() => ({ waitFor: vi.fn().mockRejectedValue(new Error('loading layer stayed visible')) })),
      evaluate: vi
        .fn()
        .mockImplementation((fn: () => unknown) =>
          String(fn).includes('createElement') ? 'GPU' : { stddev: 12, changedFraction: null },
        ),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      screenshot: vi.fn().mockResolvedValue(Buffer.from('frame')),
      addStyleTag: vi.fn().mockResolvedValue({ evaluate: async () => true }),
    };
    const context = { addCookies: vi.fn(), newPage: vi.fn().mockResolvedValue(page), close: vi.fn() };
    const browser = { newContext: vi.fn().mockResolvedValue(context) } as unknown as Browser;
    const outDir = mkdtempSync(join(tmpdir(), 'ogm-qa-open-'));
    const app = {
      url: 'https://app.example.test/g/game?build=build',
      cookie: { name: 'session', value: 'secret', url: 'https://app.example.test' },
      ...(blockedByLoading ? { waitForLoading: true as const } : {}),
    };
    const result = await qaOpen(browser, 'https://games.example.test/g/game/build/', {
      outDir,
      viewports: ['desktop'],
      app,
    });
    expect(result.verdict).toBe(verdict);
    expect(result.viewports[0]?.renderer).toBe(blockedByLoading ? 'unavailable' : frameRenderer);
    expect(result.viewports[0]?.failures).toEqual(failures);
    expect(context.addCookies).toHaveBeenCalledWith([app.cookie]);
    expect(page.goto).toHaveBeenCalledWith(app.url, expect.anything());
    expect(wrongGame.evaluate).not.toHaveBeenCalled();
    if (blockedByLoading) {
      expect(page.locator).toHaveBeenCalledWith('.game-loading-layer');
      expect(page.screenshot).not.toHaveBeenCalled();
    } else {
      expect(page.screenshot).toHaveBeenCalledWith(expect.objectContaining({ clip: expect.any(Object) }));
    }
    expect(readFileSync(join(outDir, 'qa-open.json'), 'utf8')).not.toContain('secret');
  },
);

it('reports an absent hosted frame then checks the other viewport', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'ogm-qa-open-'));
  vi.useFakeTimers();
  try {
    writeFileSync(join(outDir, 'open-phone.png'), 'stale game still');
    const game = {
      url: () => 'https://games.example.test/frame-bootstrap/game/build/index.html',
      evaluate: vi.fn(async (fn: () => unknown) => (String(fn).includes('createElement') ? 'GPU' : true)),
      frameElement: vi.fn(async () => frameElement()),
    };
    const page = {
      goto: vi.fn(async () => ({ ok: () => true })),
      on: vi.fn(),
      frames: vi.fn().mockReturnValueOnce([]).mockReturnValue([game]),
      getByText: vi.fn(() => ({ first: () => ({ isVisible: async () => true }) })),
      url: () => 'https://app.example.test/g/game?build=build',
      evaluate: vi.fn(async () => ({ stddev: 12, changedFraction: null })),
      waitForTimeout: vi.fn(),
      screenshot: vi.fn(async () => Buffer.from('frame')),
      addStyleTag: vi.fn().mockResolvedValue({ evaluate: async () => true }),
    };
    const context = { addCookies: vi.fn(), newPage: vi.fn(async () => page), close: vi.fn() };
    const browser = { newContext: vi.fn(async () => context) } as unknown as Browser;
    const result = await qaOpen(browser, 'https://games.example.test/g/game/build/', {
      outDir,
      timeoutMs: 0,
      app: { url: page.url(), cookie: { name: 'session', value: 'secret', url: 'https://app.example.test' } },
    });
    expect(result.verdict).toBe('fail');
    expect(result.viewports[0]).toMatchObject({ viewport: 'phone', still: '', ttiMs: null, sessionRequired: true });
    expect(result.viewports[0]?.failures).toEqual([expect.stringContaining('storage state is signed out')]);
    expect(result.viewports[1]).toMatchObject({ viewport: 'desktop', still: 'open-desktop.png', failures: [] });
    expect(page.screenshot).toHaveBeenCalledOnce();
    expect(page.screenshot).toHaveBeenCalledWith(expect.objectContaining({ clip: expect.any(Object) }));
    expect(existsSync(join(outDir, 'open-phone.png'))).toBe(false);
    expect(JSON.parse(readFileSync(join(outDir, 'qa-open.json'), 'utf8'))).toEqual(result);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
    vi.useRealTimers();
  }
});

it('does not count a loading cover over a blank hosted frame as game pixels', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'ogm-qa-open-'));
  let isolated = false;
  const element = { ...frameElement(), screenshot: async () => Buffer.from('cover') };
  const game = {
    url: () => 'https://games.example.test/frame-bootstrap/game/build/index.html',
    evaluate: async (fn: () => unknown) => (String(fn).includes('createElement') ? 'GPU' : false),
    frameElement: async () => element,
  };
  const page = {
    goto: async () => ({ ok: () => true }),
    on: vi.fn(),
    frames: () => [game],
    evaluate: async (_fn: () => unknown, { now }: { now: string }) => ({
      stddev: now === Buffer.from('cover').toString('base64') ? 12 : 0,
      changedFraction: null,
    }),
    waitForTimeout: vi.fn(),
    screenshot: async () => Buffer.from(isolated ? 'blank' : 'cover'),
    addStyleTag: async () => {
      isolated = true;
      return {
        evaluate: async (fn: () => unknown) => {
          if (String(fn).includes('.remove()')) isolated = false;
          return true;
        },
      };
    },
  };
  const context = { addCookies: vi.fn(), newPage: async () => page, close: vi.fn() };
  const browser = { newContext: async () => context } as unknown as Browser;
  try {
    const result = await qaOpen(browser, 'https://games.example.test/g/game/build/', {
      outDir,
      viewports: ['desktop'],
      timeoutMs: 0,
      app: {
        url: 'https://app.example.test/g/game?build=build',
        cookie: { name: 'session', value: 'secret', url: 'https://app.example.test' },
      },
    });
    expect(result.verdict).toBe('fail');
    expect(result.viewports[0]).toMatchObject({ readyHook: false, blank: true, ttiMs: null });
    expect(result.viewports[0]?.failures).toContain('blank frame');
    expect(isolated).toBe(false);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
