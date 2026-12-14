import { useMemo } from 'react';
import type { MemberJob, VoiceTarget } from '@ogm/contracts';
import { useSession } from '../../lib/api/session';

/** Who a chat's microphone talks to: the live build, else the game itself, so Dictate and Talk live always show. */
export function useChatVoiceTarget({
  job,
  canPost,
  gameId,
  conversationVoiceTarget,
}: {
  job?: MemberJob;
  canPost: boolean;
  gameId: string;
  conversationVoiceTarget?: VoiceTarget;
}) {
  const creatorId = useSession().data?.user?.id;
  // A new session per build, so a later spoken request never dedupes into a finished one.
  const voiceSession = useMemo(() => crypto.randomUUID(), [job?.id]);
  // The dock passes no target of its own.
  const gameTarget = useMemo<Extract<VoiceTarget, { kind: 'edit' }> | undefined>(
    () =>
      creatorId && gameId && !(job && canPost)
        ? { kind: 'edit', game_id: gameId, creator_id: creatorId, session_id: voiceSession }
        : undefined,
    [creatorId, gameId, job, canPost, voiceSession],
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
