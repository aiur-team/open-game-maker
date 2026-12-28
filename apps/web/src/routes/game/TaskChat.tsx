import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ComposerAttachment } from '@aiur/conversation';
import type { MemberJob } from '@ogm/contracts';

import { Chat } from '../../features/build-chat/Chat';
import { chatWorkQuery } from '../../features/build-chat/chat-work';
import { restoreComposerDraft } from '../../features/build-chat/composer-attachments';
import { PanelNavigationContext, usePanelNavigation } from '../../features/editor/panel-navigation';
import { ChatHead } from '../../features/build-chat/ChatHead';
import { MessageDraft } from '../../features/build-chat/message-draft';
import { useRequestsElsewhere } from '../../features/worker-builds/useTaskHeader';

type Panel = RefObject<HTMLDivElement | null>;
const messageBox = (panel: Panel) => panel.current?.querySelector('aiur-composer');
const focus = (control?: Element | null) => control instanceof HTMLElement && control.focus({ preventScroll: true });
const nothingFocused = () => !document.activeElement || document.activeElement === document.body;

/** A task's chat in the editor's panel, in place of the chat that opened it until Back or until the panel folds. */
export function TaskChat({
  jobId,
  viewerId,
  reading,
  suspendLimitSheet,
  onOpenTask,
  onBack,
  onFold,
}: {
  jobId: string;
  viewerId: string;
  reading: 'inline' | 'stacked';
  suspendLimitSheet: boolean;
  /** A finished task's chat can start another task, whose chat takes this one's place. */
  onOpenTask(jobId: string): void;
  onBack(): void;
  onFold(): void;
}) {
  const navigation = usePanelNavigation();
  const { data: job } = useQuery(chatWorkQuery(jobId, viewerId));
  const lostAccess = job === null;
  const filed = job?.aiurIssueNumber != null;
  const requestsElsewhere = useRequestsElsewhere(undefined, filed ? undefined : viewerId);
  /* Before paint, so a folded panel's bar never shows the task's message box. */
  useLayoutEffect(() => {
    if (!navigation.chatOpen) onFold();
    else if (lostAccess) onBack();
  }, [navigation.chatOpen, lostAccess, onFold, onBack]);
  const panel = useRef<HTMLDivElement>(null);
  useTaskDraft(panel, JSON.stringify([viewerId, jobId]));
  const trackFocus = useTaskFocus(panel, job);
  return (
    <PanelNavigationContext value={{ ...navigation, closeChat: onBack, openTask: onOpenTask }}>
      <div ref={panel} style={{ display: 'contents' }} {...trackFocus} {...escapeTo(onBack)}>
        {/* The chat draws the header itself once the task is filed. */}
        {!filed && (
          <ChatHead
            title={job?.plan.title ?? ''}
            gameId={job?.gameId}
            requestsElsewhere={requestsElsewhere}
            onBack={onBack}
          />
        )}
        {/* A message that did not go stays in the box through a reload, as in the task's own window. */}
        <MessageDraft value={JSON.stringify([viewerId, jobId])}>
          <Chat
            jobId={jobId}
            job={job ?? undefined}
            heading={false}
            ticketHeaderVisible
            onBack={onBack}
            composerReading={reading}
            suspendLimitSheet={suspendLimitSheet}
          />
        </MessageDraft>
      </div>
    </PanelNavigationContext>
  );
}

const drafts = new Map<string, { text: string; attachments: ComposerAttachment[] }>();

/** Keeps a half-written message to the task while another chat has the panel. */
function useTaskDraft(panel: Panel, key: string) {
  useEffect(() => {
    const box = messageBox(panel);
    const draft = drafts.get(key);
    if (!box || !draft) return;
    drafts.delete(key);
    restoreComposerDraft(box, draft.text, draft.attachments);
  }, [panel, key]);
  /* A layout cleanup still finds the box on the page. A message on its way is no draft any more, unless it waits for
     the creator to confirm the sign-in. */
  useLayoutEffect(
    () => () => {
      const box = messageBox(panel);
      const sent = box?.hasAttribute('aria-busy') && !panel.current?.querySelector('.chat-signin');
      if (box && !sent) drafts.set(key, { text: box.value, attachments: box.attachments });
    },
    [panel, key],
  );
}

/** The focus goes in and back out as with the app's dialogs, and stays in while the task is filed or finishes. */
function useTaskFocus(panel: Panel, job: MemberJob | null | undefined) {
  const focused = useRef<Element>(undefined);
  useEffect(() => {
    const chat = panel.current?.closest('.edit-workspace-chat');
    const opener = chat?.contains(document.activeElement) ? document.activeElement : undefined;
    /* A task that was still open when the creator came back from playing leaves the focus where it is. */
    if (opener || nothingFocused()) focus(panel.current?.querySelector('button'));
    return () => {
      /* The line that opened a finished task is gone. */
      if (nothingFocused()) focus(opener?.isConnected ? opener : chat?.querySelector('button'));
    };
  }, [panel]);
  useEffect(() => {
    /* A filed task gets another header, a finished one another message box. */
    const left = focused.current;
    if (!left || left.isConnected || !nothingFocused()) return;
    focus(left.matches('aiur-composer') ? messageBox(panel) : panel.current?.querySelector('button'));
  }, [panel, job]);
  return {
    onFocus: ({ target }: { target: Element }) => void (focused.current = target),
    onBlur: () => void (focused.current = undefined),
  };
}

/** Escape and a controller's B lead back, unless something nearer takes the key. */
const escapeTo = (onBack: () => void) => ({
  /* The message box ends a dictation with it, which is over by the time the key comes back up. */
  onKeyDownCapture: (event: KeyboardEvent) => {
    if (event.key === 'Escape' && event.currentTarget.querySelector('[data-recording]')) event.preventDefault();
  },
  onKeyDown: (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    onBack();
  },
});
