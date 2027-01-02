import { useQuery } from '@tanstack/react-query';

import { api } from '../../../lib/api/client';
import { forkCheckText, type ForkCheck } from './fork-refusal';

const again = (answer?: ForkCheck) => answer?.state === 'ready' && answer.again === true;

/**
 * Whether the release the page offers can be copied (#5161). Reading the rights of every file can take a minute, so the
 * page opens without it and asks again until it is there.
 */
export function useForkCheck(gameId: string, releaseId: string | null | undefined, viewer: readonly unknown[]) {
  const check = useQuery({
    queryKey: ['game', gameId, 'fork-check', releaseId, ...viewer],
    queryFn: () => api<ForkCheck>(`/games/${encodeURIComponent(gameId)}/fork-check`),
    enabled: Boolean(releaseId),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: ({ state: { data } }) => (data?.state === 'checking' || again(data) ? 3_000 : false),
  });
  const answer = check.isError ? ({ state: 'unavailable' } as const) : (check.data ?? ({ state: 'checking' } as const));
  const checking = answer.state === 'checking';
  return { answer, checking, offered: checking || (answer.state === 'ready' && answer.refusal === null) };
}

/** What stands in the way of a copy, with the files for who can change them; empty when it can be made. */
export function ForkCheckNote({ answer }: { answer: ForkCheck }) {
  const files = answer.state === 'ready' ? (answer.files ?? []) : [];
  return (
    <div className="mf-note" role="status">
      {forkCheckText(answer)}
      {files.length > 0 ? (
        <ul aria-label="Files in the way">
          {files.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
