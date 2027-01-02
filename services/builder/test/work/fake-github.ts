import { createIssuesClient, type GitHubRequest } from '../../src/github/issues.js';

type Issue = {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  state_reason: string | null;
  closed_at?: string;
  labels: string[];
  updated_at: string;
  comments: string[];
  timeline: Record<string, unknown>[];
  blockers: number;
  /** What GitHub's close event names as its cause. */
  closer?: Record<string, unknown>;
};

type Pull = { number: number; head: { ref: string; repo: { full_name: string } }; state: string; comments: string[] };
type Store = {
  issues: Map<number, Issue>;
  pulls: Map<number, Pull>;
  clock: number;
  loseCreateAcks: number;
  failCreates: number[];
};
type Params = Record<string, unknown>;

function touch(store: Store, issue: Issue) {
  store.clock += 1;
  issue.updated_at = new Date(Date.UTC(2026, 11, 18, 0, 0, store.clock)).toISOString();
}

const view = (issue: Issue) => ({
  number: issue.number,
  title: issue.title,
  body: issue.body,
  state: issue.state,
  state_reason: issue.state_reason,
  closed_at: issue.closed_at ?? null,
  labels: issue.labels.map((name) => ({ name })),
  updated_at: issue.updated_at,
  issue_dependencies_summary: { blocked_by: issue.blockers },
});
const ok = (data: unknown, headers: Record<string, string> = {}) => ({ status: 200, data, headers });

function get(store: Store, parameters: Params) {
  const issue = store.issues.get(Number(parameters.issue_number));
  if (!issue) throw Object.assign(new Error('Not Found'), { status: 404 });
  return issue;
}

/** An issue or a PR: GitHub keeps both their comments under the issue routes. */
const commented = (store: Store, parameters: Params) =>
  store.pulls.get(Number(parameters.issue_number)) ?? get(store, parameters);

function issueRoutes(store: Store, route: string, parameters: Params) {
  const page = Number(parameters.page ?? 1);
  switch (route) {
    case 'GET /repos/{owner}/{repo}/issues': {
      const label = String(parameters.labels);
      const found = [...store.issues.values()].filter((issue) => issue.labels.includes(label)).reverse();
      const size = Number(parameters.per_page ?? 30);
      return ok(found.slice((page - 1) * size, page * size).map(view));
    }
    case 'POST /repos/{owner}/{repo}/issues': {
      const failed = store.failCreates.shift();
      if (failed !== undefined) throw Object.assign(new Error('Create failed'), { status: failed });
      const issue: Issue = {
        number: store.issues.size + 1,
        title: String(parameters.title),
        body: String(parameters.body),
        state: 'open',
        state_reason: null,
        labels: [...(parameters.labels as string[])],
        updated_at: '',
        comments: [],
        timeline: [],
        blockers: 0,
      };
      touch(store, issue);
      store.issues.set(issue.number, issue);
      if (store.loseCreateAcks > 0) {
        store.loseCreateAcks -= 1;
        throw Object.assign(new Error('Bad Gateway'), { status: 502 });
      }
      return ok({ number: issue.number, html_url: `https://example.test/${issue.number}` });
    }
    case 'GET /repos/{owner}/{repo}/issues/{issue_number}': {
      const issue = get(store, parameters);
      const etag = `"${issue.updated_at}"`;
      const headers = parameters.headers as Record<string, string> | undefined;
      if (headers?.['if-none-match'] === etag) throw Object.assign(new Error('Not Modified'), { status: 304 });
      return ok(view(issue), { etag });
    }
    case 'PATCH /repos/{owner}/{repo}/issues/{issue_number}': {
      const issue = get(store, parameters);
      if (parameters.title !== undefined) issue.title = String(parameters.title);
      if (parameters.body !== undefined) issue.body = String(parameters.body);
      if (parameters.state !== undefined) {
        issue.state = parameters.state as 'open' | 'closed';
        issue.state_reason = (parameters.state_reason as string | undefined) ?? 'completed';
        if (issue.state === 'closed') issue.timeline.push({ event: 'closed' });
      }
      touch(store, issue);
      return ok(view(issue));
    }
    case 'GET /repos/{owner}/{repo}/pulls':
      return ok(page === 1 ? [...store.pulls.values()].filter(({ state }) => state === parameters.state) : []);
    case 'PATCH /repos/{owner}/{repo}/pulls/{pull_number}': {
      const pull = store.pulls.get(Number(parameters.pull_number))!;
      pull.state = String(parameters.state);
      return ok(pull);
    }
    default:
      return undefined;
  }
}

