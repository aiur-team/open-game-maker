import { gameSourcePath, gameSourcePrefix } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { readGameFolder } from './game-folder.js';
import { createCommit, createTree, gitBlobSha } from './git-data.js';
import { metadataFolder } from './metadata-folder.js';
import type { ExtractCommitOp } from './operation-types.js';
import { keptFromPublic } from './unreleased-work.js';

const HEAD = '.scene.json';
const LOG = '.revs.jsonl';

const revisionOf = (content: string): number => (JSON.parse(content) as { rev: number }).rev;

async function readText(request: GitHubRequest, repository: GameRepository, sha: string): Promise<string> {
  const blob = await request<{ content: string }>('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
    owner: repository.owner,
    repo: repository.name,
    file_sha: sha,
  });
  return Buffer.from(blob.data.content, 'base64').toString('utf8');
}

/** Makes `main` hold these files as the editor has them. Nothing is committed when it already does. */
export async function saveEditorFiles(
  op: ExtractCommitOp<'save_editor_files'>,
  context: OperationContext,
): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const kept = keptFromPublic(repository, op.unreleased);
  if (kept) return kept;
  const { request } = await context.app.forOwner(repository.owner);
  const identity = await context.app.identity();
  const target = { owner: repository.owner, repo: repository.name };
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = await mainHead(request, repository);
    const folder = await metadataFolder(request, repository, base);
    const { entries, truncated } = await readGameFolder({ request, repository, sha: base, gamePath: repository.path });
    if (truncated) return refused('size', 'game source tree is too large');
    const prefix = gameSourcePrefix(repository.path);
    const onMain = new Map(entries.map(({ path, sha }) => [`${prefix}${path}`, sha]));
    const changed = op.files
      .map(({ path, content }) => ({ path: gameSourcePath(folder, path), content }))
      .filter(({ path, content }) => onMain.get(path) !== gitBlobSha(Buffer.from(content)));
    const removed = op.removed.map((path) => gameSourcePath(folder, path)).filter((path) => onMain.has(path));
    /* A scene that somebody took further in the repository itself would lose those revisions. */
    const further = new Set<string>();
    for (const { path, content } of changed) {
      const current = path.endsWith(HEAD) ? onMain.get(path) : undefined;
      if (!current || revisionOf(await readText(request, repository, current)) <= revisionOf(content)) continue;
      const log = path.slice(0, -HEAD.length) + LOG;
      const theirs = onMain.get(log);
      const ours = op.files.find((file) => gameSourcePath(folder, file.path) === log)?.content;
      if (!theirs || !ours || !(await readText(request, repository, theirs)).startsWith(ours))
        return refused('denylist', 'main has a newer revision of this scene', path);
      further.add(path).add(log);
    }
    const files = changed.filter(({ path }) => !further.has(path));
    if (!files.length && !removed.length) return { ok: true, sha: base };

    const verdict = await context.gate.evaluate({
      kind: op.kind,
      gameId: op.gameId,
      repository,
      sha: base,
      files,
      gamePath: repository.path,
    });
    if (!verdict.allowed) return { ok: false, verdict };
    const parent = await request<{ tree: { sha: string } }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
      ...target,
      commit_sha: base,
    });
    const tree = await createTree(
      request,
      repository,
      [
        ...files.map((file) => ({ ...file, mode: '100644', type: 'blob' as const })),
        ...removed.map((path) => ({ path, mode: '100644', type: 'blob' as const, sha: null })),
      ],
      parent.data.tree.sha,
    );
    const sha = await createCommit(request, repository, `editor: save ${repository.slug}`, tree, identity, [base]);
    try {
      await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ...target, ref: 'heads/main', sha, force: false });
      return { ok: true, sha };
    } catch (error) {
      if (!(
        error instanceof GitHubRequestError &&
        error.status === 422 &&
        /fast.?forward|reference update failed/iu.test(error.message)
      ))
        throw error;
    }
  }
  return refused('denylist', 'main moved while the editor’s files were saved');
}
