import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../lib/api/client';

export function needsChatConfirmation(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    (error.body as { error?: unknown } | null)?.error === 'fresh_sign_in_required'
  );
}

/** Several attachments can be refused in parallel. One confirmation retries all of them, once. */
export function useChatConfirmation(scope: string) {
  const identity = useMemo(() => ({ scope }), [scope]);
  const [confirmation, setConfirmation] = useState<typeof identity>();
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
    if (confirmed) generation.current++;
    pending.current.resolve(confirmed);
    pending.current = undefined;
    setConfirmation(undefined);
  }

  function requestConfirmation(): Promise<boolean> {
    if (pending.current) return pending.current.promise;
    let resolve!: (confirmed: boolean) => void;
    const promise = new Promise<boolean>((done) => (resolve = done));
    pending.current = { promise, resolve };
    setConfirmation(identity);
    return promise;
  }

  async function withConfirmation<T>(action: () => Promise<T>, onRequired?: () => void): Promise<T> {
    const before = generation.current;
    try {
      return await action();
    } catch (error) {
      if (!needsChatConfirmation(error) || current.current !== identity) throw error;
      onRequired?.();
      if (before === generation.current && !(await requestConfirmation())) throw error;
      if (current.current !== identity) throw error;
      return action();
    }
  }

  return { confirming: confirmation === identity, finish, withConfirmation };
}
