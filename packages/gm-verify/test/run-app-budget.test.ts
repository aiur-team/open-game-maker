import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Request } from 'playwright';

const openGame = vi.hoisted(() => vi.fn());
vi.mock('../src/browser.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/browser.js')>()),
  launch: async () => ({ close: async () => {} }),
  openGame,
}));
vi.mock('../src/browser-scope.js', () => ({ pageExceededMemory: async () => false }));

import { runVerify } from '../src/run.js';

it('charges authenticated bytes from the parent to the selected build and excludes them from lazy bytes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-app-budget-'));
  const app = 'https://app.example/g/game';
  const prefix = 'https://app.example/api/v1/artifacts/bytes/game/build/';
  const frameUrl = 'https://games.example/frame-bootstrap/game/build/index.html';
  const shared = `/a/${'a'.repeat(64)}.png`;
  const main = { parentFrame: () => null };
  const game = { url: () => frameUrl, parentFrame: () => main };
  const manifestFiles = { 'loaded@2x.png': 60, [shared]: 60, 'lazy.png': 50 };
  const manifest = {
    version: 1,
    tiers: ['mobile'],
    files: Object.fromEntries(Object.entries(manifestFiles).map(([file, bytes]) => [file, { bytes, decoders: [] }])),
    assets: Object.fromEntries(
      Object.keys(manifestFiles).map((file, index) => [
        `asset-${index}`,
        { file: { '*': file }, license: { id: 'fixture', use: 'any' } },
      ]),
    ),
  };
  openGame.mockImplementationOnce(async (_browser, _url, { onRequestFinished }) => {
    const complete = (owner: typeof main | typeof game, url: string, bytes: number) => {
      onRequestFinished({
        url: () => url,
        frame: () => owner,
        sizes: async () => ({ responseBodySize: bytes, responseHeadersSize: 10 }),
      } as Request);
    };
    complete(game, frameUrl, 10);
    complete(main, `${prefix}assets/loaded%402x.png`, 60);
    complete(main, `${prefix}${shared.slice(1)}`, 60);
    complete(main, `${prefix.replace('/build/', '/other/')}assets/lazy.png`, 1000);
    complete(main, `${prefix.replace('app.example', 'other.example')}assets/lazy.png`, 1000);
    return {
      page: {
        url: () => app,
        mainFrame: () => main,
        request: {
          get: async (url: string) => ({ ok: () => url.endsWith('/manifest.json'), json: async () => manifest }),
        },
      },
      game,
      renderer: 'fixture',
      software: true,
      hooks: { exact: true, info: async () => undefined, text: async () => undefined, probes: async () => ({}) },
      close: async () => {},
    };
  });
  try {
    const { report } = await runVerify({
      url: 'http://127.0.0.1:1/',
      outDir: join(root, 'shots'),
      viewport: 'phone',
      frame: 'app',
      app: { url: app, storageState: 'unused' },
      tier: 'mobile',
      budgets: { mobile: { downloadBytes: 100 } },
      software: true,
      slots: { runtimeDir: root },
    });
    expect(report.error).toBeUndefined();
    expect(report.budgets.downloadBytes).toEqual([160, 100, 'over']);
    expect(report.verdict).toBe('fail');
    expect(report.lazyBytes).toBe(50);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
