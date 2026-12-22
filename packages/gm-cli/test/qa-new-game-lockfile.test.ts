import { expect, it, vi } from 'vitest';
import { createQaFolderGit } from '../src/qa-new-game-folder-github.js';
import { removeQaLockImporter, verifyQaCreationLock } from '../src/qa-new-game-lockfile.js';

const base = `lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n\n  games/other: {}\n\npackages:\n  foo@1.0.0: {}\n\nsnapshots:\n  foo@1.0.0: {}\n`;
const ownImporter = `  games/qa:\n    dependencies:\n      foo:\n        specifier: 1.0.0\n        version: 1.0.0\n`;
const populated = base.replace('  games/other: {}\n', `  games/other: {}\n${ownImporter}`);

it('removes only the game importer while preserving all other lock bytes and rejects ambiguous YAML', () => {
  expect(removeQaLockImporter(populated, 'games/qa')).toBe(base);
  expect(removeQaLockImporter(base, 'games/qa')).toBeNull();
  expect(() => removeQaLockImporter(populated.replace(ownImporter, ownImporter.repeat(2)), 'games/qa')).toThrow();
});

it('validates a creation lock against the immutable parent and rejects another importer changing', async () => {
  const head = 'a'.repeat(40);
  const previous = 'b'.repeat(40);
  const beforeBlob = 'c'.repeat(40);
  const afterBlob = 'd'.repeat(40);
  const manifest = 'e'.repeat(40);
  const blob = (content: string) => ({ content: Buffer.from(content).toString('base64'), encoding: 'base64' });
  const requestFor = (lock: string) =>
    vi.fn(async (_method: string, path: string): Promise<unknown> => {
      if (path.endsWith(`/git/commits/${head}`)) return { parents: [{ sha: previous }] };
      if (path.endsWith(`/contents/pnpm-lock.yaml?ref=${previous}`)) return { type: 'file', sha: beforeBlob };
      if (path.endsWith(`/contents/pnpm-lock.yaml?ref=${head}`)) return { type: 'file', sha: afterBlob };
      if (path.endsWith(`/contents/games/qa/package.json?ref=${head}`)) return { type: 'file', sha: manifest };
      if (path.endsWith(`/git/blobs/${beforeBlob}`)) return blob(base);
      if (path.endsWith(`/git/blobs/${afterBlob}`)) return blob(lock);
      if (path.endsWith(`/git/blobs/${manifest}`)) return blob(JSON.stringify({ dependencies: { foo: '1.0.0' } }));
      throw new Error('unexpected request');
    });
  await expect(
    verifyQaCreationLock('/repos/example/games', 'games/qa', head, requestFor(populated)),
  ).resolves.toBeUndefined();
  const altered = populated.replace('games/other: {}', 'games/wrong: {}');
  await expect(verifyQaCreationLock('/repos/example/games', 'games/qa', head, requestFor(altered))).rejects.toThrow(
    /other importers/,
  );
});

it('writes only the proven lock update alongside the owned folder deletion', async () => {
  const head = 'a'.repeat(40);
  const tree = 'b'.repeat(40);
  const lock = 'c'.repeat(40);
  const request = vi.fn(async (method: string, path: string): Promise<unknown> => {
    if (path.endsWith('/git/ref/heads/main')) return { object: { sha: head } };
    if (path.endsWith(`/git/commits/${head}`)) return { tree: { sha: tree } };
    if (path.endsWith(`/git/trees/${tree}?recursive=1`))
      return { tree: [{ path: 'pnpm-lock.yaml', type: 'blob', mode: '100644', sha: lock }], truncated: false };
    if (path.endsWith(`/git/blobs/${lock}`))
      return { content: Buffer.from(populated).toString('base64'), encoding: 'base64' };
    if (method === 'POST' && path.endsWith('/git/trees')) return { sha: 'd'.repeat(40) };
    if (method === 'POST' && path.endsWith('/git/commits')) return { sha: 'e'.repeat(40) };
    if (method === 'POST' && path.endsWith('/git/refs')) return {};
    if (method === 'POST' && path.endsWith('/pulls')) return { number: 7 };
    throw new Error('unexpected request');
  });
  const git = createQaFolderGit('example/games', 'games/qa', 'run-1', request);
  await git.readMain();
  await expect(git.openRemovalPull(head, [], base.replace('games/other', 'games/wrong'))).rejects.toThrow(
    /invalid QA folder removal/,
  );
  await expect(git.openRemovalPull(head, [], base)).resolves.toBe(7);
  expect(request).toHaveBeenCalledWith('POST', '/repos/example/games/git/trees', {
    base_tree: tree,
    tree: [{ path: 'pnpm-lock.yaml', type: 'blob', mode: '100644', content: base }],
  });
});
