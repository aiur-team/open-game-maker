import { TrackerError, type Repository } from './tracker.js';

export type TicketRef = { repo: string; issue: number };
export type OpenPull = {
  /** Its repository, in lower case. */
  repo: string;
  number: number;
  title: string;
  labels: string[];
  /** The tickets its text closes or refers to, first one first. */
  refs: TicketRef[];
  draft: boolean;
  conflicting: boolean;
  /** Null when the pull request has no checks, or GitHub does not say. */
  checks: 'passed' | 'failed' | 'running' | null;
};
/** `merged` holds the tickets that a recently merged pull request closes. */
export type PullsSnapshot = { pulls: OpenPull[]; merged: TicketRef[]; stale: boolean };

const TTL_MS = 60_000;
const QUERY = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){
open:pullRequests(states:OPEN,first:50,after:$after,orderBy:{field:CREATED_AT,direction:DESC}){
nodes{number title body isDraft mergeable labels(first:30){nodes{name}}
commits(last:1){nodes{commit{statusCheckRollup{state}}}}}pageInfo{hasNextPage endCursor}}
merged:pullRequests(states:MERGED,first:50,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{body}}}}`;

type PullNode = {
  number: number;
  title: string;
  body: string | null;
  isDraft: boolean;
  mergeable: string;
  labels: { nodes: ({ name: string } | null)[] } | null;
  commits: { nodes: ({ commit: { statusCheckRollup: { state: string } | null } | null } | null)[] } | null;
};
type Page = {
  open: { nodes: (PullNode | null)[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  merged: { nodes: ({ body: string | null } | null)[] };
};

const CLOSING = 'close[sd]?|fix(?:e[sd])?|resolve[sd]?';
const REF = String.raw`(?:[\w.-]+/[\w.-]+)?#[1-9]\d*`;

/** The tickets named behind a word such as `Closes`; without an owner they are in the pull request's repository. */
function ticketRefs(body: string | null, repo: string, words: string): TicketRef[] {
  const named = new RegExp(String.raw`\b(?:${words})\s*:?\s+(${REF}(?:\s*(?:,|and)\s*${REF})*)`, 'giu');
  return [...(body ?? '').matchAll(named)].flatMap((match) =>
    [...match[1]!.matchAll(/([\w.-]+\/[\w.-]+)?#(\d+)/gu)].map(([, other, issue]) => ({
      repo: (other ?? repo).toLowerCase(),
      issue: Number(issue),
    })),
  );
}

function checksOf(node: PullNode): OpenPull['checks'] {
  const state = node.commits?.nodes[0]?.commit?.statusCheckRollup?.state;
  if (!state) return null;
  return state === 'SUCCESS' ? 'passed' : state === 'FAILURE' || state === 'ERROR' ? 'failed' : 'running';
}

async function readPage(token: string, fetcher: typeof fetch, repo: Repository, after: string | null): Promise<Page> {
  const response = await fetcher('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { owner: repo.owner, name: repo.name, after } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new TrackerError(response.status, response.headers);
  // A token that may not read checks still gets the rest, with `errors` beside it.
  const { data } = (await response.json()) as { data?: { repository?: Page | null } | null };
  if (!data?.repository?.open || !data.repository.merged) throw new Error('Invalid pull request response');
  return data.repository;
}

async function readPulls(token: string, fetcher: typeof fetch, repo: Repository) {
  const name = `${repo.owner}/${repo.name}`.toLowerCase();
  const pulls: OpenPull[] = [];
  let merged: TicketRef[] | undefined;
  let after: string | null = null;
  do {
    const page: Page = await readPage(token, fetcher, repo, after);
    merged ??= page.merged.nodes.flatMap((node) => ticketRefs(node?.body ?? null, name, CLOSING));
    for (const node of page.open.nodes)
      if (node)
        pulls.push({
          repo: name,
          number: node.number,
          title: node.title,
          labels: (node.labels?.nodes ?? []).flatMap((label) => (label ? [label.name] : [])),
          refs: ticketRefs(node.body, name, `${CLOSING}|refs?`),
          draft: node.isDraft,
          conflicting: node.mergeable === 'CONFLICTING',
          checks: checksOf(node),
        });
    after = page.open.pageInfo.hasNextPage ? page.open.pageInfo.endCursor : null;
  } while (after);
  return { pulls, merged };
}

/** Reads a repository's open pull requests: one shared copy a minute, and the last one while GitHub gives none. */
export function createOpenPullsReader(token: string, fetcher: typeof fetch = globalThis.fetch) {
  type Entry = { until: number; last?: PullsSnapshot; pending?: Promise<PullsSnapshot> };
  const entries = new Map<string, Entry>();
  return (repo: Repository): Promise<PullsSnapshot> => {
    const key = `${repo.owner}/${repo.name}`.toLowerCase();
    const entry: Entry = entries.get(key) ?? { until: 0 };
    entries.set(key, entry);
    if (entry.pending) return entry.pending;
    if (entry.until > Date.now())
      return entry.last ? Promise.resolve(entry.last) : Promise.reject(new Error('Pull requests unavailable'));
    entry.pending = readPulls(token, fetcher, repo)
      .then((read) => (entry.last = { ...read, stale: false }))
      .catch((error: unknown) => {
        if (!entry.last) throw error;
        return (entry.last = { ...entry.last, stale: true });
      })
      .finally(() => {
        entry.until = Date.now() + TTL_MS;
        entry.pending = undefined;
      });
    return entry.pending;
  };
}