function sideRoutes(store: Store, route: string, parameters: Params) {
  const page = Number(parameters.page ?? 1);
  switch (route) {
    case 'POST /graphql': {
      const { closer = null } = get(store, { issue_number: (parameters.variables as Params).issue });
      const timelineItems = { nodes: [{ createdAt: '2026-12-18T01:00:00Z', closer }] };
      const repository = { nameWithOwner: 'owner/game', defaultBranchRef: { name: 'main' }, issue: { timelineItems } };
      return ok({ data: { repository } });
    }
    case 'POST /repos/{owner}/{repo}/labels':
      return ok({});
    case 'POST /repos/{owner}/{repo}/issues/{issue_number}/labels': {
      const issue = get(store, parameters);
      for (const name of parameters.labels as string[]) if (!issue.labels.includes(name)) issue.labels.push(name);
      touch(store, issue);
      return ok([]);
    }
    case 'DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}': {
      const issue = get(store, parameters);
      issue.labels = issue.labels.filter((name) => name !== parameters.name);
      touch(store, issue);
      return ok([]);
    }
    case 'GET /repos/{owner}/{repo}/issues/{issue_number}/comments':
      return ok(page === 1 ? commented(store, parameters).comments.map((body) => ({ body })) : []);
    case 'POST /repos/{owner}/{repo}/issues/{issue_number}/comments': {
      const target = commented(store, parameters);
      target.comments.push(String(parameters.body));
      if ('labels' in target) touch(store, target);
      return ok({});
    }
    case 'GET /repos/{owner}/{repo}/issues/{issue_number}/timeline':
      return ok(page === 1 ? get(store, parameters).timeline : []);
    default:
      throw new Error(`unexpected route ${route}`);
  }
}

/** One repository's issues held in memory behind the REST routes the issues client and work runner call. */
export function fakeGitHub() {
  const store: Store = { issues: new Map(), pulls: new Map(), clock: 0, loseCreateAcks: 0, failCreates: [] };
  const { issues, pulls } = store;
  const calls: string[] = [];
  const request: GitHubRequest = async (route, parameters) => {
    calls.push(route);
    return issueRoutes(store, route, parameters) ?? sideRoutes(store, route, parameters);
  };

  return {
    issues,
    pulls,
    calls,
    request,
    client: createIssuesClient({ token: 'fixture', request, sleep: async () => undefined }),
    /** What a worker or the launcher does to the issue outside the runner. */
    edit(number: number, change: (issue: Issue) => void) {
      const issue = issues.get(number)!;
      const before = issue.state;
      change(issue);
      if (issue.state === 'closed' && before === 'open') issue.timeline.push({ event: 'closed' });
      touch(store, issue);
    },
    /** GitHub creates the next `count` issues but the response never arrives. */
    loseCreateAcks(count: number) {
      store.loseCreateAcks = count;
    },
    /** The next creates fail with these statuses before GitHub stores anything. */
    failCreates(...statuses: number[]) {
      store.failCreates.push(...statuses);
    },
    reopen(number: number) {
      const issue = issues.get(number)!;
      issue.state = 'open';
      issue.state_reason = 'reopened';
      issue.timeline.push({ event: 'reopened' });
      touch(store, issue);
    },
    openPull(number: number, ref: string, repo = 'owner/game') {
      pulls.set(number, { number, head: { ref, repo: { full_name: repo } }, state: 'open', comments: [] });
    },
    linkPr(number: number, pr: number, merged: boolean, repo = 'owner/game') {
      issues.get(number)!.timeline.push({
        event: 'cross-referenced',
        source: {
          issue: {
            number: pr,
            pull_request: { merged_at: merged ? '2026-12-18T00:00:00Z' : null },
            repository: { full_name: repo },
          },
        },
      });
    },
  };
}
