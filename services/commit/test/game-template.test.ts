import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameRepoTemplateSource } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';

import { GitHubRequestError } from '../src/github-request.js';
import { createGame } from '../src/ops/create-game.js';
import { DefaultTemplateSource, withGameTemplates } from '../src/template-source.js';
import { contextWith, fakeRequest } from './helpers.js';

const sha = '123456789abc'.padEnd(40, '0');
const short = sha.slice(0, 12);
const version = `0.0.0-core.${short}`;
const sdkPath = `vendor/core/${short}/gm-sdk.tgz`;
const contractsPath = `vendor/core/${short}/ogm-contracts.tgz`;
const sdk = `file:${sdkPath}`;
const contracts = `file:${contractsPath}`;
const integrity = `sha512-${Buffer.alloc(64, 1).toString('base64')}`;
const pin = {
  v: 1,
  core: {
    sha,
    ref: 'main',
    source: 'https://github.com/its-everdred/open-game-maker',
    packages: {
      '@gm/sdk': { version, file: sdkPath, integrity, bytes: 1000 },
      '@ogm/contracts': { version, file: contractsPath, integrity, bytes: 1000 },
    },
  },
};

const locked = (specifier: string, version = specifier) => ({ specifier, version });
const vite = (specifier: string) => `${specifier}(@types/node@26.6.6)`;
const vitest = (specifier: string) => `5.0.5(@types/node@26.6.6)(vite@${vite(specifier)})`;

// A reduced instance lock models the two Vite/SDK/Vitest peer contexts seen in the repaired QA and 3D games.
function importer(engine: '2d' | '3d') {
  const viteVersion = engine === '2d' ? '8.3.5' : '7.3.7';
  return {
    dependencies: {
      '@gm/sdk': locked(`file:../../${sdkPath}`, `${sdk}(vitest@${vitest(viteVersion)})`),
      '@ogm/contracts': locked(`file:../../${contractsPath}`, contracts),
      ...(engine === '2d' ? { phaser: locked('4.2.1') } : { three: locked('0.186.1') }),
      zod: locked('4.6.7'),
    },
    devDependencies: {
      '@playwright/test': locked('1.64.1'),
      '@types/node': locked('26.6.6'),
      ...(engine === '3d' ? { '@types/three': locked('0.186.0') } : {}),
      typescript: locked('6.0.3'),
      vite: locked(viteVersion, vite(viteVersion)),
      vitest: locked('5.0.5', vitest(viteVersion)),
    },
  };
}

const instanceLock = {
  lockfileVersion: '9.0',
  settings: { autoInstallPeers: true, excludeLinksFromLockfile: false },
  overrides: { [`@gm/sdk@${version}`]: sdk, [`@ogm/contracts@${version}`]: contracts },
  importers: {
    '.': {},
    'games/other-2d': importer('2d'),
    'games/other-3d': importer('3d'),
  },
  packages: {
    [`@gm/sdk@${sdk}`]: { resolution: { integrity, tarball: sdk }, peerDependencies: { vitest: '*' } },
    [`@ogm/contracts@${contracts}`]: { resolution: { integrity, tarball: contracts } },
    ...Object.fromEntries(
      [
        'phaser@4.2.1',
        'three@0.186.1',
        'zod@4.6.7',
        '@playwright/test@1.64.1',
        '@types/node@26.6.6',
        '@types/three@0.186.0',
        'typescript@6.0.3',
      ].map((key) => [key, { resolution: { integrity } }]),
    ),
    'vite@7.3.7': { resolution: { integrity }, peerDependencies: { '@types/node': '*' } },
    'vite@8.3.5': { resolution: { integrity }, peerDependencies: { '@types/node': '*' } },
    'vitest@5.0.5': { resolution: { integrity }, peerDependencies: { '@types/node': '*', vite: '*' } },
  },
  snapshots: {
    [`@ogm/contracts@${contracts}`]: {},
    ...Object.fromEntries(
      [
        'phaser@4.2.1',
        'three@0.186.1',
        'zod@4.6.7',
        '@playwright/test@1.64.1',
        '@types/node@26.6.6',
        '@types/three@0.186.0',
        'typescript@6.0.3',
      ].map((key) => [key, {}]),
    ),
    ...Object.fromEntries(
      ['7.3.7', '8.3.5'].flatMap((viteVersion) => [
        [`@gm/sdk@${sdk}(vitest@${vitest(viteVersion)})`, { dependencies: { vitest: vitest(viteVersion) } }],
        [`vite@${vite(viteVersion)}`, { dependencies: { '@types/node': '26.6.6' } }],
        [`vitest@${vitest(viteVersion)}`, { dependencies: { vite: vite(viteVersion), '@types/node': '26.6.6' } }],
      ]),
    ),
  },
};

