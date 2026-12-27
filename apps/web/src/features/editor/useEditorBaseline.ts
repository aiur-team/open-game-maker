import { useQuery } from '@tanstack/react-query';
import { getEditorBaseline } from './api';

export function useEditorBaseline(gameId: string, branch: string, rev: number | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['editor-baseline', gameId, branch, rev],
    queryFn: () => getEditorBaseline(gameId, branch),
    enabled,
    retry: 2,
    /* Until the next revision's answer comes, the last one still says what players have. `rev` tells them apart. */
    placeholderData: (last, query) =>
      query?.queryKey[1] === gameId && query.queryKey[2] === branch ? last : undefined,
  });
}

export function applicableOverrideKeys(ephemeral: boolean, ready: boolean, overrides: string[] | undefined) {
  return !ephemeral && ready ? overrides : undefined;
}
