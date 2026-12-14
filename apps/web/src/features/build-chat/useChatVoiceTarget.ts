import { useMemo, useState } from 'react';
import type { MemberJob, VoiceTarget } from '@ogm/contracts';
import { useSession } from '../../lib/api/session';

/** Who a chat's microphone talks to: its live build, or the game itself before there is a build. */
export function useChatVoiceTarget({
  job,
  canPost,
  draftGameId,
  conversationVoiceTarget,
}: {
  job?: MemberJob;
  canPost: boolean;
  /** Set only while the chat has no build: the dock passes no target of its own, and the mic must still be there. */
  draftGameId?: string;
  conversationVoiceTarget?: VoiceTarget;
}) {
  const creatorId = useSession().data?.user?.id;
  const [voiceSession] = useState(() => crypto.randomUUID());
  // Never for a finished build's chat: it can send several requests, and they would share this session's admission key.
  const gameTarget = useMemo<Extract<VoiceTarget, { kind: 'edit' }> | undefined>(
    () =>
      creatorId && draftGameId
        ? { kind: 'edit', game_id: draftGameId, creator_id: creatorId, session_id: voiceSession }
        : undefined,
    [creatorId, draftGameId, voiceSession],
  );
  // A queued job has no ticket yet; its conversation still takes voice as an edit target bound to the job (#2096).
  const voiceTarget = useMemo<VoiceTarget | undefined>(
    () =>
      conversationVoiceTarget ??
      (job && canPost
        ? job.aiurIssueNumber === null
          ? {
              kind: 'edit',
              game_id: job.gameId,
              creator_id: job.creatorId,
              session_id: voiceSession,
              job_id: job.id,
            }
          : {
              kind: 'build',
              game_id: job.gameId,
              job_id: job.id,
              ticket: String(job.aiurIssueNumber),
              creator_id: job.creatorId,
            }
        : gameTarget),
    [canPost, job, conversationVoiceTarget, gameTarget, voiceSession],
  );
  return { voiceTarget, editTarget: conversationVoiceTarget ?? gameTarget };
}
