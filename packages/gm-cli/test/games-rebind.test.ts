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

type Access = Record<'issues' | 'botWrite' | 'app', 'ok' | 'missing' | 'unknown'>;
const ready: Access = { issues: 'ok', botWrite: 'ok', app: 'ok' };
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A move of a game to example/new, whose API finds `access` there and refuses to apply while any of it is missing. */
function move(access: Access) {
  const root = mkdtempSync(join(tmpdir(), 'ogm-rebind-cli-'));
  roots.push(root);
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
    const { apply, expectedTarget, allowMissingAccess, ...plan } = JSON.parse(String(init.body));
    if (apply) expect(expectedTarget).toEqual({ daemonKey: 'new', daemon: to });
    if (apply && !allowMissingAccess && Object.values(access).includes('missing'))
      return Response.json({ error: 'rebind_access_missing', details: { access } }, { status: 409 });
    return Response.json({ slug: 'fixture', plan, daemonKey: 'new', daemon: to, applied: apply, access });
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
  const preview = () =>
    command.run(ctx, ['fixture'], { repo: 'example/new', folder: '.', checkout: root, apply: false });
  return { root, from, fetch, out, ctx, preview };
}

it('saves a read-only preview and applies only after verifying saved target details', async () => {
  const { root, from, fetch, out, ctx, preview } = move(ready);
  await expect(preview()).resolves.toBe(0);
  expect(ctx.err).not.toHaveBeenCalled();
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
});

it.each([
  ['issues', 'cannot read the issues of example/new'],
  ['botWrite', 'the bot account has no write access to example/new'],
  ['app', 'the GitHub App is not installed on example/new'],
])('names missing access (%s) in the preview and refuses to apply without the flag (#4569)', async (what, named) => {
  const access = { ...ready, [what]: 'missing' };
  const { root, out, ctx, preview } = move(access);
  await expect(preview()).resolves.toBe(0);
  expect(ctx.err).toHaveBeenCalledTimes(1);
  expect(ctx.err).toHaveBeenCalledWith(expect.stringContaining(named));
  expect(JSON.parse(out.mock.calls[0]?.[0])).toMatchObject({ applied: false, access });
  writeFileSync(join(root, 'preview.json'), out.mock.calls[0]?.[0]);

  const apply = { apply: true, plan: 'preview.json' };
  const refused = command.run(ctx, ['fixture'], apply);
  await expect(refused).rejects.toThrow(named);
  await expect(refused).rejects.toThrow('--allow-missing-access');
  await expect(command.run(ctx, ['fixture'], { ...apply, 'allow-missing-access': true })).resolves.toBe(0);
});

it('says what could not be checked, and still applies', async () => {
  const { root, out, ctx, preview } = move({ issues: 'ok', botWrite: 'unknown', app: 'unknown' });
  await expect(preview()).resolves.toBe(0);
  expect(vi.mocked(ctx.err).mock.calls.flat()).toEqual([
    expect.stringMatching(/could not check .*bot account.* example\/new/u),
    expect.stringMatching(/could not check .*GitHub App.* example\/new/u),
  ]);
  writeFileSync(join(root, 'preview.json'), out.mock.calls[0]?.[0]);
  await expect(command.run(ctx, ['fixture'], { apply: true, plan: 'preview.json' })).resolves.toBe(0);
});
