import { createHash } from 'node:crypto';
import { DesignDocSchema, gameSourcePath } from '@ogm/contracts';
import { distributeDesign } from './distribute-design.js';
import { readGameFolder } from './game-folder.js';
import { GitHubRequestError } from '../github-request.js';
import { mainHead } from '../boundary/inputs.js';
import { normalizeCommitPath } from '../paths.js';
import { refused } from '../result.js';
import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { createCommit, createTreeFromFiles } from './git-data.js';
import type { ExtractCommitOp } from './operation-types.js';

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
  let files = [];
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
  let base = op.base;
  const isEffectiveFold = op.promotion !== true && op.files.length === 1 && op.files[0]?.path === 'design/design.json';
  const parsed = isEffectiveFold ? DesignDocSchema.parse(JSON.parse(op.files[0]!.content)) : undefined;
  const effective = parsed && {
    schemaVersion: parsed.schemaVersion,
    globals: parsed.globals,
    entities: parsed.entities,
  };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (effective) files = await distributeDesign(github.request, repository, base, effective);
    const verdict = await context.gate.evaluate({
      kind: op.kind,
      gameId: op.gameId,
      repository,
      files,
      sha: base,
      gamePath: folder,
      ...(op.promotion === true ? { promotion: true } : {}),
    });
    if (!verdict.allowed) return { ok: false, verdict };

    try {
      const parent = await github.request<CommitData>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
        ...repository,
        repo: repository.name,
        commit_sha: base,
      });
      const tree = await createTreeFromFiles(github.request, repository, files, parent.data.tree.sha);
      const sha = await createCommit(github.request, repository, `design: fold ${op.gameId}`, tree, identity, [base]);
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
      const next = await mainHead(github.request, repository);
      if (effective) {
        const [built, current] = await Promise.all(
          [op.base, next].map((sha) => readGameFolder({ request: github.request, repository, sha, gamePath: folder })),
        );
        const signature = (entries: typeof built.entries) =>
          JSON.stringify(
            entries.map(({ path, mode, sha }) => [path, mode, sha]).sort((a, b) => a[0]!.localeCompare(b[0]!)),
          );
        if (built.truncated || current.truncated) return refused('size', 'game source tree is too large');
        if (signature(built.entries) !== signature(current.entries)) {
          // A ref update can succeed even when its response is lost. Recognize only the exact intended fold,
          // and require every other game file to remain unchanged before reusing that commit.
          const desired = files;
          const expected = new Map(built.entries.map((entry) => [entry.path, { mode: entry.mode, sha: entry.sha }]));
          for (const file of desired) {
            const bytes = Buffer.from(file.content);
            const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
            expected.set(file.path.slice(folder.length + 1), { mode: '100644', sha });
          }
          const matches =
            current.entries.length === expected.size &&
            current.entries.every((entry) => {
              const item = expected.get(entry.path);
              return item?.mode === entry.mode && item.sha === entry.sha;
            });
          if (!matches) return refused('denylist', 'game changed since the build');
          const verdict = await context.gate.evaluate({
            kind: op.kind,
            gameId: op.gameId,
            repository,
            files: desired,
            sha: next,
            gamePath: folder,
          });
          return verdict.allowed ? { ok: true, sha: next } : { ok: false, verdict };
        }
      }
      base = next;
    }
  }
  return refused('denylist', 'main moved during design fold');
}