const metadata: Record<string, string> = {
  'vendor/core.json': JSON.stringify(pin),
  'pnpm-lock.yaml': stringify(instanceLock),
};

type CoreArchive = { path: string; sha: string; original: Buffer; response: Buffer };

function instanceRequest(
  files: Record<string, string | undefined> = metadata,
  mergeHead = 'main-1',
  archive?: CoreArchive,
) {
  let main = 'main-1';
  return fakeRequest((call) => {
    if (call.route.endsWith('/git/ref/{ref}')) return { object: { sha: main } };
    if (call.route.endsWith('/git/commits/{commit_sha}'))
      return { tree: { sha: `base-${call.parameters.commit_sha}` } };
    if (call.route.endsWith('/git/trees/{tree_sha}')) return { truncated: false, tree: [] };
    if (call.route.endsWith('/contents/{path}')) {
      expect(call.parameters.ref).toBe(main);
      if (archive && call.parameters.path === `vendor/core/${short}`) {
        return [{ path: archive.path, sha: archive.sha, type: 'file', size: archive.original.length }];
      }
      const content = files[String(call.parameters.path)];
      if (content === undefined) throw new GitHubRequestError('not found', 404);
      return { encoding: 'base64', content: Buffer.from(content).toString('base64') };
    }
    if (call.route.endsWith('/git/blobs/{file_sha}') && archive) {
      expect(call.parameters.file_sha).toBe(archive.sha);
      return { encoding: 'base64', content: archive.response.toString('base64') };
    }
    if (call.route.endsWith('/git/trees')) return { sha: `tree-${call.parameters.base_tree}` };
    if (call.route.endsWith('/git/commits')) return { sha: `commit-${(call.parameters.parents as string[])[0]}` };
    if (call.route === 'POST /repos/{owner}/{repo}/pulls') return { number: 7, title: 'Add game castle-game' };
    if (call.route === 'PATCH /repos/{owner}/{repo}/git/refs/{ref}' && call.parameters.ref === 'heads/main') {
      expect(call.parameters.force).toBe(false);
      if (main !== mergeHead) {
        main = mergeHead;
        throw new GitHubRequestError('Update is not a fast forward', 422);
      }
      return { object: { sha: call.parameters.sha } };
    }
    return {};
  });
}

const source = new GameRepoTemplateSource();
const asked: (string | undefined)[] = [];
// The pin names no real commit, so the starter of this checkout stands in for the one of `sha`.
const templates = withGameTemplates(
  {
    render: (templateRef, context, coreSha) => {
      asked.push(coreSha);
      return source.render(templateRef, context);
    },
  },
  new DefaultTemplateSource(),
);

describe('create_game with the game-repo template', () => {
  it.each(['2d', '3d', 'multiplayer'] as const)(
    'commits a %s game and its importer without skills and creates the game label',
    async (engine) => {
      const { request, calls } = instanceRequest();
      const result = await createGame(
        {
          kind: 'create_game',
          gameId: 'g1',
          slug: 'castle-game',
          templateRef: `game-${engine}@1`,
          visibility: 'private',
        },
        contextWith(request, { templates }),
      );
      expect(result).toEqual({ ok: true, sha: 'commit-main-1' });
      // A starter of another commit may not fit the packages the game gets (#5211).
      expect(asked.at(-1)).toBe(sha);

      const tree = calls.find((call) => call.route.endsWith('/git/trees'))!.parameters.tree as {
        path: string;
        mode: string;
        content: string;
      }[];
      expect(calls.filter((call) => call.route.endsWith('/git/blobs'))).toHaveLength(0);
      const folder = 'games/castle-game';
      expect(tree.some((entry) => /\/(?:\.claude|\.codex|\.agents)\/skills(?:\/|$)/u.test(entry.path))).toBe(false);
      expect(tree.some((entry) => entry.path.includes('node_modules'))).toBe(false);
      expect(tree.length).toBeLessThan(100);
      expect(tree.find((entry) => entry.path === `${folder}/AGENTS.md`)!.mode).toBe('100644');
      // The workflow belongs to the instance repository, so it never lands inside a game's folder.
      expect(tree.some((entry) => entry.path.includes('/.github/'))).toBe(false);
      const manifestText = tree.find((entry) => entry.path === `${folder}/package.json`)!.content;
      const manifest = JSON.parse(manifestText);
      expect(manifestText).not.toContain('workspace:');
      expect(manifest).toMatchObject({
        name: '@game/castle-game',
        dependencies: {
          '@gm/sdk': `file:../../${sdkPath}`,
          '@ogm/contracts': `file:../../${contractsPath}`,
        },
      });
      const tsconfig = JSON.parse(tree.find((entry) => entry.path === `${folder}/tsconfig.json`)!.content);
      expect(tsconfig.references ?? []).toEqual([]);
      const lock = parse(tree.find((entry) => entry.path === 'pnpm-lock.yaml')!.content);
      expect(lock).toEqual({
        ...instanceLock,
        importers: { ...instanceLock.importers, [folder]: importer(engine === 'multiplayer' ? '2d' : engine) },
      });

      const labels = calls.filter((call) => call.route === 'POST /repos/{owner}/{repo}/labels');
      expect(labels.map((call) => call.parameters.name)).toEqual(['game:castle-game']);
      expect(calls.find((call) => call.route.endsWith('/git/commits'))?.parameters.message).toContain(
        `Game-Folder: ${folder}`,
      );
      expect(calls.some((call) => call.route.endsWith('/pulls/{pull_number}/merge'))).toBe(false);
    },
  );

  it('keeps the built-in default ref', async () => {
    const rendered = await templates.render('default', { gameId: 'g1', owner: 'alice', visibility: 'private' });
    expect(rendered.files.map((file) => file.path)).toContain('README.md');
  });
});

