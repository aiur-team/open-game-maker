import { useEffect, useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassPane } from '../../components/glass';
import { preserveButtonEnter } from '../../lib/input/focus';
import { openThread, useNewestThreadText, useThreadStore, useUnreadReplies } from '../executor-thread/thread';
import { PointOverlay } from './PointOverlay';
import './chat-bar.css';

export function ChatBar({ creatorId }: { creatorId: string }) {
  const [pointing, setPointing] = useState<'closed' | 'open' | 'return-focus'>('closed');
  const threadOpen = useThreadStore((state) => state.open);
  const unread = useUnreadReplies(creatorId);
  const newest = useNewestThreadText(creatorId);
  useEffect(() => {
    if (threadOpen) return;
    document.body.classList.add('has-executor-chat-bar');
    return () => document.body.classList.remove('has-executor-chat-bar');
  }, [threadOpen]);
  if (!threadOpen && pointing === 'open')
    return <PointOverlay onClose={(restoreFocus) => setPointing(restoreFocus ? 'return-focus' : 'closed')} />;
  // The dialog returns focus to the same button when it closes.
  return (
    <GlassPane strong className="executor-chat-bar" hidden={threadOpen} onKeyDown={preserveButtonEnter}>
      <GlassOrb aria-label="Open the Executor chat" badge={unread || undefined} onClick={openThread}>
        <Icon name="chat" />
      </GlassOrb>
      {newest ? (
        <GlassButton
          tone="ghost"
          embedded
          className="executor-chat-bar-text"
          aria-label="Open the Executor chat"
          onClick={openThread}
        >
          <span>{newest}</span>
        </GlassButton>
      ) : (
        <span />
      )}
      <GlassOrb
        aria-label="Point at something"
        autoFocus={pointing === 'return-focus'}
        onClick={() => setPointing('open')}
      >
        <Icon name="pointer" />
      </GlassOrb>
    </GlassPane>
  );
}
