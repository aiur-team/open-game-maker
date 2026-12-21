import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createLibraryInventory } from '@ogm/asset-cards';
import { buildDiffInput, buildInlineTreeInput, buildTreeInput } from '../../src/boundary/inputs.js';
import { evaluateBoundary } from '../../src/boundary/evaluate.js';
import { checkLocalBoundary } from '../../src/boundary/local.js';
import { withVerifiedSources } from '../../src/boundary/verified-sources.js';
import { fakeRequest } from '../helpers.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const bytes = Buffer.alloc(40 * 1024, 17);
const asset = {
  id: 't3:x/game/x.png',
  path: 'game/x.png',
  sha256: createHash('sha256').update(bytes).digest('hex'),
  source: 'vendored',
  license: 'CC0-1.0',
  rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
  added: '2026-12-15',
};
const lock = (assets: unknown[]) => JSON.stringify({ version: 1, family: 'any', pov: 'side', assets });
const repo = { owner: 'fixture', name: 'overlay', visibility: 'private' as const };
const options = { repository: repo, blocklist: new Set<string>(), profileNames: [], gamePath: '' };

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'overlay-boundary-'));
  roots.push(root);
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  const inventory = await createLibraryInventory(root, []);
  const blobs = new Map<string, Buffer>([
    ['manifest', Buffer.from('{}')],
    ['empty', Buffer.from(lock([]))],
    ['lock', Buffer.from(lock([asset]))],
    ['inventory', Buffer.from(inventory)],
    ['workflow', Buffer.from('name: upstream')],
    ['asset', bytes],
  ]);
  const node = (path: string, sha: string, mode = '100644') => ({
    path,
    sha,
    type: 'blob',
    mode,
    size: blobs.get(sha)!.length,
  });
  const base = [node('ogm/gm.manifest.json', 'manifest'), node('ogm/assets.lock.json', 'empty')];
  const head = [
    node('ogm/gm.manifest.json', 'manifest'),
    node('ogm/assets.lock.json', 'lock'),
    node('ogm/assets.inventory.json', 'inventory'),
    node('game/x.png', 'asset'),
    node('.github/workflows/ogm.yml', 'workflow'),
  ];
  let pullHead = 'head';
  const { request } = fakeRequest(({ route, parameters }) => {
    if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: parameters.commit_sha } };
    if (route.endsWith('/git/trees/{tree_sha}'))
      return { truncated: false, tree: parameters.tree_sha === 'base' ? base : head };
    if (route.endsWith('/git/blobs/{file_sha}')) {
      const content = blobs.get(String(parameters.file_sha))!;
      return { content: content.toString('base64'), encoding: 'base64', size: content.length };
    }
    if (route.endsWith('/pulls/{pull_number}')) return { head: { sha: pullHead }, base: { sha: 'base' }, draft: false };
    if (route.includes('/compare/')) return { merge_base_commit: { sha: 'base' } };
    throw new Error(`unexpected request ${route}`);
  });
  return {
    root,
    inventory,
    request,
    head,
    node,
    setPullHead: (sha: string) => {
      pullHead = sha;
    },
  };
}

it('accepts a root-relative asset change using the overlay lock at head and merge base', async () => {
  const { root, request } = await fixture();
  const built = await buildDiffInput({
    ...options,
    request,
    prNumber: 1,
    changed: [
      { filename: 'ogm/assets.lock.json', status: 'modified', sha: 'lock' },
      { filename: 'game/x.png', status: 'added', sha: 'asset' },
    ],
  });
  expect(built.input.lockfile?.assets[0]?.path).toBe('game/x.png');
  expect(built.input.gamePath).toBe('');
  expect(evaluateBoundary(await withVerifiedSources(built.input, root))).toEqual({ allowed: true, reasons: [] });
  const tree = await buildTreeInput({ ...options, request, sha: 'head' });
  expect(evaluateBoundary(await withVerifiedSources(tree, root))).toEqual({ allowed: true, reasons: [] });
});

