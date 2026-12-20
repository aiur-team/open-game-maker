import { createContext, useCallback, useContext, useEffect, useId, useState, type ComponentProps } from 'react';
import { GlassReplyDraft, GlassReviewDock, type GlassReplyQuote } from '../../components/glass/GlassReviewThread';
import { AiurComposer } from '../build-chat/AiurComposer';
import { encodeReply } from './ticket-reply';

type Tab = 'chat' | 'ticket' | 'reviews';

export function useTicketReviewLayout(tab: Tab, setTab: (tab: Tab) => void, initialKey?: string) {
  const id = useId();
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const [requestCount, setRequestCount] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [activeKey, setActiveKey] = useState(initialKey);
  const [expandedPast, setExpandedPast] = useState<string>();
  const [expandedList, setExpandedList] = useState<string>();
  const [reply, setReply] = useState<GlassReplyQuote>();
  const [jump, setJump] = useState(initialKey);
  const sourceId = useCallback((key: string) => `${id}-${key}`, [id]);
  const showInChat = (key: string, isOpen = false) => {
    setTab('chat');
    setExpandedPast(isOpen ? undefined : key);
    if (isOpen) setActiveKey(key);
    setCollapsed(!isOpen);
    setJump(key);
  };
  const beginReply = (quote: GlassReplyQuote) => {
    setReply(quote);
    setTab('chat');
    setCollapsed(true);
  };
  const selectOpen = (key: string) => {
    setActiveKey(key);
    setCollapsed(false);
    setTab('chat');
  };
  useEffect(() => {
    if (!jump || tab !== 'chat') return;
    const scroll = () => {
      const node = document.getElementById(sourceId(jump));
      if (!node) return;
      node.scrollIntoView?.({
        block: 'center',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
      setJump(undefined);
    };
    const frame = requestAnimationFrame(scroll);
    const observer = new MutationObserver(scroll);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [jump, tab, sourceId]);
  return {
    tab,
    dock,
    setDock,
    list,
    setList,
    requestCount,
    setRequestCount,
    collapsed,
    setCollapsed,
    activeKey,
    setActiveKey,
    selectOpen,
    expandedPast,
    setExpandedPast,
    expandedList,
    setExpandedList,
    reply,
    setReply,
    sourceId,
    showInChat,
    beginReply,
    setJump,
    jump,
  };
}

export type TicketReviewLayout = ReturnType<typeof useTicketReviewLayout>;
export const ReviewLayoutContext = createContext<TicketReviewLayout | undefined>(undefined);
export function useReviewLayout() {
  return useContext(ReviewLayoutContext);
}

export function TicketComposerDock({ composer }: { composer?: ComponentProps<typeof AiurComposer> }) {
  const layout = useReviewLayout()!;
  const open = layout.requestCount > 0 && !layout.collapsed;
  return (
    <GlassReviewDock
      active={layout.requestCount > 0}
      open={open}
      hidden={layout.tab !== 'chat'}
      dockRef={layout.setDock}
    >
      {layout.reply && <GlassReplyDraft quote={layout.reply} onCancel={() => layout.setReply(undefined)} />}
      {composer && (
        <AiurComposer
          {...composer}
          isVisible={layout.tab === 'chat' && !open}
          autoFocus={Boolean(layout.reply)}
          postText={async (job, text, ids) => {
            const reply = layout.reply;
            await composer.postText(job, reply ? encodeReply(reply, text) : text, ids);
            layout.setReply((current) => (current?.key === reply?.key ? undefined : current));
          }}
        />
      )}
    </GlassReviewDock>
  );
}
