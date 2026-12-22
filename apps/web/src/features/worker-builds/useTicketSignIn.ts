import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef } from 'react';

import { needsChatConfirmation, useChatConfirmation } from '../build-chat/useChatConfirmation';
import type { TicketMessage } from './TicketMessages';

/** The ticket chat's sign-in step, and what the chat still shows when its read is refused. */
export function useTicketSignIn(
  viewerId: string | undefined,
  path: string,
  conversation: Pick<UseQueryResult, 'isFetchedAfterMount' | 'isSuccess' | 'isError' | 'error'>,
  history: TicketMessage[],
  visible: boolean,
) {
  const confirmation = useChatConfirmation(viewerId, path);
  const read = conversation.isFetchedAfterMount && conversation.isSuccess;
  // A read refused only for a missing sign-in keeps this visit's messages and the draft.
  const missing = conversation.isFetchedAfterMount && needsChatConfirmation(conversation.error);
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
