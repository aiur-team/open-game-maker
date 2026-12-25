// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { build as viteBuild } from 'vite';

import type { GameManifest } from '@ogm/contracts';

import { gmBuildArtifacts } from './index.js';
import type { ChunkBuildConfig } from './stable-chunks.js';

const roots: string[] = [];

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function game() {
  const root = mkdtempSync(join(tmpdir(), 'gm-stable-chunks-'));
  roots.push(root);
  const design = join(root, 'design');
  mkdirSync(design);
  writeFileSync(join(design, 'level.json'), JSON.stringify({ schemaVersion: 1, globals: {}, entities: {} }));
  writeFileSync(
    join(root, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'pixel-art', pov: 'side', assets: [] }),
  );
  const manifest = JSON.parse(
    readFileSync(join(process.cwd(), '../contracts/fixtures/game.v1.json'), 'utf8'),
  ) as GameManifest;
  return { root, design, manifest };
}

describe('stable chunk names', () => {
  it('sets unhashed chunk names for builds without overwriting explicit user output patterns', () => {
    const plugin = gmBuildArtifacts({ manifest: {} as GameManifest, designDir: '/game/design' });

    const devConfig: ChunkBuildConfig = {};
    plugin.config.call({ meta: { rolldownVersion: '1.0.0' } }, devConfig, { command: 'serve' });
    expect(devConfig).toEqual({});

    const rolldownConfig: ChunkBuildConfig = {};
    plugin.config.call({ meta: { rolldownVersion: '1.0.0' } }, rolldownConfig, { command: 'build' });
    expect(rolldownConfig.build?.rolldownOptions?.output).toEqual({
      entryFileNames: 'assets/[name].chunk.js',
      chunkFileNames: 'assets/[name].chunk.js',
    });

    const rollupConfig: ChunkBuildConfig = { build: { assetsDir: '/static/' } };
    plugin.config.call({}, rollupConfig, { command: 'build' });
    expect(rollupConfig.build?.rollupOptions?.output).toEqual({
      entryFileNames: 'static/[name].chunk.js',
      chunkFileNames: 'static/[name].chunk.js',
    });

    const customOutputs: ChunkBuildConfig = {
      build: {
        assetsDir: '',
        rolldownOptions: {
          output: [{ entryFileNames: 'keep-entry.js' }, { chunkFileNames: 'keep-chunk.js' }],
        },
      },
    };
    plugin.config.call({ meta: { rolldownVersion: '1.0.0' } }, customOutputs, { command: 'build' });
    expect(customOutputs.build?.rolldownOptions?.output).toEqual([
      { entryFileNames: 'keep-entry.js', chunkFileNames: '[name].chunk.js' },
      { entryFileNames: '[name].chunk.js', chunkFileNames: 'keep-chunk.js' },
    ]);

    const libConfig: ChunkBuildConfig = { build: { lib: { entry: 'src/index.ts' } } };
    plugin.config.call({ meta: { rolldownVersion: '1.0.0' } }, libConfig, { command: 'build' });
    expect(libConfig.build?.rolldownOptions).toBeUndefined();
    expect(libConfig.build?.rollupOptions).toBeUndefined();
  });

  it('keeps an unchanged lazy chunk byte-identical when the entry it imports changes', async () => {
    const input = game();
    const src = join(input.root, 'src');
    mkdirSync(src);
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><script type="module" src="/src/main.js"></script>');
    writeFileSync(join(src, 'lazy.js'), "import { shared } from './main.js';\nexport const ready = shared('lazy');\n");
    const writeMain = (version: string) =>
      writeFileSync(
        join(src, 'main.js'),
        [
          'export function shared(label) { return `shared:${label}`; }',
          `globalThis.__ogmTest = {`,
          `  version: ${JSON.stringify(version)},`,
          `  load: () => import('./lazy.js'),`,
          `  label: shared('main'),`,
          '};',
        ].join('\n'),
      );
    const buildInto = (outDir: string) =>
      viteBuild({
        root: input.root,
        base: './',
        configFile: false,
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true, modulePreload: false },
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      });

    writeMain('v1');
    await buildInto('dist-v1');
    writeMain('v2');
    await buildInto('dist-v2');

    const v1Assets = readdirSync(join(input.root, 'dist-v1/assets')).sort();
    const v2Assets = readdirSync(join(input.root, 'dist-v2/assets')).sort();
    expect(v1Assets).toEqual(['index.chunk.js', 'lazy.chunk.js']);
    expect(v2Assets).toEqual(['index.chunk.js', 'lazy.chunk.js']);
    expect(readFileSync(join(input.root, 'dist-v2/assets/lazy.chunk.js'), 'utf8')).toBe(
      readFileSync(join(input.root, 'dist-v1/assets/lazy.chunk.js'), 'utf8'),
    );
    expect(readFileSync(join(input.root, 'dist-v2/assets/index.chunk.js'), 'utf8')).not.toBe(
      readFileSync(join(input.root, 'dist-v1/assets/index.chunk.js'), 'utf8'),
    );
    expect(readFileSync(join(input.root, 'dist-v2/index.html'), 'utf8')).toBe(
      readFileSync(join(input.root, 'dist-v1/index.html'), 'utf8'),
    );
  });
});
