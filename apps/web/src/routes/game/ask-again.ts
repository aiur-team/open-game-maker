import { useEffect, useEffectEvent, useRef } from 'react';

import { awakeTimeout } from '../../lib/awake';
import { isTransientAdminError } from '../admin/AdminError';

/** The pause before each next try. The last one repeats. */
const WAITS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

type Question = {
  isError: boolean;
  error: unknown;
  isPending?: boolean;
  isFetching?: boolean;
  errorUpdateCount?: number;
  refetch(): unknown;
};

/** No connection, a server error or a restarting server. A refusal and a game without a live version are answers. */
const gotNoAnswer = ({ isError, error }: Question) =>
  isError && isTransientAdminError(error) && !(error instanceof Error && error.message === 'not_published');

/**
 * Whether the page says that the game did not start. When the server did not answer, for example because it restarts, the
 * same questions are asked again until there is an answer, so the game starts by itself (#3815). The page stays as it is
 * while the next answer is on its way.
 */
export function useAskAgain(failed: boolean, questions: Question[]): boolean {
  const waiting = useRef(false);
  const asking = questions.some((question) => question.isFetching && question.isPending && question.errorUpdateCount);
  waiting.current = (failed && questions.some(gotNoAnswer)) || (waiting.current && asking);
  const open = waiting.current;
  const askAgain = useEffectEvent(() => {
    for (const question of questions) if (gotNoAnswer(question) && !question.isFetching) void question.refetch();
  });
  useEffect(() => {
    if (!open) return;
    let cancel = () => {};
    const next = (step: number) => {
      cancel = awakeTimeout(
        () => {
          askAgain();
          next(step + 1);
        },
        WAITS_MS[Math.min(step, WAITS_MS.length - 1)]!,
      );
    };
    next(0);
    return () => cancel();
  }, [open]);
  return failed || open;
}
