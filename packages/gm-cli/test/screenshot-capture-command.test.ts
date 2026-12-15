import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GmContext } from '../src/command.js';

const sha = 'a'.repeat(40);
const build = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const app = { url: 'https://app.test/g/blobs', cookie: { name: 'n', value: 'v', url: 'https://app.test' } };
const opened: { url: string; app: unknown }[] = [];

vi.mock('../src/commands/publish/index.js', () => ({
  hostEnv: () => ({ OGM_INTERNAL_TOKEN: 't', OGM_API_PORT: 1, OGM_GAMES_ORIGIN: 'https://games.test' }),
  request: async () => ({ status: 200, body: JSON.stringify({ build: { id: build, gitSha: sha } }) }),
}));
vi.mock('../src/qa-hosted.js', () => ({ hostedBuild: () => app }));
vi.mock('../src/qa.js', () => ({ withBrowser: (_ctx: unknown, run: (browser: null) => unknown) => run(null) }));
vi.mock('@ogm/gm-verify', () => ({
  qaOpen: async (_browser: unknown, url: string, options: { outDir: string; viewports: string[]; app: unknown }) => {
    opened.push({ url, app: options.app });
    for (const view of options.viewports) writeFileSync(join(options.outDir, `open-${view}.png`), view);
    return {
      verdict: 'pass',
      viewports: options.viewports.map((view) => ({ viewport: view, still: `open-${view}.png`, failures: [] })),
    };
  },
}));

const dir = mkdtempSync(join(tmpdir(), 'capture-command-'));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('gm qa screenshot-capture', () => {
  it('boots the build inside the app shell, since a build opened on its own never starts', async () => {
    const { command } = await import('../src/commands/qa/screenshot-capture.js');
    const ctx = { cwd: dir, env: {}, out: () => {} } as unknown as GmContext;
    await command.run(ctx, ['blobs', build, sha], { out: 'shots' });
    expect(opened).toEqual([{ url: `https://games.test/g/blobs/${build}/`, app }]);
  });
});
