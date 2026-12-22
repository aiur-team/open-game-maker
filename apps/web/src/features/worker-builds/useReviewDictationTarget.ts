import { useMemo, useState } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import type { ReviewCommand } from './review-command';

export function useReviewDictationTarget(scope: ReviewCommand | string, creatorId?: string): VoiceTarget | undefined {
  const [session] = useState(() => crypto.randomUUID());
  const game = typeof scope === 'string' ? scope : 'source' in scope ? 'core' : scope.game_id;
  return useMemo(
    () => (creatorId && game ? { kind: 'edit', game_id: game, creator_id: creatorId, session_id: session } : undefined),
    [creatorId, game, session],
  );
}