describe('create_game with an invalid or stale instance lock', () => {
  it.each(['vendor/core.json', 'pnpm-lock.yaml'])('refuses to create a game without %s', async (path) => {
    const { request, calls } = instanceRequest({ ...metadata, [path]: undefined });
    await expect(
      createGame(
        { kind: 'create_game', gameId: 'g1', slug: 'castle-game', templateRef: 'game-2d@1', visibility: 'private' },
        contextWith(request, { templates }),
      ),
    ).resolves.toMatchObject({ ok: false, verdict: { reasons: [{ code: 'denylist' }] } });
    expect(calls.every((call) => call.route.startsWith('GET '))).toBe(true);
  });

  it('refuses a core pin without the required SDK archive', async () => {
    const { request, calls } = instanceRequest({
      ...metadata,
      'vendor/core.json': JSON.stringify({ ...pin, core: { ...pin.core, packages: {} } }),
    });
    await expect(
      createGame(
        { kind: 'create_game', gameId: 'g1', slug: 'castle-game', templateRef: 'game-2d@1', visibility: 'private' },
        contextWith(request, { templates }),
      ),
    ).resolves.toMatchObject({ ok: false });
    expect(calls.every((call) => call.route.startsWith('GET '))).toBe(true);
  });

  it('refuses a game whose core this host has no starter of, before it writes anything', async () => {
    const { request, calls } = instanceRequest();
    await expect(
      createGame(
        { kind: 'create_game', gameId: 'g1', slug: 'castle-game', templateRef: 'game-2d@1', visibility: 'private' },
        contextWith(request, { templates: new GameRepoTemplateSource() }),
      ),
    ).resolves.toMatchObject({ ok: false, verdict: { reasons: [{ code: 'denylist' }] } });
    expect(calls.every((call) => call.route.startsWith('GET '))).toBe(true);
  });

  it('refuses to merge a lockfile that has a broken resolution in another game', async () => {
    const snapshots = { ...instanceLock.snapshots };
    delete snapshots['three@0.186.1'];
    const { request, calls } = instanceRequest({
      ...metadata,
      'pnpm-lock.yaml': stringify({ ...instanceLock, snapshots }),
    });
    await expect(
      createGame(
        { kind: 'create_game', gameId: 'g1', slug: 'castle-game', templateRef: 'game-2d@1', visibility: 'private' },
        contextWith(request, { templates }),
      ),
    ).resolves.toMatchObject({ ok: false });
    expect(calls.every((call) => call.route.startsWith('GET '))).toBe(true);
  });

  it('rebuilds the prepared importer before merging if main changed during creation', async () => {
    const { request, calls } = instanceRequest(metadata, 'main-2');
    await expect(
      createGame(
        { kind: 'create_game', gameId: 'g1', slug: 'castle-game', templateRef: 'game-2d@1', visibility: 'private' },
        contextWith(request, { templates }),
      ),
    ).resolves.toEqual({ ok: true, sha: 'commit-main-2' });
    const trees = calls.filter((call) => call.route.endsWith('/git/trees'));
    expect(trees.map(({ parameters }) => parameters.base_tree)).toEqual(['base-main-1', 'base-main-2']);
    const updates = calls.filter(
      (call) => call.route === 'PATCH /repos/{owner}/{repo}/git/refs/{ref}' && call.parameters.ref === 'heads/main',
    );
    expect(updates.map(({ parameters }) => parameters.sha)).toEqual(['commit-main-1', 'commit-main-2']);
    expect(calls.some((call) => call.route.endsWith('/pulls/{pull_number}/merge'))).toBe(false);
  });
});

