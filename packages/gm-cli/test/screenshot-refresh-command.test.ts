import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { GmContext } from '../src/command.js';
import { command as check } from '../src/commands/qa/screenshot-check.js';
import { command } from '../src/commands/qa/screenshot-refresh.js';
import { captureScreenshots } from '../src/screenshot-freshness.js';

const id = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const gitSha = 'a'.repeat(40);
const releaseId = 'release-1';
const transport = vi.hoisted(() => ({ request: vi.fn(), capture: vi.fn() }));
vi.mock('../src/commands/publish/index.js', () => ({
  hostEnv: () => ({ OGM_INTERNAL_TOKEN: 't', OGM_API_PORT: 1 }),
  request: transport.request,
}));
vi.mock('../src/screenshot-host-capture.js', () => ({
  captureHostedScreenshot: transport.capture,
  ScreenshotSessionError: class extends Error {},
}));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.resetAllMocks();
});

it('recaptures only eligible games whose private evidence is stale and flags an older marketing slot', async () => {
  const root = mkdtempSync(join(tmpdir(), 'screenshot-refresh-'));
  roots.push(root);
  const sha256 = createHash('sha256').update('old image').digest('hex');
  writeFileSync(join(root, 'site.png'), 'old image');
  writeFileSync(
    join(root, 'screenshots.json'),
    JSON.stringify({
      captureGames: ['house-of-loki', 'unavailable-game'],
      images: { 'site.png': { sha256, builds: { blobs: 'old', private: null } } },
    }),
  );
  transport.request.mockImplementation(async (url: string) => {
    const slug = url.split('/').at(-1);
    if (slug === 'unavailable-game') return { status: 404, body: '' };
    return {
      status: 200,
      body: JSON.stringify({
        game: { id: `g_${slug}` },
        build: { id: 'draft', gitSha: 'b'.repeat(40) },
        servingBuild: { id, gitSha, releaseId },
        visibility: slug === 'blobs' ? 'listed' : 'private',
        releaseState: slug === 'house-of-loki' ? 'coming_soon' : 'released',
      }),
    };
  });
  transport.capture.mockImplementation(async (_ctx, out, slug, _game, build) => {
    await captureScreenshots(
      out,
      slug,
      build.id,
      build.gitSha,
      async (dir, views) => {
        const viewports = views.map((viewport) => {
          const still = `open-${viewport}.png`;
          writeFileSync(join(dir, still), viewport);
          return { viewport, still, failures: [] };
        });
        return { verdict: 'pass', viewports };
      },
      build.releaseId,
    );
  });
  const ctx = { cwd: root, err: vi.fn(), out: vi.fn() } as unknown as GmContext;
  const flags = { out: 'private-captures', inventory: 'screenshots.json' };
  expect(await command.run(ctx, [], flags)).toBe(1);
  expect(ctx.err).toHaveBeenCalledWith('site.png: does not match the serving blobs build');
  expect(ctx.err).toHaveBeenCalledWith('unavailable-game: no serving build for private screenshot capture');
  expect(transport.capture).toHaveBeenCalledWith(
    ctx,
    join(root, flags.out),
    'blobs',
    'g_blobs',
    { id, gitSha, releaseId },
    true,
  );
  expect(transport.capture).toHaveBeenCalledWith(
    ctx,
    join(root, flags.out),
    'house-of-loki',
    'g_house-of-loki',
    { id, gitSha, releaseId },
    false,
  );
  expect(await command.run(ctx, [], flags)).toBe(1);
  expect(transport.capture).toHaveBeenCalledTimes(2);
  expect(await check.run(ctx, [], { inventory: flags.inventory })).toBe(1);
  writeFileSync(
    join(root, flags.inventory),
    JSON.stringify({
      images: {
        'site.png': { sha256, builds: { blobs: id }, buildShas: { blobs: gitSha }, releaseIds: { blobs: releaseId } },
      },
    }),
  );
  expect(await check.run(ctx, [], { inventory: flags.inventory })).toBe(0);
});
