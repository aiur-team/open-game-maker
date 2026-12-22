import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SDK_PROTOCOL } from '@ogm/contracts/bridge';
import { gameManifestSchema } from '@ogm/contracts/game';
import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { artifactDigest } from '../../src/external-import/artifact.js';
import { verifyImportConformanceReport } from '../../src/external-import/conformance.js';
import { buildStandaloneImport, verifyStandaloneImportBuild } from '../../src/external-import/import.js';
import * as processes from '../../src/external-import/process.js';
import { parseRecipe } from '../../src/external-import/recipe.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args], {
    encoding: 'utf8',
  }).trim();

function standalone() {
  const checkout = testTempDir('ogm-standalone-import-');
  const env = { PATH: '/usr/bin:/bin', HOME: checkout };
  const repository = 'maker/standalone';
  git(checkout, 'init', '-q', '-b', 'main');
  git(checkout, 'remote', 'add', 'origin', `https://github.com/${repository}.git`);
  const license = 'Fixture dedicated to the public domain under CC0-1.0.\n';
  writeFileSync(join(checkout, 'LICENSE'), license);
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-qm', 'Pin original source');
  const upstream = git(checkout, 'rev-parse', 'HEAD');
  const adapter = { name: 'fixture', version: '1.0.0', revision: 'a'.repeat(40) };
  const adapterEvidence = JSON.stringify(adapter);
  writeFileSync(join(checkout, 'adapter.lock'), adapterEvidence);
  writeFileSync(join(checkout, '.gitignore'), 'dist/\n.aiur/config\n');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-qm', 'Prepare reviewed adapter');
  const source = { repository, revision: git(checkout, 'rev-parse', 'HEAD') };
  const recipe = parseRecipe({
    version: 1,
    upstream: { repository: 'example/original', revision: upstream },
    engine: { name: 'fixture', version: '1.0.0', toolchain: 'Node' },
    adapter: { ...adapter, evidence: { path: 'adapter.lock', sha256: hash(adapterEvidence) } },
    licenses: [{ path: 'LICENSE', sha256: hash(license), description: 'Fixture rights' }],
    capabilities: [{ name: 'pause', status: 'unknown', evidence: 'pending conformance' }],
    build: {
      install: [{ command: 'pnpm', args: ['install', '--frozen-lockfile'] }],
      build: [{ command: 'pnpm', args: ['run', 'build'] }],
      artifact: 'dist',
    },
  });
  return { checkout, source, recipe, env };
}

it('rejects a mismatched standalone head before preparing a build snapshot', async () => {
  const { checkout, source, recipe, env } = standalone();
  await expect(buildStandaloneImport(checkout, { ...source, revision: '0'.repeat(40) }, recipe, env)).rejects.toThrow(
    'HEAD no longer matches',
  );
});

it.skipIf(process.platform !== 'linux')(
  'recovers a completed standalone build after its response is lost',
  async () => {
    const { checkout, source, recipe, env } = standalone();
    const step = vi
      .spyOn(processes, 'runRecipeStep')
      .mockImplementation(async (_command, _args, cwd, _env, _timeout, phase) => {
        if (phase !== 'build') return;
        mkdirSync(join(cwd, 'dist'));
        writeFileSync(join(cwd, 'dist/index.html'), '<title>Fixture</title>');
      });
    try {
      const options = { sandboxBinary: process.execPath };
      const first = await buildStandaloneImport(checkout, source, recipe, env, options);
      expect(statSync(join(checkout, '.git/ogm-standalone-import-build.json')).mode & 0o777).toBe(0o600);
      expect(await buildStandaloneImport(checkout, source, recipe, env, options)).toEqual(first);
      expect(step).toHaveBeenCalledTimes(2);
      await expect(
        buildStandaloneImport(
          checkout,
          source,
          { ...recipe, engine: { ...recipe.engine, version: '2.0.0' } },
          env,
          options,
        ),
      ).rejects.toThrow('lacks a private build receipt');
      writeFileSync(join(checkout, 'dist/index.html'), '<title>Changed</title>');
      await expect(buildStandaloneImport(checkout, source, recipe, env, options)).rejects.toThrow(
        'artifact no longer matches',
      );
      expect(readFileSync(join(checkout, 'dist/index.html'), 'utf8')).toBe('<title>Changed</title>');
    } finally {
      step.mockRestore();
    }
  },
);

