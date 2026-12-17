import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/screenshot-capture.js';
import { SCREENSHOT_VIEWS } from '../src/screenshot-freshness.js';
import { ScreenshotSessionError } from '../src/screenshot-host-capture.js';

const { screenshotGame, opened, browserSession } = vi.hoisted(() => ({
  screenshotGame: vi.fn(),
  opened: vi.fn(),
  browserSession: { rejected: false },
}));
vi.mock('../src/screenshot-live.js', () => ({ screenshotGame }));
vi.mock('../src/qa.js', () => ({ withBrowser: (_ctx: unknown, run: (browser: null) => unknown) => run(null) }));
vi.mock('@ogm/gm-verify', () => ({
  qaOpen: async (_browser: unknown, url: string, options: { outDir: string; viewports: string[]; app: unknown }) => {
    opened(url, options.app, options.viewports);
    if (browserSession.rejected) return { verdict: 'fail', viewports: [{ sessionRequired: true }] };
    for (const view of options.viewports) writeFileSync(join(options.outDir, `open-${view}.png`), view);
    writeFileSync(join(options.outDir, 'qa-open.json'), '{}');
    return {
      verdict: 'pass',
      viewports: options.viewports.map((view) => ({ viewport: view, still: `open-${view}.png`, failures: [] })),
    };
  },
}));

const sha = 'a'.repeat(40);
const build = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const gameId = 'g_blobs-registration-id';
const releaseId = 'rel_example';
const original = {
  gameId,
  visibility: 'listed',
  releaseState: 'released',
  build: { id: build, gitSha: sha, releaseId },
};
let dir: string;
let ctx: GmContext;
const fetchGame = vi.fn();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'capture-command-'));
  ctx = { cwd: dir, env: { OGM_ENV_DIR: dir }, out: () => {} } as unknown as GmContext;
  writeFileSync(join(dir, 'api.env'), 'OGM_GAMES_ORIGIN=https://games.test\nOGM_APP_ORIGIN=https://app.test\n');
  writeFileSync(join(dir, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=n\nOGM_QA_SESSION_COOKIE=v\n');
  writeFileSync(join(dir, 'qa-health-player.env'), 'OGM_QA_SESSION_COOKIE_NAME=n\nOGM_QA_SESSION_COOKIE=player\n');
  screenshotGame.mockReset().mockResolvedValue(original);
  opened.mockClear();
  browserSession.rejected = false;
  fetchGame.mockReset().mockImplementation(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchGame);
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('gm qa screenshot-capture', () => {
  it('opens the published release in the signed-in app without restoring or writing player saves', async () => {
    await command.run(ctx, ['blobs', build, sha], { out: 'shots' });
    expect(fetchGame).toHaveBeenCalledWith(
      `https://app.test/api/v1/games/${gameId}`,
      expect.objectContaining({ headers: { cookie: 'n=player' }, redirect: 'manual' }),
    );
    expect(opened).toHaveBeenCalledWith(
      `https://games.test/g/${gameId}/${build}/`,
      {
        url: `https://app.test/g/${gameId}?mode=play&test=1&fresh=1`,
        cookie: { name: 'n', value: 'player', url: 'https://app.test' },
        waitForLoading: true,
      },
      SCREENSHOT_VIEWS,
    );
    const root = join(dir, 'shots', 'blobs');
    const captured = join(root, readFileSync(join(root, 'current'), 'utf8').trim());
    expect(JSON.parse(readFileSync(join(captured, 'screenshots.json'), 'utf8'))).toMatchObject({
      slug: 'blobs',
      buildId: build,
      sha,
      releaseId,
    });
    expect(existsSync(join(captured, 'qa-open.json'))).toBe(false);
  });

  it('keeps the previous capture when the serving release changes during the browser run', async () => {
    await command.run(ctx, ['blobs', build, sha], { out: 'shots' });
    const pointer = join(dir, 'shots', 'blobs', 'current');
    const previous = readFileSync(pointer, 'utf8');
    screenshotGame
      .mockResolvedValueOnce(original)
      .mockResolvedValueOnce({ ...original, build: { ...original.build, releaseId: 'rel_rollback' } });
    await expect(command.run(ctx, ['blobs', build, sha], { out: 'shots' })).rejects.toThrow(
      'the serving build changed during screenshot capture',
    );
    expect(readFileSync(pointer, 'utf8')).toBe(previous);
  });

  it('reports a missing session before opening the browser', async () => {
    rmSync(join(dir, 'qa-health-player.env'));
    await expect(command.run(ctx, ['blobs', build, sha], { out: 'shots' })).rejects.toBeInstanceOf(
      ScreenshotSessionError,
    );
    expect(opened).not.toHaveBeenCalled();
  });

  it('requests session renewal when the app API rejects the cookie before opening the browser', async () => {
    fetchGame.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(command.run(ctx, ['blobs', build, sha], { out: 'shots' })).rejects.toBeInstanceOf(
      ScreenshotSessionError,
    );
    expect(opened).not.toHaveBeenCalled();
  });

  it('reports an unavailable private game before opening the browser', async () => {
    screenshotGame.mockResolvedValue({ ...original, visibility: 'private', releaseState: 'coming_soon' });
    fetchGame.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(command.run(ctx, ['blobs', build, sha], { out: 'shots' })).rejects.toThrow(
      'QA maker could not open game details (HTTP 404)',
    );
    expect(fetchGame).toHaveBeenCalledWith(
      `https://app.test/api/v1/games/${gameId}`,
      expect.objectContaining({ headers: { cookie: 'n=v' } }),
    );
    expect(opened).not.toHaveBeenCalled();
  });

  it('omits credential values from transport errors', async () => {
    fetchGame.mockRejectedValue(new TypeError('invalid Cookie header: n=player'));
    await expect(command.run(ctx, ['blobs', build, sha], { out: 'shots' })).rejects.toThrow(
      /^could not reach signed-in game details$/,
    );
    expect(opened).not.toHaveBeenCalled();
  });

  it('reports a locally unexpired session rejected by the app', async () => {
    browserSession.rejected = true;
    await expect(command.run(ctx, ['blobs', build, sha], { out: 'shots' })).rejects.toBeInstanceOf(
      ScreenshotSessionError,
    );
    expect(existsSync(join(dir, 'shots', 'blobs', 'current'))).toBe(false);
  });
});
