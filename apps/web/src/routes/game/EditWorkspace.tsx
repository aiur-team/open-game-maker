import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { FocusZone, writes } from '../../lib/input';
import { ArenaCloseRetry } from '../../features/editor/ArenaCloseRetry';
import { EDITOR_FOCUS_ZONES } from '../../features/editor/focus';
import type { GameFrameController } from '../../features/editor/frame';
import type { EditorBar } from '../../features/editor/GameEditor';
import { ComposerAway } from '../../features/build-chat/stop-composer-voice';
import { ReviewDrafts } from '../../features/worker-builds/review-drafts';
import { privateGameConversationEnabled } from '../../features/build-chat/game-conversation-flag';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { Icon } from '../../components/Icon';
import { GlassOrb, GlassSegmented, GlassSheet } from '../../components/glass';
import { PanelNavigationContext } from '../../features/editor/panel-navigation';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { EditChange } from './EditChange';
import { EditConversation } from './EditConversation';
import { useEditorSize } from '../../features/editor/shell/size';
import { ChatHead, ChatUnavailable, panelFitsBeside, useChatSlide, useOpenOnSend, usePinnedChat } from './PinnedChat';
import './edit-workspace.css';

type EditWorkspaceProps = {
  game: ReactNode;
  chat: ReactNode;
  editor?: ReactNode;
  editing?: boolean;
  panelChat?: boolean;
  /** Editor v2: `editor` is the shell over the game, and the message bar is always pinned under it. */
  shell?: boolean;
  ticketChat?: boolean;
  /** The game's name, over the messages of its own chat. A task's chat has a header with the task's name. */
  chatTitle?: string;
  chatDisabledReason?: string;
  onPanelMap?(): void;
  onPanelMapClose?(): void;
  /** When the agent last replied (epoch ms); a newer reply while the chat is closed marks the bubble unread. */
  lastReply?: number;
  /** When the creator last sent (epoch ms); a send from the panel editor's composer opens the conversation. */
  lastSent?: number;
  /** Kevin 2026-12-20 (#3499): no chat drawer until the creator's first message; only the message bar shows. */
  barUntilSent?: boolean;
  /** Whether the creator has sent a message in this conversation, now or before. */
  hasSent?: boolean;
  /** Editor v2: the creator's change, over the message bar while the chat is folded. */
  change?: ReactNode;
  /** Its open request has the message bar's place. */
  reviewOpen?: boolean;
};

/** A drag down this far on the sheet's handle closes the chat. */
const SWIPE_CLOSE = 48;
/**
 * How far the host's touch controls rise from the bottom of the game in the bubble's column, so the bubble sits above
 * them. The host lays them out at fixed sizes (packages/host overlay.ts) and hides their layer on non-touch screens.
 * Editor panels over the game (the map maker's library) mark themselves `data-bubble-clear` and count the same way.
 * The message bar stands in the bubble's place when there is no bubble, and clears those panels too (#3828).
 */
