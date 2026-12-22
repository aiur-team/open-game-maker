import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef } from 'react';

import { saysNow, useCheckStands, useLastAnswer } from '../../routes/admin/last-answer';
import { needsChatConfirmation, useChatConfirmation } from '../build-chat/useChatConfirmation';
import type { TicketMessage } from './TicketMessages';

type Read = Pick<UseQueryResult, 'isFetchedAfterMount' | 'isSuccess' | 'isError' | 'error' | 'failureReason'>;

/**
 * Whether this visit has read the chat. A previous visit's cached content waits for the current ticket scope check. After
 * that a poll without an answer closes nothing: the messages, the draft and a call stay (#3825).
 */
export function useTicketRead(viewerId: string | undefined, path: string, conversation: Read): boolean {
  const answered = conversation.isFetchedAfterMount && conversation.isSuccess;
  return useCheckStands(JSON.stringify([viewerId, path]), conversation, answered);
}

/** The ticket chat's sign-in step, and what the chat still shows when its read is refused. */
export function useTicketSignIn(
  viewerId: string | undefined,
  path: string,
  conversation: Read,
  read: boolean,
  history: TicketMessage[],
  visible: boolean,
) {
  const confirmation = useChatConfirmation(viewerId, path);
  // A read refused only for a missing sign-in keeps this visit's messages and the draft, also while the next gets no answer.
  const asked = conversation.isFetchedAfterMount && needsChatConfirmation(conversation.error);
  const missing = useLastAnswer(JSON.stringify([viewerId, path]), asked ? 'yes' : saysNow(conversation, false));
  const messages = read || missing ? history : [];
  const explained = missing && (confirmation.confirming || messages.length > 0);
  // A chat that cannot open asks at once. Once read it waits for a send, so a poll never interrupts typing.
  const refused = missing && visible;
  const opened = useRef<string>(undefined);
  const onOpened = useEffectEvent(() => {
    if (opened.current === path) return;
    opened.current = path;
    if (!read) void confirmation.ask();
  });
  useEffect(() => {
    if (read || refused) onOpened();
  }, [path, read, refused]);
  return {
    confirmation,
    missing,
    messages,
    readFailed: conversation.isFetchedAfterMount && conversation.isError && !explained,
  };
}
