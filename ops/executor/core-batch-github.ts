import { execFileSync } from 'node:child_process';

import { pendingHostSteps } from './host-steps.ts';

export type Pull = {
  number: number;
  state: 'open' | 'closed';
  draft: boolean;
  merged?: boolean;
  merge_commit_sha?: string | null;
  created_at: string;
  body: string | null;
  labels: { name: string }[];
  head: { sha: string; ref: string; repo: { full_name: string } | null };
  base: { ref: string; sha: string; repo: { full_name: string } };
};

type Check = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  head_sha: string;
  app: { slug: string } | null;
  html_url?: string;
};

type Status = { id: number; context: string; state: string };

export type Candidate = {
  number: number;
  sha: string;
  tickets: number[];
  owningTicket: number;
  closes: number[];
  pc: boolean;
  priority: number;
  created: string;
  needsApproval?: boolean;
  uiReview?: { designSources: string[] };
};

const ownRepo = (actual: string | undefined, expected: string) => actual?.toLowerCase() === expected.toLowerCase();
export const batchBranch = 'executor/core-batch/';
const shaPattern = /^[a-f0-9]{40}$/;
export const isSha = (value: string) => shaPattern.test(value);
const blockedLabel = (label: string) =>
  label === 'hold-for-look' || label.startsWith('hold:') || /^(agent|pc):(paused|parked|rework)$/.test(label);
const trusted = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const interruptedCheck = new Set(['cancelled', 'timed_out', 'stale', 'startup_failure', 'action_required']);
const requiredJobs = new Set([
  'detect changes',
  'PR body check',
  'gates',
  'build',
  'workspace',
  'workspace apps',
  'workspace web',
  'Open Games typecheck',
  'Design check',
  'ops shell tests',
  'voice host',
  'handheld runtime (x86 + armhf)',
]);