function useTouchControlsRise(editing: boolean) {
  const gameRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLButtonElement>(null);
  const [rise, setRise] = useState(0);
  useEffect(() => {
    const game = gameRef.current;
    if (!game) return;
    const measure = () => {
      const box = game.getBoundingClientRect();
      /* The bubble's own column, so a notch inset that moves it inward moves the column too. */
      const bubble = bubbleRef.current?.getBoundingClientRect();
      let top = box.bottom;
      const clear = bubble ? '[data-action], [data-stick], [data-bubble-clear]' : '[data-bubble-clear]';
      const column = bubble ?? box;
      for (const control of game.querySelectorAll(clear)) {
        const rect = control.getBoundingClientRect();
        if (rect.height > 0 && rect.right > column.left && rect.left < column.right) top = Math.min(top, rect.top);
      }
      setRise(Math.max(0, Math.round(box.bottom - top)));
    };
    measure();
    /* Controls appear when the game loads, change with its inputs and hide after keyboard or pad input. */
    /* A panel's own contents (the library's scrolling grid) never move it; only its open/closed attribute does. */
    const mutations = new MutationObserver((records) => {
      const inside = (record: MutationRecord) =>
        record.target instanceof Element &&
        record.target.closest('[data-bubble-clear]') !== null &&
        record.attributeName !== 'data-bubble-clear';
      if (!records.every(inside)) measure();
    });
    mutations.observe(game, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['hidden', 'data-bubble-clear'],
    });
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    resize?.observe(game);
    return () => {
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [editing]);
  return { gameRef, bubbleRef, rise };
}

/** The game fills the page; the chat waits behind a bubble and opens as a sheet over the bottom. */
export function EditWorkspace({
  game,
  chat,
  editor,
  editing = true,
  shell = false,
  panelChat = shell,
  ticketChat = false,
  chatTitle,
  chatDisabledReason,
  onPanelMap,
  onPanelMapClose,
  lastReply = 0,
  lastSent = 0,
  barUntilSent = false,
  hasSent = false,
  change,
  reviewOpen = false,
}: EditWorkspaceProps) {
  const firstMessageBar = barUntilSent && !hasSent;
  const [open, setOpened] = useState(false);
  /* There only a sent message opens the chat, on the right, where it stays until its X (#5150). */
  const beside = useEditorSize() === 'desktop' && shell;
  /* It made way for what it points at. Nobody closed it, so a click on the message brings it back. */
  const [isAside, setAside] = useState(false);
  const chatOpen = open && !chatDisabledReason;
  const [seen, setSeen] = useState(lastReply);
  const { gameRef, bubbleRef, rise } = useTouchControlsRise(editing);
  const swipeFrom = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (chatOpen) setSeen(lastReply);
  }, [chatOpen, lastReply]);
  const unread = !chatDisabledReason && !chatOpen && lastReply > seen;
  /* Board EditorUiLibrary.dc.html line 84: with the chat closed, the panel editor keeps its "Ask for a change" composer. */
  const composerOnly =
    editing && (panelChat || firstMessageBar) && !chatOpen && (shell || firstMessageBar || !chatDisabledReason);
  const openChat = () => void (chatDisabledReason || setOpen(true));
  const pinnedChat = usePinnedChat(shell && composerOnly, beside && !isAside ? undefined : openChat);
  const beforeMove = useChatSlide(pinnedChat.chat, chatOpen, beside);
  const setOpen = (next: boolean, aside = false) => {
    beforeMove();
    setOpened(next);
    setAside(aside);
  };
  const toggleChat = () => {
    if (!chatDisabledReason) setOpen(!open);
  };
  useOpenOnSend(lastSent, panelChat || barUntilSent, () => setOpen(true));
  /* Escape does what Minimise does, unless a nearer layer in the chat (a dialog, a dictation) took the key. */
  const minimiseOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    /* Drawn at once: the message bar is hidden while the chat shows its tasks, and takes no focus then. */
    flushSync(() => setOpen(false));
    /* The Minimise orb and the messages go; the message bar stays. */
    const bar = event.currentTarget.querySelector('aiur-composer');
    if (bar instanceof HTMLElement && !bar.contains(event.target as Node)) bar.focus({ preventScroll: true });
  };
  return (
    <PanelNavigationContext.Provider
      value={{
        chat: toggleChat,
        chatDisabledReason,
        closeChat: () => setOpen(false),
        makeWay: () => void ((beside && panelFitsBeside()) || setOpen(false, chatOpen)),
        map: () => onPanelMap?.(),
        closeMap: () => onPanelMapClose?.(),
        chatOpen: open && editing,
        chatVisible: editing && (chatOpen || composerOnly),
      }}
    >
      <div
        ref={pinnedChat.workspace}
        className={editing ? 'edit-workspace' : 'edit-workspace is-playing'}
        /* Its boards are dark in every theme: tokens.css and glass-tokens.css give this part their dark values. */
        data-ogm-theme={editing && shell ? 'dark' : undefined}
        style={{ '--edit-chat-rise': `${rise}px` } as CSSProperties}
      >
        <div className="edit-workspace-game" ref={gameRef}>
          {game}
        </div>
        {editing && (
          <GlassSheet
            ref={pinnedChat.chat}
            onClick={pinnedChat.onClick}
            className={
              composerOnly
                ? 'edit-workspace-chat library-composer'
                : ticketChat
                  ? 'edit-workspace-chat ticket-chat'
                  : 'edit-workspace-chat'
            }
            id="edit-chat"
            data-ogm-theme={ticketChat && !composerOnly ? 'dark' : undefined}
            hidden={!chatOpen && !composerOnly}
            placement="bottom"
            /* The message bar ends a dictation with Escape, which is over by the time the key comes back up. */
            onKeyDownCapture={(event) => {
              if (event.key === 'Escape' && event.currentTarget.querySelector('[data-recording]'))
                event.preventDefault();
            }}
            onKeyDown={shell && chatOpen && !ticketChat ? minimiseOnEscape : undefined}
          >
            {ticketChat && <GlowBackdrop presentation="canvas" />}
            <div
              className="edit-workspace-chat-handle"
              aria-hidden="true"
              onPointerDown={(event) => {
                swipeFrom.current = event.clientY;
                /* Keep the release when the finger or mouse leaves the thin handle. */
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }}
              onPointerUp={(event) => {
                if (swipeFrom.current !== undefined && event.clientY - swipeFrom.current >= SWIPE_CLOSE) setOpen(false);
                swipeFrom.current = undefined;
              }}
              onPointerCancel={() => {
                swipeFrom.current = undefined;
              }}
            />
            {shell && chatOpen && !ticketChat ? (
              <ChatHead title={chatTitle} beside={beside} onMinimise={() => setOpen(false)} />
            ) : null}
            <ComposerAway value={reviewOpen}>{chat}</ComposerAway>
          </GlassSheet>
        )}
        {editing && !panelChat && !firstMessageBar && !(chatOpen && ticketChat) && (
          <GlassOrb
            ref={bubbleRef}
            className="edit-workspace-chat-bubble"
            aria-label={unread ? 'Chat, new reply' : 'Chat'}
            aria-expanded={chatOpen}
            aria-controls="edit-chat"
            disabled={Boolean(chatDisabledReason)}
            title={chatDisabledReason}
            badge={unread ? '' : undefined}
            onClick={toggleChat}
          >
            <Icon name={chatOpen ? 'close' : 'chat'} />
          </GlassOrb>
        )}
        {shell && composerOnly && !chatDisabledReason ? change : null}
        {editing && shell ? editor : null}
        {editing && !shell && editor != null && (
          <details className="edit-workspace-editor">
            {/* The panel editor (board EditorUiLibrary.dc.html) has no pencil orb; its rail and panels portal out. */}
            <summary aria-label="Game editor" hidden={panelChat}>
              <Icon name="edit" />
            </summary>
            <div className="edit-workspace-editor-content">{editor}</div>
          </details>
        )}
      </div>
    </PanelNavigationContext.Provider>
  );
}

