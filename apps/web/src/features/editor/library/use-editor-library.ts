import { useQuery } from '@tanstack/react-query';
import type { EditorLibrary } from '@ogm/contracts/browser';

import { api } from '../../../lib/api/client';

export const EMPTY_LIBRARY: EditorLibrary = { groups: [], packs: [], items: [] };

export function useEditorLibrary(gameId: string, enabled = true) {
  return useQuery({
    queryKey: ['editor', 'library', gameId],
    async queryFn() {
      const library = await api<Partial<EditorLibrary> | null>(`/games/${encodeURIComponent(gameId)}/editor/library`);
      return library && [library.groups, library.packs, library.items].every(Array.isArray)
        ? (library as EditorLibrary)
        : EMPTY_LIBRARY;
    },
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function libraryThumbUrl(gameId: string, card: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/editor/library/thumb?card=${encodeURIComponent(card)}`;
}
