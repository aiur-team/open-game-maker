import { useEffect, useRef, type MouseEvent } from 'react';

import { GlassBoardButton } from '../../components/glass';
import { EditorIcon } from '../../features/editor/shell';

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
          if (event.nativeEvent.composedPath()[0] instanceof HTMLTextAreaElement) openChat();
        }
      : undefined,
  };
}

/** ChatA.dc.html's Minimise: the open conversation folds back to the message bar. */
export const MinimiseChat = ({ onMinimise }: { onMinimise(): void }) => (
  <GlassBoardButton className="orb sm chat-minimise" aria-label="Minimise" onClick={onMinimise}>
    <EditorIcon name="down" size={18} />
  </GlassBoardButton>
);
