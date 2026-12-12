import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import type { DesignDoc } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';
import { hostedAssetTarget, isGameEntry, isGameFile, openShell } from '../app-capture/open-shell.js';

it('preserves frame options and maps shared build assets to their host root', () => {
  const base = 'https://games.example/g/game/build/';
  const request = 'https://app.example/api/v1/artifacts/bytes/game/build/';
  expect(hostedAssetTarget(base, `${request}index.html?frameObserver=2&entryAudio=hold`, 'build').href).toBe(
    `${base}index.html?frameObserver=2&entryAudio=hold`,
  );
  const file = `${'a'.repeat(64)}.js`;
  expect(hostedAssetTarget(base, `${request}a/${file}`, 'build').href).toBe(`https://games.example/a/${file}`);
  expect(() => hostedAssetTarget(base, `${request}index.html?token=secret`, 'build')).toThrow();
  expect(() => hostedAssetTarget(base, `${request}other.js?frameObserver=2`, 'build')).toThrow();
});

it.each([true, false])('opens hosted builds with a private session (enforced: %s)', async (requireAuthenticated) => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-hosted-test-'));
  try {
    const credentialFile = join(dir, 'session.json');
    writeFileSync(credentialFile, JSON.stringify({ name: 'session', value: 'secret', url: 'https://app.example' }), {
      mode: 0o600,
    });
    const legacyBuild = `https://games.example/d/game/abc/${'x'.repeat(43)}/`;
    const selectedUrl = requireAuthenticated
      ? 'https://games.example/frame-bootstrap/game/abc/index.html'
      : `${legacyBuild}index.html`;
    const selectedFrame = {
      url: () => selectedUrl,
      isDetached: () => false,
    };
    const on = vi.fn();
    const page = {
      on,
      goto: vi.fn(async () => {
        const listener = on.mock.calls.find(([event]) => event === 'console')?.[1];
        const emit = (url: string, text: string) =>
          listener?.({ type: () => 'error', location: () => ({ url }), text: () => text });
        emit(`${legacyBuild}assets/game.js`, `Game asset error at ${legacyBuild}assets/game.js`);
        emit(legacyBuild.replace('/abc/', '/other/') + 'assets/game.js', 'Unselected build error');
        emit(legacyBuild.replace('games.example', 'elsewhere.example') + 'assets/game.js', 'Foreign error');
        emit(`https://games.example/a/${'a'.repeat(64)}.js`, 'Shared asset error');
        emit('blob:null/1234', 'Opaque script error');
        emit('https://app.example/assets/app.js', 'App shell error');
      }),
      locator: vi.fn(() => ({
        waitFor: vi.fn(),
        elementHandle: vi.fn(async () => ({ contentFrame: async () => selectedFrame })),
      })),
      waitForFunction: vi.fn(async () => ({ jsonValue: async () => 'ready' })),
    };
    const context = {
      exposeBinding: vi.fn(),
      addInitScript: vi.fn(),
      addCookies: vi.fn(),
      newPage: vi.fn(async () => page),
      close: vi.fn(),
    };
    const browser = { newContext: vi.fn(async () => context) } as unknown as Browser;
    const result = await openShell(browser, {
      game: {
        url: 'https://app.example/g/game?build=abc',
        credentialFile,
        gamesOrigin: 'https://games.example',
        requireAuthenticated,
      },
      server: { url: 'http://127.0.0.1:10000/' },
      web: '/unused',
      design: {} as DesignDoc,
      title: '',
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      seed: 7,
      gameConsole: true,
    });
    expect(page.locator).toHaveBeenCalledWith('.game-frame iframe');
    expect(context.addCookies).toHaveBeenCalledWith([{ name: 'session', value: 'secret', url: 'https://app.example' }]);
    expect(page.goto).toHaveBeenCalledWith('https://app.example/g/game?build=abc&seed=7&test=1');
    expect(JSON.stringify(page.goto.mock.calls)).not.toContain('secret');
    expect(result.errors).toEqual([
      ...(requireAuthenticated
        ? []
        : ['console: Game asset error at https://games.example/d/game/abc/<redacted>/assets/game.js']),
      'console: Shared asset error',
      'console: Opaque script error',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('attributes game console errors to the selected build and opaque game scripts', () => {
  const expected = { origin: 'https://games.example', gameId: 'game', build: 'build' };
  expect(isGameFile('blob:null/1234', expected)).toBe(true);
  expect(isGameFile('https://games.example/frame-bootstrap/game/build/index.html', expected)).toBe(true);
  expect(isGameFile('https://games.example/frame-bootstrap/game/other/index.html', expected)).toBe(false);
  expect(isGameFile('blob:https://app.example/1234', expected)).toBe(false);
  expect(isGameFile('https://app.example/assets/app.js', expected)).toBe(false);
  expect(isGameFile('https://app.example/frame-bootstrap/game/build/index.html', expected)).toBe(false);
});

it('accepts only the selected build at the configured games origin', () => {
  const expected = { origin: 'https://games.example', gameId: 'game', build: 'abc' };
  expect(isGameEntry('https://games.example/frame-bootstrap/game/abc/index.html?capture=1', expected)).toBe(true);
  expect(isGameEntry('https://other.example/frame-bootstrap/game/abc/index.html', expected)).toBe(false);
  expect(isGameEntry('https://games.example/frame-bootstrap/other/abc/index.html', expected)).toBe(false);
  expect(isGameEntry('https://games.example/frame-bootstrap/game/other/index.html', expected)).toBe(false);
  const grant = 'x'.repeat(43);
  const staged = { ...expected, allowLegacy: true };
  expect(isGameEntry(`https://games.example/d/game/abc/${grant}/index.html`, staged)).toBe(true);
  expect(isGameEntry(`https://games.example/d/game/abc/${grant}/index.html`, expected)).toBe(false);
  expect(isGameEntry(`https://other.example/d/game/abc/${grant}/index.html`, staged)).toBe(false);
  expect(isGameEntry(`https://games.example/d/game/other/${grant}/index.html`, staged)).toBe(false);
});