it.skipIf(process.platform !== 'linux')('keeps a cancelled build from promoting its artifact or receipt', async () => {
  const { checkout, source, recipe, env } = standalone();
  const step = vi
    .spyOn(processes, 'runRecipeStep')
    .mockImplementation(async (_command, _args, cwd, _env, _timeout, phase) => {
      if (phase !== 'build') return;
      mkdirSync(join(cwd, 'dist'));
      writeFileSync(join(cwd, 'dist/index.html'), '<title>Fixture</title>');
    });
  try {
    const beforeArtifactPromotion = vi.fn(async () => {
      expect(step).toHaveBeenCalledTimes(2);
      throw new Error('claim cancelled');
    });
    await expect(
      buildStandaloneImport(checkout, source, recipe, env, {
        sandboxBinary: process.execPath,
        beforeArtifactPromotion,
      }),
    ).rejects.toThrow('claim cancelled');
    expect(existsSync(join(checkout, 'dist'))).toBe(false);
    expect(existsSync(join(checkout, '.git/ogm-standalone-import-build.json'))).toBe(false);
  } finally {
    step.mockRestore();
  }
});

it('rechecks the pinned independent origin, tracked evidence, and exact artifact', () => {
  const { checkout, source, recipe, env } = standalone();
  mkdirSync(join(checkout, 'dist'));
  const output = join(checkout, 'dist', 'index.html');
  writeFileSync(output, '<title>Fixture</title>');
  const build = {
    sourceRevision: source.revision,
    artifact: { path: 'dist', algorithm: 'sha256-tree-v2' as const, sha256: artifactDigest(checkout, 'dist') },
  };
  expect(() => verifyStandaloneImportBuild(checkout, source, recipe, build, env)).not.toThrow();
  mkdirSync(join(checkout, '.aiur'));
  writeFileSync(join(checkout, '.aiur/config'), 'server:\n  port: 41000\n');
  expect(() => verifyStandaloneImportBuild(checkout, source, recipe, build, env)).toThrow('ignored files');
  expect(() => verifyStandaloneImportBuild(checkout, source, recipe, build, env, true)).not.toThrow();
  writeFileSync(output, '<title>Changed</title>');
  expect(() => verifyStandaloneImportBuild(checkout, source, recipe, build, env, true)).toThrow(
    'artifact no longer matches',
  );
  git(checkout, 'remote', 'set-url', 'origin', 'https://github.com/maker/another.git');
  expect(() => verifyStandaloneImportBuild(checkout, source, recipe, build, env, true)).toThrow(
    'origin no longer matches',
  );
});

it('requires a passing pause check and claimed saves while accepting optional unchecked cases', () => {
  const path = new URL('../../../game-repo-template/templates/standalone/gm.manifest.json', import.meta.url);
  const manifest = gameManifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const due = ['C1', 'C3', 'C6', 'C8'];
  const report = (unchecked = '') =>
    Buffer.from(
      JSON.stringify({
        sdkProtocol: SDK_PROTOCOL,
        game: { manifestId: manifest.id },
        checks: Array.from({ length: 14 }, (_, index) => {
          const id = `C${index + 1}`;
          return { id, status: due.includes(id) && id !== unchecked ? 'pass' : 'unchecked' };
        }),
      }),
    );
  expect(() => verifyImportConformanceReport(report(), manifest)).not.toThrow();
  expect(() => verifyImportConformanceReport(report('C3'), manifest)).toThrow('unchecked required check');
  expect(() => verifyImportConformanceReport(report('C6'), manifest)).toThrow('unchecked required check');
});
