import { AiurHttpError, hasCompleteTicketUsage, type AiurClient } from '@ogm/aiur-client';
import { readDaemonLabelPrefix } from '@ogm/builder';
import type { Db } from '@ogm/db';

import type { DraftScopeAssistant } from '../app/registry.js';
import { daemonRowForRepo } from '../jobs/daemons.js';
import type { IssuesClient } from '@ogm/builder';

/**
 * Drafts started before #3435 talk to a worker ticket on the shared aiur daemon. New drafts have no ticket
 * (draft-turns.ts answers them); this stops, reads and checks the older ones until they expire.
 */
export function createDraftScopeAssistant(input: {
  db: Db;
  repo: string;
  issues: Pick<IssuesClient, 'findByMarkers' | 'close' | 'setStateLabel' | 'labels'>;
  clientForSlug(slug: string): Promise<AiurClient | null>;
}): DraftScopeAssistant {
  const clientForRepo = async (repo: string) => {
    const daemon = daemonRowForRepo(input.db, repo);
    return daemon ? input.clientForSlug(daemon.slug) : null;
  };
  return {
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
