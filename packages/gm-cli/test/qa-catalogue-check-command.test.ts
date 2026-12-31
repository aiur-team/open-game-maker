import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { EXIT, type GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/catalogue-check.js';
import { CatalogueBrowseHttpError } from '../src/qa-catalogue-browse.js';

const { checkCatalogueBrowse, launchWebkit } = vi.hoisted(() => ({
  checkCatalogueBrowse: vi.fn(),
  launchWebkit: vi.fn(),
}));
vi.mock('@ogm/gm-verify', () => ({ launchWebkit }));
vi.mock('../src/qa-catalogue-browse.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/qa-catalogue-browse.js')>()),
  checkCatalogueBrowse,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ['forbidden owner browse', EXIT.timeout],
  ['decoded fallback art', EXIT.failed],
] as const)('keeps regular audit coverage when the phone check finds %s', async (problem, expected) => {
  const app = 'https://app.example.test';
  const envDir = mkdtempSync(join(tmpdir(), 'qa-catalogue-command-'));
  try {
    writeFileSync(join(envDir, 'api.env'), `OGM_APP_ORIGIN=${app}\n`);
    writeFileSync(join(envDir, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=regular\n');
    writeFileSync(
      join(envDir, 'qa-health-owner.env'),
      'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=owner\n',
    );
    const ctx: GmContext = {
      cwd: envDir,
      assetsRoot: null,
      skillsDir: null,
      config: { verifySoftwareGl: true, verifyQueue: true },
      json: false,
      limit: 10,
      fields: null,
      out: vi.fn(),
      err: vi.fn(),
      emit() {},
      blobRoot: null,
      blocklistFile: null,
      env: { OGM_ENV_DIR: envDir, OGM_QA_ROOT: envDir },
    };
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === `${app}/ogm-build.json`) return Response.json({ sha: 'a'.repeat(40) });
      if (url === `${app}/api/catalog/identity`)
        return Response.json({ generation: 'current', version: 'api', startedAtMs: 1 });
      throw new Error(`Unexpected QA request ${url}`);
    });
    const get = vi.fn(async (url: string) => {
      if (problem === 'forbidden owner browse') return { ok: () => false, status: () => 404 };
      return {
        ok: () => true,
        json: async () => ({
          assets: [
            { id: 'sample', title: 'Sample', kind: new URL(url).searchParams.get('kind'), previews: { clip: 'c' } },
          ],
          nextCursor: null,
        }),
      };
    });
    const control = { waitFor: vi.fn().mockResolvedValue(undefined), click: vi.fn() };
    const playback = vi.fn();
    const page = {
      on: vi.fn(),
      isClosed: () => false,
      route: vi.fn(),
      unroute: vi.fn(),
      goto: vi.fn(),
      waitForResponse: vi.fn().mockResolvedValue({ ok: () => true, json: async () => ({ id: 'sample' }) }),
      locator: () => ({ first: () => ({ filter: () => control }) }),
      getByRole: () => control,
      waitForFunction: playback,
    };
    const context = {
      on: vi.fn(),
      addCookies: vi.fn(),
      newPage: vi.fn().mockResolvedValue(page),
      request: { get },
      close: vi.fn(),
    };
    launchWebkit.mockResolvedValue({
      newContext: vi.fn().mockResolvedValue(context),
      isConnected: () => true,
      close: vi.fn().mockResolvedValue(undefined),
    });
    if (problem === 'forbidden owner browse') {
      checkCatalogueBrowse.mockRejectedValue(new CatalogueBrowseHttpError('catalogue browse', 403));
    } else {
      checkCatalogueBrowse.mockResolvedValue({ before: 2, after: 1, models: 1, missingCovers: ['Visual'] });
    }

    const origin = { app: 'https://APP.EXAMPLE.TEST:443/' };
    expect(await command.run(ctx, [], { ...origin, 'browse-only': true })).toBe(expected);
    expect(ctx.out).not.toHaveBeenCalledWith(expect.stringContaining('Phone catalogue browse: ok'));
    expect(get).not.toHaveBeenCalled();

    expect(await command.run(ctx, [], origin)).toBe(EXIT.failed);
    expect(context.addCookies).toHaveBeenLastCalledWith([expect.objectContaining({ value: 'regular' })]);
    expect(get).toHaveBeenCalledWith(`${app}/api/catalog/assets?use=all&limit=100&kind=sprite`, expect.anything());
    if (problem === 'forbidden owner browse') {
      expect(ctx.err).toHaveBeenCalledWith('Sprites: reading the catalogue failed: catalogue request returned 404');
    } else {
      expect(playback).toHaveBeenCalledTimes(3);
      expect(ctx.out).toHaveBeenCalledWith('Voices: ok');
    }
  } finally {
    rmSync(envDir, { recursive: true, force: true });
  }
});
