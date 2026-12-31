import { parse } from 'yaml';
import { expect, it } from 'vitest';

import { renderMovedGame, type MovedGame } from '../src/index.js';

const core = 'file:../../vendor/core/0123456789ab/gm-sdk.tgz';
const files: Record<string, string> = {
  'AGENTS.md': 'The game wrote this.\n',
  '.gitignore': 'secret-map.json\n',
  'package.json': JSON.stringify({
    name: '@game/lantern',
    scripts: { build: 'node stage.mjs && vite build', 'build:checkout': 'vite build' },
    dependencies: { '@gm/sdk': core },
    devDependencies: { '@ogm/gm-cli': core, vite: '7.3.7' },
  }),
  'tsconfig.json': JSON.stringify({
    extends: '../../tsconfig.base.json',
    compilerOptions: { types: ['vite/client'] },
    include: ['src'],
  }),
};
const lock = {
  lockfileVersion: '9.0',
  overrides: { '@gm/sdk@1': core },
  importers: { '.': {}, 'games/lantern': { dependencies: { zod: '4.6.7' } }, 'games/other': {} },
  packages: { 'zod@4.6.7': {} },
};
const render = (own = files, uses = false, sharedLock: object = lock) => {
  const game: MovedGame = {
    slug: 'lantern',
    repo: 'studio/lantern',
    read: (path) => own[path],
    uses: () => uses,
    shared: {
      manifest: JSON.stringify({ packageManager: 'pnpm@10.33.0', engines: { node: '>=24' } }),
      lock: JSON.stringify(sharedLock),
      tsconfig: JSON.stringify({ compilerOptions: { strict: true, types: ['node'] } }),
    },
  };
  return new Map(renderMovedGame(game).map((file) => [file.path, file]));
};
const text = (rendered: ReturnType<typeof render>, path: string) => String(rendered.get(path)?.content);

it('adds only the standalone files the game does not have', () => {
  const rendered = render();
  expect(rendered.has('AGENTS.md')).toBe(false);
  expect(rendered.get('scripts/bump-core.sh')?.mode).toBe('100755');
  expect(text(rendered, '.aiur/config.example')).toContain('repo: studio/lantern');
  expect(text(rendered, '.gitignore')).toMatch(/^generated\/$[\s\S]*^secret-map\.json$/mu);
  const agents = text(render({ 'package.json': files['package.json']! }), 'AGENTS.md');
  expect(agents).toContain('# lantern: notes for coding agents');
  expect(agents + text(rendered, 'RIGHTS.md')).not.toContain('upstream/');
});

it('checks a build in CI that needs no private host files', () => {
  expect(text(render(), '.github/workflows/ci.yml')).toContain('run: pnpm run build:checkout\n');
  const own = { ...files, 'package.json': JSON.stringify({ scripts: { build: 'vite build' } }) };
  expect(text(render(own), '.github/workflows/ci.yml')).toContain('run: pnpm run build\n');
});

it('keeps the game’s scripts and dependencies, and drops the CLI the host provides', () => {
  const manifest = JSON.parse(text(render(), 'package.json'));
  expect(manifest).toMatchObject({
    name: 'lantern',
    packageManager: 'pnpm@10.33.0',
    scripts: { lint: 'eslint .', build: 'node stage.mjs && vite build' },
    dependencies: { '@gm/sdk': core },
    devDependencies: { vite: '7.3.7', eslint: expect.any(String) },
  });
  expect(manifest.devDependencies).not.toHaveProperty('@ogm/gm-cli');
  expect(JSON.parse(text(render(files, true), 'package.json')).devDependencies['@ogm/gm-cli']).toBe(core);
});

it('carries the shared settings over: third-party versions and compiler options', () => {
  const rendered = render();
  expect(parse(text(rendered, 'pnpm-lock.yaml'))).toEqual({
    lockfileVersion: '9.0',
    importers: { '.': { dependencies: { zod: '4.6.7' } } },
    packages: { 'zod@4.6.7': {} },
  });
  expect(JSON.parse(text(rendered, 'tsconfig.json'))).toEqual({
    include: ['src'],
    compilerOptions: { strict: true, types: ['vite/client'] },
  });
});

it('keeps an instance package that sits in the game folder, by its new path', () => {
  const archive = 'vendor/instance/0123456789ab/gm-pack-example.tgz';
  const old = `@gm/pack-example@file:games/lantern/${archive}`;
  const importer = { dependencies: { '@gm/pack-example': { specifier: `file:${archive}`, version: old.slice(17) } } };
  const packages = { [old]: { resolution: { integrity: 'sha512-x', tarball: old.slice(17) } } };
  const moved = render(files, false, { ...lock, importers: { 'games/lantern': importer }, packages });
  expect(parse(text(moved, 'pnpm-lock.yaml'))).toEqual({
    lockfileVersion: '9.0',
    importers: {
      '.': { dependencies: { '@gm/pack-example': { specifier: `file:${archive}`, version: `file:${archive}` } } },
    },
    packages: {
      [`@gm/pack-example@file:${archive}`]: { resolution: { integrity: 'sha512-x', tarball: `file:${archive}` } },
    },
  });
});
