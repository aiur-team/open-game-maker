import { useQuery } from '@tanstack/react-query';
import { useRef, type RefObject } from 'react';

import { getGame } from '../../features/editor/api';
import { useCapability } from '../../lib/api/capability';
import { useSession } from '../../lib/api/session';
import { isTransientAdminError } from '../admin/AdminError';
import { useAdminMe } from '../admin/api';
import { untilCreated } from './no-editor';

type Check = { error: unknown; failureReason: unknown; isError: boolean };

/** A query asks once more after a failure. A refusal counts from the first one on: the second may find no connection. */
function saysNow({ error, failureReason, isError }: Check, answered: boolean): 'yes' | 'no' | 'nothing' {
  if (![error, failureReason].every(isTransientAdminError)) return 'no';
  return answered ? 'yes' : isError ? 'nothing' : 'no';
}

/**
 * Whether this person may open and edit this game, asked again and again while the game screen is open.
 *
 * Once every check was answered, a lost connection, a server error or no answer says nothing new about access. The last
 * answers stand, so such a gap closes neither the game nor the editor (#3656), and only `error` still names it. A refusal,
 * another account or a role taken away ends that for every check, and a gap after one of those brings nothing back.
 */
export function useAccessChecks(gameId: string, awaitingEditor: RefObject<boolean>) {
  const { data: session } = useSession();
  const scope = JSON.stringify([gameId, session?.user?.id, session?.session?.id]);
  const allowed = useRef<string>(undefined);
  const account = useCapability();
  const me = useAdminMe(Boolean(session));
  const game = useQuery({
    queryKey: ['game', gameId, session?.user?.id, session?.session?.id],
    queryFn: () => getGame(gameId),
    enabled: gameId !== '',
    // Entry waits for fresh access data even when the last visit left a fresh cache entry.
    refetchOnMount: 'always',
    // Without an answer it asks again, as the account check does, so a refusal is not missed.
    refetchInterval: ({ state: { data, error } }) =>
      untilCreated(awaitingEditor.current, data) || (error && isTransientAdminError(error) ? 30_000 : false),
  });
  const said = [
    saysNow(account, account.isSuccess),
    saysNow(me, me.attested),
    saysNow(game, game.isSuccess && game.isFetchedAfterMount),
  ];
  if (said.includes('no')) allowed.current = undefined;
  else if (!said.includes('nothing')) allowed.current = scope;
  const stands = allowed.current === scope;
  const lastAnswer = <T extends Check>(check: T): T =>
    stands && check.isError ? { ...check, isError: false, ...('attested' in check && { attested: true }) } : check;
  return { account: lastAnswer(account), me: lastAnswer(me), game: lastAnswer(game) };
}
