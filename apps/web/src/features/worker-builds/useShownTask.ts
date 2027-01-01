import type { DetailState } from '@aiur/ticket-details/controller';
import type { TicketKey } from '@aiur/ticket-details/detail';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { api } from '../../lib/api/client';
import {
  aiurTicketDetailsEnabled,
  CONVERSATION,
  messageKey,
  rowKey,
  ticketDetailReader,
  ticketKey,
} from './ticket-details-adapter';
import { loadTicketDetails, useTicketDetails, type StartController } from './ticket-details-package';
import type { TicketMessage } from './TicketConversationMessages';
import type { TaskRead, useTaskDetail } from './useTaskReads';
import { conversationPath, type TicketConversationData } from './useTicketConversationData';
import type { TicketConversationPage } from './useTicketHistory';

type TaskDetail = ReturnType<typeof useTaskDetail>;
type Task = { gameId: string; ticket: string; title: string };
type Shown = { detail: TaskDetail; data: TicketConversationData };

/** One opening of one ticket by one person. Its lines keep their pictures, steps and decisions, by `rowKey`. */
type Visit = {
  controller: ReturnType<StartController>;
  lines: Map<string, TicketMessage>;
  detail: TaskDetail['data'];
  page: TicketConversationPage | undefined;
  revision: number;
  /** When the controller was last asked to read everything shown. */
  askedAt: number;
  deniedAt: number;
  /** A read was lost, and no complete one has followed yet. */
  lost: boolean;
  /** The reader asked for earlier lines while the controller takes no request: it reads the newest, or lost them. */
  wantsOlder?: boolean;
  loadingOlder?: boolean;
};

/** How long a line that was taken back behind the newest page may stay before everything shown is read again. */
const READ_ALL_MS = 45_000;

const olderPath = (task: Task, cursor: string, limit?: number) =>
  `${conversationPath(task)}?before=${encodeURIComponent(cursor)}${limit ? `&limit=${limit}` : ''}`;

function keepLines({ lines }: Visit, page: TicketConversationPage | undefined) {
  for (const message of page?.messages ?? [])
    if (message.id) lines.set(messageKey({ ...message, id: message.id }), message);
}

/** The words of a line alone, while nobody can say whether its pictures and decisions may still be shown. */
const wordsOnly = (message: TicketMessage): TicketMessage => ({
  ...message,
  images: undefined,
  review: undefined,
  decision: undefined,
});

/** The present view's newest answers, for calls that outlive a render. */
type Now = { task?: Task; detail: TaskDetail; page?: TicketConversationPage; key?: TicketKey; lost: boolean };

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
  { lost, loadingOlder, loadOlder }: { lost: boolean; loadingOlder: boolean; loadOlder(): Promise<void> },
): Shown {
  const { detail, data } = present;
  const conversation = history[CONVERSATION];
  const held = conversation?.entries.map((row) => lines?.get(rowKey(row)));
  if (!conversation || !held?.every((message) => message !== undefined)) return present;
  const { cursor, gap } = conversation;
  const ids = new Set<string | undefined>();
  const messages = held.map((message) => {
    const line = gap || lost ? wordsOnly(message) : message;
    // Only one line on screen can answer to an id.
    const repeats = ids.has(line.id);
    ids.add(line.id);
    return repeats ? { ...line, id: undefined } : line;
  });
  const reload = () => {
    data.refetch();
    if (cursor !== null) void loadOlder();
  };
  return {
    detail,
    data: {
      ...data,
      messages,
      // A gap waits for the reader; scrolling on must not ask again and again.
      history: { ...data.history, messages, hasOlder: cursor !== null && !gap, loadingOlder, loadOlder },
      reloadOlder: gap && !loadingOlder ? reload : undefined,
    },
  };
}

