import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api/client';
import type { TicketMessage } from './TicketConversationMessages';
import { refuses } from './useTaskReads';

export type TicketConversationPage = {
  messages: TicketMessage[];
  older?: string;
  workerUnavailable: boolean;
  /** Names the access this page was read under, only to compare. Absent when not known (#4848). */
  access_generation?: string;
  workerState?: string;
};

// The newest page is polled; when more lines arrived since the last poll than one page holds, older pages are read
// back until they meet what is already shown, at most this many times.
const MAX_GAP_PAGES = 10;
const RETRY_MS = 10_000;
// A line older than the newest page can only be seen to be gone by reading it again: one more read of the conversation
// every 45 seconds for up to 200 lines, only while older lines are shown and the app is on screen (#5144).
const RECHECK_MS = 45_000;
const RECHECK_LINES = 200;

type Lines = ReadonlyMap<string, TicketMessage>;
const sortKey = (message: TicketMessage) => `${message.at ?? ''}\u0000${message.id ?? ''}`;
const oldestFirst = (a: TicketMessage, b: TicketMessage) =>
  sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0;
const withCursor = (path: string, cursor: string) =>
  `${path}${path.includes('?') ? '&' : '?'}before=${encodeURIComponent(cursor)}`;

/** The shown lines from `from` on (all without it) that a whole answer for them no longer has. */
const takenBack = (shown: Lines, answer: TicketMessage[], from?: string) => {
  const still = new Set(answer.map(({ id }) => id));
  return [...shown].flatMap(([id, line]) => (still.has(id) || (from && sortKey(line) < from) ? [] : [id]));
};

/** An earlier page that was refused, and when: it takes the whole conversation back, not only that page. */
function useRefusedPage(path: string) {
  const [refusal, setRefusal] = useState<{ path: string; error: Error; at: number }>();
  const current = useRef(path);
  current.current = path;
  const failedPage = useCallback(
    (error: unknown) => {
      if (error instanceof Error && refuses(error) && current.current === path)
        setRefusal({ path, error, at: Date.now() });
    },
    [path],
  );
  return [refusal?.path === path ? refusal : undefined, failedPage] as const;
}

