import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { FocusContext } from '@noriginmedia/norigin-spatial-navigation';
import { FocusZone, useFocusable } from '../../lib/input';
import { EDITOR_FOCUS_ZONES } from '../../features/editor/focus';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { GlassOrb, GlassPane } from '../../components/glass';
import { PanelNavigationContext } from '../../features/editor/panel-navigation';
import { EditConversation, type ConversationView } from './EditConversation';
import './edit-workspace.css';

type EditWorkspaceProps = {
  game: ReactNode;
  chat(view: ConversationView): ReactNode;
  editor?: ReactNode;
  strip?(visible: boolean): ReactNode;
  editing?: boolean;
  onPanelMap?(): void;
  onPanelMapClose?(): void;
  /** When the agent last replied (epoch ms); a newer reply while chat is closed marks the orb unread. */
  lastReply?: number;
};

const DOCKED_CHAT = '(min-width: 760px) and (orientation: landscape)';
const WIDE_DOCKED_CHAT = '(min-width: 1024px) and (orientation: landscape)';
const SWIPE_CLOSE = 48;

function useDockedChat() {
  const [layout, setLayout] = useState(() => ({
    docked: window.matchMedia?.(DOCKED_CHAT).matches ?? false,
    wide: window.matchMedia?.(WIDE_DOCKED_CHAT).matches ?? false,
  }));
  useEffect(() => {
    const docked = window.matchMedia?.(DOCKED_CHAT);
    const wide = window.matchMedia?.(WIDE_DOCKED_CHAT);
    const update = () => setLayout({ docked: docked?.matches ?? false, wide: wide?.matches ?? false });
    docked?.addEventListener('change', update);
    wide?.addEventListener('change', update);
    return () => {
      docked?.removeEventListener('change', update);
      wide?.removeEventListener('change', update);
    };
  }, []);
  return layout;
}

