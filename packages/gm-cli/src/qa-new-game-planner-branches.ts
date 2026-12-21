import type { GitHubRequest } from './qa-new-game-folder-github.js';
import { object } from './qa-new-game-pull-candidates.js';
import { qaFolderRemovals } from './qa-new-game-folder.js';

type PlannerBase = { branch: string; sha: string };
const shaPattern = /^[a-f0-9]{40}$/u;

async function matchingRefs(root: string, branch: string, request: GitHubRequest) {
  const refs = await request('GET', `${root}/git/matching-refs/heads/${branch}`);
  if (!Array.isArray(refs) || refs.length >= 100) throw new Error('QA planner branch lookup is incomplete');
  return refs.map((value) => {
    const entry = object(value);
    const sha = object(entry.object).sha;
    if (
      typeof entry.ref !== 'string' ||
      !entry.ref.startsWith('refs/heads/') ||
      typeof sha !== 'string' ||
      !shaPattern.test(sha)
    )
      throw new Error('invalid QA planner ref');
    return { branch: entry.ref.slice('refs/heads/'.length), sha };
  });
}

/** The driver assigns each planner its own aiur/<issue> branch. Accept only a checkpoint from that issue. */
export async function closeQaPlannerBranches(
  repo: string,
  folder: string,
  planners: number[],
  bases: PlannerBase[],
  request: GitHubRequest,
) {
  if (
    !/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/u.test(repo) ||
    planners.some((issue) => !Number.isSafeInteger(issue) || issue < 1)
  )
    throw new Error('invalid QA planner target');
  qaFolderRemovals(folder, [], false);
  const ownsBranch = (branch: string) =>
    planners.some((issue) => branch === `aiur/${issue}` || branch.startsWith(`aiur/${issue}-`));
  for (const base of bases) {
    if (
      !ownsBranch(base.branch) ||
      !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/u.test(base.branch) ||
      base.branch.includes('..') ||
      base.branch.includes('//') ||
      base.branch.endsWith('/') ||
      !shaPattern.test(base.sha)
    )
      throw new Error('QA planner checkpoint does not name the issue branch');
  }
  const root = `/repos/${repo}`;
  const candidates = new Map<string, string>();
  for (const planner of planners) {
    for (const ref of await matchingRefs(root, `aiur/${planner}`, request)) {
      if (ownsBranch(ref.branch)) candidates.set(ref.branch, ref.sha);
    }
  }
  for (const [branch, sha] of candidates) {
    if (!bases.some((base) => base.branch === branch && base.sha === sha))
      throw new Error('uncheckpointed QA planner branch requires inspection');
    const compare = object(await request('GET', `${root}/compare/main...${sha}`));
    if (
      !['ahead', 'behind', 'identical', 'diverged'].includes(String(compare.status)) ||
      !Array.isArray(compare.files) ||
      compare.files.length >= 300
    )
      throw new Error('QA planner branch diff is incomplete');
    if (
      compare.files.some((value) => {
        const file = object(value);
        return (
          typeof file.filename !== 'string' ||
          !file.filename.startsWith(`${folder}/`) ||
          typeof file.previous_filename === 'string' ||
          file.filename.split('/').some((part) => !part || part === '.' || part === '..')
        );
      })
    )
      throw new Error('QA planner branch changes other files');
    const query = new URLSearchParams({ state: 'open', head: `${repo.split('/')[0]}:${branch}`, per_page: '100' });
    const open = await request('GET', `${root}/pulls?${query}`);
    if (!Array.isArray(open) || open.length > 0) throw new Error('QA planner branch is used by an open pull');
    const exact = (await matchingRefs(root, branch, request)).filter((ref) => ref.branch === branch);
    if (exact.length !== 1 || exact[0]!.sha !== sha) throw new Error('QA planner branch changed during cleanup');
    await request('DELETE', `${root}/git/refs/heads/${branch}`);
    if ((await matchingRefs(root, branch, request)).some((ref) => ref.branch === branch))
      throw new Error('QA planner branch deletion was not verified');
  }
}
