import type { CreditsDocument } from '@ogm/contracts/browser';

import { api, ApiError } from '../../lib/api/client';

export async function getCredits(gameId: string, buildId: string): Promise<CreditsDocument> {
  const params = new URLSearchParams({ view: 'display', gameId, buildId });
  try {
    return await api<CreditsDocument>(`/credits?${params}`);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 400) throw error;
    params.delete('view');
    return api<CreditsDocument>(`/credits?${params}`);
  }
}
