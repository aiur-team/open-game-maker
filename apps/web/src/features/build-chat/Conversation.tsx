import { useContext, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

import { GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { useTaskLog, useTaskThread } from '../worker-builds/TaskScope';
import { TicketComposerDock, useReviewLayout } from '../worker-builds/TicketReviewLayout';
import { AiurComposer } from './AiurComposer';
import { ChatSignIn } from './ChatSignIn';
import { ChatCovered } from './stop-composer-voice';
import { ChatConfirmationContext, type ChatConfirmation } from './useChatConfirmation';
import './chat.css';

type LogProps = {
  logClassName?: string;
  /** The oldest line's key: when it changes, older lines were added above and the reader's place is kept. */
  firstKey?: string;
  /** Changes when the creator sends a message other than from the message bar: the log returns to the newest one. */
  latestRequest?: number;
  /** An element id to reveal, including a history row that has yet to be loaded. */
  jumpTarget?: string;
  onJumpResolved?(): void;
  /** Called when the reader nears the top, or the lines do not fill the view, to load older lines. */
  onNearTop?(): void;
};

/** A row that the reader sees, and where it stands in the log's content, which no scrolling changes. */
type Place = { row: Element; at: number };
const topOf = (row: Element, list: Element) => row.getBoundingClientRect().top - list.getBoundingClientRect().top;
const placeOf = (row: Element, list: Element) => topOf(row, list) + list.scrollTop;

/** The rows in the view, from the top. */
function placesIn(list: Element, rows: Element = list): Place[] {
  const places: Place[] = [];
  for (const row of rows.children) {
    // The arrow to the latest message stands still whatever the lines do.
    if (row.classList.contains('build-chat-latest')) continue;
    // A task's rows stand in a wrapper that has no box of its own.
    if (!row.getClientRects().length) {
      places.push(...placesIn(list, row));
      continue;
    }
    const top = topOf(row, list);
    if (top >= list.clientHeight) break;
    if (top + row.clientHeight > 0) places.push({ row, at: top + list.scrollTop });
  }
  return places;
}

/** The row that stays where it is. Of a view that lost a row, the one below it: the reader came to it last (#5144). */
function heldPlace(places: readonly Place[]): Place | undefined {
  const fromBelow = [...places].reverse();
  const lost = fromBelow.findIndex(({ row }) => !row.isConnected);
  return lost > 0 ? fromBelow[lost - 1] : lost < 0 ? places[0] : fromBelow.find(({ row }) => row.isConnected);
}

/** A chat's log and message bar. On a task the log follows the task's thread and its open request folds over the bar. */
export function Conversation({
  children,
  composer: given,
  confirmation: own,
  beforeComposer,
  composerVisible: shown = true,
  ...logProps
}: LogProps & {
  children: ReactNode;
  composer?: ComponentProps<typeof AiurComposer>;
  /** The chat's sign-in step: it sits above the composer, which keeps its draft and waits for it. */
  confirmation?: ChatConfirmation;
  beforeComposer?: ReactNode;
  composerVisible?: boolean;
}) {
  const [sends, setSends] = useState(0);
  const layout = useReviewLayout();
  const thread = useTaskThread();
  const covered = useContext(ChatCovered);
  const composerVisible = shown && !covered;
  const confirmation = own ?? thread?.data.confirmation;
  // A build's chat on a task reads two conversations. One step confirms the sign-in for both.
  const asking = [own, thread?.data.confirmation].flatMap((step) => (step?.confirming ? [step] : []));
  const composer = given && {
    ...given,
    ...(thread?.inCall && { voiceTarget: undefined, dictationTarget: given.dictationTarget ?? given.voiceTarget }),
    ...(covered && { voiceTarget: undefined }),
    confirmation,
    sendDisabled: given.sendDisabled || asking.length > 0,
    isVisible: composerVisible,
    onSendingChange: (sending: boolean) => {
      if (sending) setSends((count) => count + 1);
      given.onSendingChange?.(sending);
    },
  };
  const taskLog = useTaskLog();
  const {
    logClassName = 'build-chat-messages',
    firstKey,
    jumpTarget,
    onJumpResolved,
    onNearTop,
  }: LogProps = { ...logProps, ...taskLog };
  // Changes with every message sent, from this message bar or another way (a retry, a call, the task's review).
  const latestRequest = [sends, logProps.latestRequest, taskLog?.latestRequest].join();
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const top = useRef(0);
  const [away, setAway] = useState(false);
  const lastLatestRequest = useRef(latestRequest);

  const last = useRef({ height: 0, view: 0, first: firstKey, places: [] as Place[] });

  const input = useRef(-Infinity);

  /* A redraw can land between the reader's scroll and its event (#3719), and the browser moves a list up by itself when
     its view or its content changes, late fonts and pictures included. So a move up is the reader's when he has just
     used the list, or when nothing else in it has changed (a screen reader scrolls without any input here). */
  const noticeReader = (list: HTMLDivElement) => {
    const { height, view } = last.current;
    const { scrollHeight, clientHeight, scrollTop } = list;
    if (!pinned.current || scrollTop >= top.current || scrollHeight - scrollTop - clientHeight <= 32) return;
    const unchanged = clientHeight === view && scrollHeight === height;
    if (!unchanged && performance.now() - input.current > 1000) return;
    pinned.current = false;
    setAway(true);
  };
  const leftAt = (list: HTMLDivElement) => {
    top.current = list.scrollTop;
    last.current.height = list.scrollHeight;
    last.current.view = list.clientHeight;
    last.current.places = last.current.first === undefined ? [] : placesIn(list);
  };

  // Keep the latest message in view while leaving readers free to scroll back; lines added above keep their place.
  useLayoutEffect(() => {
    const list = log.current;
    if (!list) return;
    noticeReader(list);
    if (lastLatestRequest.current !== latestRequest) {
      lastLatestRequest.current = latestRequest;
      pinned.current = true;
      setAway(false);
    }
    if (pinned.current) list.scrollTop = list.scrollHeight;
    else {
      // The list's height also changes below the reader: a new line, or the one that says earlier messages are loading.
      const { places, height, first } = last.current;
      const place = heldPlace(places);
      const added = firstKey === first ? 0 : list.scrollHeight - height;
      const moved = place ? placeOf(place.row, list) - place.at : added;
      // Writing it would stop a smooth scroll, so only where something moved.
      if (moved) list.scrollTop += moved;
    }
    last.current.first = firstKey;
    leftAt(list);
    if (onNearTop && list.scrollHeight <= list.clientHeight) onNearTop();
  });
  useLayoutEffect(() => {
    const list = log.current;
    if (!list) return;
    const keepLatest = () => {
      noticeReader(list);
      if (pinned.current) list.scrollTop = list.scrollHeight;
      leftAt(list);
    };
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(keepLatest);
    resize?.observe(list);
    // A late font or picture changes a row's height and nothing in the document. A task's rows stand in a wrapper that
    // has no box of its own.
    const holders = new Set<Node>([list]);
    const watch = (row: Node) => {
      if (!(row instanceof Element)) return;
      if (getComputedStyle(row).display !== 'contents') return resize?.observe(row);
      holders.add(row);
      row.childNodes.forEach(watch);
    };
    list.childNodes.forEach(watch);
    // Reviews and other asynchronous children render inside the log without resizing its fixed scroll box.
    const mutations = new MutationObserver((records) => {
      for (const { target, addedNodes } of records) if (holders.has(target)) addedNodes.forEach(watch);
      keepLatest();
    });
    mutations.observe(list, { childList: true, subtree: true, characterData: true });
    list.addEventListener('load', keepLatest, true);
    const onInput = (event: Event) => {
      // A press on the list itself is its scrollbar; one on a card inside scrolls nothing.
      if (event.type !== 'pointerdown' || event.target === list) input.current = performance.now();
    };
    const inputs = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
    for (const type of inputs) list.addEventListener(type, onInput, { passive: true });
    return () => {
      for (const type of inputs) list.removeEventListener(type, onInput);
      resize?.disconnect();
      mutations.disconnect();
      list.removeEventListener('load', keepLatest, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!jumpTarget) return;
    let reached = false;
    const scroll = () => {
      if (reached) return;
      const node = document.getElementById(jumpTarget);
      if (!node) return;
      reached = true;
      // Relinquish the pin before a smooth history jump starts, even before its first scroll event.
      // A current request outside the log does not change the reader's position in the thread.
      if (log.current?.contains(node)) pinned.current = false;
      node.scrollIntoView?.({
        block: 'center',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
      onJumpResolved?.();
    };
    const frame = requestAnimationFrame(scroll);
    const observer = new MutationObserver(scroll);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [jumpTarget, onJumpResolved]);

  return (
    <>
      <div
        ref={log}
        className={firstKey === undefined ? logClassName : `conversation-log ${logClassName}`}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        // At the latest message this component moves the list. The browser's own scroll anchoring would move it up when
        // a line above shrinks, which noticeReader takes for the reader.
        style={away ? undefined : { overflowAnchor: 'none' }}
        onScroll={(event) => {
          const list = event.currentTarget;
          // A late event for our own scroll can arrive after a phone turned and the view shrank. The reader has not
          // moved then, however far away the latest message now is (#3637).
          const left = list.scrollHeight - list.scrollTop - list.clientHeight;
          // On its way up, a jump to an older message starts within this distance too.
          if (left <= 1 || (left <= 32 && list.scrollTop >= top.current)) pinned.current = true;
          else noticeReader(list);
          if (pinned.current && left > 32) list.scrollTop = list.scrollHeight;
          leftAt(list);
          setAway(!pinned.current);
          if (onNearTop && list.scrollTop < 200) onNearTop();
        }}
      >
        <ChatConfirmationContext value={confirmation}>{children}</ChatConfirmationContext>
        {/* Kevin (#2954 r3): scrolled above the latest message, a centred down arrow returns to it. */}
        {away && (
          <GlassOrb
            size="sm"
            material="solid"
            className="build-chat-latest"
            aria-label="Scroll to latest message"
            onClick={() => {
              const list = log.current;
              if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
            }}
          >
            <Icon name="arrowRight" />
          </GlassOrb>
        )}
      </div>
      {beforeComposer}
      <div style={{ display: composerVisible ? 'contents' : 'none' }}>
        {asking[0] && (
          <ChatSignIn
            viewerId={asking[0].viewerId!}
            sends={asking.some((step) => step.sends)}
            onFinish={(confirmed) => asking.forEach((step) => step.finish(confirmed))}
          />
        )}
        {composer && !layout && (
          <div style={{ display: 'contents' }} inert={asking.length > 0}>
            <AiurComposer {...composer} />
          </div>
        )}
      </div>
      {layout && <TicketComposerDock composer={composer} asking={asking.length > 0} />}
    </>
  );
}
