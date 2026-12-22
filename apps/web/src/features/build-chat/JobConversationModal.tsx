import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../../routes/admin/api';
import { saysNow, untilAnswered, useLastAnswer } from '../../routes/admin/last-answer';
import { useAdminReviewGames } from '../worker-builds/useAdminReviewGames';
import { GlassDialog, GlassOrb, GlassPinnedNav } from '../../components/glass';
import { conversationKey } from '../worker-builds/review-conversation-target';
import { TicketConversation } from '../worker-builds/TicketConversation';
import { useAgentModelSettings } from './AgentModelSettings';
import { conversationJobQueryKey, useConversation } from './conversation';
import { buildChatTitle } from './edit';
import { JobChat } from './JobChat';
import { useMyJobs } from './jobs';
import { needsChatConfirmation } from './useChatConfirmation';
import './conversation-modal.css';
import { Icon } from '../../components/Icon';

// A conversation over the current screen (M2, A2b): the task window, or a plain chat for a job that has no ticket yet.
// When aiur ships the embeddable conversation the element replaces the chat inside; until then it is the build chat.
export function JobConversationModal() {
  const { jobId, task, taskOwner, taskTab, close } = useConversation();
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
  const creatorId = session?.user?.id;
  if (task && creatorId && taskOwner === creatorId)
    return (
      <TicketConversation
        key={conversationKey(task)}
        ticket={task}
        creatorId={creatorId}
        initialTab={taskTab}
        onClose={close}
      />
    );
  if (!job) return null;
  return <JobWindow key={job.id} job={job} creatorId={creatorId} close={close} />;
}

function JobWindow({ job, creatorId, close }: { job: MemberJob; creatorId?: string; close(): void }) {
  // A ticket filed while the plain chat is open leaves it be: swapping windows would drop a half-written message.
  const [ticket] = useState(job.aiurIssueNumber);
  return ticket == null ? (
    <JobConversation job={job} close={close} />
  ) : (
    <TicketConversation
      ticket={{ gameId: job.gameId, ticket: String(ticket), title: job.plan.title }}
      creatorId={creatorId}
      jobs={[job]}
      onClose={close}
    />
  );
}

function JobConversation({ job, close }: { job: MemberJob; close(): void }) {
  const { settingsOpen, settingsButton, settingsSheet } = useAgentModelSettings(job);
  const title = buildChatTitle(job.branchId, job.plan.title);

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
        <JobChat job={job} title={title} onClose={close} suspended={settingsOpen} />
      </GlassDialog>
      {settingsSheet}
    </>
  );
}