function firstGameFixture(corrupt: boolean) {
  const work = mkdtempSync(join(tmpdir(), 'ogm-first-game-test-'));
  let bytes: Buffer;
  try {
    mkdirSync(join(work, 'package'));
    writeFileSync(join(work, 'package', 'package.json'), JSON.stringify({ name: '@gm/sdk', version }));
    const tar = join(work, 'gm-sdk.tgz');
    execFileSync('tar', ['-czf', tar, '-C', work, 'package']);
    bytes = readFileSync(tar);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const response = Buffer.from(bytes);
  if (corrupt) response[0] = response[0]! ^ 1;
  const archive = { path: sdkPath, sha: createHash('sha1').update(bytes).digest('hex'), original: bytes, response };
  const inventory = {
    ...pin,
    core: {
      ...pin.core,
      packages: {
        '@gm/sdk': {
          version,
          file: sdkPath,
          bytes: bytes.length,
          integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
        },
      },
    },
  };
  const files = {
    'vendor/core.json': JSON.stringify(inventory),
    'pnpm-lock.yaml': stringify({ lockfileVersion: '9.0', settings: instanceLock.settings, importers: { '.': {} } }),
    'pnpm-workspace.yaml': stringify({ packages: ['games/*'] }),
  };
  return instanceRequest(files, 'main-1', archive);
}

const firstGameTemplate = {
  async render() {
    return {
      files: [{ path: 'package.json', content: JSON.stringify({ dependencies: { '@gm/sdk': 'workspace:*' } }) }],
      labels: [],
      requiredChecks: [],
    };
  },
};

describe('create_game in an instance without an existing game importer', () => {
  it('resolves its first importer and adds the core override in the same commit', async () => {
    const { request, calls } = firstGameFixture(false);
    await expect(
      createGame(
        { kind: 'create_game', gameId: 'g1', slug: 'castle-game', templateRef: 'game-2d@1', visibility: 'private' },
        contextWith(request, { templates: firstGameTemplate }),
      ),
    ).resolves.toEqual({ ok: true, sha: 'commit-main-1' });
    const tree = calls.find((call) => call.route.endsWith('/git/trees'))!.parameters.tree as {
      path: string;
      content: string;
    }[];
    const workspace = parse(tree.find((entry) => entry.path === 'pnpm-workspace.yaml')!.content);
    const lock = parse(tree.find((entry) => entry.path === 'pnpm-lock.yaml')!.content);
    expect(workspace.overrides).toEqual({ [`@gm/sdk@${version}`]: sdk });
    expect(lock.overrides).toEqual(workspace.overrides);
    expect(lock.importers).toEqual({
      '.': {},
      'games/castle-game': { dependencies: { '@gm/sdk': locked(`file:../../${sdkPath}`, sdk) } },
    });
    expect(lock.packages[`@gm/sdk@${sdk}`].resolution.integrity).toMatch(/^sha512-/u);
    expect(lock.snapshots[`@gm/sdk@${sdk}`]).toEqual({});
    expect(tree.find((entry) => entry.path === 'games/castle-game/package.json')?.content).toContain(
      '@game/castle-game',
    );
    expect(calls.filter((call) => call.route.endsWith('/git/commits'))).toHaveLength(1);
  }, 120_000);

  it('refuses a vendored archive with bytes that do not match the inventory', async () => {
    const { request, calls } = firstGameFixture(true);
    await expect(
      createGame(
        { kind: 'create_game', gameId: 'g1', slug: 'castle-game', templateRef: 'game-2d@1', visibility: 'private' },
        contextWith(request, { templates: firstGameTemplate }),
      ),
    ).resolves.toMatchObject({ ok: false });
    expect(calls.some((call) => call.route.endsWith('/git/blobs/{file_sha}'))).toBe(true);
    expect(calls.every((call) => call.route.startsWith('GET '))).toBe(true);
  });
});
