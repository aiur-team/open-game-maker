import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { renderStandaloneTemplate } from '@ogm/game-repo-template';
import { afterEach, expect, it, vi } from 'vitest';
import { gm, tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

// A generated root game, with `.aiur/config` written from its sample the way the Executor supplies it.
function checkout(home: string, origin: string, config: (sample: string) => string): string {
  const dir = join(home, 'games', 'lantern');
  const { files } = renderStandaloneTemplate({
    slug: 'lantern',
    title: 'Lantern',
    repo: 'example/lantern',
    port: 4210,
    pin: {
      sha: 'a'.repeat(40),
      manifest: { scripts: { lint: 'eslint .' } },
      lock: '',
      files: [],
      upstream: { path: '', content: '' },
    },
  });
  for (const file of files) {
    mkdirSync(join(dir, dirname(file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.content);
  }
  const sample = files.find((file) => file.path === '.aiur/config.example')!.content as string;
  writeFileSync(join(dir, '.aiur/config'), config(sample));
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
  return dir;
}

async function register(origin: string, config: (sample: string) => string = (sample) => sample) {
  const home = tempDir();
  const dir = checkout(home, origin, config);
  const fetchMock = vi.fn<typeof fetch>(async () => {
    return new Response(JSON.stringify({ id: 'g-lantern', ownerId: 'u-owner' }), { status: 201 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const result = await gm(
    [
      ...['games', 'register', 'lantern', '--repo', 'example/lantern', '--folder', '.'],
      ...['--title', 'Lantern', '--checkout', dir, '--repo-visibility', 'private'],
    ],
    { home, env: { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000' } },
  );
  return { result, fetchMock, dir };
}

it('registers a generated root game with its repository, root path and configured port', async () => {
  const { result, fetchMock, dir } = await register('https://github.com/example/lantern.git');
  expect(result.err).toEqual([]);
  expect(result.code).toBe(0);
  expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toMatchObject({
    slug: 'lantern',
    repo: { owner: 'example', name: 'lantern', path: '' },
    daemon: { port: 4210, checkoutPath: dir },
    repoVisibility: 'private',
  });
});

it.each([
  ['a mismatched origin', 'https://github.com/example/other.git', (sample: string) => sample],
  [
    'an invalid port',
    'https://github.com/example/lantern.git',
    (sample: string) => sample.replace('port: 4210', 'port: 70000'),
  ],
])('refuses %s before registration', async (_name, origin, config) => {
  const { result, fetchMock } = await register(origin, config);
  expect(result.code).not.toBe(0);
  expect(fetchMock).not.toHaveBeenCalled();
});
