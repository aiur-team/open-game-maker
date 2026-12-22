import { useQuery } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../../routes/admin/api';
import { saysNow, untilAnswered, useLastAnswer } from '../../routes/admin/last-answer';
import { useAdminReviewGames } from '../worker-builds/useAdminReviewGames';
import { GlassDialog, GlassOrb, GlassPinnedNav } from '../../components/glass';
import { AiurConversation, jobScope, type AiurCommandAnswer } from '../aiur/embed';
import { useAgentModelSettings } from './AgentModelSettings';
import { Chat } from './Chat';
import { answerJobCommand } from './commands';
import { conversationJobQueryKey, useConversation } from './conversation';
import { buildChatTitle } from './edit';
import { isTerminal, useMyJobs } from './jobs';
import { needsChatConfirmation } from './useChatConfirmation';
import './conversation-modal.css';
import { Icon } from '../../components/Icon';

// A job's conversation over the current screen (M2, A2b). When aiur ships the embeddable conversation the element
// replaces the markup below it; until then the build chat's own stream and composer render inside the same dialog.
export function JobConversationModal() {
  const jobId = useConversation((state) => state.jobId);
  const close = useConversation((state) => state.close);
  const { jobs } = useMyJobs();
  const { data: session } = useSession();
  const principal = useAdminMe(Boolean(session?.user?.id));
  const adminRole =
    principal.attested &&
    principal.data?.capability === 'creator' &&
    (principal.data.platformRole === 'admin' || principal.data.platformRole === 'maintainer');
  const reviewGames = useAdminReviewGames(session?.user?.id, Boolean(adminRole));
  const mayReadOther = Boolean(adminRole && reviewGames.data);
  const own = jobId === undefined ? undefined : jobs.find(({ id }) => id === jobId);
  const queryKey = [...conversationJobQueryKey(jobId ?? ''), session?.user?.id, session?.session?.id];
  const other = useQuery({
    queryKey,
    enabled: Boolean(session?.user?.id && jobId && !own && mayReadOther),
    queryFn: () => api<MemberJob>(`/jobs/${encodeURIComponent(jobId!)}`),
    refetchInterval: untilAnswered,
    retry: false,
  });
  // A read that only asks to confirm the sign-in keeps the window too.
  const kept = other.isFetchedAfterMount && (other.isSuccess || needsChatConfirmation(other.error));
  const stands = useLastAnswer(JSON.stringify(queryKey), kept ? 'yes' : saysNow(other, false));
  const job =
    own ??
    (mayReadOther && stands && other.data && reviewGames.data?.games.some((game) => game.id === other.data?.gameId)
      ? other.data
      : undefined);
  if (!job) return null;

  return <JobConversation key={job.id} job={job} close={close} />;
}

function JobConversation({ job, close }: { job: MemberJob; close(): void }) {
  const { settingsOpen, settingsButton, settingsSheet } = useAgentModelSettings(job);
  const title = buildChatTitle(job.branchId, job.plan.title);
  const answer = (detail: AiurCommandAnswer) => {
    if (detail.job_id !== job.id) return;
    void answerJobCommand(detail.job_id, detail.command_id, detail.option_id, detail.review);
  };

  return (
    <>
      <GlassDialog
        backdropClassName="job-conversation-backdrop"
        title={title}
        className="conversation-dialog job-conversation-models"
        onClose={close}
        inert={settingsOpen}
        renderHeading={(heading, id) => (
          <GlassPinnedNav className="conversation-dialog-head">
            <h2 id={id}>{heading}</h2>
          </GlassPinnedNav>
        )}
      >
        <div className="job-conversation-actions">
          {settingsButton}
          <GlassOrb size="sm" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </GlassOrb>
        </div>
        <AiurConversation
          enabled={!isTerminal(job.state)}
          scope={jobScope(job.gameId, job.id, job.aiurIssueNumber === null ? null : String(job.aiurIssueNumber))}
          title={title}
          onAnswer={answer}
        >
          <Chat
            jobId={job.id}
            job={job}
            onBack={close}
            heading={false}
            conversationTitle={title}
            suspendLimitSheet={settingsOpen}
          />
        </AiurConversation>
      </GlassDialog>
      {settingsSheet}
    </>
  );
}
