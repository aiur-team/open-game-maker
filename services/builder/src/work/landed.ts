import type { WorkFacts, WorkRef } from '@ogm/contracts';

import type { GitHubRequest } from '../github/issues.js';
import { record, split } from './github-reads.js';

/* The REST timeline does not say what closed a ticket. */
const CLOSER = `query($owner: String!, $repo: String!, $issue: Int!) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner
    defaultBranchRef { name }
    issue(number: $issue) {
      timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
        nodes { ... on ClosedEvent { createdAt closer {
          __typename
          ... on PullRequest { merged mergedAt baseRefName mergeCommit { oid } baseRepository { nameWithOwner } }
          ... on Commit { oid repository { nameWithOwner } }
        } } }
      }
    }
  }
}`;

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

/**
 * The commit that closed a ticket, by GitHub's own close event, once it is on the default branch of the ticket's own
 * repository. Undefined when somebody closed the ticket by hand, or the merge went elsewhere: a pull request that only
 * mentions the ticket proves nothing. Throws when GitHub does not answer, which is not the same as no proof.
 */
export async function landedBy(request: GitHubRequest, ref: WorkRef): Promise<WorkFacts['landed']> {
  const { owner, repo } = split(ref);
  const answer = record(
    (await request('POST /graphql', { query: CLOSER, variables: { owner, repo, issue: ref.issue } })).data,
  );
  const repository = record(record(answer.data).repository);
  const items = record(record(repository.issue).timelineItems).nodes;
  if (!Array.isArray(items)) throw new Error('GitHub did not say what closed the ticket');
  const closed = record(items[0]);
  const closer = record(closed.closer);
  const isPull = closer.__typename === 'PullRequest';
  const main = text(record(repository.defaultBranchRef).name);
  const home = text(record(isPull ? closer.baseRepository : closer.repository).nameWithOwner);
  /* A commit closes a ticket only when it reaches the default branch. */
  const branch = isPull ? text(closer.baseRefName) : main;
  const commit = isPull ? closer.merged === true && text(record(closer.mergeCommit).oid) : text(closer.oid);
  const at = text(isPull ? closer.mergedAt : closed.createdAt);
  if (!commit || !branch || !at || branch !== main || home !== text(repository.nameWithOwner)) return undefined;
  return { commit, branch, at };
}

/** Whether `head` contains `commit`, by GitHub's comparison. That never changes, so an answer is kept. */
export function createContains(request: GitHubRequest) {
  const known = new Map<string, boolean>();
  return async (repo: string, commit: string, head: string): Promise<boolean> => {
    if (commit === head) return true;
    const key = `${repo.toLowerCase()} ${commit} ${head}`;
    const before = known.get(key);
    if (before !== undefined) return before;
    const route = 'GET /repos/{owner}/{repo}/compare/{basehead}';
    const { status } = record(
      (await request(route, { ...split({ repo }), basehead: `${commit}...${head}`, per_page: 1 })).data,
    );
    if (typeof status !== 'string') throw new Error('GitHub did not compare the commits');
    const contains = status === 'ahead' || status === 'identical';
    known.set(key, contains);
    return contains;
  };
}
