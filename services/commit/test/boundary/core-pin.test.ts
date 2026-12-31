import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { corePinRecord, writeCorePinRecord } from '@ogm/game-repo-template/core-pin-record';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';

import { BoundaryChecker } from '../../src/boundary/checker.js';
import { runBoundaryPoll, SeenPullHeads } from '../../src/boundary/poller.js';
import { withVerifiedPins } from '../../src/boundary/vendored-pins.js';
import { checkLocalBoundary } from '../../src/boundary/local.js';
import { RealBoundaryGate } from '../../src/publish-gate/gate.js';
import { contextWith } from '../helpers.js';
import { committedGitTree, committedPullRequest, readGit } from '../publish-gate/git-tree-fixture.js';

type Layout = 'root' | 'overlay';
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const integrityOf = (content: string | Buffer) => `sha512-${createHash('sha512').update(content).digest('base64')}`;
const ZOD = integrityOf('zod');
const SHA = '4f1c'.repeat(10);
const NEXT_SHA = '9be2'.repeat(10);
const TOKEN = `ghp_${'x'.repeat(25)}`;

/** The shape a render vendors for one core commit, with opaque archives in place of the real ones. */
function vendoredCore(sha: string, build = 'main') {
  const folder = `vendor/core/${sha.slice(0, 12)}`;
  const archives = [
    ['@gm/sdk', 'gm-sdk'],
    ['@ogm/contracts', 'ogm-contracts'],
    ['ogm-shim-kit', 'ogm-shim-kit'],
  ].map(([name, file]) => ({
    name: name!,
    path: `${folder}/${file}.tgz`,
    // Over the size that makes undeclared binary bytes an asset, like the real SDK and contracts archives.
    content: Buffer.from(`\0${name} ${build} ${sha}`.padEnd(33 * 1024)),
  }));
  const packages = Object.fromEntries(
    archives.slice(0, 2).map(({ name, path, content }) => [name, { file: path, integrity: integrityOf(content) }]),
  );
  const pin = `${JSON.stringify({ v: 1, core: { sha, packages } }, null, 2)}\n`;
  return {
    sha,
    folder,
    archives,
    files: [
      ...archives.map(({ path, content }) => ({ path, content })),
      { path: 'vendor/core.json', content: pin },
      { path: `${folder}/core.json`, content: pin },
    ],
  };
}
type Core = ReturnType<typeof vendoredCore>;

function lockfile({ archives }: Core) {
  const local = Object.fromEntries(archives.map(({ name, path }) => [name, `file:${path}`]));
  const dependencies = { zod: '4.6.7', ...local };
  return {
    manifest: JSON.stringify({ dependencies }),
    lock: stringify({
      lockfileVersion: '9.0',
      overrides: { '@gm/sdk': local['@gm/sdk'], '@ogm/contracts': local['@ogm/contracts'] },
      importers: {
        '.': {
          dependencies: Object.fromEntries(
            Object.entries(dependencies).map(([name, version]) => [name, { specifier: version, version }]),
          ),
        },
      },
      packages: {
        ...Object.fromEntries(
          archives.map(({ name, path, content }) => [
            `${name}@file:${path}`,
            { resolution: { integrity: integrityOf(content), tarball: `file:${path}` } },
          ]),
        ),
        'zod@4.6.7': { resolution: { integrity: ZOD } },
      },
      snapshots: {
        ...Object.fromEntries(archives.map(({ name, path }) => [`${name}@file:${path}`, {}])),
        'zod@4.6.7': {},
      },
    }),
  };
}

