import { useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassPane } from '../../components/glass';
import { preserveButtonEnter } from '../../lib/input/focus';
import { openThread, useThreadStore, useUnreadReplies } from '../executor-thread/thread';
import { PointOverlay } from './PointOverlay';
import './chat-bar.css';

export function ChatBar({ creatorId }: { creatorId: string }) {
  const [pointing, setPointing] = useState<'closed' | 'open' | 'return-focus'>('closed');
  const pointButton = useRef<HTMLButtonElement>(null);
  const threadOpen = useThreadStore((state) => state.open);
  const unread = useUnreadReplies(creatorId);
  const draft = useThreadStore((state) => (state.owner === creatorId ? state.draft : '')).trim();
  useEffect(() => {
    if (threadOpen) return;
    document.body.classList.add('has-executor-chat-bar');
    return () => document.body.classList.remove('has-executor-chat-bar');
  }, [threadOpen]);
  useEffect(() => {
    if (threadOpen || pointing !== 'return-focus') return;
    pointButton.current?.focus();
    setPointing('closed');
  }, [threadOpen, pointing]);
  if (!threadOpen && pointing === 'open') return <PointOverlay onClose={() => setPointing('return-focus')} />;
  // The dialog returns focus to the same button when it closes.
  return (
    <GlassPane strong className="executor-chat-bar" hidden={threadOpen} onKeyDown={preserveButtonEnter}>
      <GlassOrb aria-label="Open the Executor chat" badge={unread > 0 ? '' : undefined} onClick={openThread}>
        <Icon name="chat" />
      </GlassOrb>
      <GlassButton
        tone="ghost"
        embedded
        className="executor-chat-bar-text"
        data-placeholder={draft ? undefined : ''}
        aria-label="Open the Executor chat"
        onClick={openThread}
      >
        <span>{draft || 'Message'}</span>
      </GlassButton>
      <GlassOrb ref={pointButton} aria-label="Point at something" onClick={() => setPointing('open')}>
        <Icon name="pointer" />
      </GlassOrb>
    </GlassPane>
  );
}
