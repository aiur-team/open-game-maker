import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ComposerAttachment } from '@aiur/conversation';
import type { MemberJob } from '@ogm/contracts';

import { Chat } from '../../features/build-chat/Chat';
import { chatWorkQuery } from '../../features/build-chat/chat-work';
import { restoreComposerDraft } from '../../features/build-chat/composer-attachments';
import { PanelNavigationContext, usePanelNavigation } from '../../features/editor/panel-navigation';
import { TicketChatHeader } from '../../features/worker-builds/TicketChatHeader';

type Panel = RefObject<HTMLDivElement | null>;
const messageBox = (panel: Panel) => panel.current?.querySelector('aiur-composer');
const focus = (control?: Element | null) => control instanceof HTMLElement && control.focus({ preventScroll: true });
const nothingFocused = () => !document.activeElement || document.activeElement === document.body;

/** A task's chat in the editor's panel, in place of the game's conversation until Back or until the panel folds. */
export function TaskChat({
  jobId,
  viewerId,
  reading,
  suspendLimitSheet,
  onBack,
}: {
  jobId: string;
  viewerId: string;
  reading: 'inline' | 'stacked';
  suspendLimitSheet: boolean;
  onBack(): void;
}) {
  const navigation = usePanelNavigation();
  /* The conversation behind it goes on asking for the task's state. */
  const { data: job } = useQuery({ ...chatWorkQuery(jobId, viewerId), refetchInterval: false });
  /* The viewer lost access, or the panel folded. Before paint, so its bar never shows the task's message box. */
  const over = job === null || !navigation.chatOpen;
  useLayoutEffect(() => {
    if (over) onBack();
  }, [over, onBack]);
  const panel = useRef<HTMLDivElement>(null);
  useTaskDraft(panel, JSON.stringify([viewerId, jobId]));
  const trackFocus = useTaskFocus(panel, job);
  return (
    <PanelNavigationContext value={{ ...navigation, closeChat: onBack }}>
      <div ref={panel} style={{ display: 'contents' }} {...trackFocus} {...escapeTo(onBack)}>
        {/* The chat draws the header itself once the task is filed. */}
        {job?.aiurIssueNumber == null && <TicketChatHeader title={job?.plan.title ?? ''} onBack={onBack} />}
        <Chat
          jobId={jobId}
          job={job ?? undefined}
          heading={false}
          ticketHeaderVisible
          onBack={onBack}
          composerReading={reading}
          suspendLimitSheet={suspendLimitSheet}
        />
      </div>
    </PanelNavigationContext>
  );
}

const drafts = new Map<string, { text: string; attachments: ComposerAttachment[] }>();

/** Keeps a half-written message to the task while the game's conversation has the panel. */
function useTaskDraft(panel: Panel, key: string) {
  useEffect(() => {
    const box = messageBox(panel);
    const draft = drafts.get(key);
    drafts.delete(key);
    if (box && draft) restoreComposerDraft(box, draft.text, draft.attachments);
  }, [panel, key]);
  /* A layout cleanup still finds the box on the page. A message on its way is no draft any more. */
  useLayoutEffect(
    () => () => {
      const box = messageBox(panel);
      if (box && !box.hasAttribute('aria-busy')) drafts.set(key, { text: box.value, attachments: box.attachments });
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