function standalone(layout: Layout) {
  const root = mkdtempSync(join(tmpdir(), 'core-pin-'));
  roots.push(root);
  const checkout = join(root, 'game');
  const corePins = join(root, 'home', 'core-pins');
  const blocklistFile = join(root, 'blocklist.txt');
  writeFileSync(blocklistFile, '');
  const prefix = layout === 'overlay' ? 'ogm/' : '';
  const path = (file: string) => join(checkout, prefix + file);
  const write = (file: string, content: string | Buffer) => {
    mkdirSync(dirname(path(file)), { recursive: true });
    writeFileSync(path(file), content);
  };
  const git = (...args: string[]) =>
    readGit(checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args)
      .toString()
      .trim();
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  mkdirSync(join(checkout, '.github/workflows'), { recursive: true });
  writeFileSync(join(checkout, '.github/workflows/ci.yml'), 'name: ci\n');
  if (layout === 'overlay') {
    mkdirSync(join(checkout, 'game'));
    writeFileSync(join(checkout, 'game/main.lua'), 'return {}\n');
  }
  git('init', '-q');
  const install = (core: Core) => {
    rmSync(path('vendor'), { recursive: true, force: true });
    for (const file of core.files) write(file.path, file.content);
    const { manifest, lock } = lockfile(core);
    write('package.json', manifest);
    write('pnpm-lock.yaml', lock);
    write('gm.manifest.json', '{}\n');
    write('assets.lock.json', JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [] }));
    return commit();
  };
  const record = (core: Core) => writeCorePinRecord(corePins, corePinRecord(core.sha, core.files));

  const registryFetch = vi.fn<typeof fetch>(async (url) => {
    expect(String(url)).toBe('https://registry.npmjs.org/zod/4.6.7');
    return new Response(JSON.stringify({ name: 'zod', version: '4.6.7', dist: { integrity: ZOD } }));
  });
  const services = (request: ReturnType<typeof committedGitTree>['request']) => ({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    corePins,
    registryFetch,
  });
  /** The release verdict, from the hosted gate and from `gm publish --check`, which must agree. */
  const release = async (gamePath = '') => {
    const { sha, request } = committedGitTree(checkout, 'HEAD');
    const hosted = await new RealBoundaryGate(services(request)).evaluate({
      kind: 'release',
      gameId: 'g_alpha',
      repository: { owner: 'owner', name: 'repo', visibility: 'private' },
      sha,
      gamePath,
    });
    const local = await checkLocalBoundary({
      checkout,
      ref: sha,
      gamePath,
      visibility: 'private',
      blocklistFile,
      profileNames: [],
      corePins,
      registryFetch,
    });
    expect(local.verdict).toEqual(hosted);
    return hosted;
  };
  /** The checks the pull request checker posts for one head. */
  const pull = async (base: string, head = 'HEAD') => {
    const { headSha, request, calls } = committedPullRequest(checkout, base, head);
    const posted = () =>
      calls
        .filter(({ route }) => route.startsWith('POST') && route.endsWith('/check-runs'))
        .map(({ parameters }) => ({ conclusion: parameters.conclusion, text: JSON.stringify(parameters.output) }));
    const checked = new BoundaryChecker(services(request)).check({
      repository: { owner: 'owner', name: 'repo', visibility: 'private' },
      pull: { number: 1, draft: false, headSha },
      games: [{ gameId: 'g_alpha', path: '' }],
    });
    return { checked, posted };
  };
  return { checkout, corePins, path, write, commit, install, record, registryFetch, release, pull, services };
}
type Game = ReturnType<typeof standalone>;

const core = vendoredCore(SHA);
const [sdk] = core.archives as [Core['archives'][number]];
const oneByteOff = (content: Buffer) => {
  const changed = Buffer.from(content);
  changed[changed.length - 1]! ^= 1;
  return changed;
};

const attacks: [string, (game: Game) => void, RegExp][] = [
  [
    'an archive one byte off',
    (game) => game.write(sdk.path, oneByteOff(sdk.content)),
    /gm-sdk\.tgz does not match the host build of core 4f1c4f1c4f1c/u,
  ],
  [
    'a forgery whose archives, pin and lock all agree with each other',
    (game) => game.install(vendoredCore(SHA, 'forged')),
    /this host has not built this core pin from core main; record it with gm games core-pin/u,
  ],
  [
    'an extra file beside the archives',
    (game) => game.write(`${core.folder}/notes.txt`, 'note'),
    /notes\.txt is not in the host build/u,
  ],
  [
    'an extra archive elsewhere under vendor/core',
    (game) => game.write('vendor/core/gm-sdk.tgz', sdk.content),
    /vendor\/core\/gm-sdk\.tgz is not in the host build/u,
  ],
  [
    'a verified archive copied outside vendor/core',
    (game) => game.write('vendor/gm-sdk.tgz', sdk.content),
    /file type not allowed in a game repository/u,
  ],
  ['a missing archive', (game) => rmSync(game.path(sdk.path)), /gm-sdk\.tgz from the host build .* is missing/u],
  [
    'a link in place of an archive',
    (game) => {
      rmSync(game.path(sdk.path));
      symlinkSync('ogm-contracts.tgz', game.path(sdk.path));
    },
    /gm-sdk\.tgz must be a regular file/u,
  ],
  [
    'a secret inside the pin file',
    (game) => game.write('vendor/core.json', `${JSON.stringify({ token: TOKEN })}\n`),
    /token-like string at line 1/u,
  ],
  [
    'a secret in a file beside the pin file',
    (game) => game.write('vendor/notes.json', `${JSON.stringify({ token: TOKEN })}\n`),
    /token-like string at line 1/u,
  ],
  [
    'a random string in place of a package digest',
    (game) => game.write('pnpm-lock.yaml', lockfile(core).lock.replace(ZOD, integrityOf('a hidden key'))),
    /high-entropy string at line/u,
  ],
  [
    'a random string in place of an archive digest',
    (game) => game.write('pnpm-lock.yaml', lockfile(core).lock.replace(integrityOf(sdk.content), integrityOf('key'))),
    /high-entropy string at line/u,
  ],
  [
    'an undeclared picture',
    (game) => game.write('public/hero.png', Buffer.alloc(32 * 1024 + 1, 65)),
    /asset bytes are not in assets\.lock\.json/u,
  ],
  [
    'an address in a game file',
    (game) => game.write('src/note.ts', '// write to someone@example.co.uk\n'),
    /personal information/u,
  ],
];

