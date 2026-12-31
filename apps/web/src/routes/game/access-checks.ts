import { useQuery } from '@tanstack/react-query';
import type { RefObject } from 'react';

import { getGame } from '../../features/editor/api';
import { useCapability } from '../../lib/api/capability';
import { ApiError } from '../../lib/api/client';
import { useKeepsSession, useSignInEnded } from '../../lib/api/kept-session';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../admin/api';
import { saysNow, untilAnswered, useLastAnswer } from '../admin/last-answer';
import { untilCreated } from './no-editor';

/**
 * Whether this person may open and edit this game, asked again and again while the game screen is open.
 *
 * Once every check was answered, a lost connection, a server error or no answer says nothing new about access. The last
 * answers stand, so such a gap closes neither the game nor the editor (#3656), and only `error` still names it. A refusal,
 * another account or a role taken away ends that for every check, and a gap after one of those brings nothing back.
 */
export function useAccessChecks(gameId: string, awaitingEditor: RefObject<boolean>) {
  const { data: session } = useSession();
  const account = useCapability();
  const keepsSession = useKeepsSession();
  const role = useAdminMe(!useSignInEnded() && Boolean(session));
  // The account check forgets its last answer only when it is refused itself. Here any refusal ends that for every check.
  const me = { ...role, isError: Boolean(role.error), attested: role.attested && !role.error };
  const game = useQuery({
    queryKey: ['game', gameId, session?.user?.id, session?.session?.id],
    queryFn: () => getGame(gameId),
    enabled: gameId !== '',
    // Entry waits for fresh access data even when the last visit left a fresh cache entry.
    refetchOnMount: 'always',
    refetchInterval: (query) => untilCreated(awaitingEditor.current, query.state.data) || untilAnswered(query),
  });
  /* A sign-in that ended says nothing about this player's access, and the running game keeps its player. */
  const says: typeof saysNow = (check, answered) =>
    keepsSession && [check.error, check.failureReason].some((why) => why instanceof ApiError && why.status === 401)
      ? 'nothing'
      : saysNow(check, answered);
  const stands = useLastAnswer(
    JSON.stringify([gameId, session?.user?.id, session?.session?.id]),
    says(account, account.isSuccess),
    says(me, me.attested),
    says(game, game.isSuccess && game.isFetchedAfterMount),
  );
  const lastAnswer = <T extends { isError: boolean }>(check: T): T =>
    stands && check.isError ? { ...check, isError: false, ...('attested' in check && { attested: true }) } : check;
  return { account: lastAnswer(account), me: lastAnswer(me), game: lastAnswer(game) };
}
