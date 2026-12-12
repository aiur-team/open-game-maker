import { createHash } from 'node:crypto';

import { AiurHttpError, AiurUnavailableError, hasCompleteTicketUsage, type AiurClient } from '@ogm/aiur-client';
import { readDaemonLabelPrefix } from '@ogm/builder';
import { CREATOR_AUDIENCE_MARKER, type ScopeChoices } from '@ogm/contracts';
import type { Db } from '@ogm/db';

import type { DraftScopeAssistant } from '../app/registry.js';
import { daemonRowForRepo } from '../jobs/daemons.js';
import type { IssuesClient } from '@ogm/builder';
import { toUsdString } from '../jobs/spend-cap.js';

export type DraftScopeTicket = { repo: string; ticket: string };
export class DraftScopeNotDispatched extends Error {
  override name = 'DraftScopeNotDispatched';
}
export class DraftDispatchUnknown extends Error {
  override name = 'DraftDispatchUnknown';
  constructor(
    readonly ticket: string,
    cause: unknown,
  ) {
    super('draft_scope_dispatch_unconfirmed', { cause });
  }
}

/**
 * The creator's phone waits on this request through Netlify's /api proxy, which cuts every request at 26 s. The aiur
 * steps (spend cap, then todo) share this budget so the answer, retryable or not, arrives before the proxy gives up;
 * the client retries a retryable one (2026-12-09: the shared daemon stalled 47–130 s and three attempts took 13–46 s).
 */
export const DRAFT_AIUR_BUDGET_MS = 12_000;
/** The todo always gets this long, even when the spend cap used the whole budget. */
const DRAFT_TODO_FLOOR_MS = 4_000;
const DRAFT_AIUR_CALL_MS = 8_000;
const DRAFT_AIUR_RETRY_MS = [1_000, 2_000, 4_000] as const;

/** A stalled or briefly unavailable daemon, or a fresh issue the daemon's tracker cannot see yet. */
export function transientAiurFailure(error: unknown): boolean {
  if (error instanceof AiurUnavailableError) return true;
  if (!(error instanceof AiurHttpError)) return false;
  return error.status >= 500 || error.status === 429 || (error.status === 404 && error.code === 'ticket_not_found');
}

async function withinBudget<T>(
  deadline: number,
  call: (signal: AbortSignal) => Promise<T>,
  sleep: (ms: number) => Promise<void>,
  now: () => number,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const left = deadline - now();
    try {
      return await call(AbortSignal.timeout(Math.max(1, Math.min(DRAFT_AIUR_CALL_MS, left))));
    } catch (error) {
      const wait = DRAFT_AIUR_RETRY_MS[attempt];
      if (wait === undefined || !transientAiurFailure(error) || now() + wait >= deadline) throw error;
      await sleep(wait);
    }
  }
}

export async function createDraftScopeTicket(input: {
  repo: string;
  draftId: string;
  choices: ScopeChoices;
  hardCapMicroUsd: number;
  offerQuickReplies?: boolean;
  beforeDispatch?: () => void;
  issues: Pick<IssuesClient, 'create' | 'ensureLabel' | 'findByMarkers' | 'close'>;
  aiur: Pick<AiurClient, 'enqueueTodo' | 'setSpendCap'>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}): Promise<DraftScopeTicket> {
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = input.now ?? Date.now;
  const marker = `<!-- gm-job:${input.draftId} gm-ticket:scope gm-sig:${createHash('sha256').update(input.draftId).digest('hex')} -->`;
  await input.issues.ensureLabel(input.repo, `feature:gm-${input.draftId}`, '0e8a16', 'Temporary scope session');
  const existing = await input.issues.findByMarkers(input.repo, input.draftId, 'scope');
  if (existing?.labels.some((label) => label.startsWith('agent:') || label.startsWith('nuc:')))
    throw new DraftDispatchUnknown(String(existing.number), new Error('draft_scope_already_dispatched'));
  let issue: { number: number; url: string } | null = existing;
  if (issue === null) {
    try {
      issue = await input.issues.create(input.repo, {
        title: 'Temporary game scope conversation',
        body: [
          'This is a temporary, pre-Finish scope conversation. The creator has not created a game yet.',
          'Use the shared assistant to discuss and refine the game scope with the creator.',
          ...(input.offerQuickReplies
            ? [
                'For a single scope question with two to five short choices, offer buttons with the `emit_event` tool. Use `name: "decision.requested"` and the question as `message`.',
                'In `payload` include `question`, `kind: "native_question"`, `audience: "creator"`, `authority: "human_required"`, `reversibility: "reversible"`, and `blocking: false`. Give each item in `options` an `id` matching `[a-z0-9_-]{1,32}` and a short visible `label`.',
                `Set \`context: { authority_basis: "product", long_context_markdown: "${CREATOR_AUDIENCE_MARKER}" }\`.`,
                'Accept a button answer or an ordinary chat reply. Ask in chat if the tool is unavailable or rejects the request.',
              ]
            : []),
          'Do not create or modify files, branches, commits, or pull requests. Do not provision a game repository or daemon.',
          'When the creator agrees, reply with the complete agreed scope as JSON in a fenced `ogm-scope` block.',
          'The JSON must include `session_id`, `revision: 1`, `title`, `summary`, `scope`, `tickets`, `complexity`, `open_questions`, and `ideas`.',
          `Draft id: ${input.draftId}`,
          'Creator choices:',
          '```json',
          JSON.stringify(input.choices, null, 2),
          '```',
          marker,
        ].join('\n\n'),
        labels: ['complexity:1', `feature:gm-${input.draftId}`],
      });
    } catch (error) {
      // The issue may have been created even when GitHub's response was lost; close the marker match so the failed
      // draft cannot leave an unowned assistant ticket in the shared queue.
      const ambiguous = await input.issues.findByMarkers(input.repo, input.draftId, 'scope').catch(() => null);
      if (ambiguous && input.issues.close)
        await input.issues.close(input.repo, ambiguous.number).catch(() => undefined);
      throw error;
    }
  }
  if (issue === null) throw new Error('draft_scope_issue_missing');
  const deadline = now() + DRAFT_AIUR_BUDGET_MS;
  try {
    const cap = await withinBudget(
      deadline,
      (signal) => input.aiur.setSpendCap(String(issue.number), toUsdString(input.hardCapMicroUsd), signal),
      sleep,
      now,
    );
    // Aiur rejects dispatch while usage is unavailable and admits it again when coverage recovers.
    if (cap.state === 'budget_exhausted' || Math.round(Number(cap.cap_amount) * 1_000_000) !== input.hardCapMicroUsd)
      throw new Error('draft_scope_cap_unavailable');
  } catch (error) {
    if (!input.issues.close) throw error;
    await input.issues.close(input.repo, issue.number);
    throw new DraftScopeNotDispatched(error instanceof Error ? error.message : 'draft_scope_cap_unavailable', {
      cause: error,
    });
  }
  // An indeterminate enqueue might already be running; the caller must confirm cancellation before releasing budget.
  try {
    input.beforeDispatch?.();
    // todo is idempotent for one ticket, so a retry after an unknown outcome only confirms it.
    await withinBudget(
      Math.max(deadline, now() + DRAFT_TODO_FLOOR_MS),
      (signal) => input.aiur.enqueueTodo([String(issue.number)], signal),
      sleep,
      now,
    );
  } catch (error) {
    throw new DraftDispatchUnknown(String(issue.number), error);
  }
  return { repo: input.repo, ticket: String(issue.number) };
}

