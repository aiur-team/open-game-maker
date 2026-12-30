import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api/client';
import type { TicketMessage } from './TicketConversationMessages';
import { refuses } from './useTaskReads';

export type TicketConversationPage = {
  messages: TicketMessage[];
  older?: string;
  workerUnavailable: boolean;
  /** Names the access this page was read under, only to compare. The API doesn't send it here yet (#4798). */
  access_generation?: string;
  workerState?: string;
};

// The newest page is polled; when more lines arrived since the last poll than one page holds, older pages are read
// back until they meet what is already shown, at most this many times.
const MAX_GAP_PAGES = 10;
const RETRY_MS = 10_000;

const sortKey = (message: TicketMessage) => `${message.at ?? ''}\u0000${message.id ?? ''}`;
const oldestFirst = (a: TicketMessage, b: TicketMessage) =>
  sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0;
const withCursor = (path: string, cursor: string) =>
  `${path}${path.includes('?') ? '&' : '?'}before=${encodeURIComponent(cursor)}`;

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

/**
 * A ticket's whole conversation, a page at a time (#3518): `latest` is the polled newest page; lines merge by id, so
 * a line that changes (a pending message sent, a step that grew) replaces itself and nothing repeats. `loadOlder` reads
 * the page before the oldest line shown, until the start of the story.
 */
export function useTicketHistory(path: string, latest: TicketConversationPage | undefined) {
  const [lines, setLines] = useState(() => new Map<string, TicketMessage>());
  const [older, setOlder] = useState<string | undefined>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [refusal, failedPage] = useRefusedPage(path);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const pathRef = useRef(path);
  // A page already read is never read again, even by a call made before its result re-rendered.
  const done = useRef(new Set<string>());
  const filling = useRef(false);

  // Another ticket starts from nothing; reads still running for the previous one are dropped.
  useEffect(() => {
    if (pathRef.current === path) return;
    pathRef.current = path;
    done.current = new Set();
    // The poll effect below runs next in this commit: it must see the new ticket as unread.
    linesRef.current = new Map();
    setLines(new Map());
    setOlder(undefined);
  }, [path]);

  const merge = useCallback((messages: TicketMessage[], replace = false) => {
    setLines((current) => {
      const next = new Map(replace ? [] : current);
      for (const message of messages) next.set(message.id ?? sortKey(message), message);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!latest) return;
    const known = [...linesRef.current.values()];
    const newestKnown = known.reduce((max, line) => (sortKey(line) > max ? sortKey(line) : max), '');
    const oldestPolled = latest.messages[0];
    // The first read sets the scroll-back cursor; later polls only add lines and leave it at the oldest one shown.
    if (!known.length) {
      merge(latest.messages, true);
      setOlder(latest.older);
      return;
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
        done.current = new Set();
        setOlder(cursor);
      } else merge(read);
    })()
      .catch(failedPage)
      .finally(() => (filling.current = false));
  }, [failedPage, latest, merge, path]);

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
  }, [failedPage, merge, older, path]);

  // A conversation route that predates paging gives lines without ids: it is shown as read, whole.
  const legacy = latest?.messages.some((message) => !message.id) ?? false;
  // The first page shows in the render that brings it, so a chat never looks empty before the effect above keeps it.
  const first = lines.size ? undefined : latest;
  const messages = useMemo(() => [...(first?.messages ?? lines.values())].sort(oldestFirst), [first, lines]);
  if (legacy) return { messages: latest!.messages, hasOlder: false, loadingOlder: false, loadOlder, refusal };
  return { messages, hasOlder: Boolean(older ?? first?.older), loadingOlder, loadOlder, refusal };
}