export function EditWorkspace({
  game,
  chat,
  editor,
  strip,
  editing = true,
  onPanelMap,
  onPanelMapClose,
  lastReply = 0,
}: EditWorkspaceProps) {
  const { docked, wide } = useDockedChat();
  const [override, setOverride] = useState<boolean>();
  const open = override ?? docked;
  const stripVisible = !open || wide;
  const [seen, setSeen] = useState(lastReply);
  const threadId = useId();
  const workspaceRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const chatZone = useFocusable({
    focusKey: `editor-composer-${threadId}`,
    focusable: editing,
    trackChildren: true,
  });
  const chatRef: RefObject<HTMLElement | null> = chatZone.ref;
  const swipeFrom = useRef<number | undefined>(undefined);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (open && editing) setSeen(lastReply);
  }, [open, editing, lastReply]);
  useEffect(() => {
    if (!restoreFocus.current) return;
    chatRef.current?.querySelector<HTMLButtonElement>('[data-edit-chat-toggle]')?.focus();
    restoreFocus.current = false;
  }, [open]);
  useEffect(() => {
    const workspace = workspaceRef.current;
    const controls = open ? stripRef.current : controlsRef.current;
    if (!workspace || !controls || !editing || !stripVisible) return;
    const property = open ? '--edit-measured-strip-height' : '--edit-bottom-controls';
    const measure = () =>
      workspace.style.setProperty(property, `${Math.ceil(controls.getBoundingClientRect().height)}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(controls);
    return () => {
      observer?.disconnect();
      workspace.style.removeProperty(property);
    };
  }, [editing, open, strip != null, stripVisible]);

  const onOpen = () => {
    restoreFocus.current = true;
    setOverride(true);
  };
  const onClose = () => {
    restoreFocus.current = chatRef.current?.contains(document.activeElement) ?? false;
    setOverride(false);
  };

  return (
    <PanelNavigationContext.Provider
      value={{
        openChat: () => {
          if (!open) onOpen();
        },
        closeChat: () => {
          if (open) onClose();
        },
        map: () => onPanelMap?.(),
        closeMap: () => onPanelMapClose?.(),
      }}
    >
      <div
        ref={workspaceRef}
        className={editing ? 'edit-workspace' : 'edit-workspace is-playing'}
        data-chat-docked={editing && docked && open ? '' : undefined}
      >
        <div className="edit-workspace-game">{game}</div>
        {editing && (
          <div ref={controlsRef} className="edit-workspace-actions" data-chat-open={open ? '' : undefined}>
            {strip != null && (
              <div ref={stripRef} className="edit-workspace-strip">
                {strip(stripVisible)}
              </div>
            )}
            <FocusContext.Provider value={chatZone.focusKey}>
              <aside
                className={open ? 'edit-workspace-chat is-open' : 'edit-workspace-chat'}
                ref={chatRef}
                data-focus-zone={chatZone.focusKey}
                onKeyDown={(event) => {
                  if (open && event.key === 'Escape' && !event.defaultPrevented) {
                    event.stopPropagation();
                    const composer = event.currentTarget.querySelector('aiur-composer');
                    // Give voice the same Escape action when focus is elsewhere in the conversation.
                    if (
                      composer?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })) ===
                      false
                    ) {
                      event.preventDefault();
                      return;
                    }
                    onClose();
                  }
                }}
              >
                {open && (
                  <GlassPane
                    strong
                    className="edit-workspace-chat-surface ogm-editor-chat-surface"
                    data-docked={docked ? '' : undefined}
                    aria-hidden
                  />
                )}
                {open && !docked && (
                  <div
                    className="edit-workspace-chat-handle ogm-editor-chat-handle"
                    aria-hidden="true"
                    onPointerDown={(event) => {
                      swipeFrom.current = event.clientY;
                      event.currentTarget.setPointerCapture?.(event.pointerId);
                    }}
                    onPointerUp={(event) => {
                      if (swipeFrom.current !== undefined && event.clientY - swipeFrom.current >= SWIPE_CLOSE)
                        onClose();
                      swipeFrom.current = undefined;
                    }}
                    onPointerCancel={() => {
                      swipeFrom.current = undefined;
                    }}
                  />
                )}
                {chat({ open, docked, unread: !open && lastReply > seen, threadId, onOpen, onClose })}
              </aside>
            </FocusContext.Provider>
          </div>
        )}
        {editing && editor != null && (
          <details className="edit-workspace-editor">
            <summary aria-label="Game editor">✎</summary>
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
  strip,
  conversation,
  editing,
  onPanelMap,
  onPanelMapClose,
}: {
  game: ReactNode;
  editor?: ReactNode;
  strip?(visible: boolean): ReactNode;
  onPanelMap?(): void;
  onPanelMapClose?(): void;
  conversation: Omit<ComponentProps<typeof EditConversation>, 'view' | 'onMessages'>;
  editing: boolean;
}) {
  /* Only replies after opening the page count; the stream replays the job's previous messages. */
  const [openedAt] = useState(() => Date.now());
  const [lastReply, setLastReply] = useState(0);
  const noteReplies = useCallback(
    (_jobId: string, messages: StreamedChatMessage[]) => {
      const newest = Math.max(
        0,
        ...messages.filter(({ actor }) => actor === 'agent').map(({ at }) => Date.parse(at) || 0),
      );
      if (newest >= openedAt) setLastReply((last) => Math.max(last, newest));
    },
    [openedAt],
  );
  return (
    <EditWorkspace
      game={game}
      editor={editor}
      strip={strip}
      editing={editing}
      onPanelMap={onPanelMap}
      onPanelMapClose={onPanelMapClose}
      lastReply={lastReply}
      chat={(view) => <EditConversation {...conversation} onMessages={noteReplies} view={view} />}
    />
  );
}

export function EditPlayBar({ disabled, onPlay, saved }: { disabled: boolean; onPlay(): void; saved: string }) {
  return (
    <>
      <FocusZone id={EDITOR_FOCUS_ZONES.bar} className="editor-play-zone">
        <GlassOrb tone="go" className="editor-play-button" aria-label="Play" disabled={disabled} onClick={onPlay}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 3v18l14-9z" />
          </svg>
        </GlassOrb>
      </FocusZone>
      <output className="sr" aria-live="polite">
        {saved}
      </output>
    </>
  );
}