export function GameEditWorkspace({
  game,
  editor,
  conversation,
  editing,
  suspendEditorPortals,
  shell,
  panelChat,
  chatDisabledReason,
  onPanelMap,
  onPanelMapClose,
  barUntilSent,
}: {
  game: ReactNode;
  editor?: ReactNode;
  shell?: boolean;
  panelChat?: boolean;
  barUntilSent?: boolean;
  chatDisabledReason?: string;
  onPanelMap?(): void;
  onPanelMapClose?(): void;
  conversation: ComponentProps<typeof EditConversation>;
  editing: boolean;
  suspendEditorPortals?: boolean;
}) {
  /*
   * Only replies after the page opened count: the stream replays the job's earlier messages. The time only moves
   * forward, so the replay after a return from play mode doesn't mark read replies as new.
   */
  const [openedAt] = useState(() => Date.now());
  const [lastReply, setLastReply] = useState(0);
  const noteReplyAt = useCallback(
    (at: string) => {
      const time = Date.parse(at);
      if (time >= openedAt) setLastReply((last) => Math.max(last, time));
    },
    [openedAt],
  );
  const [lastSent, setLastSent] = useState(0);
  const [hasSent, setHasSent] = useState(false);
  const [tasks, setTasks] = useState<readonly string[]>([]);
  /* A half-made review goes with the request when the chat opens over it, and back. */
  const [reviewDrafts] = useState(() => new Map());
  const reviewFolded = useRef(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const noteHistory = useCallback(() => setHasSent(true), []);
  const noteSent = useCallback(() => {
    setHasSent(true);
    setLastSent(Date.now());
  }, []);
  const noteReplies = useCallback(
    (_jobId: string, messages: StreamedChatMessage[]) => {
      const newest = (actor: StreamedChatMessage['actor']) =>
        Math.max(0, ...messages.filter((message) => message.actor === actor).map(({ at }) => Date.parse(at) || 0));
      const reply = newest('agent');
      const sent = newest('creator');
      if (messages.some((message) => message.actor === 'creator')) setHasSent(true);
      if (reply >= openedAt) setLastReply((last) => Math.max(last, reply));
      if (sent >= openedAt) setLastSent((last) => Math.max(last, sent));
    },
    [openedAt],
  );
  return (
    <ReviewDrafts value={reviewDrafts}>
      <EditWorkspace
        game={game}
        editor={editor}
        editing={editing}
        shell={shell}
        panelChat={shell || panelChat}
        /* The private conversation has no task's header, so it keeps the button that closes it until a task replaces it. */
        ticketChat={
          privateGameConversationEnabled()
            ? tasks.length > 0
            : (conversation.ticketJob ?? conversation.job)?.aiurIssueNumber != null
        }
        chatTitle={conversation.title}
        chatDisabledReason={chatDisabledReason}
        onPanelMap={onPanelMap}
        onPanelMapClose={onPanelMapClose}
        lastReply={lastReply}
        lastSent={lastSent}
        barUntilSent={barUntilSent}
        hasSent={hasSent}
        change={
          (conversation.job || (editing && !chatDisabledReason)) && (
            <EditChange
              key={conversation.job?.id}
              gameId={conversation.gameId}
              job={conversation.job}
              folded={reviewFolded}
              onReviewOpen={setReviewOpen}
            />
          )
        }
        reviewOpen={reviewOpen}
        chat={
          chatDisabledReason ? (
            (shell || barUntilSent) && <ChatUnavailable reason={chatDisabledReason} />
          ) : (
            <EditConversation
              {...conversation}
              placeholder={shell ? 'Ask for a change' : undefined}
              onMessages={noteReplies}
              onReply={noteReplyAt}
              onSent={noteSent}
              onHistory={noteHistory}
              historyWhileClosed={barUntilSent}
              tasks={tasks}
              onTasks={setTasks}
              suspendEditorPortals={suspendEditorPortals}
            />
          )
        }
      />
    </ReviewDrafts>
  );
}

export function EditPlayBar({ disabled, playing, onPlay, onEdit, onRetryArenaClose, saved, onBack, title }: EditorBar) {
  return (
    <>
      <FocusZone
        id={EDITOR_FOCUS_ZONES.bar}
        className={onBack ? 'editor-play-zone editor-top pinned-nav' : 'editor-play-zone'}
      >
        {onBack ? (
          <GlassOrb aria-label="Games" onClick={onBack}>
            {/* Board EditorUiLibrary.dc.html line 64. */}
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </GlassOrb>
        ) : null}
        {onRetryArenaClose ? (
          <ArenaCloseRetry disabled={disabled} onRetry={onRetryArenaClose} />
        ) : (
          <GlassSegmented
            label="Mode"
            appearance="touch-icons"
            disabled={disabled}
            value={playing ? 'play' : 'edit'}
            onValueChange={(next) => {
              // Edit holds the running game in place and Play resumes it (#2521); Play while playing opens Play.
              if (next === 'play') onPlay();
              else if (playing) onEdit();
            }}
            options={onBack ? boardModeOptions : modeOptions}
          />
        )}
        {onBack && title ? <span className="editor-game-name game-name">{title}</span> : null}
        {/* The v1 editor's Undo and Redo render here (EditorChrome looks the slot up when it mounts). */}
        <span id="studio-editor-history" className="editor-history" />
      </FocusZone>
      <output className="sr" aria-live="polite">
        {saved}
      </output>
    </>
  );
}

const modeOptions = [
  { value: 'play', label: <Icon name="play" />, ariaLabel: 'Play' },
  { value: 'edit', label: <Icon name="edit" />, ariaLabel: 'Edit' },
] as const;
/* Board EditorUiLibrary.dc.html line 65: the mode toggle's own icons. */
const boardModeOptions = [
  {
    value: 'play',
    ariaLabel: 'Play',
    label: (
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
      </svg>
    ),
  },
  {
    value: 'edit',
    ariaLabel: 'Edit',
    label: (
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 20h4L19 9l-4-4L4 16z" />
      </svg>
    ),
  },
] as const;

/** Keeps the frame's mode in step with the editor; a live-edit game holds its simulation in place while editing. */
export function useEditorFrameMode(
  frame: GameFrameController | undefined,
  mode: 'play' | 'edit',
  playing: boolean,
  arenaActive: boolean,
): void {
  useEffect(() => {
    frame?.setMode(mode === 'edit' && playing ? 'play' : mode);
    // The arena manages its own hold (#2521).
    if (mode === 'edit') void frame?.switchLiveMode?.(playing && !arenaActive ? 'play' : 'edit');
  }, [frame, mode, playing, arenaActive]);
  /* The keys and the controller go to the game that plays, not to the button that started it. The arena does so itself.
     A message that somebody types goes on. */
  const plays = mode === 'edit' && playing && !arenaActive;
  useEffect(() => {
    if (plays && !writes()) frame?.focusGame?.();
  }, [frame, plays]);
}
