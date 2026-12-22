import { createContext, useCallback, useContext, useId, useRef, useState, type ComponentProps } from 'react';
import { GlassReplyDraft, GlassReviewDock, type GlassReplyQuote } from '../../components/glass/GlassReviewThread';
import { AiurComposer } from '../build-chat/AiurComposer';
import type { ReviewCardDraft } from './ReviewCard';
import { encodeReply } from './ticket-reply';

export type TaskTab = 'chat' | 'ticket';

function useReviewDraftStore() {
  const drafts = useRef(new Map<string, ReviewCardDraft>());
  const [sendingKeys, setSendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const draftProps = (scope: string, key: string) => {
    const scoped = JSON.stringify([scope, key]);
    return {
      initialDraft: drafts.current.get(scoped),
      onDraftChange: (draft: ReviewCardDraft) => {
        drafts.current.set(scoped, draft);
      },
    };
  };
  const sendingProps = (scope: string, key: string) => {
    const scoped = JSON.stringify([scope, key]);
    return {
      disabled: sendingKeys.has(scoped),
      onPendingChange(pending: boolean) {
        setSendingKeys((current) => {
          const next = new Set(current);
          if (pending) next.add(scoped);
          else next.delete(scoped);
          return next;
        });
      },
    };
  };
  return { draftProps, sendingProps };
}

export function useTicketReviewLayout(
  tab: TaskTab,
  setTab: (tab: TaskTab) => void,
  initialKey?: string,
  initialReply?: GlassReplyQuote,
) {
  const id = useId();
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const { draftProps, sendingProps } = useReviewDraftStore();
  const [requestCount, setRequestCount] = useState(0);
  const [collapsed, setCollapsed] = useState(Boolean(initialReply));
  const [activeKey, setActiveKey] = useState(initialKey);
  const [expandedPast, setExpandedPast] = useState<string>();
  const [expandedList, setExpandedList] = useState<string>();
  const [reply, setReply] = useState(initialReply);
  const [jump, setJump] = useState(initialKey);
  const [latestRequest, setLatestRequest] = useState(0);
  const clearJump = useCallback(() => setJump(undefined), []);
  const sourceId = useCallback((key: string) => `${id}-${key}`, [id]);
  const showInChat = (key: string, isOpen = false) => {
    setTab('chat');
    setExpandedPast(isOpen ? undefined : key);
    setExpandedList(undefined);
    if (isOpen) {
      setActiveKey(key);
    }
    setCollapsed(!isOpen);
    setJump(key);
  };
  const beginReply = (quote: GlassReplyQuote) => {
    setReply(quote);
    setTab('chat');
    setExpandedList(undefined);
    setCollapsed(true);
  };
  const selectOpen = (key: string) => {
    setExpandedList(undefined);
    setActiveKey(key);
    setCollapsed(false);
    setTab('chat');
  };
  return {
    tab,
    draftProps,
    sendingProps,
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
    clearJump,
    latestRequest,
    followLatest: () => {
      clearJump();
      setLatestRequest((current) => current + 1);
    },
  };
}

export type TicketReviewLayout = ReturnType<typeof useTicketReviewLayout>;
export const ReviewLayoutContext = createContext<TicketReviewLayout | undefined>(undefined);
export function useReviewLayout() {
  return useContext(ReviewLayoutContext);
}

function replyComposer(
  composer: ComponentProps<typeof AiurComposer>,
  reply: GlassReplyQuote | undefined,
  onSent: () => void,
): ComponentProps<typeof AiurComposer> {
  const textWithReply = (text: string) => (reply ? encodeReply(reply, text) : text);
  if (composer.submitDraft) {
    const { submitDraft } = composer;
    return {
      ...composer,
      submitDraft: async (text, attachments, originalText) => {
        await submitDraft(textWithReply(text), attachments, originalText);
        onSent();
      },
    };
  }
  const { postText, onOptimistic } = composer;
  return {
    ...composer,
    // The stored line carries the quote, so the line shown while it sends must too.
    onOptimistic: onOptimistic && ((line) => onOptimistic({ ...line, text: textWithReply(line.text ?? '') })),
    postText: async (job, text, ids) => {
      const posted = await postText(job, textWithReply(text), ids);
      onSent();
      return posted;
    },
  };
}

/** The task's fixed bar: the open request, or the message bar it folds over. */
export function TicketComposerDock({
  composer,
  visible = true,
  locked,
}: {
  composer?: ComponentProps<typeof AiurComposer>;
  visible?: boolean;
  locked?: boolean;
}) {
  const layout = useReviewLayout()!;
  const open = layout.requestCount > 0 && !layout.collapsed;
  const reply = layout.reply;
  return (
    <GlassReviewDock
      active={layout.requestCount > 0}
      open={open}
      hidden={layout.tab !== 'chat'}
      dockRef={layout.setDock}
    >
      {layout.reply && <GlassReplyDraft quote={layout.reply} onCancel={() => layout.setReply(undefined)} />}
      {composer && (
        <div style={{ display: 'contents' }} inert={locked}>
          <AiurComposer
            {...replyComposer(composer, reply, () => {
              layout.setReply((current) => (current === reply ? undefined : current));
              if (reply) layout.setExpandedPast((current) => (current === reply.key ? undefined : current));
              layout.followLatest();
            })}
            isVisible={visible && layout.tab === 'chat' && !open}
            autoFocus={Boolean(layout.reply)}
          />
        </div>
      )}
    </GlassReviewDock>
  );
}
