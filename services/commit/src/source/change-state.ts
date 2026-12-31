import type { SourceChangeState } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { changedPaths, readGameFolder } from '../ops/game-folder.js';
import { isSavedBesideDesign } from '../ops/metadata-folder.js';
import { changePull } from '../ops/submit-change.js';
import type { GameRepository, GitHubRequest } from '../types.js';

type CheckRun = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  output?: { summary?: string | null };
};

const BOUNDARY = 'ogm/boundary';
/** Every change needs these to pass, also before GitHub lists them. */
const REQUIRED = [BOUNDARY, 'required'];
const PASSED = new Set(['success', 'neutral', 'skipped']);

function stateOf(runs: CheckRun[]): SourceChangeState['checks'] {
  const latest = new Map<string, CheckRun>();
  for (const run of [...runs].sort((left, right) => left.id - right.id)) latest.set(run.name, run);
  return [...new Set([...latest.keys(), ...REQUIRED])].sort().map((name) => {
    const run = latest.get(name);
    if (run?.status !== 'completed') return { name, state: 'waiting' };
    if (PASSED.has(run.conclusion ?? '')) return { name, state: 'passed' };
    /* Only our own check writes a reason that is safe to pass on. */
    const detail = name === BOUNDARY ? run.output?.summary : undefined;
    return { name, state: 'failed', ...(detail ? { detail } : {}) };
  });
}

/** Where a change from outside stands; null when the game has no such change. */
export async function changeState(
  request: GitHubRequest,
  repository: GameRepository,
  gameId: string,
  number: number,
): Promise<SourceChangeState | null> {
  const pull = await changePull({ request, repository }, gameId, number);
  if (!pull) return null;
  const at = { owner: repository.owner, repo: repository.name };
  const commit = pull.head.sha;
  const runs = await request<{ check_runs: CheckRun[] }>('GET /repos/{owner}/{repo}/commits/{ref}/check-runs', {
    ...at,
    ref: commit,
    per_page: 100,
  });
  const state: SourceChangeState = {
    change: number,
    state: pull.merged ? 'merged' : pull.state === 'open' ? 'open' : 'closed',
    title: pull.title,
    commit,
    checks: stateOf(runs.data.check_runs),
  };
  if (state.state !== 'open') return state;
  const [head, made] = await Promise.all([
    mainHead(request, repository),
    request<{ parents: { sha: string }[] }>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
      ...at,
      commit_sha: commit,
    }),
  ]);
  const base = made.data.parents[0]?.sha;
  if (base === undefined || base === head) return state;
  const folderAt = (sha: string) => readGameFolder({ request, repository, sha, gamePath: repository.path });
  const [before, now, own] = await Promise.all([base, head, commit].map(folderAt));
  /* The same comparison as when the change was handed in. */
  const edited = new Set(changedPaths(before!.entries, own!.entries));
  const changed = changedPaths(before!.entries, now!.entries).filter(
    (path) => edited.has(path) || !isSavedBesideDesign(path),
  );
  return changed.length > 0 ? { ...state, moved: { head, changed } } : state;
}
