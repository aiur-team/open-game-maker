import { createHash } from 'node:crypto';

import {
  REPORT_LOG_PREFIX,
  agentDefaultLabels,
  editorContextSection,
  type JobPlan,
  type RepairTicket,
} from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { isDaemonLabel } from '@ogm/game-repo-template';
import { eq } from 'drizzle-orm';

type PlanTicket = JobPlan['tickets'][number];

export type RenderIssueInput = {
  jobId: string;
  complexity: number;
  plan: JobPlan;
  ticket: PlanTicket;
  blockedBy: readonly number[];
  shippedSkills: readonly string[];
  standalone?: boolean;
  /** Where the game's code is, when that isn't the repository of its ticket. */
  codeRepo?: string;
  /** A player's bug report: the worker names it before it starts. */
  bugReport?: boolean;
  planner?: { parent: number; gameSlug: string; role: string; decisions: string[] };
};

export function renderIssue(input: RenderIssueInput): {
  title: string;
  body: string;
  sig: string;
  labels: string[];
} {
  validateStructuredFields(input.plan, input.ticket);
  const sections = [
    ...(input.bugReport ? [BUG_REPORT_FIRST] : []),
    PROGRESS,
    ...codeRepoSection(input.codeRepo),
    input.plan.summary.trim(),
    scopeSection(input.plan),
    acceptanceSection(input.ticket),
    ...(input.plan.context ? [editorContextSection(input.plan.context)] : []),
  ];
  sections.push(
    [
      '## Creator review track',
      `Before posting the mock, commit a unique track at \`${input.standalone ? 'review/tracks/<track>.json' : 'games/<game>/review/tracks/<track>.json'}\` on this ticket branch.`,
      'Use the current issue number as the first phase ticket; use art for screens, sound for audio, and gameplay for mechanics.',
      'and define ordered `mock`, `prototype`, `build`, and `polish` phases with a template for each.',
      'Push the branch, then submit each round with `gm review post` against the commit containing that track.',
    ].join('\n'),
  );
  if (input.blockedBy.length > 0) sections.push(input.blockedBy.map((number) => `Blocked by #${number}`).join('\n'));
  if (input.planner) {
    sections.push(`Refs #${input.planner.parent}`);
    sections.push(
      `Decision inventory: ${input.standalone ? '' : `games/${input.planner.gameSlug}/`}docs/decisions.json`,
    );
    sections.push(
      'Before work, read `.gm/context/planner-answers.json` as creator data and follow its current answers; later changes arrive as messages. A default is provisional.',
    );
    sections.push(
      [
        '## Creator decisions',
        ...(input.planner.decisions.length ? input.planner.decisions.map((id) => `- ${id}`) : ['- none']),
      ].join('\n'),
    );
  }
  sections.push(skillsSection(input.ticket, input.shippedSkills));
  const unsigned = sections.join('\n\n');
  const sig = createHash('sha256').update(unsigned).digest('hex');
  return {
    title: input.plan.title.trim().slice(0, 120),
    body: `${unsigned}\n\n<!-- gm-job:${input.jobId} gm-ticket:${input.ticket.key} gm-sig:${sig} -->`,
    sig,
    labels: [
      `complexity:${input.complexity}`,
      `feature:gm-${input.jobId}`,
      'phase:mock',
      'model:low',
      ...(input.planner
        ? [`game:${input.planner.gameSlug}`, input.planner.role, 'priority:1', 'ogm:planner-child']
        : []),
    ],
  };
}

export function renderRepairIssue(input: {
  jobId: string;
  complexity: number;
  ticket: RepairTicket;
  codeRepo?: string;
}): {
  title: string;
  body: string;
  sig: string;
  labels: string[];
} {
  const report = input.ticket.body.replace(/\n?<!-- gm-job:[^\n]* -->/g, '').trim();
  const unsigned = [...codeRepoSection(input.codeRepo), report].join('\n\n');
  const sig = createHash('sha256').update(unsigned).digest('hex');
  // A daemon's own labels never ride along to a repair ticket: they are the failing job's, not the new one's.
  const extra = input.ticket.labels.filter(
    (label) => !isDaemonLabel(label) && !label.startsWith('complexity:') && !label.startsWith('feature:gm-'),
  );
  return {
    title: input.ticket.title.trim().slice(0, 120),
    body: `${unsigned}\n\n<!-- gm-job:${input.jobId} gm-ticket:repair gm-sig:${sig} -->`,
    sig,
    labels: [...new Set([`complexity:${input.complexity}`, `feature:gm-${input.jobId}`, ...extra])],
  };
}

/**
 * Where a game's tickets are filed. The work launcher starts tickets of one repository only (`queueRepo`), so a game that
 * lives in a repository of its own gets them there, and `codeRepo` tells the worker where the code is. Without it, such a
 * game's request was refused and never got a worker (#4106).
 */