describe.each<Layout>(['root', 'overlay'])('a standalone game with a vendored core (%s layout)', (layout) => {
  it('is releasable once this host has recorded its own build of the pin', async () => {
    const game = standalone(layout);
    game.install(core);
    const refused = await game.release();
    expect(refused.allowed).toBe(false);
    expect(refused.reasons).toContainEqual({
      code: 'rights',
      path: layout === 'overlay' ? 'ogm/vendor/core.json' : 'vendor/core.json',
      detail: 'this host has not built this core pin from core main; record it with gm games core-pin',
    });
    game.record(core);
    expect(await game.release()).toEqual({ allowed: true, reasons: [] });
  });

  it('passes the pull request that adds it, and the one that moves it to another recorded core', async () => {
    const game = standalone(layout);
    const empty = game.commit();
    const added = game.install(core);
    const next = vendoredCore(NEXT_SHA);
    const moved = game.install(next);
    game.record(core);
    const first = await game.pull(empty, added);
    await first.checked;
    expect(first.posted()).toEqual([expect.objectContaining({ conclusion: 'success' })]);

    const unrecorded = await game.pull(added, moved);
    await unrecorded.checked;
    expect(unrecorded.posted()).toEqual([
      { conclusion: 'failure', text: expect.stringContaining('gm games core-pin') as string },
    ]);
    game.record(next);
    const bump = await game.pull(added, moved);
    await bump.checked;
    expect(bump.posted()).toEqual([expect.objectContaining({ conclusion: 'success' })]);
  });

  it.each(attacks)('refuses %s, in a release and in a pull request', async (_name, attack, reason) => {
    const game = standalone(layout);
    game.record(core);
    const base = game.install(core);
    attack(game);
    if (readGit(game.checkout, 'status', '--porcelain').length > 0) game.commit();
    const verdict = await game.release();
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons.map(({ detail }) => detail).join('\n')).toMatch(reason);
    const { checked, posted } = await game.pull(base);
    await checked;
    expect(posted()).toEqual([{ conclusion: 'failure', text: expect.stringMatching(reason) as string }]);
  });

  it('gives no verdict while the host records or the registry are unusable', async () => {
    const game = standalone(layout);
    const base = game.commit();
    game.install(core);
    game.record(core);
    const pending = async (error: RegExp, name: string) => {
      expect(await game.release().catch((thrown: Error) => thrown.name)).toBe(name);
      const { checked, posted } = await game.pull(base);
      await expect(checked).rejects.toThrow(error);
      expect(posted()).toEqual([]);
    };
    game.registryFetch.mockRejectedValue(new Error('offline'));
    await pending(/npm registry unavailable/u, 'RegistryUnavailableError');
    chmodSync(join(game.corePins, readdirSync(game.corePins)[0]!), 0o644);
    await pending(/mode 0600/u, 'HostPinRecordError');
  });
});

