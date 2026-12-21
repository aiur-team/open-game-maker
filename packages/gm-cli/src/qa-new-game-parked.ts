import type { QaGameReport } from './qa-new-game-api.js';
import type { GitHubRequest } from './qa-new-game-folder-github.js';

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('invalid GitHub response');
  return value as Record<string, unknown>;
}

function dispatchLabel(name: string, slug: string): boolean {
  return (
    name === 'source:app' ||
    (/^(agent|pc|nuc):/u.test(name) && name !== 'agent:parked') ||
    (name.startsWith(`${slug}:`) &&
      /:(todo|queued|in-progress|ci-wait|human-review|merging|rework|done|error|cancelled|blocked|paused)$/u.test(name))
  );
}

/** The work runner receives its runnable state through labels. Check the issue history as well as its current state. */
async function checkHistory(path: string, slug: string, request: GitHubRequest): Promise<void> {
  const events = await request('GET', `${path}/events?per_page=100`);
  if (!Array.isArray(events) || events.length >= 100) throw new Error('parked ticket history is incomplete');
  for (const value of events) {
    const event = object(value);
    if (event.event !== 'labeled') continue;
    const name = object(event.label).name;
    if (typeof name !== 'string') throw new Error('invalid GitHub label event');
    if (dispatchLabel(name, slug)) throw new Error('a parked plan ticket previously received a dispatch label');
  }
}

/** Return null while the planner is still filing. All returned evidence is safe to retain after cleanup. */
export async function parkedPlan(
  repo: string,
  requestId: string,
  parentIssue: number,
  report: QaGameReport,
  request: GitHubRequest,
) {
  if (!/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/u.test(repo) || !/^j_[A-Za-z0-9_-]+$/u.test(requestId))
    throw new Error('invalid parked plan target');
  const slug = report.game.slug;
  if (!report.game.test || !slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug))
    throw new Error('parked plan is not a verified test game');
  const children = report.jobs.filter((job) => job.kind === 'feature');
  if (
    children.some((job) => {
      const match = /^planner:(j_[A-Za-z0-9_-]+):[A-Za-z0-9_-]{1,60}$/u.exec(job.idempotencyKey ?? '');
      return match?.[1] !== requestId;
    })
  )
    throw new Error('unexpected feature job on the QA game');
  if (children.some((job) => !Number.isInteger(job.complexity) || job.complexity! < 1 || job.complexity! > 5))
    throw new Error('plan child is missing its recorded complexity');
  if (children.some((job) => !job.plannerRole?.startsWith('role:')))
    throw new Error('plan child is missing its recorded role');
  if (children.some((job) => job.aiurRunId !== null)) throw new Error('a plan child has a worker run receipt');
  if (children.some((job) => job.state !== 'queued')) throw new Error('a plan child left its parked queue state');
  if (!children.length) return null;

  const tickets = children.map((job) => {
    const records = report.tickets.filter((ticket) => ticket.jobId === job.id);
    if (records.length > 1) throw new Error('plan child has multiple ticket records');
    const ticket = records[0];
    if (ticket && ticket.todoAt !== null) throw new Error('plan child has a dispatch checkpoint');
    if (!ticket || !ticket.filedAt || job.issue === null) return null;
    if (
      job.issue !== ticket.issue ||
      !/^[a-f0-9]{64}$/u.test(ticket.sig ?? '') ||
      !Number.isSafeInteger(ticket.issue) ||
      ticket.issue < 1 ||
      job.repo?.toLowerCase() !== repo.toLowerCase() ||
      ticket.repo.toLowerCase() !== repo.toLowerCase()
    )
      throw new Error('plan child ticket checkpoint does not match the job');
    return ticket;
  });
  if (tickets.some((ticket) => ticket === null)) return null;
  const filed = tickets.filter((ticket) => ticket !== null);
  if (new Set(filed.map((ticket) => ticket.issue)).size !== filed.length)
    throw new Error('duplicate parked plan issue checkpoint');
  const query = new URLSearchParams({ state: 'open', labels: `game:${slug},ogm:planner-child`, per_page: '100' });
  const issues = await request('GET', `/repos/${repo}/issues?${query}`);
  if (!Array.isArray(issues) || issues.length >= 100) throw new Error('parked plan issue list is incomplete');
  if (issues.length !== filed.length) throw new Error('parked plan issue list does not match its job checkpoints');

  const evidence = [];
  for (const ticket of filed) {
    const child = children.find((job) => job.id === ticket.jobId)!;
    const issue = object(issues.find((value) => object(value).number === ticket.issue));
    if (
      'pull_request' in issue ||
      issue.state !== 'open' ||
      !Array.isArray(issue.labels) ||
      typeof issue.body !== 'string'
    )
      throw new Error('invalid parked plan issue');
    const labels = issue.labels.map((label) => object(label).name);
    if (!labels.every((label): label is string => typeof label === 'string')) throw new Error('invalid plan labels');
    if (
      ![
        'agent:parked',
        `game:${slug}`,
        'ogm:planner-child',
        'priority:1',
        'slot:creator',
        'phase:mock',
        'model:low',
        `complexity:${child.complexity}`,
        `feature:gm-${ticket.jobId}`,
      ].every((label) => labels.includes(label)) ||
      labels.filter((label) => label.startsWith('role:')).length !== 1 ||
      !labels.includes(child.plannerRole!) ||
      labels.some((label) => dispatchLabel(label, slug)) ||
      !issue.body.includes(`<!-- gm-job:${ticket.jobId} gm-ticket:${ticket.key} gm-sig:${ticket.sig} -->`) ||
      !issue.body.split('\n').some((line) => line.trim() === `Refs #${parentIssue}`)
    )
      throw new Error('plan issue is not correctly labelled and linked as parked');
    await checkHistory(`/repos/${repo}/issues/${ticket.issue}`, slug, request);
    evidence.push({
      issue: ticket.issue,
      jobId: ticket.jobId,
      labels,
      filedAt: ticket.filedAt,
      todoAt: ticket.todoAt,
      aiurRunId: child.aiurRunId,
      state: child.state,
    });
  }
  return { repo, gameId: report.game.id, requestId, parentIssue, tickets: evidence, dispatchHistoryClear: true };
}

/** The planner may run only to file the plan and must close its own issue as completed without a build. */
export async function verifyParkedPlanner(
  repo: string,
  requestId: string,
  report: QaGameReport,
  request: GitHubRequest,
): Promise<number> {
  const job = report.jobs.find((item) => item.id === requestId && item.kind === 'new_game');
  const planners = report.tickets.filter((ticket) => ticket.jobId === requestId && ticket.key === 'new-game-plan');
  const planner = planners[0];
  if (
    planners.length !== 1 ||
    !planner ||
    planner.issue !== job?.issue ||
    planner.repo.toLowerCase() !== repo.toLowerCase() ||
    !Number.isSafeInteger(planner.issue) ||
    planner.issue < 1 ||
    !/^[a-f0-9]{64}$/u.test(planner.sig ?? '')
  )
    throw new Error('completed New Game has no verified planner issue');
  const issue = object(await request('GET', `/repos/${repo}/issues/${planner.issue}`));
  if (
    issue.number !== planner.issue ||
    'pull_request' in issue ||
    issue.state !== 'closed' ||
    issue.state_reason !== 'completed' ||
    typeof issue.body !== 'string' ||
    !issue.body.includes(`<!-- gm-job:${requestId} gm-ticket:new-game-plan gm-sig:${planner.sig} -->`)
  )
    throw new Error('planning ticket was not closed as completed');
  return planner.issue;
}