function uiReview(body: string): Candidate['uiReview'] {
  const heading = /^##[ \t]+UI review[ \t]*\r?\n/m.exec(body);
  if (!heading) return;
  const section = body.slice(heading.index + heading[0].length).split(/^##[ \t]+/m, 1)[0];
  const critique = /^[ \t]*(?:[-*][ \t]*)?Impeccable:[ \t]*(\S.*)$/m.exec(section)?.[1].trim();
  if (!critique || /^(?:none|n\/?a|todo|tbd|pending|<.*>)\.?$/i.test(critique)) return;
  const design = /^[ \t]*(?:[-*][ \t]*)?Design:[ \t]*(\S.*)$/m.exec(section)?.[1] ?? '';
  const paths = design.match(/(?:games\/[a-z0-9][a-z0-9-]*\/design|docs\/design)\/[^\s`'"()<>[\]]+/g) ?? [];
  return {
    designSources: paths.map((path) => path.replace(/[.,;:]+$/, '')).filter((path) => !path.includes('#')),
  };
}

export class Github {
  readonly repo: string;

  constructor(repo: string) {
    this.repo = repo;
  }

  api<T>(path: string, method?: string, data?: object): T {
    const args = ['api'];
    if (method) args.push('--method', method);
    args.push(`repos/${this.repo}/${path}`);
    if (data) args.push('--input', '-');
    return JSON.parse(
      execFileSync('gh', args, { input: data && JSON.stringify(data), encoding: 'utf8', timeout: 60_000 }),
    ) as T;
  }

  pages<T>(path: string): T[] {
    // GitHub CLI 2.46 supports emitting each page as a compact JSON line with jq.
    const output = execFileSync('gh', ['api', '--paginate', '--jq', 'tojson', `repos/${this.repo}/${path}`], {
      encoding: 'utf8',
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return output
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as T);
  }

  pulls() {
    return this.pages<Pull[]>('pulls?state=open&per_page=100').flat();
  }

  pull(number: number) {
    return this.api<Pull>(`pulls/${number}`);
  }

  requireFreshMain() {
    type Rule = {
      type: string;
      parameters?: {
        strict_required_status_checks_policy?: boolean;
        required_status_checks?: { context: string }[];
      };
    };
    const rules = this.pages<Rule[]>('rules/branches/main?per_page=100').flat();
    if (
      !rules.some(
        ({ type, parameters }) =>
          type === 'required_status_checks' &&
          parameters?.strict_required_status_checks_policy &&
          parameters.required_status_checks?.some(({ context }) => context === 'required'),
      )
    ) {
      throw new Error('main must require branches to be up to date for the required check before landing a core batch');
    }
  }

  mergeBatch(number: number, head: string) {
    const result = this.api<{ merged: boolean; sha: string }>(`pulls/${number}/merge`, 'PUT', {
      sha: head,
      merge_method: 'merge',
    });
    if (!result.merged || !isSha(result.sha)) throw new Error(`GitHub did not confirm merge of batch PR #${number}`);
    return result.sha;
  }

  verifyBatchMerge(number: number, mergeSha: string, base: string, head: string, members: Candidate[]) {
    type Commit = { parents: { sha: string }[]; tree: { sha: string } };
    const landed = this.api<Commit>(`git/commits/${mergeSha}`);
    const checked = this.api<Commit>(`git/commits/${head}`);
    if (landed.parents.map(({ sha }) => sha).join(',') !== `${base},${head}` || landed.tree.sha !== checked.tree.sha) {
      throw new Error(`Batch PR #${number} merged with unexpected parents or tree at ${mergeSha}`);
    }
    const waiting = [];
    for (const member of members) {
      const pull = this.pull(member.number);
      if (pull.head.sha !== member.sha || (pull.state === 'closed' && !pull.merged)) {
        throw new Error(`Batch PR #${number} landed but member PR #${member.number} no longer matches its receipt`);
      }
      if (!pull.merged) waiting.push(member.number);
    }
    return waiting;
  }

  eligible(pull: Pull): boolean {
    return (
      pull.state === 'open' &&
      !pull.draft &&
      pull.base.ref === 'main' &&
      ownRepo(pull.base.repo.full_name, this.repo) &&
      ownRepo(pull.head.repo?.full_name, this.repo) &&
      !pull.head.ref.startsWith(batchBranch) &&
      isSha(pull.head.sha) &&
      !pull.labels.some(({ name }) => blockedLabel(name))
    );
  }

  private hasPendingHostSteps(pull: Pull): boolean {
    if (!pendingHostSteps(pull.body)) return false;
    console.log(`#${pull.number}: waiting for required host steps`);
    return true;
  }

  hostStepsReady(members: Candidate[], pulls: Pull[]): boolean {
    return members.every(({ number }) => {
      const pull = pulls.find((entry) => entry.number === number);
      if (pull) return !this.hasPendingHostSteps(pull);
      console.log(`#${number}: missing from the current list of open PRs`);
      return false;
    });
  }

  candidate(pull: Pull, includePC: boolean, checkRequired = true): Candidate | undefined {
    if (!this.eligible(pull) || this.hasPendingHostSteps(pull)) return;
    // Only promote the opening ticket links to closing keywords on the batch PR.
    const links = [];
    for (const line of (pull.body ?? '').trimStart().split(/\r?\n/)) {
      const link = /^(closes?|fix(?:e[sd])?|resolve[sd]?|refs?)[ \t]+(#\d+(?:[ \t]*(?:,|and)[ \t]*#\d+)*)[ \t]*$/i.exec(
        line,
      );
      if (!link) break;
      links.push(link);
    }
    const ids = (text: string) => [...text.matchAll(/#(\d+)\b/g)].map((match) => Number(match[1]));
    const closes = [...new Set(links.filter((match) => !/^ref/i.test(match[1])).flatMap((match) => ids(match[2])))];
    const tickets = [...new Set(links.flatMap((match) => ids(match[2])))];
    const branchTicket = /^aiur\/(\d+)(?:$|-)/.exec(pull.head.ref)?.[1];
    if (branchTicket && !tickets.includes(Number(branchTicket))) tickets.push(Number(branchTicket));
    if (!links.length || tickets.some((id) => !Number.isSafeInteger(id) || id < 1)) return;

    const labels = pull.labels.map(({ name }) => name);
    const issues: number[] = [];
    for (const ticket of tickets) {
      let linked;
      try {
        linked = this.api<{ pull_request?: object; labels: { name: string }[] }>(`issues/${ticket}`);
      } catch (error) {
        if (error && typeof error === 'object' && 'stderr' in error && /\(HTTP 404\)/.test(String(error.stderr))) {
          console.log(`#${pull.number}: linked ticket #${ticket} is unavailable`);
          return;
        }
        throw error;
      }
      if (linked.pull_request) continue;
      issues.push(ticket);
      labels.push(...linked.labels.map(({ name }) => name));
    }
    const owningTicket = issues.includes(Number(branchTicket)) ? Number(branchTicket) : issues[0];
    if (!owningTicket) return;
    const pc = labels.some((label) => label.startsWith('pc:'));
    if (labels.some(blockedLabel) || (pc && !includePC)) return;

    if (checkRequired && this.required(pull.head.sha).state === 'red') return;
    const priorities = labels.map((label) => /^priority:(\d+)$/.exec(label)).filter((match) => match !== null);
    return {
      number: pull.number,
      sha: pull.head.sha,
      tickets,
      owningTicket,
      closes: closes.filter((ticket) => issues.includes(ticket)),
      pc,
      priority: Math.min(Number.MAX_SAFE_INTEGER, ...priorities.map((match) => Number(match[1]))),
      created: pull.created_at,
      uiReview: uiReview(pull.body ?? ''),
    };
  }

  reviews(number: number, head: string) {
    type Review = {
      id: number;
      state: string;
      commit_id: string;
      author_association: string;
      user: { login: string } | null;
    };
    const latest = new Map<string, Review>();
    const rows = this.pages<Review[]>(`pulls/${number}/reviews?per_page=100`).flat();
    for (const review of rows.sort((a, b) => a.id - b.id)) {
      if (
        review.user &&
        trusted.has(review.author_association) &&
        review.state !== 'COMMENTED' &&
        review.state !== 'PENDING'
      ) {
        latest.set(review.user.login, review);
      }
    }
    return {
      blocked: [...latest.values()].some((review) => review.state === 'CHANGES_REQUESTED'),
      approved: [...latest.values()].some((review) => review.state === 'APPROVED' && review.commit_id === head),
    };
  }

  required(head: string, actionsOnly = false): { state: 'green' | 'pending' | 'red' | 'retry'; url?: string } {
    const check = this.pages<{ check_runs: Check[] }>(`commits/${head}/check-runs?check_name=required&per_page=100`)
      .flatMap((page) => page.check_runs)
      .filter((row) => row.name === 'required' && row.head_sha === head && row.app?.slug === 'github-actions')
      .sort((a, b) => b.id - a.id)[0];
    const status = actionsOnly
      ? undefined
      : this.pages<Status[]>(`commits/${head}/statuses?per_page=100`)
          .flat()
          .filter((row) => row.context === 'required')
          .sort((a, b) => b.id - a.id)[0];
    if (status?.state === 'failure' || status?.state === 'error') return { state: 'red' };
    if (check?.status === 'completed' && interruptedCheck.has(check.conclusion ?? '')) {
      return { state: 'retry' };
    }
    if (check?.status === 'completed' && !['success', 'neutral', 'skipped'].includes(check.conclusion ?? '')) {
      if (actionsOnly && !this.hostedGateFailed(check)) return { state: 'retry' };
      return { state: 'red', url: check.html_url };
    }
    return {
      state:
        (check?.status === 'completed' || (!actionsOnly && status?.state === 'success' && !check)) &&
        (!status || status.state === 'success') &&
        (!actionsOnly || check?.conclusion === 'success')
          ? 'green'
          : check?.status === 'completed'
            ? 'retry'
            : 'pending',
    };
  }

  private hostedGateFailed(check: Check): boolean {
    const job = this.api<{ run_id: number; run_attempt: number }>(`actions/jobs/${check.id}`);
    const jobs = this.pages<{ jobs: { name: string; conclusion: string | null }[] }>(
      `actions/runs/${job.run_id}/attempts/${job.run_attempt}/jobs?per_page=100`,
    )
      .flatMap((page) => page.jobs)
      .filter(({ name }) => requiredJobs.has(name) || name.startsWith('browser tests ('));
    // The required job reports failure for every non-success, including interrupted dependencies.
    return (
      !jobs.some(({ conclusion }) => !conclusion || interruptedCheck.has(conclusion)) &&
      jobs.some(({ conclusion }) => conclusion === 'failure')
    );
  }

  batchBody({
    base,
    head,
    localLog,
    members: candidates,
  }: {
    base: string;
    head: string;
    localLog: string;
    members: Candidate[];
  }) {
    const closes = [...new Set(candidates.flatMap((pr) => pr.closes))];
    const tickets = [...new Set(candidates.flatMap((pr) => pr.tickets))].filter((id) => !closes.includes(id));
    const reviewedUI = candidates.filter((pr) => pr.uiReview);
    const designSources = [...new Set(reviewedUI.flatMap((pr) => pr.uiReview?.designSources ?? []))];
    return [
      ...closes.map((id) => `Closes #${id}`),
      ...tickets.map((id) => `Refs #${id}`),
      '',
      'Core batch members in merge order',
      '',
      ...candidates.map((pr) => `- #${pr.number} at \`${pr.sha}\``),
      '',
      'Roles: used none; added none; dropped none',
      '',
      '## Related work',
      '',
      'Reused: The reviewed changes in the member PRs listed above.',
      `Overlap: ${candidates.map((pr) => `#${pr.number}`).join(', ')} are the source PRs in this batch.`,
      'Verdict: Build and validate the combined change on main.',
      ...(reviewedUI.length
        ? [
            '',
            '## UI review',
            '',
            `Impeccable: See the member critiques in ${reviewedUI.map((pr) => `#${pr.number}`).join(', ')}.`,
            ...(designSources.length ? [`Design: ${designSources.map((path) => `\`${path}\``).join(', ')}`] : []),
          ]
        : []),
      '',
      '## Local tests',
      '',
      'Policy: partial',
      `Tested head: ${head}`,
      `Base: origin/main @ ${base}`,
      'Selection: changed packages and their workspace dependents on the ordered union. The hosted required check covers the remaining gates.',
      `- \`executor/core-batch.sh\` -> ${localLog}`,
    ].join('\n');
  }
}
