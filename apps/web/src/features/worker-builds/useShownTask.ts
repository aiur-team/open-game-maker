import { TicketDetailController, type DetailReader, type DetailState } from '@aiur/ticket-details/controller';
import type { TicketKey } from '@aiur/ticket-details/detail';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { api } from '../../lib/api/client';
import { aiurTicketDetailsEnabled, CONVERSATION, ticketDetailReader, ticketKey } from './ticket-details-adapter';
import type { TicketMessage } from './TicketConversationMessages';
import type { TaskRead, useTaskDetail } from './useTaskReads';
import { conversationPath, type TicketConversationData } from './useTicketConversationData';
import type { TicketConversationPage } from './useTicketHistory';

type TaskDetail = ReturnType<typeof useTaskDetail>;
type Task = { gameId: string; ticket: string; title: string };
type Shown = { detail: TaskDetail; data: TicketConversationData };
type StartController = (
  reader: DetailReader,
  changed: (state: DetailState) => void,
) => Pick<TicketDetailController, 'state' | 'open' | 'reconnect' | 'close' | 'loadEarlier'>;
const startController: StartController = (reader, changed) => new TicketDetailController(reader, changed);

/** One opening of one ticket by one person. Its lines keep their pictures, steps and decisions, by their own id. */
type Visit = {
  controller: ReturnType<StartController>;
  lines: Map<string, TicketMessage>;
  detail: TaskDetail['data'];
  page: TicketConversationPage | undefined;
  revision: number;
  deniedAt: number;
  /** The reader asked for earlier lines while the controller takes no request: it reads the newest, or lost them. */
  wantsOlder?: boolean;
  loadingOlder?: boolean;
};

const olderPath = (task: Task, cursor: string, limit?: number) =>
  `${conversationPath(task)}?before=${encodeURIComponent(cursor)}${limit ? `&limit=${limit}` : ''}`;

function keepLines({ lines }: Visit, page: TicketConversationPage | undefined) {
  for (const message of page?.messages ?? []) if (message.id) lines.set(message.id, message);
}

/** The present view's newest answers, for calls that outlive a render. */
type Now = { task?: Task; detail: TaskDetail; page?: TicketConversationPage; key?: TicketKey };

/** What the controller may read: what the present view holds, and earlier pages for the visit that asked. */
const visitReader = (visit: RefObject<Visit | undefined>, now: RefObject<Now>) =>
  ticketDetailReader(
    () => ({
      task: now.current.task!,
      detail: now.current.detail,
      page: now.current.page,
      revision: visit.current?.revision ?? 0,
      shown: visit.current?.controller.state.history[CONVERSATION]?.entries.map(({ id }) => id),
    }),
    async (cursor, signal, limit) => {
      const mine = visit.current;
      const earlier = await api<TicketConversationPage>(olderPath(now.current.task!, cursor, limit), { signal });
      if (mine && mine === visit.current) keepLines(mine, earlier);
      return earlier;
    },
  );

/** What stays of a task once access to it is refused: nothing but that it could not be read. */
const refusedTask = ({ detail, data }: Shown): Shown => ({
  detail: { ...detail, data: undefined, failed: true, refused: true },
  data: {
    ...data,
    chat: undefined,
    messages: [],
    failed: true,
    canReadReviews: false,
    composer: undefined,
    history: { ...data.history, messages: [], hasOlder: false, loadingOlder: false },
  },
});

/** The task with the lines the controller holds. Without all of them, or its history, the present view stays. */
function ledTask(
  present: Shown,
  { history }: DetailState,
  lines: Visit['lines'] | undefined,
  { loadingOlder, loadOlder }: { loadingOlder: boolean; loadOlder(): Promise<void> },
): Shown {
  const { detail, data } = present;
  const conversation = history[CONVERSATION];
  const messages = conversation?.entries.map(({ id }) => lines?.get(id));
  if (!conversation || !messages?.every((message) => message !== undefined)) return present;
  const { cursor, gap } = conversation;
  return {
    detail,
    data: {
      ...data,
      messages,
      // A gap waits for the reader; scrolling on must not ask again and again.
      history: { ...data.history, messages, hasOlder: cursor !== null && !gap, loadingOlder, loadOlder },
      reloadOlder: gap && cursor !== null && !loadingOlder ? () => void loadOlder() : undefined,
    },
  };
}

