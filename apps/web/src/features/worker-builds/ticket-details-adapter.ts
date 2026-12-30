import type { DetailReader, Entry, History } from '@aiur/ticket-details/controller';
import { projectDetail, type Detail, type Sources, type TicketKey } from '@aiur/ticket-details/detail';
import type { TicketMessage } from './TicketConversationMessages';
import type { TicketDetailView } from './TicketDetail';
import { refuses, type useTaskDetail } from './useTaskReads';
import type { TicketConversationPage } from './useTicketHistory';

type TaskDetail = ReturnType<typeof useTaskDetail>;
type Task = { gameId: string; ticket: string };

/** Aiur's ticket details beside today's view (#4798). Off unless the build sets it to 1. */
export function aiurTicketDetailsEnabled(): boolean {
  return import.meta.env.VITE_AIUR_TICKET_DETAILS === '1';
}

/** The repository of the ticket's own issue link; a link to another ticket or host names none. */
function repositoryOf(issueUrl: string | null, ticket: string) {
  const [, repository, issue] = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/u.exec(issueUrl ?? '') ?? [];
  return issue === ticket ? repository : undefined;
}

/** Which opening of which ticket this is, or undefined while any part of it is unknown. */
export function ticketKey({ gameId, ticket }: Task, data: TicketDetailView | undefined): TicketKey | undefined {
  const repository = data && repositoryOf(data.issueUrl, ticket);
  return repository && data.generation
    ? { project: gameId, repository, ticket, generation: data.generation }
    : undefined;
}

/**
 * What the task's own read says, for the package. A source it says nothing about is left out, which the package shows
 * as unknown: the read has no commit for the pull request or its checks, and no holds, steps or attempts.
 */
export function ticketSources(key: TicketKey, data: TicketDetailView, readAt: number): Sources {
  if (!data.version || data.status === 'unknown') return {};
  const state = data.status === 'done' ? 'Done' : data.running ? 'Active' : 'Open';
  // A closed ticket or a merged pull request is no proof that players have the change.
  const value = { state, revision: data.version, delivered: null } as const;
  return { lifecycle: { status: 'read', key, observedMs: readAt, value } };
}

const entry = ({ id, at, text }: TicketMessage & { id: string }): Entry => {
  const atMs = Date.parse(at ?? '');
  return { id, attempt: null, atMs: Number.isFinite(atMs) ? atMs : null, text };
};

/** A page of the conversation. One without ids predates paging, and the package cannot hold it. */
function ticketHistory({ messages, older }: TicketConversationPage): History | undefined {
  const entries = messages.flatMap((message) => (message.id ? [entry({ ...message, id: message.id })] : []));
  return entries.length === messages.length ? { entries, cursor: older ?? null, gap: false } : undefined;
}

/** What OGM holds of the open task. `revision` rises with every change of it. */
export type HeldTask = { task: Task; detail: TaskDetail; page?: TicketConversationPage; revision: number };
export const CONVERSATION = 'conversation';

/** Gives the package what OGM already read. Only an earlier page is asked for, through the conversation's own route. */
export function ticketDetailReader(
  held: () => HeldTask,
  earlierPage: (cursor: string, signal: AbortSignal) => Promise<TicketConversationPage>,
): DetailReader {
  return {
    async read(): ReturnType<DetailReader['read']> {
      const { task, detail, page, revision } = held();
      if (detail.refused) return { status: 'denied' };
      const key = ticketKey(task, detail.data);
      // Without an answer to the last read the package keeps what it has and says so.
      if (detail.failed || !detail.data || !key) return { status: 'unavailable' };
      const history = page && ticketHistory(page);
      const histories: Record<string, History> = history ? { [CONVERSATION]: history } : {};
      return {
        status: 'read',
        key,
        revision,
        sources: ticketSources(key, detail.data, detail.readAt),
        history: histories,
      };
    },
    async earlier(key, source, cursor, signal) {
      if (source !== CONVERSATION) return { status: 'missing' };
      const { revision } = held();
      try {
        const history = ticketHistory(await earlierPage(cursor, signal));
        return history
          ? { status: 'read', key, source, asked: cursor, revision, ...history }
          : { status: 'unavailable' };
      } catch (error) {
        // A refusal must be named: the package takes any error for a lost connection and keeps the lines.
        return { status: error instanceof Error && refuses(error) ? 'denied' : 'unavailable' };
      }
    },
  };
}

/**
 * The present view's answer, with the package's own reading of it when the switch is on. Off, refused, without a full
 * key or after a failure it is exactly the present answer.
 */
export function shownTaskDetail(
  task: Task | undefined,
  present: TaskDetail,
  project: typeof projectDetail = projectDetail,
): TaskDetail & { aiur?: Detail } {
  if (!aiurTicketDetailsEnabled() || !task || !present.data) return present;
  const key = ticketKey(task, present.data);
  if (!key) return present;
  try {
    const aiur = project(key, Date.now(), ticketSources(key, present.data, present.readAt));
    return aiur === 'invalid' ? present : { ...present, aiur };
  } catch {
    return present;
  }
}
