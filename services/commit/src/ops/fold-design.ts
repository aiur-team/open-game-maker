import { DesignDocSchema, gameSourcePath } from '@ogm/contracts';
import { distributeDesign } from './distribute-design.js';
import { GitHubRequestError } from '../github-request.js';
import { mainHead } from '../boundary/inputs.js';
import { normalizeCommitPath } from '../paths.js';
import { refused } from '../result.js';
import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { createCommit, createTreeFromFiles } from './git-data.js';
import { gameOnMain } from './game-on-main.js';
import { mergedCommits } from './merged-commits.js';
import type { ExtractCommitOp } from './operation-types.js';
import { storedCommit } from './stored-commit.js';

type CommitData = { tree: { sha: string } };

function isNonFastForward(error: unknown): boolean {
  return (
    error instanceof GitHubRequestError &&
    error.status === 422 &&
    /fast.?forward|reference update failed/iu.test(error.message)
  );
}

/*
 * Folds a game's design files into the instance repository. A game's paths are relative to its own folder, so this is
 * where they get the `games/<slug>/` prefix; the path guard then refuses anything that lands outside that folder. A
 * promotion is the exception: its paths are repository-relative and must sit under `packages/`.
 */
export async function foldDesign(op: ExtractCommitOp<'fold_design'>, context: OperationContext): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const folder = repository.path;
  let files: { path: string; content: string }[] = [];
  for (const file of op.files) {
    let path: string;
    try {
      const relative = normalizeCommitPath(file.path);
      const alreadyPrefixed = relative === folder || relative.startsWith(`${folder}/`);
      path = op.promotion === true || alreadyPrefixed ? relative : gameSourcePath(folder, relative);
    } catch {
      return refused('path', 'unsafe repository path', file.path);
    }
    files.push({ path, content: file.content });
  }

  const github = await context.app.forOwner(repository.owner);
  const identity = await context.app.identity();
  const source = await storedCommit(context, github.request, op.gameId, repository, op.base);
  let base = source.sha;
  const isEffectiveFold = op.promotion !== true && op.files.length === 1 && op.files[0]?.path === 'design/design.json';
  const parsed = isEffectiveFold ? DesignDocSchema.parse(JSON.parse(op.files[0]!.content)) : undefined;
  const effective = parsed && {
    schemaVersion: parsed.schemaVersion,
    globals: parsed.globals,
    entities: parsed.entities,
  };
  const evaluate = (sha: string) =>
    context.gate.evaluate({
      kind: op.kind,
      gameId: op.gameId,
      repository,
      files,
      sha,
      gamePath: folder,
      ...(op.promotion === true ? { promotion: true } : {}),
    });
  /** Continues on main when the game there is still the one that was built; otherwise returns the operation's result. */
  const moveToMain = async (): Promise<CommitResult | null> => {
    const main = await mainHead(github.request, repository);
    if (effective) {
      const state = await gameOnMain(github.request, repository, source, main, files);
      if (state === 'too large') return refused('size', 'game source tree is too large');
      if (state === 'changed') return refused('denylist', 'game changed since the build');
      if (state === 'folded') {
        const verdict = await evaluate(main);
        return verdict.allowed ? { ok: true, sha: main } : { ok: false, verdict };
      }
    }
    base = main;
    return null;
  };
  /* A commit from before the game's move lacks the files that make its repository work, so never build on it. */
  if (source.keeps) {
    if (effective) files = await distributeDesign(github.request, repository, base, effective);
    const result = await moveToMain();
    if (result) return result;
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (effective) files = await distributeDesign(github.request, repository, base, effective);
    const verdict = await evaluate(base);
    if (!verdict.allowed) return { ok: false, verdict };

    try {
      const parent = await github.request<CommitData>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
        ...repository,
        repo: repository.name,
        commit_sha: base,
      });
      const tree = await createTreeFromFiles(github.request, repository, files, parent.data.tree.sha);
      const sha = await createCommit(github.request, repository, `design: fold ${op.gameId}`, tree, identity, [
        base,
        ...(await mergedCommits(github.request, repository, base, op.merged)),
      ]);
      await github.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
        ...repository,
        repo: repository.name,
        ref: 'heads/main',
        sha,
        force: false,
      });
      return { ok: true, sha };
    } catch (error) {
      if (!isNonFastForward(error)) throw error;
      if (attempt === 2) return refused('denylist', 'main moved during design fold');
      const result = await moveToMain();
      if (result) return result;
    }
  }
  return refused('denylist', 'main moved during design fold');
}
