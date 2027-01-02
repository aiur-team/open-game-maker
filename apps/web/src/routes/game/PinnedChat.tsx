import { useEffect, useRef, type MouseEvent } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { GlassOrb } from '../../components/glass';
import { AiurComposer } from '../../features/build-chat/AiurComposer';
import { privateGameConversationEnabled } from '../../features/build-chat/game-conversation-flag';
import { EditorIcon } from '../../features/editor/shell';
import './chat-head.css';

/**
 * Editor v2's message bar, pinned under the navs. They sit above its real height, which grows with a long draft,
 * attachments and errors. A tap on its text field opens the conversation; the field is the same one, so the draft and
 * the keyboard stay.
 */
export function usePinnedChat(pinned: boolean, openChat: () => void) {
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
    onClick: pinned
      ? (event: MouseEvent) => {
          /* The field is in the composer's own shadow tree. */
          /* A dialog over the page, such as a tag's review, bubbles here too. */
          const own = event.currentTarget.contains(event.target as Node);
          if (own && event.nativeEvent.composedPath()[0] instanceof HTMLTextAreaElement) openChat();
        }
      : undefined,
  };
}

/**
 * The head over the messages of the game's own chat: the game and whose chat it is (Conversation.dc.html), and
 * ChatA.dc.html's Minimise, which folds the open conversation back to the message bar.
 */
export const ChatHead = ({ title, onMinimise }: { title?: string; onMinimise(): void }) => (
  <div className="chat-head">
    <div className="tt">
      <h2 className="h3">{title}</h2>
      {/* The agent takes requests in the main version only. */}
      {privateGameConversationEnabled() ? <p className="sub">Private chat · Main</p> : null}
    </div>
    <GlassOrb size="sm" aria-label="Minimise" onClick={onMinimise}>
      <EditorIcon name="down" size={18} />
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
