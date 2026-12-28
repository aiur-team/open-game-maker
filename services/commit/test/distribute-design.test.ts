import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { foldDesignFiles, gmBuildArtifacts, sceneryEntityId } from '../../../packages/sdk/src/vite/index.js';
import type { GameManifest } from '@ogm/contracts';
import { distributeDesign } from '../src/ops/distribute-design.js';
import { foldDesign } from '../src/ops/fold-design.js';
import { contextWith, fakeRequest } from './helpers.js';

const repository = {
  owner: 'owner',
  name: 'repo',
  visibility: 'private' as const,
  path: 'games/castle',
  slug: 'castle',
};

describe('distributeDesign', () => {
  it('keeps existing globals in their source file and produces a buildable design directory', async () => {
    const original = { schemaVersion: 1, globals: { dungeon: { floors: 2 } }, entities: {} };
    const effective = {
      schemaVersion: 1,
      globals: { dungeon: { floors: 3 }, weather: 'rain' },
      entities: {},
      metadata: { imported: true },
    };
    const { request, calls } = fakeRequest((call) => {
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}'))
        return {
          truncated: false,
          tree: [{ path: 'games/castle/design/level.json', type: 'blob', mode: '100644', sha: 'blob' }],
        };
      if (call.route.endsWith('/git/blobs/{file_sha}'))
        return { encoding: 'base64', content: Buffer.from(JSON.stringify(original)).toString('base64') };
      if (call.route.endsWith('/git/trees')) return { sha: 'new-tree' };
      if (call.route.endsWith('/git/commits')) return { sha: 'new-commit' };
      if (call.route.endsWith('/git/refs/{ref}')) return {};
      throw new Error(call.route);
    });
    expect(
      await foldDesign(
        {
          kind: 'fold_design',
          gameId: 'game',
          base: 'base',
          files: [{ path: 'design/design.json', content: JSON.stringify(effective) }],
        },
        contextWith(request, {}, repository),
      ),
    ).toEqual({ ok: true, sha: 'new-commit' });
    const files = calls.find((call) => call.route.endsWith('/git/trees'))!.parameters.tree as {
      path: string;
      content: string;
    }[];
    const dir = mkdtempSync(join(tmpdir(), 'fold-design-'));
    try {
      mkdirSync(join(dir, 'design'));
      writeFileSync(join(dir, 'design/level.json'), JSON.stringify(original));
      for (const file of files) writeFileSync(join(dir, file.path.slice('games/castle/'.length)), file.content);
      expect(foldDesignFiles(join(dir, 'design'))).toEqual({
        schemaVersion: effective.schemaVersion,
        globals: effective.globals,
        entities: effective.entities,
      });
      // Exercise a complete Vite build of a game that imports its original design file.
      const manifest = readFileSync(join(process.cwd(), '../../packages/contracts/fixtures/game.v1.json'), 'utf8');
      const sdk = pathToFileURL(resolve(process.cwd(), '../../packages/sdk/dist/vite/index.js')).href;
      writeFileSync(
        join(dir, 'assets.lock.json'),
        JSON.stringify({ version: 1, family: 'pixel-art', pov: 'side', assets: [] }),
      );
      writeFileSync(join(dir, 'index.html'), '<script type="module" src="/main.js"></script>');
      writeFileSync(
        join(dir, 'main.js'),
        "import level from './design/level.json'; document.body.textContent = JSON.stringify(level.globals);",
      );
      writeFileSync(
        join(dir, 'vite.config.mjs'),
        `import { gmBuildArtifacts } from ${JSON.stringify(sdk)}; export default { plugins: [gmBuildArtifacts({ manifest: ${manifest}, designDir: ${JSON.stringify(join(dir, 'design'))} })] };`,
      );
      execFileSync(
        'pnpm',
        ['--filter', '@gm/sdk', 'exec', 'vite', 'build', dir, '--config', join(dir, 'vite.config.mjs')],
        { cwd: resolve(process.cwd(), '../..'), stdio: 'pipe' },
      );
      expect(JSON.parse(readFileSync(join(dir, 'dist/design/design.json'), 'utf8')).globals.dungeon).toEqual({
        floors: 3,
      });
      expect(JSON.parse(files.find((file) => file.path.endsWith('level.json'))!.content).globals.dungeon).toEqual({
        floors: 3,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * Blobs builds from design/game/ (its vite config's designDir) and keeps mocks, an array file and symlinks in design/.
   * Reading design/ failed every Blobs release with "invalid design file: design/code-credits.json" (og#1641).
   */
  function nestedDesignTree(viteConfig: string) {
    const level = { schemaVersion: 1, globals: { speed: 1 }, entities: {} };
    const blobs: Record<string, string> = {
      vite: viteConfig,
      level: JSON.stringify(level),
      spawns: JSON.stringify([{ at: 1 }]),
    };
    return fakeRequest((call) => {
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}'))
        return {
          truncated: false,
          tree: [
            { path: 'games/castle/vite.config.ts', type: 'blob', mode: '100644', sha: 'vite' },
            { path: 'games/castle/design/game/level.json', type: 'blob', mode: '100644', sha: 'level' },
            { path: 'games/castle/design/spawns.json', type: 'blob', mode: '100644', sha: 'spawns' },
            { path: 'games/castle/design/code-credits.json', type: 'blob', mode: '120000', sha: 'link' },
          ],
        };
      if (call.route.endsWith('/git/blobs/{file_sha}')) {
        const content = blobs[call.parameters.file_sha as string];
        if (content === undefined) throw new Error(`read ${String(call.parameters.file_sha)}`);
        return { encoding: 'base64', content: Buffer.from(content).toString('base64') };
      }
      throw new Error(call.route);
    });
  }

  it("distributes over the folder the game's vite config folds, not design/", async () => {
    const { request } = nestedDesignTree(
      "plugins: [gmBuildArtifacts({ manifest, designDir: fileURLToPath(new URL('./design/game/', import.meta.url)) })]",
    );
    const files = await distributeDesign(request, repository, 'base', {
      schemaVersion: 1,
      globals: { speed: 2, fresh: true },
      entities: {},
    });
    expect(files.map(({ path, content }) => [path, JSON.parse(content).globals])).toEqual([
      ['games/castle/design/game/level.json', { speed: 2 }],
      ['games/castle/design/game/design.json', { fresh: true }],
    ]);
  });

  it('leaves a design file whose content did not change, whatever order the artifact gives its keys', async () => {
    const level = { schemaVersion: 1, globals: { solo: { version: 'solo-v1', modes: { endless: 0 } } }, entities: {} };
    const { request } = fakeRequest((call) => {
      if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (call.route.endsWith('/git/trees/{tree_sha}'))
        return {
          truncated: false,
          tree: [{ path: 'games/castle/design/level.json', type: 'blob', mode: '100644', sha: 'level' }],
        };
      if (call.route.endsWith('/git/blobs/{file_sha}'))
        return { encoding: 'base64', content: Buffer.from(JSON.stringify(level)).toString('base64') };
      throw new Error(call.route);
    });
    const reordered = {
      schemaVersion: 1,
      entities: {},
      globals: { solo: { modes: { endless: 0 }, version: 'solo-v1' } },
    };
    expect(await distributeDesign(request, repository, 'base', reordered)).toEqual([]);
    const edited = { ...reordered, globals: { solo: { modes: { endless: 1 }, version: 'solo-v1' } } };
    expect((await distributeDesign(request, repository, 'base', edited)).map(({ path }) => path)).toEqual([
      'games/castle/design/level.json',
    ]);
  });

  it('refuses a designDir it cannot read rather than folding into the wrong folder', async () => {
    const { request } = nestedDesignTree('designDir: resolve(root, "design/game"),');
    await expect(
      distributeDesign(request, repository, 'base', { schemaVersion: 1, globals: {}, entities: {} }),
    ).rejects.toThrow('vite.config.ts: designDir is not one literal ./<folder>/ URL');
  });

  it('refuses two designDir URLs, such as a commented-out old one, rather than guess', async () => {
    const { request } = nestedDesignTree(
      "// designDir: fileURLToPath(new URL('./old/', import.meta.url)),\ndesignDir: fileURLToPath(new URL('./design/game/', import.meta.url)),",
    );
    await expect(
      distributeDesign(request, repository, 'base', { schemaVersion: 1, globals: {}, entities: {} }),
    ).rejects.toThrow('designDir is not one literal');
  });
});

it('rebuilds a published design with edited scenery', async () => {
  const { sceneryToDesign } = await import('../../../packages/sdk/src/scenery/design.js');
  const assetId = 't1:example/tree@1';
  const scene = {
    version: 1 as const,
    items: [
      {
        id: 'oak',
        assetId,
        position: [1, 0, 2] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        layer: 'back' as const,
      },
    ],
    terrain: [],
    lighting: 'night',
    camera: { position: [0, 5, 5] as [number, number, number], target: [0, 0, 0] as [number, number, number], zoom: 1 },
  };
  const lock = {
    version: 1,
    family: 'pixel-art',
    pov: 'side',
    assets: [
      {
        id: assetId,
        sha256: 'a'.repeat(64),
        path: 'tree.glb',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        credit: {
          pack: 'example',
          title: 'Example',
          licenseSource: 'fixture',
          attribution: 'none required',
          source: { label: 'fixture' },
        },
        added: '2026-11-01',
      },
    ],
  };
  const original = { schemaVersion: 1, globals: { dungeon: 1 }, entities: {} };
  const effective = sceneryToDesign(scene, original, sceneryEntityId);
  const entityId = sceneryEntityId('oak');
  effective.entities[entityId]!.props.pose = { position: [4, 0, 3], rotationY: 0 };
  const { request, calls } = fakeRequest((call) => {
    if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
    if (call.route.endsWith('/git/trees/{tree_sha}'))
      return {
        truncated: false,
        tree: [
          { path: 'games/castle/design/level.json', type: 'blob', mode: '100644', sha: 'design' },
          { path: 'games/castle/assets.lock.json', type: 'blob', mode: '100644', sha: 'lock' },
        ],
      };
    if (call.route.endsWith('/git/blobs/{file_sha}'))
      return {
        encoding: 'base64',
        content: Buffer.from(JSON.stringify(call.parameters.file_sha === 'lock' ? lock : original)).toString('base64'),
      };
    if (call.route.endsWith('/git/trees')) return { sha: 'result-tree' };
    if (call.route.endsWith('/git/commits')) return { sha: 'result-commit' };
    if (call.route.endsWith('/git/refs/{ref}')) return {};
    throw new Error(call.route);
  });
  expect(
    await foldDesign(
      {
        kind: 'fold_design',
        gameId: 'game',
        base: 'base',
        files: [{ path: 'design/design.json', content: JSON.stringify(effective) }],
      },
      contextWith(request, {}, repository),
    ),
  ).toEqual({ ok: true, sha: 'result-commit' });
  const files = calls.find((call) => call.route.endsWith('/git/trees'))!.parameters.tree as {
    path: string;
    content: string;
  }[];
  const root = mkdtempSync(join(tmpdir(), 'fold-scenery-'));
  try {
    mkdirSync(join(root, 'design'));
    writeFileSync(join(root, 'assets.lock.json'), JSON.stringify(lock));
    /* level.json did not change, so the fold leaves it out of the commit; the repository still has it. */
    expect(files.map(({ path }) => path)).toEqual(['games/castle/scenery.json']);
    writeFileSync(join(root, 'design/level.json'), JSON.stringify(original));
    for (const file of files) writeFileSync(join(root, file.path.slice('games/castle/'.length)), file.content);
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), '../../packages/contracts/fixtures/game.v1.json'), 'utf8'),
    ) as GameManifest;
    manifest.capabilities.push('scenery');
    const emitted: Record<string, string> = {};
    gmBuildArtifacts({ manifest, designDir: join(root, 'design') }).generateBundle.call({
      emitFile(file) {
        emitted[file.fileName] = file.source;
        return file.fileName;
      },
    });
    const rebuilt = JSON.parse(emitted['design/design.json']!);
    expect(Object.keys(rebuilt.entities)).toEqual([entityId]);
    expect(rebuilt.entities[entityId].props.pose.position).toEqual([4, 0, 3]);
    expect(rebuilt.globals.dungeon).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('refuses a retry when the game changed since the build', async () => {
  const doc = { schemaVersion: 1, globals: { dungeon: 1 }, entities: {} };
  const { GitHubRequestError } = await import('../src/github-request.js');
  const { request, calls } = fakeRequest((call) => {
    if (call.route.endsWith('/git/commits/{commit_sha}'))
      return { tree: { sha: call.parameters.commit_sha === 'new-base' ? 'new-tree' : 'old-tree' } };
    if (call.route.endsWith('/git/trees/{tree_sha}'))
      return {
        truncated: false,
        tree: [
          {
            path: 'games/castle/design/level.json',
            type: 'blob',
            mode: '100644',
            sha: call.parameters.tree_sha === 'new-tree' ? 'new-blob' : 'old-blob',
          },
        ],
      };
    if (call.route.endsWith('/git/blobs/{file_sha}'))
      return { encoding: 'base64', content: Buffer.from(JSON.stringify(doc)).toString('base64') };
    if (call.route.endsWith('/git/trees')) return { sha: 'result-tree' };
    if (call.route.endsWith('/git/commits')) return { sha: 'result-commit' };
    if (call.route.endsWith('/git/refs/{ref}')) throw new GitHubRequestError('not a fast-forward', 422);
    if (call.route.endsWith('/git/ref/{ref}')) return { object: { sha: 'new-base' } };
    throw new Error(call.route);
  });
  const result = await foldDesign(
    {
      kind: 'fold_design',
      gameId: 'game',
      base: 'base',
      files: [{ path: 'design/design.json', content: JSON.stringify(doc) }],
    },
    contextWith(request, {}, repository),
  );
  expect(result).toMatchObject({ ok: false, verdict: { reasons: [{ detail: 'game changed since the build' }] } });
  expect(calls.filter((call) => call.route.endsWith('/git/refs/{ref}'))).toHaveLength(1);
});

it('retries on a newer main when only another game changed', async () => {
  const doc = { schemaVersion: 1, globals: { dungeon: 1 }, entities: {} };
  const { GitHubRequestError } = await import('../src/github-request.js');
  let updates = 0;
  const { request, calls } = fakeRequest((call) => {
    if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: String(call.parameters.commit_sha) } };
    if (call.route.endsWith('/git/trees/{tree_sha}'))
      return {
        truncated: false,
        tree: [
          { path: 'games/castle/design/level.json', type: 'blob', mode: '100644', sha: 'same-blob' },
          {
            path: 'games/other/design/level.json',
            type: 'blob',
            mode: '100644',
            sha: String(call.parameters.tree_sha),
          },
        ],
      };
    if (call.route.endsWith('/git/blobs/{file_sha}'))
      return { encoding: 'base64', content: Buffer.from(JSON.stringify(doc)).toString('base64') };
    if (call.route.endsWith('/git/trees')) return { sha: 'result-tree' };
    if (call.route.endsWith('/git/commits')) return { sha: 'result-commit' };
    if (call.route.endsWith('/git/refs/{ref}')) {
      if (++updates === 1) throw new GitHubRequestError('not a fast-forward', 422);
      return {};
    }
    if (call.route.endsWith('/git/ref/{ref}')) return { object: { sha: 'new-base' } };
    throw new Error(call.route);
  });
  const result = await foldDesign(
    {
      kind: 'fold_design',
      gameId: 'game',
      base: 'base',
      files: [{ path: 'design/design.json', content: JSON.stringify(doc) }],
    },
    contextWith(request, {}, repository),
  );
  expect(result).toEqual({ ok: true, sha: 'result-commit' });
  expect(calls.filter((call) => call.route.endsWith('/git/refs/{ref}'))).toHaveLength(2);
  expect(calls.filter((call) => call.route.endsWith('/git/commits')).at(-1)?.parameters.parents).toEqual(['new-base']);
  expect(calls.filter((call) => call.route.endsWith('/git/refs/{ref}')).at(-1)?.parameters.force).toBe(false);
});

it('recognizes an already-applied fold after a lost response', async () => {
  const { createHash } = await import('node:crypto');
  const { GitHubRequestError } = await import('../src/github-request.js');
  const oldDoc = { schemaVersion: 1, globals: { dungeon: 1 }, entities: {} };
  const effective = { schemaVersion: 1, globals: { dungeon: 2 }, entities: {} };
  // In the layout that the file had.
  const content = JSON.stringify(effective);
  const sha = createHash('sha1')
    .update(`blob ${Buffer.byteLength(content)}\0`)
    .update(content)
    .digest('hex');
  const { request, calls } = fakeRequest((call) => {
    if (call.route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: String(call.parameters.commit_sha) } };
    if (call.route.endsWith('/git/trees/{tree_sha}'))
      return {
        truncated: false,
        tree: [
          {
            path: 'games/castle/design/level.json',
            type: 'blob',
            mode: '100644',
            sha: call.parameters.tree_sha === 'main' ? sha : 'old',
          },
        ],
      };
    if (call.route.endsWith('/git/blobs/{file_sha}'))
      return {
        encoding: 'base64',
        content: Buffer.from(JSON.stringify(call.parameters.file_sha === 'old' ? oldDoc : effective)).toString(
          'base64',
        ),
      };
    if (call.route.endsWith('/git/trees')) return { sha: 'result-tree' };
    if (call.route.endsWith('/git/commits')) return { sha: 'result-commit' };
    if (call.route.endsWith('/git/refs/{ref}')) throw new GitHubRequestError('not a fast-forward', 422);
    if (call.route.endsWith('/git/ref/{ref}')) return { object: { sha: 'main' } };
    throw new Error(call.route);
  });
  const result = await foldDesign(
    {
      kind: 'fold_design',
      gameId: 'game',
      base: 'base',
      files: [{ path: 'design/design.json', content: JSON.stringify(effective) }],
    },
    contextWith(request, {}, repository),
  );
  expect(result).toEqual({ ok: true, sha: 'main' });
  expect(calls.filter((call) => call.route.endsWith('/git/refs/{ref}'))).toHaveLength(1);
});
