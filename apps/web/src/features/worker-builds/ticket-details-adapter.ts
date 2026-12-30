import type { DetailReader, Entry, History, HistoryAnchor } from '@aiur/ticket-details/controller';
import type { Sources, TicketKey } from '@aiur/ticket-details/detail';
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
  return { id, attempt: null, atMs: Number.isSafeInteger(atMs) && atMs >= 0 ? atMs : null, text };
};

/** Names a row as the package holds it. A page it refused has another text or time, so it never stands in for it. */
export const rowKey = ({ id, atMs, text }: Pick<Entry, 'id' | 'atMs' | 'text'>) => JSON.stringify([id, atMs, text]);
export const messageKey = (message: TicketMessage & { id: string }) => rowKey(entry(message));

/** A page of the conversation. One without ids predates paging, and the package cannot hold it. */
function ticketHistory({ messages, older }: TicketConversationPage, gap = false): History | undefined {
  const entries = messages.flatMap((message) => (message.id ? [entry({ ...message, id: message.id })] : []));
  return entries.length === messages.length ? { entries, cursor: older ?? null, gap } : undefined;
}

export const CONVERSATION = 'conversation';
/** The most lines the conversation route gives at once, and how many times one read may ask for more. */
const MOST_LINES = 200;
const MOST_PAGES = 10;

/** What OGM holds of the open task. `revision` rises with every change of it. */
export type HeldTask = {
  task: Task;
  detail: TaskDetail;
  page?: TicketConversationPage;
  revision: number;
  /** The ids of the lines on screen, oldest first. */
  shown?: readonly string[];
};
export type EarlierPage = (cursor: string, signal: AbortSignal, limit?: number) => Promise<TicketConversationPage>;

/**
 * The newest page, or everything from the reader's oldest line to now, read again: a line that changed or was taken
 * back must not stay from an earlier read. Without that line, or with another access on the way, it is the newest page
 * with a gap, as the package's guide asks.
 */
async function currentPage(
  { page, shown = [] }: HeldTask,
  earlierPage: EarlierPage,
  signal: AbortSignal,
  anchor?: HistoryAnchor,
): Promise<{ page?: TicketConversationPage; gap: boolean }> {
  const grant = page?.access_generation;
  const oldest = grant && anchor?.(CONVERSATION, grant, null);
  if (!page || !oldest) return { page, gap: false };
  let { messages, older } = page;
  // Asking for just the lines between keeps the window from growing with every read.
  let between = shown.indexOf(messages[0]?.id ?? '');
  for (let pages = 0; !messages.some(({ id }) => id === oldest); pages += 1) {
    if (!older || pages === MOST_PAGES) return { page, gap: true };
    const next = await earlierPage(older, signal, between > 0 ? Math.min(between, MOST_LINES) : MOST_LINES);
    if (next.access_generation !== grant) return { page, gap: true };
    // The same row in both pages is one row. Any other repeat stays, and the package marks it as a gap.
    const read = new Set(messages.map((message) => message.id && messageKey({ ...message, id: message.id })));
    messages = [
      ...next.messages.filter((message) => !message.id || !read.has(messageKey({ ...message, id: message.id }))),
      ...messages,
    ];
    between -= next.messages.length;
    older = next.older;
  }
  return { page: { ...page, messages, older }, gap: false };
}

// A refusal must be named: the package takes any error for a lost connection and keeps the lines.
const failure = (error: unknown) =>
  ({ status: error instanceof Error && refuses(error) ? 'denied' : 'unavailable' }) as const;

/** Gives the package what OGM already read, and asks the conversation's own route for the lines before it. */
export function ticketDetailReader(held: () => HeldTask, earlierPage: EarlierPage): DetailReader {
  return {
    async read(_key, signal, anchor): ReturnType<DetailReader['read']> {
      const now = held();
      const { task, detail, revision } = now;
      if (detail.refused) return { status: 'denied' };
      const key = ticketKey(task, detail.data);
      if (!detail.data || !key) return { status: 'unavailable' };
      try {
        const { page, gap } = await currentPage(now, earlierPage, signal, anchor);
        const history = page && ticketHistory(page, gap);
        const histories: Record<string, History> = history ? { [CONVERSATION]: history } : {};
        return {
          status: 'read',
          key,
          revision,
          historyGrant: page?.access_generation,
          sources: ticketSources(key, detail.data, detail.readAt),
          history: histories,
        };
      } catch (error) {
        return failure(error);
      }
    },
    async earlier(key, source, cursor, signal) {
      if (source !== CONVERSATION) return { status: 'missing' };
      const { revision } = held();
      try {
        const page = await earlierPage(cursor, signal);
        const history = ticketHistory(page);
        if (!history) return { status: 'unavailable' };
        return {
          status: 'read',
          key,
          source,
          asked: cursor,
          revision,
          historyGrant: page.access_generation,
          ...history,
        };
      } catch (error) {
        return failure(error);
      }
    },
  };
}
