import { execFileSync } from 'node:child_process';

export type Pull = {
  number: number;
  state: 'open' | 'closed';
  draft: boolean;
  merged?: boolean;
  created_at: string;
  body: string | null;
  labels: { name: string }[];
  head: { sha: string; ref: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } };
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
};

const ownRepo = (actual: string | undefined, expected: string) => actual?.toLowerCase() === expected.toLowerCase();
export const batchBranch = 'executor/core-batch/';
const shaPattern = /^[a-f0-9]{40}$/;
export const isSha = (value: string) => shaPattern.test(value);
const blockedLabel = (label: string) =>
  label === 'hold-for-look' || label.startsWith('hold:') || /^(agent|pc):(paused|parked|rework)$/.test(label);
const trusted = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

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
    return JSON.parse(
      execFileSync('gh', ['api', '--paginate', '--slurp', `repos/${this.repo}/${path}`], {
        encoding: 'utf8',
        timeout: 60_000,
        maxBuffer: 16 * 1024 * 1024,
      }),
    ) as T[];
  }

  pulls() {
    return this.pages<Pull[]>('pulls?state=open&per_page=100').flat();
  }

  pull(number: number) {
    return this.api<Pull>(`pulls/${number}`);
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

  candidate(pull: Pull, includePC: boolean): Candidate | undefined {
    if (!this.eligible(pull)) return;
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

    const result = this.required(pull.head.sha);
    if (result.state === 'red') return;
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
    if (
      check?.status === 'completed' &&
      ['cancelled', 'timed_out', 'stale', 'startup_failure'].includes(check.conclusion ?? '')
    ) {
      return { state: 'retry' };
    }
    if (check?.status === 'completed' && !['success', 'neutral', 'skipped'].includes(check.conclusion ?? '')) {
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
    return [
      ...closes.map((id) => `Closes #${id}`),
      ...tickets.map((id) => `Refs #${id}`),
      '',
      'Core batch members in merge order',
      '',
      ...candidates.map((pr) => `- #${pr.number} at \`${pr.sha}\``),
      '',
      '## Related work',
      '',
      'Reused: The reviewed changes in the member PRs listed above.',
      `Overlap: ${candidates.map((pr) => `#${pr.number}`).join(', ')} are the source PRs in this batch.`,
      'Verdict: Build and validate the combined change on main.',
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
