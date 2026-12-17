import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';

import { inferRecipe, inspectSource } from '../../src/external-import/plan-source.js';

const exec = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: exec }),
}));

const revision = 'a'.repeat(40);
const newer = 'b'.repeat(40);
const tree = 'c'.repeat(40);
const repo = 'repos/example/fixture';
const url = 'https://github.com/Example/Fixture.git';
const env = { PATH: '/bin', GITHUB_TOKEN: 'fixture-token', OGM_INTERNAL_TOKEN: 'internal-token' };
const files = {
  'package.json': JSON.stringify({
    packageManager: 'pnpm@10.24.0',
    scripts: { build: 'vite build' },
    devDependencies: { vite: '7.2.6' },
  }),
  'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
  LICENSE: 'Original asset-free fixture. CC0-1.0.\n',
};

function serveSource(contents: Record<string, string>, head = revision) {
  const responses: Record<string, unknown> = {
    [repo]: { id: 7, full_name: 'Example/Fixture' },
    [`${repo}/git/commits/${revision}`]: { sha: revision, tree: { sha: tree } },
    [`${repo}/compare/${revision}...${head}?per_page=1`]: { status: 'ahead', merge_base_commit: { sha: revision } },
  };
  const entries = Object.entries(contents).map(([path, content]) => {
    const bytes = Buffer.from(content);
    const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    responses[`${repo}/git/blobs/${sha}`] = { sha, encoding: 'base64', content: bytes.toString('base64') };
    return { path, sha, size: bytes.length, type: 'blob', mode: '100644' };
  });
  responses[`${repo}/git/trees/${tree}?recursive=1`] = { sha: tree, truncated: false, tree: entries };
  exec.mockImplementation(async (command: string, args: string[]) => {
    if (command === 'git') {
      expect(args).toContain('ls-remote');
      expect(args).toContain('https://github.com/example/fixture.git');
      return { stdout: `${head}\tHEAD\n` };
    }
    expect(command).toBe('gh');
    expect(args.slice(0, -1)).toEqual(['api', '--hostname', 'github.com', '--method', 'GET']);
    const answer = responses[args.at(-1)!];
    if (!answer) throw new Error('unexpected fixture request');
    return { stdout: JSON.stringify(answer) };
  });
}

afterEach(() => exec.mockReset());

it('inspects only advertised GitHub objects and hashes the tracked metadata without running source commands', async () => {
  serveSource(files);
  const snapshot = await inspectSource(url, env);
  expect(snapshot.source).toEqual({ repository: 'example/fixture', id: 7, revision });
  expect(snapshot.unsupported).toBe(false);
  expect(Object.keys(snapshot.evidenceDigests).sort()).toEqual(['LICENSE', 'package.json', 'pnpm-lock.yaml']);
  expect(await snapshot.evidence(['LICENSE', 'absent'])).toEqual({
    LICENSE: createHash('sha256').update(files.LICENSE).digest('hex'),
  });
  expect(inferRecipe(snapshot).candidate?.build.artifact).toBe('dist');
  expect(exec.mock.calls.every(([, , options]) => options.env.OGM_INTERNAL_TOKEN === undefined)).toBe(true);
});

it('rechecks the saved revision when HEAD advances and blocks a different repository ID', async () => {
  serveSource(files, newer);
  const expected = { repository: 'example/fixture', id: 7, revision };
  expect((await inspectSource(url, env, expected)).source).toEqual(expected);
  await expect(inspectSource(url, env, { ...expected, id: 8 })).rejects.toThrow('repository identity');
});

it('rejects a Git LFS pointer even where the tree has no attributes file', async () => {
  serveSource({
    ...files,
    'art.dat': `version https://git-lfs.github.com/spec/v1\noid sha256:${tree.repeat(2).slice(0, 64)}\nsize 100\n`,
  });
  const snapshot = await inspectSource(url, env);
  expect(snapshot.unsupported).toBe(true);
  expect(inferRecipe(snapshot)).toMatchObject({ candidate: null, signals: { unresolved: ['unsupported_tree'] } });
});
