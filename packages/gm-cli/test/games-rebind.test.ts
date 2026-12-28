import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/games/rebind.js';

const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFileSync: execFile,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  execFile.mockReset();
});

it('saves a read-only preview and applies only after verifying saved target details', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-rebind-cli-'));
  try {
    mkdirSync(join(root, '.aiur'));
    writeFileSync(join(root, '.aiur/config'), 'server:\n  port: 4102\n');
    const from = {
      game: {
        id: 'g_fixture',
        repo: { owner: 'example', name: 'games', path: 'games/fixture' },
        repoVisibility: 'public',
      },
      daemon: { port: 4101, checkoutPath: '/fixture/games', unit: 'source', envFile: '/fixture/source.env' },
    };
    const to = { port: 4102, checkoutPath: root, unit: 'new', envFile: '/fixture/new.env' };
    execFile.mockImplementation((command) => (command === 'git' ? 'https://github.com/example/new.git' : 'private'));
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.body) return Response.json(from);
      const { apply, expectedTarget, ...plan } = JSON.parse(String(init.body));
      if (apply) expect(expectedTarget).toEqual({ daemonKey: 'new', daemon: to });
      const access = apply ? {} : { repoAccess: 'denied' };
      return Response.json({ slug: 'fixture', plan, daemonKey: 'new', daemon: to, applied: apply, ...access });
    });
    vi.stubGlobal('fetch', fetch);
    const out = vi.fn();
    const ctx: GmContext = {
      cwd: root,
      assetsRoot: null,
      skillsDir: null,
      config: { verifySoftwareGl: false, verifyQueue: false },
      env: { OGM_INTERNAL_TOKEN: 'fixture-internal-token', OGM_API_PORT: '4222' },
      home: root,
      json: true,
      limit: 100,
      fields: null,
      out,
      err: vi.fn(),
      emit: vi.fn(),
      blobRoot: null,
      blocklistFile: null,
    };
    await expect(
      command.run(ctx, ['fixture'], {
        repo: 'example/new',
        folder: '.',
        checkout: root,
        apply: false,
      }),
    ).resolves.toBe(0);
    // Said by the preview, before the game moves (#4549).
    expect(ctx.err).toHaveBeenCalledWith(expect.stringContaining('cannot read the issues of example/new'));
    expect(fetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'POST']);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({
      gameId: 'g_fixture',
      expected: { repo: from.game.repo, daemon: from.daemon, repoVisibility: 'public' },
      target: {
        repo: { owner: 'example', name: 'new', path: '' },
        daemon: { checkoutPath: root, port: 4102 },
        repoVisibility: 'private',
      },
      apply: false,
    });
    writeFileSync(join(root, 'preview.json'), out.mock.calls[0]?.[0]);
    await expect(command.run(ctx, ['fixture'], { apply: true })).rejects.toThrow(/saved preview/u);
    expect(fetch).toHaveBeenCalledTimes(2);

    writeFileSync(join(root, '.aiur/config'), 'server:\n  port: 4200\n');
    await expect(command.run(ctx, ['fixture'], { apply: true, plan: 'preview.json' })).rejects.toThrow(
      /changed since preview/u,
    );
    expect(fetch).toHaveBeenCalledTimes(2);

    writeFileSync(join(root, '.aiur/config'), 'server:\n  port: 4102\n');
    await expect(command.run(ctx, ['fixture'], { apply: true, plan: 'preview.json' })).resolves.toBe(0);
    expect(JSON.parse(String(fetch.mock.calls[2]?.[1]?.body))).toMatchObject({ gameId: 'g_fixture', apply: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