/** The lines shown, by id. */
function useLines() {
  const [lines, setLines] = useState(() => new Map<string, TicketMessage>());
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const merge = useCallback((messages: TicketMessage[], replace = false) => {
    setLines((current) => {
      const next = new Map(replace ? [] : current);
      for (const message of messages) next.set(message.id ?? sortKey(message), message);
      return next;
    });
  }, []);

  const remove = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setLines((current) => {
      const next = new Map(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }, []);
  return { lines, linesRef, merge, remove };
}

/** Where the next earlier page starts. */
function useCursor() {
  const [older, setOlder] = useState<string | undefined>();
  // A page already read is never read again, even by a call made before its result re-rendered.
  const done = useRef(new Set<string>());
  const restart = useCallback((cursor: string | undefined) => {
    done.current = new Set();
    setOlder(cursor);
  }, []);
  /** The cursor comes from an answer that was too short: the first one was partial, or the last one took lines off. */
  const shrunk = useRef(false);
  return { older, setOlder, done, restart, shrunk };
}

/** Reads the shown lines before the newest page again, and takes off those the server no longer has. */
function useRecheck(
  path: string,
  latest: TicketConversationPage | undefined,
  lines: { readonly current: Lines },
  on: {
    remove(ids: string[]): void;
    failedPage(error: unknown): void;
  },
) {
  const now = useRef({ latest, on });
  now.current = { latest, on };
  useEffect(() => {
    let open = true;
    let busy = false;
    const recheck = async (again = true) => {
      const before = now.current.latest;
      const shown = lines.current;
      const oldest = [...shown.values()].map(sortKey).sort()[0];
      const newestPage = before?.messages[0] && sortKey(before.messages[0]);
      if (busy || !before?.older || !oldest || !newestPage || oldest >= newestPage) return;
      if (document.visibilityState === 'hidden') return;
      busy = true;
      try {
        // From the newest line back, so a line that only moved there is not taken for gone.
        const from = `${path}${path.includes('?') ? '&' : '?'}limit=${RECHECK_LINES}`;
        const read: TicketMessage[] = [];
        let first: TicketMessage | undefined;
        let cursor: string | undefined;
        for (let page = 0; page < MAX_GAP_PAGES; page += 1) {
          const next: TicketConversationPage = await api(cursor ? withCursor(from, cursor) : from);
          if (!open || next.workerUnavailable) return;
          read.push(...next.messages);
          first = next.messages[0];
          cursor = first && sortKey(first) > oldest ? next.older : undefined;
          if (!cursor) break;
        }
        // What was read is older than what a poll brought meanwhile.
        if (now.current.latest === before) now.current.on.remove(takenBack(shown, read, cursor && sortKey(first!)));
        else if (again) setTimeout(() => open && void recheck(false));
      } catch (error) {
        if (open) now.current.on.failedPage(error);
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void recheck(), RECHECK_MS);
    return () => {
      open = false;
      clearInterval(timer);
    };
  }, [lines, path]);
}

/**
 * A ticket's whole conversation, a page at a time (#3518): `latest` is the polled newest page; lines merge by id, so
 * a line that changes (a pending message sent, a step that grew) replaces itself and nothing repeats. `loadOlder` reads
 * the page before the oldest line shown, until the start of the story.
 */
export function useTicketHistory(path: string, latest: TicketConversationPage | undefined) {
  const { lines, linesRef, merge, remove } = useLines();
  const { older, setOlder, done, restart, shrunk } = useCursor();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [refusal, failedPage] = useRefusedPage(path);
  const pathRef = useRef(path);
  const filling = useRef(false);

  // Another ticket starts from nothing; reads still running for the previous one are dropped.
  useEffect(() => {
    if (pathRef.current === path) return;
    pathRef.current = path;
    // The poll effect below runs next in this commit: it must see the new ticket as unread.
    linesRef.current = new Map();
    merge([], true);
    restart(undefined);
  }, [linesRef, merge, path, restart]);

  useEffect(() => {
    if (!latest) return;
    const known = [...linesRef.current.values()];
    const newestKnown = known.reduce((max, line) => (sortKey(line) > max ? sortKey(line) : max), '');
    const oldestPolled = latest.messages[0];
    // The first read sets the scroll-back cursor; later polls only add lines and leave it at the oldest one shown.
    if (!known.length) {
      merge(latest.messages, true);
      shrunk.current = latest.workerUnavailable;
      setOlder(latest.older);
      return;
    }
    // An answer without the worker's part is not whole, so nothing counts as taken back.
    const from = latest.older && oldestPolled ? sortKey(oldestPolled) : undefined;
    const gone = latest.workerUnavailable ? [] : takenBack(linesRef.current, latest.messages, from);
    remove(gone);
    if (gone.length && !from) {
      shrunk.current = true;
      setOlder(undefined);
    } else if (shrunk.current && latest.older) {
      // The conversation is longer than the short answer said: scrolling back must reach all of it.
      shrunk.current = false;
      restart(latest.older);
    }
    merge(latest.messages);
    if (!latest.older || !oldestPolled || sortKey(oldestPolled) <= newestKnown) return;
    // More arrived than one page: read back until the gap closes. A newer poll does not stop it, or start another.
    if (filling.current) return;
    filling.current = true;
    void (async () => {
      const read: TicketConversationPage['messages'] = [];
      let cursor: string | undefined = latest.older;
      for (let page = 0; cursor && page < MAX_GAP_PAGES; page += 1) {
        const next: TicketConversationPage = await api<TicketConversationPage>(withCursor(path, cursor));
        if (pathRef.current !== path) return;
        read.push(...next.messages);
        const first = next.messages[0];
        cursor = first && sortKey(first) > newestKnown ? next.older : undefined;
      }
      // Still open after the cap: start over from what was read, so scrolling back reaches every line, no hole left.
      if (cursor) {
        merge([...read, ...latest.messages], true);
        restart(cursor);
      } else merge(read);
    })()
      .catch(failedPage)
      .finally(() => (filling.current = false));
  }, [failedPage, latest, linesRef, merge, path, remove, restart, setOlder, shrunk]);

  useRecheck(path, latest, linesRef, { remove, failedPage });

  const reading = useRef(false);
  // After a failed read the log waits before asking again, so a short list does not retry on every render.
  const retryAt = useRef(0);
  const loadOlder = useCallback(async () => {
    if (!older || reading.current || done.current.has(older) || Date.now() < retryAt.current) return;
    reading.current = true;
    setLoadingOlder(true);
    try {
      const page = await api<TicketConversationPage>(withCursor(path, older));
      if (pathRef.current !== path) return;
      done.current.add(older);
      merge(page.messages);
      setOlder(page.older);
    } catch (error) {
      failedPage(error);
      retryAt.current = Date.now() + RETRY_MS;
    } finally {
      reading.current = false;
      setLoadingOlder(false);
    }
  }, [done, failedPage, merge, older, path, setOlder]);

  // A conversation route that predates paging gives lines without ids: it is shown as read, whole.
  const legacy = latest?.messages.some((message) => !message.id) ?? false;
  // The first page shows in the render that brings it, so a chat never looks empty before the effect above keeps it.
  const first = lines.size ? undefined : latest;
  const messages = useMemo(() => [...(first?.messages ?? lines.values())].sort(oldestFirst), [first, lines]);
  if (legacy) return { messages: latest!.messages, hasOlder: false, loadingOlder: false, loadOlder, refusal };
  return { messages, hasOlder: Boolean(older ?? first?.older), loadingOlder, loadOlder, refusal };
}
