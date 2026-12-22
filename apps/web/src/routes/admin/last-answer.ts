import { useRef } from 'react';

import { isTransientAdminError } from './AdminError';

type Check = { error: unknown; failureReason: unknown; isError: boolean };
type Said = 'yes' | 'no' | 'nothing';

/** A query asks once more after a failure. A refusal counts from the first one on: the second may find no connection. */
export function saysNow({ error, failureReason, isError }: Check, answered: boolean): Said {
  if ([error, failureReason].some((reason) => reason && !isTransientAdminError(reason))) return 'no';
  return answered ? 'yes' : isError ? 'nothing' : 'no';
}

/**
 * Whether the last answers still count for `scope`: they do while a check gets none, because a lost connection, a server
 * error or a restarting server says nothing new about access. A refusal, a role taken away, or another account, session
 * or game ends that for every check, and a gap after one of those brings nothing back.
 */
export function useLastAnswer(scope: string, ...said: Said[]): boolean {
  const allowed = useRef<string>(undefined);
  if (said.includes('no')) allowed.current = undefined;
  else if (!said.includes('nothing')) allowed.current = scope;
  return allowed.current === scope;
}

/** The same for a single check. While its second try is on the way, what it said before the first still counts. */
export function useCheckStands(scope: string, check: Check, answered: boolean): boolean {
  const stands = useLastAnswer(scope, saysNow(check, answered));
  return answered || stands;
}

/** For a check that nothing repeats: after a gap it is asked again until there is an answer, so no refusal is missed. */
export const untilAnswered = ({ state: { error } }: { state: { error: unknown } }): number | false =>
  error && isTransientAdminError(error) ? 30_000 : false;
