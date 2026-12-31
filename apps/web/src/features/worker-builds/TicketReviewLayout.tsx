import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { GlassReplyDraft, GlassReviewDock, type GlassReplyQuote } from '../../components/glass/GlassReviewThread';
import { AiurComposer } from '../build-chat/AiurComposer';
import type { ReviewCardDraft } from './ReviewCard';
import { ReviewDrafts } from './review-drafts';
import { encodeReply } from './ticket-reply';

export type TaskTab = 'chat' | 'ticket';

function useReviewDraftStore() {
  const drafts = useRef(new Map<string, ReviewCardDraft>());
  const shared = useContext(ReviewDrafts);
  const [sendingKeys, setSendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const draftProps = (scope: string, key: string, earlier?: string) => {
    const scoped = (name: string) => JSON.stringify([scope, name]);
    const read = (name: string) => drafts.current.get(scoped(name)) ?? shared?.get(name);
    return {
      initialDraft: read(key) ?? (earlier ? read(earlier) : undefined),
      onDraftChange: (draft: ReviewCardDraft) => {
        drafts.current.set(scoped(key), draft);
        shared?.set(key, draft);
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
  const [requestCount, setCount] = useState(0);
  const [collapsed, setCollapsed] = useState(Boolean(initialReply));
  /** Set by the message bar: whether it holds a call, dictation, a message that is not sent or a sign-in to confirm. */
  const barBusy = useRef<() => boolean>(undefined);
  // An open request folds over the message bar and ends its call, so one that arrives while the bar is in use waits.
  const setRequestCount = useCallback((count: number) => {
    if (count > 0 && barBusy.current?.()) setCollapsed(true);
    setCount(count);
  }, []);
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
    barBusy,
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
  const { postText, onOptimistic, startJob } = composer;
  // A reply that starts a build is quoted in its request, so files that follow without words need no second quote.
  let quoted = false;
  const lineText = (text: string) => (quoted && !text ? text : textWithReply(text));
  return {
    ...composer,
    // The stored line carries the quote, so the line shown while it sends must too.
    onOptimistic: onOptimistic && ((line) => onOptimistic({ ...line, text: lineText(line.text ?? '') })),
    startJob:
      startJob &&
      (async (text, assets) => {
        const started = await startJob(textWithReply(text), assets);
        // A request that joined a running build is posted there next, and may fail: the quote stays until it is sent.
        if (!started || composer.wasAdmissionReused?.()) return started;
        quoted = true;
        onSent();
        return started;
      }),
    postText: async (job, text, ids) => {
      const posted = await postText(job, lineText(text), ids);
      onSent();
      return posted;
    },
  };
}

/** Whether a message bar holds a call, dictation or a message that is not sent. */
export function composerInUse(bar: ComposerElement | null | undefined) {
  return Boolean(
    bar && (bar.value.trim() || bar.attachments.length || bar.matches('[data-recording], [data-live-call]')),
  );
}

/** The task's fixed bar: the open request, or the message bar it folds over. */
export function TicketComposerDock({
  composer,
  asking,
}: {
  composer?: ComponentProps<typeof AiurComposer>;
  /** The chat's sign-in step is open above the bar, which waits for it. */
  asking: boolean;
}) {
  const layout = useReviewLayout()!;
  const { barBusy, reply } = layout;
  const open = layout.requestCount > 0 && !layout.collapsed;
  // What the step sends or repeats is in the message bar or the thread, so an open request folds out of its way.
  const makeWay = useEffectEvent(() => {
    if (open) layout.setCollapsed(true);
  });
  useLayoutEffect(() => {
    if (asking) makeWay();
  }, [asking]);
  const ownRef = useRef<ComposerElement>(null);
  const bar = composer?.draftRef ?? ownRef;
  useEffect(() => {
    barBusy.current = () => asking || (!open && composerInUse(bar.current));
  }, [asking, bar, barBusy, open]);
  return (
    <GlassReviewDock
      active={layout.requestCount > 0}
      open={open}
      hidden={layout.tab !== 'chat'}
      dockRef={layout.setDock}
    >
      {layout.reply && <GlassReplyDraft quote={layout.reply} onCancel={() => layout.setReply(undefined)} />}
      {composer && (
        <div style={{ display: 'contents' }} inert={asking}>
          <AiurComposer
            {...replyComposer(composer, reply, () => {
              layout.setReply((current) => (current === reply ? undefined : current));
              if (reply) layout.setExpandedPast((current) => (current === reply.key ? undefined : current));
              layout.followLatest();
            })}
            draftRef={bar}
            isVisible={composer.isVisible && layout.tab === 'chat' && !open}
            autoFocus={Boolean(layout.reply)}
          />
        </div>
      )}
    </GlassReviewDock>
  );
}
