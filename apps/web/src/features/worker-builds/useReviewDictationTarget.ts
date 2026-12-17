import { useMemo, useState } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import type { ReviewCommand } from './review-command';

export function useReviewDictationTarget(command: ReviewCommand, creatorId?: string): VoiceTarget | undefined {
  const [session] = useState(() => crypto.randomUUID());
  const game = 'source' in command ? 'core' : command.game_id;
  return useMemo(
    () => (creatorId && game ? { kind: 'edit', game_id: game, creator_id: creatorId, session_id: session } : undefined),
    [creatorId, game, session],
  );
}
