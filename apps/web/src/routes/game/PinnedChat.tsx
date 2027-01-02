import { useEffect, useEffectEvent, useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { CatalogueIcon, GlassOrb } from '../../components/glass';
import { AiurComposer } from '../../features/build-chat/AiurComposer';
import { privateGameConversationEnabled } from '../../features/build-chat/game-conversation-flag';
import { EditorIcon } from '../../features/editor/shell';
import './chat-head.css';

/**
 * Editor v2's message bar, pinned under the navs. They sit above its real height, which grows with a long draft,
 * attachments and errors. A tap on its text field opens the conversation; the field is the same one, so the draft and
 * the keyboard stay. Without `openChat` only a sent message opens it.
 */
export function usePinnedChat(pinned: boolean, openChat?: () => void) {
  const workspace = useRef<HTMLDivElement>(null);
  const chat = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = chat.current;
    if (!pinned || !bar || typeof ResizeObserver === 'undefined') return;
    const measure = () => workspace.current?.style.setProperty('--edit-chat-height', `${bar.offsetHeight}px`);
    const resize = new ResizeObserver(measure);
    resize.observe(bar);
    return () => resize.disconnect();
  }, [pinned]);
  return {
    workspace,
    chat,
    onClick:
      pinned && openChat
        ? (event: MouseEvent) => {
            /* A dialog over the page, such as a tag's review, bubbles here too. */
            const own = event.currentTarget.contains(event.target as Node);
            /* The field is in the composer's own shadow tree. */
            if (own && event.nativeEvent.composedPath()[0] instanceof HTMLTextAreaElement) openChat();
          }
        : undefined,
  };
}

/** From here on the panel stands beside the open chat (glass-editor-beside.css). */
export const panelFitsBeside = () => window.matchMedia?.('(min-width: 1200px)').matches ?? false;

/** Each message opens the chat once: closed again, it stays closed over Play and back. */
export function useOpenOnSend(lastSent: number, ready: boolean, open: () => void) {
  const openedFor = useRef(0);
  const show = useEffectEvent(open);
  useEffect(() => {
    if (lastSent === openedFor.current || !ready) return;
    openedFor.current = lastSent;
    show();
  }, [lastSent, ready]);
}

/**
 * On a computer the message bar becomes the conversation on the right, and goes back: it slides there and opens on the
 * way (the creator, 2027-01-02, #5150). Call the answer just before the change, to remember where it starts.
 */
export function useChatSlide(chat: RefObject<HTMLDivElement | null>, open: boolean, slides: boolean) {
  const start = useRef<DOMRect>(undefined);
  useLayoutEffect(() => {
    const sheet = chat.current;
    const from = start.current;
    start.current = undefined;
    if (!sheet?.animate || !from || !slides || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const to = sheet.getBoundingClientRect();
    const across = from.x + from.width / 2 - (to.x + to.width / 2);
    const shut = `inset(${Math.max(0, to.height - from.height)}px 0 0 round 26px)`;
    const style = getComputedStyle(sheet);
    const motion = sheet.animate(
      [
        { transform: `translate(${across}px, ${from.bottom - to.bottom}px)`, ...(open ? { clipPath: shut } : {}) },
        { transform: 'none', ...(open ? { clipPath: 'inset(0 round 26px)' } : {}) },
      ],
      {
        duration: 420,
        easing: style.getPropertyValue('--ogm-motion-ease').trim() || 'ease-out',
      },
    );
    return () => motion.cancel();
  }, [chat, open, slides]);
  return () => {
    start.current = chat.current?.getBoundingClientRect();
  };
}

/**
 * The head over the messages of the game's own chat: the game and whose chat it is (Conversation.dc.html), and
 * ChatA.dc.html's Minimise, which folds the open conversation back to the message bar. Beside the game it has an X.
 */
export const ChatHead = ({ title, beside, onMinimise }: { title?: string; beside?: boolean; onMinimise(): void }) => (
  <div className="chat-head">
    <div className="tt">
      <h2 className="h3">{title}</h2>
      {/* The agent takes requests in the main version only. */}
      {privateGameConversationEnabled() ? <p className="sub">Private chat · Main</p> : null}
    </div>
    <GlassOrb size="sm" aria-label={beside ? 'Close the chat' : 'Minimise'} onClick={onMinimise}>
      {beside ? <CatalogueIcon name="close" size={18} /> : <EditorIcon name="down" size={18} />}
    </GlassOrb>
  </div>
);

/** The message bar where agent edits aren't available: it keeps its place, switched off, and says why. */
export function ChatUnavailable({ reason }: { reason: string }) {
  const composer = useRef<ComposerElement>(null);
  /* The composer hands its element over in its own effect, which runs before this one. */
  useEffect(() => composer.current?.setAttribute('disabled', ''), []);
  return (
    <div className="build-chat-chat" title={reason}>
      <AiurComposer
        jobId="edit-unavailable"
        draftRef={composer}
        placeholder={reason}
        submitDraft={() => Promise.resolve()}
        sendDisabled
      />
    </div>
  );
}
