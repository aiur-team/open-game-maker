import { useQuery } from '@tanstack/react-query';
import { getEditorBaseline } from './api';

export function useEditorBaseline(gameId: string, branch: string, rev: number | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['editor-baseline', gameId, branch, rev],
    queryFn: () => getEditorBaseline(gameId, branch),
    enabled,
    retry: 2,
  });
}

export function applicableOverrideKeys(ephemeral: boolean, ready: boolean, overrides: string[] | undefined) {
  return !ephemeral && ready ? overrides : undefined;
}
