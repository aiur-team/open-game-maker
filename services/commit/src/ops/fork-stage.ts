import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import type { ExtractCommitOp } from './operation-types.js';

type StageOp = ExtractCommitOp<'ensure_fork_stage'> | ExtractCommitOp<'promote_fork_stage'>;
type Ref = { object: { sha: string } };

function matches(op: StageOp, repository: GameRepository): boolean {
  return (
    /^branch\/b_[0-7][0-9A-HJKMNP-TV-Z]{25}$/u.test(op.branch) &&
    /^[0-9a-f]{40}$/u.test(op.baseSha) &&
    (op.kind !== 'promote_fork_stage' ||
      (/^[0-9a-f]{40}$/u.test(op.stageSha) && /^[0-9a-f]{40}$/u.test(op.testedSha))) &&
    op.repository.owner.toLowerCase() === repository.owner.toLowerCase() &&
    op.repository.name.toLowerCase() === repository.name.toLowerCase() &&
    op.repository.path === repository.path
  );
}

async function ref(request: GitHubRequest, repository: GameRepository, name: string): Promise<string | null> {
  try {
    const result = await request<Ref>('GET /repos/{owner}/{repo}/git/ref/{ref}', {
      ...repository,
      repo: repository.name,
      ref: `heads/${name}`,
    });
    return result.data.object.sha;
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return null;
    throw error;
  }
}

export async function ensureForkStage(
  op: ExtractCommitOp<'ensure_fork_stage'>,
  context: OperationContext,
): Promise<CommitResult> {
  void op;
  void context;
  return refused('denylist', 'fork staging must run locally in the builder');
}

export async function promoteForkStage(
  op: ExtractCommitOp<'promote_fork_stage'>,
  context: OperationContext,
): Promise<CommitResult> {
  if (!context.authorizeForkPromotion || !(await context.authorizeForkPromotion(op)))
    return refused('denylist', 'fork promotion authorization is unavailable');
  const repository = await context.repos.resolve(op.gameId);
  if (!matches(op, repository)) return refused('path', 'fork staging repository or ref changed');
  const github = await context.app.forOwner(repository.owner);
  if (op.testedSha !== op.stageSha) {
    const commit = (sha: string) =>
      github.request<{ tree?: { sha?: string } }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
        ...repository,
        repo: repository.name,
        commit_sha: sha,
      });
    const [tested, staged] = await Promise.all([commit(op.testedSha), commit(op.stageSha)]);
    const testedTree = tested.data.tree?.sha;
    if (!testedTree || !/^[0-9a-f]{40}$/u.test(testedTree) || testedTree !== staged.data.tree?.sha)
      return refused('denylist', 'staging tree differs from the tested build');
  }
  const main = await ref(github.request, repository, 'main');
  if (main === op.stageSha) return { ok: true, sha: op.stageSha };
  if (main !== op.baseSha) {
    if (!main || !repository.path) return refused('denylist', 'main changed before promotion');
    const comparison = await github.request<{
      status: string;
      files?: { filename: string; previous_filename?: string }[];
    }>('GET /repos/{owner}/{repo}/compare/{basehead}', {
      ...repository,
      repo: repository.name,
      basehead: `${op.stageSha}...${main}`,
    });
    const otherGame = (path: string) =>
      /^games\/[a-z0-9]+(?:-[a-z0-9]+)*\//u.test(path) &&
      !path.split('/').some((part) => part === '.' || part === '..') &&
      !path.startsWith(`${repository.path}/`);
    if (
      comparison.data.status === 'ahead' &&
      comparison.data.files &&
      comparison.data.files.length < 300 &&
      comparison.data.files.every(
        (file) => otherGame(file.filename) && (!file.previous_filename || otherGame(file.previous_filename)),
      )
    )
      return { ok: true, sha: op.stageSha };
    return refused('denylist', 'main changed before promotion');
  }
  const stage = await ref(github.request, repository, op.branch);
  if (stage !== op.stageSha) return refused('denylist', 'fork staging ref changed');
  const verdict = await context.gate.evaluate({
    kind: op.kind,
    gameId: op.gameId,
    repository,
    baseSha: op.baseSha,
    sha: op.stageSha,
    gamePath: repository.path,
  });
  if (!verdict.allowed) return { ok: false, verdict };
  await github.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
    ...repository,
    repo: repository.name,
    ref: 'heads/main',
    sha: op.stageSha,
    force: false,
  });
  return { ok: true, sha: op.stageSha };
}