export function createDraftScopeAssistant(input: {
  db: Db;
  repo: string;
  issues: Pick<IssuesClient, 'create' | 'ensureLabel' | 'findByMarkers' | 'close' | 'setStateLabel' | 'labels'>;
  clientForSlug(slug: string): Promise<AiurClient | null>;
}): DraftScopeAssistant {
  const clientForRepo = async (repo: string) => {
    const daemon = daemonRowForRepo(input.db, repo);
    return daemon ? input.clientForSlug(daemon.slug) : null;
  };
  return {
    async create({ draftId, choices, hardCapMicroUsd, offerQuickReplies, beforeDispatch }) {
      const aiur = await clientForRepo(input.repo);
      if (!aiur) throw new DraftScopeNotDispatched('shared_aiur_unavailable');
      return createDraftScopeTicket({
        repo: input.repo,
        draftId,
        choices,
        hardCapMicroUsd,
        ...(offerQuickReplies ? { offerQuickReplies } : {}),
        ...(beforeDispatch ? { beforeDispatch } : {}),
        issues: input.issues,
        aiur,
      });
    },
    async close({ repo, ticket, draftId }) {
      if (!input.issues.close) throw new Error('draft_ticket_close_unavailable');
      const issue = ticket ? { number: Number(ticket) } : await input.issues.findByMarkers(repo, draftId, 'scope');
      if (!issue) throw new Error('draft_scope_ticket_unconfirmed');
      // Close the queue entry first so a stopped worker cannot be dispatched again.
      await input.issues.close(repo, issue.number);
      const aiur = await clientForRepo(repo);
      if (!aiur) throw new Error('shared_aiur_unavailable');
      try {
        const cancelled = await aiur.cancel(String(issue.number));
        if (cancelled.process.status !== 'exited') throw new Error('draft_scope_cancel_unconfirmed');
      } catch (error) {
        if (!(error instanceof AiurHttpError && error.status === 409 && error.code === 'agent_not_running'))
          throw error;
        const daemon = daemonRowForRepo(input.db, repo);
        if (!daemon) throw new Error('draft_scope_cancel_unconfirmed', { cause: error });
        const prefix = await readDaemonLabelPrefix(daemon.checkoutPath);
        if (!prefix) throw new Error('draft_scope_cancel_unconfirmed', { cause: error });
        await input.issues.setStateLabel(repo, issue.number, 'cancelled', prefix);
        const states = (await input.issues.labels(repo, issue.number)).filter((label) =>
          label.startsWith(`${prefix}:`),
        );
        if (states.length !== 1 || states[0] !== `${prefix}:cancelled`)
          throw new Error('draft_scope_cancel_unconfirmed', { cause: error });
        try {
          const confirmed = await aiur.cancel(String(issue.number));
          if (confirmed.process.status !== 'exited')
            throw new Error('draft_scope_cancel_unconfirmed', { cause: error });
        } catch (confirmError) {
          if (!(
            confirmError instanceof AiurHttpError &&
            confirmError.status === 409 &&
            confirmError.code === 'agent_not_running'
          ))
            throw confirmError;
        }
      }
    },
    async transcript({ repo, ticket }) {
      const aiur = await clientForRepo(repo);
      if (!aiur) return [];
      return (await aiur.ticketTranscript(ticket)).events;
    },
    async usageAvailable({ repo, ticket }) {
      const aiur = await clientForRepo(repo);
      if (!aiur) return false;
      try {
        const state = await aiur.state(AbortSignal.timeout(5_000));
        if (!state.running.some((entry) => entry.issue_identifier === ticket)) return true;
        return hasCompleteTicketUsage(await aiur.usage(ticket));
      } catch {
        return false;
      }
    },
  };
}
