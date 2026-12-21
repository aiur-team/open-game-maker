import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkBuildDir } from '../src/commands/build/index.js';
import { gm, tempDir } from './helpers.js';

import { manifest, design, game } from './build-fixture.js';

/* The publisher refuses a build dir without a valid manifest and design, so gm build must catch it first. */
describe('gm build', () => {
  it('validates build output with the same legacy manifest compatibility as the publisher', () => {
    const dist = tempDir('gm-dist-');
    mkdirSync(join(dist, 'design'));
    writeFileSync(join(dist, 'manifest.json'), JSON.stringify({ ...manifest, maxPlayers: null }));
    writeFileSync(join(dist, 'design', 'design.json'), JSON.stringify(design));

    expect(checkBuildDir(dist)).toEqual([]);
  });

  it('rejects a description that publication would reject', async () => {
    const result = await gm(['build'], {
      cwd: game({ 'manifest.json': { ...manifest, description: 'x'.repeat(31) }, 'design/design.json': design }),
    });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('/description');
  });
  it('passes when the build leaves a valid manifest and design in dist/', async () => {
    const result = await gm(['build'], { cwd: game({ 'manifest.json': manifest, 'design/design.json': design }) });
    expect(result.err).toEqual([]);
    expect(result.code).toBe(0);
  }, 60_000);

  /* Kevin (#1320): on-screen buttons always show icons; a game that leaves one to the name guess hears about it. */
  it('warns, without failing, for each host touch button that declares no icon', async () => {
    const guessed = {
      ...manifest,
      inputs: { actions: { move: 'stick', jump: 'button', roll: 'button' }, icons: { jump: 'jump' } },
    };
    const result = await gm(['build'], { cwd: game({ 'manifest.json': guessed, 'design/design.json': design }) });
    expect(result.code).toBe(0);
    expect(result.err).toEqual([
      'warning touch button roll has no icon in inputs.icons; the overlay picks one from its name',
    ]);
    const six = {
      ...manifest,
      inputs: { actions: { a: 'button', b: 'button', c: 'button', d: 'button', e: 'button', f: 'button' }, icons: {} },
    };
    const capped = await gm(['build'], { cwd: game({ 'manifest.json': six, 'design/design.json': design }) });
    expect(capped.err).toHaveLength(5);
    expect(capped.err.join('\n')).not.toContain('button f ');
  }, 60_000);

  it('rejects origin-root assets with the publish error', async () => {
    const cwd = game({
      'manifest.json': manifest,
      'design/design.json': design,
      'index.html': '<script src="/assets/main.js"></script>',
    });
    const result = await gm(['build'], { cwd });
    expect(result.code).toBe(1);
    expect(result.err).toContain('dist/index.html loads assets from the origin root; set a relative base');
  }, 60_000);

  it('fails naming the missing design file', async () => {
    const result = await gm(['build', '--json'], { cwd: game({ 'manifest.json': manifest }) });
    expect(result.code).toBe(1);
    const report = JSON.parse(result.out[0] ?? '') as { ok: boolean; problems: string[] };
    expect(report.ok).toBe(false);
    expect(report.problems).toHaveLength(2);
    expect(report.problems[0]).toMatch(/^dist\/design\/design\.json could not be read/);
  }, 60_000);

  it('fails when the manifest does not match the contracts schema', async () => {
    const broken: Partial<typeof manifest> = structuredClone(manifest);
    delete broken.dimension;
    const result = await gm(['build'], { cwd: game({ 'manifest.json': broken, 'design/design.json': design }) });
    expect(result.code).toBe(1);
    expect(result.err).toEqual([expect.stringMatching(/^dist\/manifest\.json is invalid at \/dimension/)]);
  }, 60_000);

  it('fails with the build output when pnpm build fails', async () => {
    const result = await gm(['build', '--json'], { cwd: game({}, true) });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('bundle exploded');
    expect(JSON.parse(result.out[0] ?? '')).toEqual({
      ok: false,
      problems: ['pnpm build failed with exit 1'],
      warnings: [],
    });
  }, 60_000);

  it('rejects stale publish files when the new build omits them', async () => {
    const cwd = game({ 'manifest.json': manifest, 'design/design.json': design }, false, false);
    mkdirSync(join(cwd, 'dist'), { recursive: true });
    writeFileSync(join(cwd, 'dist', 'index.html'), '<script src="./assets/main.js"></script>');
    writeFileSync(join(cwd, 'dist', 'credits.json'), '{}');
    const result = await gm(['build'], { cwd });
    expect(result.code).toBe(1);
    expect(result.err).toEqual(['the build wrote no dist/index.html, dist/credits.json']);
  }, 60_000);

  it('does not pass on files an earlier build left in dist/', async () => {
    const cwd = game({}, false, false);
    mkdirSync(join(cwd, 'dist', 'design'), { recursive: true });
    writeFileSync(join(cwd, 'dist', 'index.html'), '<script src="./assets/main.js"></script>');
    writeFileSync(join(cwd, 'dist', 'credits.json'), '{}');
    writeFileSync(join(cwd, 'dist', 'manifest.json'), JSON.stringify(manifest));
    writeFileSync(join(cwd, 'dist', 'design', 'design.json'), JSON.stringify(design));
    const result = await gm(['build'], { cwd });
    expect(result.code).toBe(1);
    expect(result.err).toHaveLength(3);
  }, 60_000);
});

it('builds the overlay package from a registered fork root, leaving upstream dist intact', async () => {
  const root = tempDir('gm-build-overlay-');
  execFileSync('git', ['init', '-q', root]);
  const ogm = join(root, 'ogm');
  renameSync(game({ 'manifest.json': manifest, 'design/design.json': design }), ogm);
  writeFileSync(join(ogm, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'exit 41' } }));
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, 'dist/manifest.json'), 'upstream');
  const result = await gm(['build'], { cwd: root });
  expect(result.code, result.err.join('\n')).toBe(0);
  expect(readFileSync(join(root, 'dist/manifest.json'), 'utf8')).toBe('upstream');
  expect(JSON.parse(readFileSync(join(ogm, 'dist/manifest.json'), 'utf8')).id).toBe('fixture');
}, 60_000);