it('rejects a removal or rename when the old file exists in the exact head tree', async () => {
  const { request, head, node } = await fixture();
  head.push(node('game/renamed.png', 'asset'));
  const build = (changed: Parameters<typeof buildDiffInput>[0]['changed']) =>
    buildDiffInput({ ...options, request, prNumber: 1, changed });
  await expect(build([{ filename: 'game/x.png', status: 'removed', sha: '' }])).rejects.toThrow(
    'removed file is still present in the pull request head tree',
  );
  await expect(
    build([{ filename: 'game/renamed.png', previous_filename: 'game/x.png', status: 'renamed', sha: 'asset' }]),
  ).rejects.toThrow('removed file is still present in the pull request head tree');
});

it('rejects a root PR file listing when its head changed', async () => {
  const { request, setPullHead } = await fixture();
  setPullHead('new-head');
  await expect(
    buildDiffInput({
      ...options,
      request,
      prNumber: 1,
      pull: { number: 1, headSha: 'head', draft: false },
      changed: [{ filename: 'game/x.png', status: 'modified', sha: 'asset' }],
    }),
  ).rejects.toThrow('pull request head changed');
});

it('retains fork workflows in a release snapshot while blocking changes from an agent', async () => {
  const { root, request } = await fixture();
  const snapshot = await buildTreeInput({ ...options, request, sha: 'head' });
  expect(evaluateBoundary(await withVerifiedSources(snapshot, root)).allowed).toBe(true);
  const built = await buildDiffInput({
    ...options,
    request,
    prNumber: 1,
    changed: [{ filename: '.github/workflows/ogm.yml', status: 'modified', sha: 'workflow' }],
  });
  const verdict = evaluateBoundary(await withVerifiedSources(built.input, root));
  expect(verdict.reasons).toContainEqual(expect.objectContaining({ code: 'path', path: '.github/workflows/ogm.yml' }));
});

it('refuses ambiguous or linked overlay metadata', async () => {
  const { request, head, node } = await fixture();
  head.push(node('gm.manifest.json', 'manifest'));
  await expect(buildTreeInput({ ...options, request, sha: 'head' })).rejects.toThrow('ambiguous');
  head.pop();
  head[0] = node('ogm/gm.manifest.json', 'manifest', '120000');
  await expect(buildTreeInput({ ...options, request, sha: 'head' })).rejects.toThrow('regular file');
  expect(() =>
    buildInlineTreeInput({
      ...options,
      visibility: 'private',
      files: [
        { path: 'ogm/gm.manifest.json', content: '{}' },
        { path: 'ogm/assets.lock.json', content: lock([]), mode: '120000' },
      ],
    }),
  ).toThrow('regular file');
});

it('checks the local committed overlay even when the working tree changes', async () => {
  const { root, inventory } = await fixture();
  const checkout = join(mkdtempSync(join(tmpdir(), 'overlay-checkout-')), 'repo');
  roots.push(join(checkout, '..'));
  mkdirSync(join(checkout, 'ogm'), { recursive: true });
  mkdirSync(join(checkout, 'game'));
  writeFileSync(join(checkout, 'ogm/gm.manifest.json'), '{}');
  writeFileSync(join(checkout, 'ogm/assets.lock.json'), lock([asset]));
  writeFileSync(join(checkout, 'ogm/assets.inventory.json'), inventory);
  writeFileSync(join(checkout, 'game/x.png'), bytes);
  const blocklistFile = join(root, 'blocklist');
  writeFileSync(blocklistFile, '');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', checkout, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args]);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  writeFileSync(join(checkout, 'ogm/assets.lock.json'), lock([]));
  const check = () =>
    checkLocalBoundary({
      checkout,
      ref: 'HEAD',
      gamePath: '',
      visibility: 'private',
      blocklistFile,
      profileNames: [],
      assetsRoot: root,
    });
  expect((await check()).verdict).toEqual({ allowed: true, reasons: [] });
  rmSync(join(checkout, 'ogm/gm.manifest.json'));
  symlinkSync('assets.lock.json', join(checkout, 'ogm/gm.manifest.json'));
  git('add', '-A');
  git('commit', '-qm', 'unsafe marker');
  expect((await check()).verdict.allowed).toBe(false);
});
