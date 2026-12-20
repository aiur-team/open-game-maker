import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api/client';
import type { TicketMessage } from './TicketMessages';

export type TicketConversationPage = {
  messages: TicketMessage[];
  older?: string;
  workerUnavailable: boolean;
  workerState?: string;
};

// The newest page is polled; when more lines arrived since the last poll than one page holds, older pages are read
// back until they meet what is already shown, at most this many times.
const MAX_GAP_PAGES = 10;

const sortKey = (message: TicketMessage) => `${message.at ?? ''}\u0000${message.id ?? ''}`;
const withCursor = (path: string, cursor: string) =>
  `${path}${path.includes('?') ? '&' : '?'}before=${encodeURIComponent(cursor)}`;

/**
 * A ticket's whole conversation, a page at a time (#3518): `latest` is the polled newest page; lines merge by id, so
 * a line that changes (a pending message sent, a step that grew) replaces itself and nothing repeats. `loadOlder` reads
 * the page before the oldest line shown, until the start of the story.
 */
export function useTicketHistory(path: string, latest: TicketConversationPage | undefined) {
  const [lines, setLines] = useState(() => new Map<string, TicketMessage>());
  const [older, setOlder] = useState<string | undefined>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const pathRef = useRef(path);
  // A page already read is never read again, even by a call made before its result re-rendered.
  const done = useRef(new Set<string>());

  // Another ticket starts from nothing; reads still running for the previous one are dropped.
  useEffect(() => {
    if (pathRef.current === path) return;
    pathRef.current = path;
    done.current = new Set();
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
    // More arrived than one page: read back until the gap closes. A newer poll does not stop it.
    void (async () => {
      let cursor: string | undefined = latest.older;
      for (let page = 0; cursor && page < MAX_GAP_PAGES; page += 1) {
        const read: TicketConversationPage = await api<TicketConversationPage>(withCursor(path, cursor));
        if (pathRef.current !== path) return;
        merge(read.messages);
        const first = read.messages[0];
        cursor = first && sortKey(first) > newestKnown ? read.older : undefined;
      }
    })().catch(() => undefined);
  }, [latest, merge, path]);

  const reading = useRef(false);
  const loadOlder = useCallback(async () => {
    if (!older || reading.current || done.current.has(older)) return;
    reading.current = true;
    setLoadingOlder(true);
    try {
      const page = await api<TicketConversationPage>(withCursor(path, older));
      if (pathRef.current !== path) return;
      done.current.add(older);
      merge(page.messages);
      setOlder(page.older);
    } catch {
      // The next scroll to the top tries again.
    } finally {
      reading.current = false;
      setLoadingOlder(false);
    }
  }, [merge, older, path]);

  // A conversation route that predates paging gives lines without ids: it is shown as read, whole.
  const legacy = latest?.messages.some((message) => !message.id) ?? false;
  const messages = useMemo(
    () => [...lines.values()].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0)),
    [lines],
  );
  if (legacy) return { messages: latest!.messages, hasOlder: false, loadingOlder: false, loadOlder };
  return { messages, hasOlder: Boolean(older), loadingOlder, loadOlder };
}
