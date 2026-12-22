import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  createLibraryInventory,
  parseLibraryInventory,
  verifyLibraryHashes,
  verifyLibraryInventory,
} from '@ogm/asset-cards';
import { afterEach, expect, it } from 'vitest';
import { parse } from 'yaml';

import { renderStandaloneTemplate, type StandaloneCtx } from '../src/index.js';
import { fakePin } from './standalone-pin.js';

const bytes = 'upstream file';
const hash = createHash('sha256').update(bytes).digest('hex');
const path = 'game/town.png';
const ctx = {
  slug: 'lantern',
  title: 'Lantern',
  repo: 'example/lantern',
  port: 4210,
  pin: fakePin,
  layout: 'overlay',
  upstream: {
    repository: 'https://example.test/upstream',
    revision: 'b'.repeat(40),
    path: 'game',
    license: 'CC0-1.0',
    files: { [path]: hash },
  },
} satisfies StandaloneCtx;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function temp() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-overlay-'));
  dirs.push(root);
  return root;
}
function write(root: string, path: string, bytes: string | Uint8Array) {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, bytes);
}
function fork(input: StandaloneCtx = ctx) {
  const root = temp();
  write(root, path, bytes);
  write(root, 'README.md', 'Original README');
  const { files } = renderStandaloneTemplate(input);
  for (const file of files) write(root, file.path, file.content);
  return { root, files };
}
function runStage(root: string) {
  return spawnSync(process.execPath, [join(root, 'ogm/scripts/stage.ts')], { cwd: root, encoding: 'utf8' });
}

it('renders a fork overlay without touching upstream files or the root README', () => {
  const { root, files } = fork();
  const paths = files.map((file) => file.path);
  expect(paths.filter((path) => !path.startsWith('ogm/'))).toEqual(['.github/workflows/ogm.yml']);
  expect(paths).toContain('ogm/gm.manifest.json');
  expect(paths).toContain('ogm/vendor/core/aaaaaaaaaaaa/gm-sdk.tgz');
  expect(readFileSync(join(root, path), 'utf8')).toBe(bytes);
  expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('Original README');
  expect(JSON.parse(readFileSync(join(root, 'ogm/source.json'), 'utf8'))).toMatchObject({
    ogmDir: 'ogm',
    upstream: ctx.upstream,
  });
  const workflow = parse(readFileSync(join(root, '.github/workflows/ogm.yml'), 'utf8'));
  expect(workflow.defaults.run['working-directory']).toBe('ogm');
  expect(files.find((file) => file.path === 'ogm/src/main.ts')?.content).toContain('../upstream/engine.js');
});

it('stages the recorded upstream bytes and refuses a modified or unpinned game file', () => {
  const { root } = fork();
  expect(runStage(root)).toMatchObject({ status: 0 });
  expect(readFileSync(join(root, 'ogm/generated', path), 'utf8')).toBe(bytes);
  write(root, path, 'changed');
  expect(runStage(root)).toMatchObject({
    status: 1,
    stderr: expect.stringContaining(`${path} does not match its pin`),
  });
  expect(readFileSync(join(root, 'ogm/generated', path), 'utf8')).toBe(bytes);
  write(root, path, bytes);
  write(root, 'game/added.txt', 'new');
  expect(runStage(root)).toMatchObject({ status: 1, stderr: expect.stringContaining('game/added.txt') });
}, 30_000);

it('rebuilds the staged upstream subtree without stale files after an intentional pin update', () => {
  const { root } = fork();
  write(root, 'ogm/generated/game/stale.txt', 'from the previous source snapshot');
  expect(runStage(root)).toMatchObject({ status: 0 });
  expect(existsSync(join(root, 'ogm/generated/game/stale.txt'))).toBe(false);
}, 30_000);

it('refuses pins that escape the upstream directory or use a symlink', () => {
  expect(() =>
    renderStandaloneTemplate({
      ...ctx,
      upstream: { ...ctx.upstream, files: { 'game/../README.md': hash } },
    }),
  ).toThrow(/game\/\.\.\/README/);
  expect(() =>
    renderStandaloneTemplate({
      ...ctx,
      upstream: { ...ctx.upstream, path: 'ogm', files: { 'ogm/file': hash } },
    }),
  ).toThrow(/ogm/);
  const { root } = fork();
  write(root, 'README.md', bytes);
  rmSync(join(root, path));
  symlinkSync('../README.md', join(root, path));
  expect(runStage(root)).toMatchObject({ status: 1, stderr: expect.stringContaining(path) });
}, 30_000);

it('validates already pinned vendored upstream bytes and records them without rendering them', async () => {
  const host = temp();
  write(host, 'catalog.json', JSON.stringify({ packs: [], inspiration: [] }));
  const inventoryText = await createLibraryInventory(host, []);
  const asset = {
    id: 't3:lantern/game/town.png',
    path,
    sha256: hash,
    source: 'vendored' as const,
    license: 'CC0-1.0',
    rights: {
      uses: ['in-game' as const],
      audience: 'public' as const,
      redistribution: 'free' as const,
      attribution: null,
    },
    credit: { pack: 'game', title: 'Town', licenseSource: 'game', attribution: 'none', source: { label: 'upstream' } },
    added: '2026-12-15',
  };
  const input = {
    ...ctx,
    assets: [asset],
    inventoryText,
    inventoryVerification: await verifyLibraryInventory(host, parseLibraryInventory(inventoryText)),
    libraryVerification: await verifyLibraryHashes(host, new Set([hash]), new Set([bytes.length])),
    vendoredFiles: [{ path, content: bytes }],
  };
  const { files } = renderStandaloneTemplate(input);
  expect(files.some((file) => file.path === path)).toBe(false);
  expect(files.find((file) => file.path === 'ogm/assets.inventory.json')?.content).toBe(inventoryText);
  expect(JSON.parse(String(files.find((file) => file.path === 'ogm/assets.lock.json')?.content)).assets).toEqual([
    asset,
  ]);
  expect(() => renderStandaloneTemplate({ ...input, vendoredFiles: [{ path, content: 'changed' }] })).toThrow(/sha256/);
  expect(() =>
    renderStandaloneTemplate({
      ...input,
      upstream: { ...ctx.upstream, files: { 'game/other.png': hash } },
    }),
  ).toThrow(/pin/);
});

it.each([
  ['root', ''],
  ['overlay', 'ogm/'],
])('ignores captures and lets gm run build test mode with the %s layout', (layout, prefix) => {
  const { layout: _layout, upstream: _upstream, ...root } = ctx;
  const { files } = renderStandaloneTemplate(layout === 'overlay' ? ctx : root);
  const text = (name: string) => String(files.find((file) => file.path === `${prefix}${name}`)?.content);
  expect(text('.gitignore').split('\n')).toContain('shots/');
  /* gm run builds with --mode test and opens ?build=test, which a published build refuses. */
  expect(text('src/main.ts')).toContain("import.meta.env.MODE === 'test' ? 'test'");
});
