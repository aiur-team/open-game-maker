import { createContext, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../lib/api/client';

export function needsChatConfirmation(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    (error.body as { error?: unknown } | null)?.error === 'fresh_sign_in_required'
  );
}

export type ChatConfirmation = ReturnType<typeof useChatConfirmation>;

/** The chat a message row sits in. */
export const ChatConfirmationContext = createContext<ChatConfirmation | undefined>(undefined);

/** Several attachments can be refused in parallel. One confirmation retries all of them, once. */
export function useChatConfirmation(viewerId: string | undefined, scope: string) {
  const identity = useMemo(() => ({ viewerId, scope }), [viewerId, scope]);
  const [confirmation, setConfirmation] = useState<{ identity: typeof identity; sends: boolean }>();
  const [confirmedFor, setConfirmedFor] = useState<typeof identity>();
  const pending = useRef<{ promise: Promise<boolean>; resolve: (confirmed: boolean) => void }>(undefined);
  const generation = useRef(0);
  const current = useRef<typeof identity | undefined>(identity);
  useLayoutEffect(() => {
    current.current = identity;
    return () => {
      current.current = undefined;
      pending.current?.resolve(false);
      pending.current = undefined;
    };
  }, [identity]);

  function finish(confirmed: boolean) {
    if (!pending.current || current.current !== identity) return;
    if (confirmed) {
      generation.current++;
      setConfirmedFor(identity);
    }
    pending.current.resolve(confirmed);
    pending.current = undefined;
    setConfirmation(undefined);
  }

  function requestConfirmation(sends: boolean): Promise<boolean> {
    if (pending.current) return pending.current.promise;
    if (!viewerId || current.current !== identity) return Promise.resolve(false);
    let resolve!: (confirmed: boolean) => void;
    const promise = new Promise<boolean>((done) => (resolve = done));
    pending.current = { promise, resolve };
    setConfirmation({ identity, sends });
    return promise;
  }

  async function withConfirmation<T>(action: () => Promise<T>, onRequired?: () => void): Promise<T> {
    const before = generation.current;
    try {
      return await action();
    } catch (error) {
      if (!needsChatConfirmation(error) || current.current !== identity) throw error;
      onRequired?.();
      if (before === generation.current && !(await requestConfirmation(true))) throw error;
      if (current.current !== identity) throw error;
      return action();
    }
  }

  return {
    viewerId,
    confirming: confirmation?.identity === identity,
    /** The step was completed in this chat, so what the missing sign-in refused is being read again. */
    confirmed: confirmedFor === identity,
    /** Whether confirming sends the message that is waiting. */
    sends: confirmation?.sends === true,
    /** Right now, where `confirming` waits for the next render. */
    isOpen: () => pending.current !== undefined,
    finish,
    /** Opens the step with nothing waiting to be sent: a read, or a microphone tap to repeat afterwards. */
    ask: () => requestConfirmation(false),
    withConfirmation,
  };
}
