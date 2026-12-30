import type { TicketMessage } from './TicketConversationMessages';
import type { TicketDetailView } from './TicketDetail';
import type { useTaskDetail } from './useTaskReads';

type TaskDetail = ReturnType<typeof useTaskDetail>;
type Task = { gameId: string; ticket: string };
type History = { messages: TicketMessage[]; hasOlder: boolean };

/** Aiur's ticket details (#4798), for this build only. Off unless the build sets it to 1. */
export function aiurTicketDetailsEnabled(): boolean {
  return import.meta.env.VITE_AIUR_TICKET_DETAILS === '1';
}

/** The repository of the ticket's own issue link; a link to another ticket or host names none. */
function repositoryOf(issueUrl: string | null | undefined, ticket: string) {
  const [, repository, issue] = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/u.exec(issueUrl ?? '') ?? [];
  return issue === ticket ? repository : undefined;
}

/** What OGM already read about a task, in plain facts. `undefined` is always "not known", never "no". */
export function ticketFacts({ gameId, ticket }: Task, { data, failed, refused }: TaskDetail, history?: History) {
  return {
    key: {
      project: gameId,
      repository: repositoryOf(data?.issueUrl, ticket),
      ticket,
      // No read tells how often the ticket was reopened.
      generation: undefined as number | undefined,
    },
    access: refused ? ('refused' as const) : data ? ('allowed' as const) : ('unknown' as const),
    /** The last read got no answer, so the rest may be old. */
    stale: failed,
    detail: data,
    closed: !data || data.status === 'unknown' ? undefined : data.status === 'done',
    merged: data?.pr ? data.pr.state === 'merged' : undefined,
    // Neither a closed ticket nor a merged pull request says so, and no read here does.
    playable: undefined as boolean | undefined,
    history: history && { entries: history.messages, earlier: history.hasOlder },
  };
}
export type TicketFacts = ReturnType<typeof ticketFacts>;

/** Shows a task from its facts. Undefined when it cannot, which leaves the present view. */
export type TicketDetailsReader = (
  facts: TicketFacts,
) => { data: TicketDetailView | undefined; failed: boolean } | undefined;

/** `@aiur/ticket-details` joins here once a reviewed revision is pinned; until then the present view always shows. */
const pinned: TicketDetailsReader | undefined = undefined;

/** The present view's own answer, unless the switch is on and the package computed one. OGM alone decides access. */
export function shownTaskDetail(
  task: Task | undefined,
  present: TaskDetail,
  history?: History,
  reader: TicketDetailsReader | undefined = pinned,
): TaskDetail {
  if (!task || !reader || present.refused || !aiurTicketDetailsEnabled()) return present;
  try {
    const computed = reader(ticketFacts(task, present, history));
    return computed ? { ...present, ...computed } : present;
  } catch {
    return present;
  }
}