/** The present reads go on polling. The controller hears of each change, and never asks by itself. */
function useFollowedReads(
  visit: RefObject<Visit | undefined>,
  now: RefObject<Now>,
  identity: string | undefined,
  readAt: number,
) {
  const { detail, page, lost } = now.current;
  useEffect(() => {
    const mine = visit.current;
    const { detail, page, key, lost } = now.current;
    if (!mine || !key) return;
    // After a lost read the older lines are read again too, although the newest page may be the same.
    const isBack = mine.lost && !lost;
    if (lost) mine.lost = true;
    const { status, history } = mine.controller.state;
    // The newest page says nothing about the lines before it, so those are read again from time to time (#5144).
    const oldest = history[CONVERSATION]?.entries[0]?.id;
    const isBehind = oldest !== undefined && !page?.messages.some(({ id }) => id === oldest);
    const isDue = isBehind && readAt - mine.askedAt >= READ_ALL_MS;
    const changed = isBack || isDue || mine.detail !== detail.data || mine.page !== page;
    if (changed) Object.assign(mine, { detail: detail.data, page, askedAt: readAt, revision: mine.revision + 1 });
    if (status === 'denied') {
      // Only a newer answer says that access is back.
      if (readAt <= mine.deniedAt) return;
      keepLines(mine, page);
      mine.controller.open(key);
    } else if (changed || status === 'unavailable' || status === 'stale') {
      keepLines(mine, page);
      mine.controller.reconnect();
    }
  }, [detail.data, identity, lost, now, page, readAt, visit]);
}

/**
 * Holds a request for earlier lines while it is open which view will lead (`undecided`): both would read the same page.
 * Then it goes, once, to the view that does. Another `scope`, a person or ticket, drops it.
 */
function useHeldOlder(shown: Shown, undecided: boolean, scope: string): Shown {
  const [heldFor, setHeldFor] = useState<string>();
  const hold = useCallback(async () => setHeldFor(scope), [scope]);
  const { hasOlder, loadOlder } = shown.data.history;
  useEffect(() => {
    if (heldFor === undefined || (undecided && heldFor === scope)) return;
    setHeldFor(undefined);
    if (heldFor === scope && hasOlder) void loadOlder();
  }, [hasOlder, heldFor, loadOlder, scope, undecided]);
  if (!undecided) return shown;
  const history = { ...shown.data.history, loadingOlder: heldFor === scope, loadOlder: hold };
  return { ...shown, data: { ...shown.data, history } };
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
  load: () => Promise<StartController> = loadTicketDetails,
): Shown {
  const present = { detail, data };
  const { chat: page, lost } = data;
  const wanted = aiurTicketDetailsEnabled() && task !== undefined;
  const { start, failed } = useTicketDetails(wanted, load);
  const known = wanted && !failed && page?.access_generation;
  const key = known ? ticketKey(task, detail.data) : undefined;
  // Another person, session, game, ticket or opening is another visit.
  const identity = key && JSON.stringify([read.key, key]);
  const [opened, setOpened] = useState<{ identity: string; state: DetailState }>();
  const [broken, setBroken] = useState<string>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const visit = useRef<Visit>(undefined);
  const now = useRef<Now>({ task, detail, page, key, lost });
  now.current = { task, detail, page, key, lost };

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
    if (!identity || !start) return;
    let mine: Visit | undefined;
    try {
      const controller = start(visitReader(visit, now), (state) => {
        if (!mine || visit.current !== mine) return;
        if (state.status === 'denied') {
          mine.deniedAt = Date.now();
          mine.lines.clear();
        }
        // Only a complete read tells what may be shown again; asking for one does not.
        if (state.status === 'ready') mine.lost = now.current.lost;
        else if (state.status !== 'loading') mine.lost = true;
        setOpened({ identity, state });
        if (state.status === 'ready' && mine.wantsOlder) void loadOlder();
      });
      const { detail, page, key } = now.current;
      mine = {
        controller,
        lines: new Map(),
        detail: detail.data,
        page,
        revision: 1,
        askedAt: Date.now(),
        deniedAt: 0,
        lost: false,
      };
      visit.current = mine;
      keepLines(mine, page);
      controller.open(key!);
    } catch {
      visit.current = undefined;
      setBroken(identity);
    }
    return () => {
      visit.current = undefined;
      mine?.controller.close();
      setOpened(undefined);
      setLoadingOlder(false);
    };
  }, [identity, loadOlder, start]);

  useFollowedReads(visit, now, identity, data.readAt);

  const state = identity && opened?.identity === identity ? opened.state : undefined;
  const isStarting = state ? state.status === 'loading' && !state.history[CONVERSATION] : broken !== identity;
  // A read that is not enabled never answers.
  const isUnanswered = read.enabled && !detail.data && !detail.failed;
  const undecided = Boolean(known) && (identity ? isStarting : isUnanswered);
  const led = () =>
    ledTask(present, state!, visit.current?.lines, {
      lost: lost || Boolean(visit.current?.lost),
      loadingOlder,
      loadOlder,
    });
  const shown = !state ? present : state.status === 'denied' ? refusedTask(present) : led();
  return useHeldOlder(shown, undecided, JSON.stringify(read.key));
}