/**
 * The open task, with Aiur's controller in charge of its conversation when the switch is on (#4798): which lines
 * belong here, earlier pages, late answers and lost access. It opens only once the server named the ticket's opening
 * and the access the lines were read under. Until then, and after any failure of it, this is exactly the present view.
 */
export function useShownTask(
  task: Task | undefined,
  read: TaskRead,
  detail: TaskDetail,
  data: TicketConversationData,
  start: StartController = startController,
): Shown {
  const present = { detail, data };
  const page = data.chat;
  const known = aiurTicketDetailsEnabled() && task && page?.access_generation;
  const key = known ? ticketKey(task, detail.data) : undefined;
  // Another person, session, game, ticket or opening is another visit.
  const identity = key && JSON.stringify([read.key, key]);
  const [opened, setOpened] = useState<{ identity: string; state: DetailState }>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const visit = useRef<Visit>(undefined);
  const now = useRef<Now>({ task, detail, page, key });
  now.current = { task, detail, page, key };

  const loadOlder = useCallback(async () => {
    const mine = visit.current;
    if (!mine || mine.loadingOlder) return;
    const { controller } = mine;
    mine.wantsOlder = controller.state.status !== 'ready';
    if (mine.wantsOlder) return;
    mine.loadingOlder = true;
    setLoadingOlder(true);
    try {
      const added = await controller.loadEarlier(CONVERSATION);
      const { status, history } = controller.state;
      // A new line drops a page on its way. That is no gap, so the reader's request still stands.
      mine.wantsOlder = !added && status === 'loading' && !history[CONVERSATION]?.gap;
    } finally {
      mine.loadingOlder = false;
      if (visit.current === mine) setLoadingOlder(false);
    }
  }, []);

  useEffect(() => {
    if (!identity) return;
    let mine: Visit | undefined;
    try {
      const controller = start(visitReader(visit, now), (state) => {
        if (!mine || visit.current !== mine) return;
        if (state.status === 'denied') {
          mine.deniedAt = Date.now();
          mine.lines.clear();
        }
        setOpened({ identity, state });
        if (state.status === 'ready' && mine.wantsOlder) void loadOlder();
      });
      const { detail, page, key } = now.current;
      mine = { controller, lines: new Map(), detail: detail.data, page, revision: 1, deniedAt: 0 };
      visit.current = mine;
      keepLines(mine, page);
      controller.open(key!);
    } catch {
      visit.current = undefined;
    }
    return () => {
      visit.current = undefined;
      mine?.controller.close();
      setOpened(undefined);
      setLoadingOlder(false);
    };
  }, [identity, loadOlder, start]);

  // The present reads go on polling. The controller hears of each change, and never asks by itself.
  useEffect(() => {
    const mine = visit.current;
    const { detail, page, key } = now.current;
    if (!mine || !key) return;
    const changed = mine.detail !== detail.data || mine.page !== page;
    const { status } = mine.controller.state;
    if (changed) Object.assign(mine, { detail: detail.data, page, revision: mine.revision + 1 });
    if (status === 'denied') {
      // Only a newer answer says that access is back.
      if (data.readAt <= mine.deniedAt) return;
      keepLines(mine, page);
      mine.controller.open(key);
    } else if (changed || status === 'unavailable' || status === 'stale') {
      keepLines(mine, page);
      mine.controller.reconnect();
    }
  }, [identity, detail.data, page, data.readAt]);

  if (!identity || opened?.identity !== identity) return present;
  if (opened.state.status === 'denied') return refusedTask(present);
  return ledTask(present, opened.state, visit.current?.lines, { loadingOlder, loadOlder });
}