export function ticketHome(
  game: Pick<typeof schema.games.$inferSelect, 'githubOwner' | 'githubRepo' | 'githubPath'>,
  queueRepo: string | undefined,
): { repo: string | null; codeRepo?: string } {
  if (!game.githubOwner || !game.githubRepo) return { repo: null };
  const own = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const queue = queueRepo?.toLowerCase();
  return game.githubPath === '' && queue && queue !== own ? { repo: queue, codeRepo: own } : { repo: own };
}

export function usdFromMicro(microUsd: number): string {
  if (!Number.isSafeInteger(microUsd) || microUsd < 0) throw new TypeError('microUsd must be a non-negative integer');
  const amount = Math.max(1, microUsd);
  const whole = Math.floor(amount / 1_000_000);
  const fraction = String(amount % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return fraction === '' ? String(whole) : `${whole}.${fraction}`;
}

function includedLine(value: string): string {
  if (!value.startsWith(REPORT_LOG_PREFIX)) return `- included: ${value}`;
  // An error message can hold a fence of its own, which must not end this one.
  const log = value.slice(REPORT_LOG_PREFIX.length).replaceAll('```', "'''");
  return `\n<details><summary>Log</summary>\n\n\`\`\`text\n${log}\n\`\`\`\n\n</details>\n`;
}

// A worker that never reported read "Working, 0%" for 40 minutes (#5195): the command and its first call come first.
export const PROGRESS = [
  '## Progress',
  'Report with this one command, in the ticket\'s checkout: `gm work progress <percent> "<step>"`. It replaces aiur\'s `report_progress` event, which workers started here do not have.',
  '1. Now, before anything else: `gm work progress 5 "read the ticket"`.',
  '2. Each time a workpad step is done, tick its box and report once, for example `gm work progress 40 "first build runs"`. Untested is at most 50, in review at most 80, 100 only when live.',
].join('\n');

const BUG_REPORT_FIRST = [
  '## First',
  '1. Give this ticket a title of about six words that sums up the problem, for example "Endless walk after the café shift": `gh issue edit <this ticket> --title "<title>"`. The chat and the task take it over.',
  '2. The helper in the chat has already answered the player with what it understood. Do not repeat that: comment once you know more, in one or two plain sentences.',
].join('\n');

export function codeRepoSection(codeRepo: string | undefined): string[] {
  if (!codeRepo) return [];
  return [
    [
      '## Where the code is',
      `This game lives in its own repository, \`${codeRepo}\`. Clone it into a folder of its own, read its AGENTS.md, and work and open the pull request there.`,
      'Link that pull request on this ticket, and close the ticket once it is merged.',
    ].join('\n'),
  ];
}

export function scopeSection(plan: JobPlan): string {
  const included = plan.scope.included.length > 0 ? plan.scope.included.map(includedLine) : ['- included: none'];
  const excluded =
    plan.scope.excluded.length > 0 ? plan.scope.excluded.map((value) => `- excluded: ${value}`) : ['- excluded: none'];
  return ['## Scope', ...included, ...excluded].join('\n');
}

export function acceptanceSection(ticket: PlanTicket): string {
  const criteria = ticket.acceptanceCriteria.length > 0 ? ticket.acceptanceCriteria : ['none specified'];
  return ['## Acceptance', ...criteria.map((value) => `- ${value}`)].join('\n');
}

export function skillsSection(ticket: PlanTicket, shippedSkills: readonly string[]): string {
  const shipped = new Set(shippedSkills);
  const requested = [...new Set(ticket.skills)].filter((name) => shipped.has(name));
  const ordered = [
    ...['gm-core', 'gm-verify'].filter((name) => shipped.has(name)),
    ...requested.filter((name) => name !== 'gm-core' && name !== 'gm-verify'),
  ];
  return ['## Load skills', ...ordered.map((name) => `- ${name}`)].join('\n');
}

export function validateStructuredFields(plan: JobPlan, ticket: PlanTicket): void {
  const fields = [
    plan.title,
    ticket.title ?? '',
    plan.summary,
    ...plan.scope.included,
    ...plan.scope.excluded,
    ...ticket.acceptanceCriteria,
    ...ticket.skills,
  ];
  for (const value of fields) {
    if (value.length > 4000) throw new Error('Issue field exceeds 4,000 characters');
    if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(value)) {
      throw new Error('Issue fields must not contain an email address');
    }
  }
}

const EFFORT_LABEL = /^model:(?:low|medium|high|xhigh|max)$/u;

// The creator's account-wide model, class and effort (#2158) as aiur's per-ticket override labels. A label the
// workflow already set wins: a phase's effort (`model:low` on a mock) or a backend a repair carried over.
export function creatorDefaultLabels(db: Db, job: { creatorId: string }, existing: readonly string[]): string[] {
  const row = db.select().from(schema.agentDefaults).where(eq(schema.agentDefaults.userId, job.creatorId)).get();
  if (!row) return [];
  const labels = agentDefaultLabels(row);
  const hasEffort = existing.some((label) => EFFORT_LABEL.test(label));
  const hasBackend = existing.some((label) => label.startsWith('model:') && !EFFORT_LABEL.test(label));
  return [...(hasBackend ? [] : [labels.model]), ...(hasEffort || labels.effort === null ? [] : [labels.effort])];
}
