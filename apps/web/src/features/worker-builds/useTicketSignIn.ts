import { useEffect, useEffectEvent, useRef } from 'react';

import { needsChatConfirmation, useChatConfirmation } from '../build-chat/useChatConfirmation';

/** The task chat's sign-in step, and whether a missing sign-in is why the chat could not be read. */
export function useTicketSignIn(
  viewerId: string | undefined,
  path: string,
  { read, error }: { read: boolean; error: Error | null },
  visible: boolean,
) {
  const confirmation = useChatConfirmation(viewerId, path);
  const missing = needsChatConfirmation(error);
  // A chat that cannot open asks at once. Once read it waits for a send, so a poll never interrupts typing.
  const refused = missing && visible;
  const opened = useRef(false);
  const onOpened = useEffectEvent(() => {
    if (opened.current) return;
    opened.current = true;
    if (!read) void confirmation.ask();
  });
  // The editor's chat stays mounted while it is closed, without a path. Opening it again counts as a new opening.
  useEffect(
    () => () => {
      opened.current = false;
    },
    [path],
  );
  useEffect(() => {
    if (read || refused) onOpened();
  }, [path, read, refused]);
  return { confirmation, missing };
}