it('reads host evidence only for a standalone game', async () => {
  const game = standalone('root');
  game.record(core);
  for (const file of core.files) game.write(`games/alpha/${file.path}`, file.content);
  game.write('games/alpha/assets.lock.json', JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [] }));
  game.commit();
  const verdict = await game.release('games/alpha');
  expect(verdict.reasons.map(({ detail }) => detail)).toContain('file type not allowed in a game repository');
  expect(game.registryFetch).not.toHaveBeenCalled();
  const files = core.files.map(({ path, content }) => ({
    path,
    status: 'added' as const,
    mode: '100644',
    bytes: Buffer.byteLength(content),
    sha256: createHash('sha256').update(content).digest('hex'),
    binary: false,
  }));
  const input = { files, mode: 'tree' } as unknown as Parameters<typeof withVerifiedPins>[0];
  expect(withVerifiedPins({ ...input, gamePath: '' }, game).verifiedPinFiles?.size).toBe(files.length);
  expect(withVerifiedPins({ ...input, gamePath: 'games/alpha' }, game).verifiedPinFiles).toBeUndefined();
});

it('refuses a vendored core in a service write, which carries no host evidence', async () => {
  const game = standalone('root');
  game.record(core);
  game.install(core);
  const { headSha: sha, request } = committedPullRequest(game.checkout, 'HEAD', 'HEAD');
  const verdict = await new RealBoundaryGate(game.services(request)).evaluate({
    kind: 'update_asset_allowlist',
    gameId: 'g_alpha',
    repository: { owner: 'owner', name: 'repo', visibility: 'private' },
    sha,
    gamePath: '',
    files: [
      {
        path: 'vendor/core.json',
        content: core.files.find(({ path }) => path === 'vendor/core.json')!.content.toString(),
      },
    ],
  });
  expect(verdict.reasons).toContainEqual({
    code: 'rights',
    path: 'vendor/core.json',
    detail: 'the vendored core was not verified by the host',
  });
});

describe('a core update opened before the host recorded that core', () => {
  /** One service watching one open pull request; GitHub shows the check that was posted last. */
  function watched(
    game: Game,
    base: string,
    posted: { conclusion: string; output: { title: string; summary: string; text: string } }[],
  ) {
    const { headSha, request: read, calls } = committedPullRequest(game.checkout, base, 'HEAD');
    const request = (async (route: string, parameters: Record<string, unknown>) => {
      if (route.endsWith('/pulls')) return { data: [{ number: 1, draft: false, head: { sha: headSha } }] };
      if (route.startsWith('GET') && route.endsWith('/check-runs'))
        return {
          data: { check_runs: posted.slice(-1).map((run) => ({ ...run, name: 'ogm/boundary', status: 'completed' })) },
        };
      if (route.startsWith('POST') && route.endsWith('/check-runs')) posted.push(parameters as never);
      return read(route, parameters);
    }) as typeof read;
    const services = game.services(request);
    const checker = new BoundaryChecker(services);
    const seen = new SeenPullHeads();
    const log = vi.fn();
    const active = [{ gameId: 'g_alpha', owner: 'owner', name: 'repo', visibility: 'private' as const, path: '' }];
    const poll = async () => {
      await runBoundaryPoll({
        api: { activeRepositories: async () => active },
        app: services.app,
        check: (checked) => checker.check(checked),
        log,
        seen,
      });
      expect(log).not.toHaveBeenCalled();
    };
    return { poll, calls };
  }

  it('is refused with that reason first, and passes by itself once the host has the record', async () => {
    const game = standalone('overlay');
    const base = game.commit();
    game.install(core);
    const posted: Parameters<typeof watched>[2] = [];
    const { poll, calls } = watched(game, base, posted);
    await poll();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ conclusion: 'failure', output: { title: expect.stringMatching(/^Waiting/u) } });
    expect(posted[0]!.output.summary.split('\n')[0]).toContain('gm games core-pin');

    const spent = calls.length;
    await poll();
    expect([posted.length, calls.length]).toEqual([1, spent]);

    game.record(core);
    await poll();
    await poll();
    expect(posted.map(({ conclusion }) => conclusion)).toEqual(['failure', 'success']);
  });

  it('stays refused when its archives differ from the recorded build', async () => {
    const game = standalone('overlay');
    const base = game.commit();
    game.install(core);
    game.write(sdk.path, oneByteOff(sdk.content));
    game.commit();
    const posted: Parameters<typeof watched>[2] = [];
    const { poll } = watched(game, base, posted);
    await poll();
    game.record(core);
    await poll();
    await poll();
    expect(posted.map(({ conclusion }) => conclusion)).toEqual(['failure', 'failure']);
    expect(posted[1]!.output.text).toMatch(/does not match the host build/u);
  });
});
