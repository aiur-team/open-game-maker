import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { gm, tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

// A stand-in `gh` that answers GitHub's visibility for the repository (or fails) and records what it was asked.
function fakeGh(home: string, script: string): { PATH: string; calls: () => string } {
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> ${join(bin, 'calls')}\n${script}\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { PATH: bin, calls: () => readFileSync(join(bin, 'calls'), 'utf8') };
}

function fixtureCheckout(home: string): string {
  const checkout = join(home, 'games', 'fixture-repo');
  mkdirSync(join(checkout, '.aiur'), { recursive: true });
  execFileSync('git', ['init', '-q', checkout]);
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/example/fixture-repo.git']);
  writeFileSync(join(checkout, '.aiur', 'config'), 'server:\n  port: 4011\n');
  return checkout;
}

const registerArgs = [
  'games',
  'register',
  'fixture',
  '--repo',
  'example/fixture-repo',
  '--folder',
  'games/fixture',
  '--title',
  'Fixture',
];

it('registers a checkout and lets publish dry-run find the game', async () => {
  const home = tempDir();
  const checkout = fixtureCheckout(home);
  const gh = fakeGh(home, 'echo private');
  const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toMatchObject({
        slug: 'fixture',
        repo: { owner: 'example', name: 'fixture-repo', path: 'games/fixture' },
        daemon: { port: 4011, checkoutPath: checkout },
        repoVisibility: 'private',
      });
      return new Response(JSON.stringify({ id: 'g-fixture', ownerId: 'u-owner' }), { status: 201 });
    }
    return new Response(
      JSON.stringify({
        game: { id: 'g-fixture', slug: 'fixture', repo: { path: 'games/fixture' } },
        daemon: { checkoutPath: checkout },
        publishedBuild: null,
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  const options = {
    home,
    env: { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000', PATH: gh.PATH },
  };
  const registered = await gm(registerArgs, options);
  expect(registered.err).toEqual([]);
  expect(registered.code).toBe(0);
  expect(registered.out).toContain('registered fixture (owner: u-owner)');
  const dry = await gm(['publish', 'fixture', '--dry-run'], options);
  expect(dry.code).toBe(0);
  expect(dry.out.join('\n')).toContain('games/fixture');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(gh.calls()).toContain('repos/example/fixture-repo');
});

it('refuses a checkout with an overlong game description', async () => {
  const home = tempDir();
  const checkout = fixtureCheckout(home);
  mkdirSync(join(checkout, 'games/fixture'), { recursive: true });
  writeFileSync(join(checkout, 'games/fixture/gm.manifest.json'), JSON.stringify({ description: 'x'.repeat(31) }));
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const result = await gm([...registerArgs, '--repo-visibility', 'private'], { home });
  expect(result.code).toBe(2);
  expect(result.err.join('\n')).toContain('description must be');
  expect(fetchMock).not.toHaveBeenCalled();
});

// The API trusts the registered visibility in the publish rights check, so an unknown one must stop the
// registration rather than fall back to public (#1568).
it('refuses to register when GitHub cannot say whether the repository is private', async () => {
  const home = tempDir();
  fixtureCheckout(home);
  const gh = fakeGh(home, 'echo "HTTP 404: Not Found" >&2; exit 1');
  const fetchMock = vi.fn(async () => new Response('{}', { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  const result = await gm(registerArgs, {
    home,
    env: { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000', PATH: gh.PATH },
  });
  expect(result.code).toBe(2);
  expect(result.err.join('\n')).toContain("cannot read example/fixture-repo's visibility from GitHub: HTTP 404");
  expect(result.err.join('\n')).toContain('--repo-visibility');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('takes --repo-visibility instead of asking GitHub', async () => {
  const home = tempDir();
  fixtureCheckout(home);
  const gh = fakeGh(home, 'echo public');
  let sent: unknown;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 'g-fixture', ownerId: 'u-owner' }), { status: 200 });
    }),
  );
  const env = { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000', PATH: gh.PATH };
  const result = await gm([...registerArgs, '--repo-visibility', 'private'], { home, env });
  expect(result.code).toBe(0);
  expect(sent).toMatchObject({ repoVisibility: 'private' });
  expect(() => gh.calls()).toThrow();
  const invalid = await gm([...registerArgs, '--repo-visibility', 'secret'], { home, env });
  expect(invalid.code).toBe(2);
});

it('registers an imported checkout with a case-insensitive Git suffix', async () => {
  const home = tempDir();
  const checkout = fixtureCheckout(home);
  execFileSync('git', ['-C', checkout, 'remote', 'set-url', 'origin', 'https://github.com/example/fixture-repo.GIT']);
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ id: 'g-fixture', ownerId: 'u-owner' }), { status: 201 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  const env = { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000' };
  const args = registerArgs.map((arg) => (arg === 'games/fixture' ? '.' : arg));
  const result = await gm([...args, '--repo-visibility', 'private'], { home, env });
  expect(result.code).toBe(0);
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('registers a standalone game at the repository root and publishes from that root', async () => {
  const home = tempDir();
  const checkout = fixtureCheckout(home);
  writeFileSync(join(checkout, 'gm.manifest.json'), JSON.stringify({ description: 'x'.repeat(31) }));
  const gh = fakeGh(home, 'echo public');
  const env = { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000', PATH: gh.PATH };
  const args = registerArgs.map((arg) => (arg === 'games/fixture' ? '.' : arg));
  // The root manifest is the game's, so its description is checked there.
  expect((await gm(args, { home, env })).err.join('\n')).toContain('description must be');
  writeFileSync(join(checkout, 'gm.manifest.json'), JSON.stringify({ description: 'A fork' }));
  const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toMatchObject({ repo: { path: '' } });
      return new Response(JSON.stringify({ id: 'g-fixture', ownerId: 'u-owner' }), { status: 201 });
    }
    return new Response(
      JSON.stringify({
        game: { id: 'g-fixture', slug: 'fixture', repo: { path: '' } },
        daemon: { checkoutPath: checkout },
        publishedBuild: null,
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  expect((await gm(args, { home, env })).code).toBe(0);
  const dry = await gm(['publish', 'fixture', '--dry-run'], { home, env });
  expect(dry.err).toEqual([]);
  expect(dry.code).toBe(0);
  const wrong = await gm(
    registerArgs.map((arg) => (arg === 'games/fixture' ? 'src' : arg)),
    { home, env },
  );
  expect(wrong.code).toBe(2);
});

it('registers an OGM overlay as a root game and validates its description', async () => {
  const home = tempDir();
  const checkout = fixtureCheckout(home);
  mkdirSync(join(checkout, 'ogm'));
  writeFileSync(join(checkout, 'package.json'), '{"name":"upstream"}');
  const manifest = join(checkout, 'ogm/gm.manifest.json');
  writeFileSync(manifest, JSON.stringify({ description: 'x'.repeat(31) }));
  const args = registerArgs.map((arg) => (arg === 'games/fixture' ? '.' : arg));
  const env = { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000' };
  const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(JSON.parse(String(init?.body))).toMatchObject({ repo: { path: '' } });
    return new Response(JSON.stringify({ id: 'g-fixture', ownerId: 'u-owner' }), { status: 201 });
  });
  vi.stubGlobal('fetch', fetchMock);
  expect((await gm([...args, '--repo-visibility', 'private'], { home, env })).code).toBe(2);
  expect(fetchMock).not.toHaveBeenCalled();
  writeFileSync(manifest, JSON.stringify({ description: 'A fork' }));
  expect((await gm([...args, '--repo-visibility', 'private'], { home, env })).code).toBe(0);
  expect(fetchMock).toHaveBeenCalledOnce();
});

// Its review rounds would wait without anybody knowing why (#4549).
it('registers a game whose repository the API cannot read, and says what is missing', async () => {
  const home = tempDir();
  fixtureCheckout(home);
  const answer = { id: 'g-fixture', ownerId: 'u-owner', repoAccess: 'denied' };
  vi.stubGlobal('fetch', async () => Response.json(answer, { status: 201 }));
  const registered = await gm([...registerArgs, '--repo-visibility', 'private'], {
    home,
    env: { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000' },
  });
  expect(registered.code).toBe(0);
  expect(registered.err).toEqual([expect.stringMatching(/cannot read the issues of example\/fixture-repo; give it/u)]);
});
