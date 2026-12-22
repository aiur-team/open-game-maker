import { useQuery } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../../routes/admin/api';
import { saysNow, untilAnswered, useLastAnswer } from '../../routes/admin/last-answer';
import { useAdminReviewGames } from '../worker-builds/useAdminReviewGames';
import { GlassDialog } from '../../components/glass';
import {
  AIUR_CONVERSATION_TAG,
  AiurConversation,
  aiurElementRegistered,
  jobScope,
  type AiurCommandAnswer,
} from '../aiur/embed';
import { Chat } from './Chat';
import { answerJobCommand } from './commands';
import { conversationJobQueryKey, useConversation } from './conversation';
import { buildChatTitle } from './edit';
import { isTerminal, useMyJobs } from './jobs';
import { needsChatConfirmation } from './useChatConfirmation';
import { GlowBackdrop } from '../commands-inbox/GlowBackdrop';
import { PanelNavigationContext, usePanelNavigation } from '../editor/panel-navigation';
import { TicketChatHeader } from '../worker-builds/TicketChatHeader';
import './conversation-modal.css';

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

/** A task's own window: the ticket chat of TicketChat.dc.html, as its chat in the editor's panel is. */
function JobConversation({ job, close }: { job: MemberJob; close(): void }) {
  const navigation = usePanelNavigation();
  const title = buildChatTitle(job.branchId, job.plan.title);
  const live = !isTerminal(job.state);
  // The chat draws the header itself once the task is filed. Aiur's own element has none.
  const bare = job.aiurIssueNumber === null || (live && aiurElementRegistered(AIUR_CONVERSATION_TAG));
  const answer = (detail: AiurCommandAnswer) => {
    if (detail.job_id !== job.id) return;
    void answerJobCommand(detail.job_id, detail.command_id, detail.option_id, detail.review);
  };

  return (
    <GlassDialog
      backdropClassName="job-conversation-backdrop"
      title={job.plan.title}
      className="conversation-dialog ticket-conversation-dialog ticket-chat job-conversation-models"
      onClose={close}
      renderHeading={(_heading, id) => (
        <PanelNavigationContext value={{ ...navigation, closeChat: close, windowTitleId: id }}>
          <GlowBackdrop presentation="canvas" />
          {bare && <TicketChatHeader title={job.plan.title} titleId={id} onBack={close} />}
          <AiurConversation
            enabled={live}
            scope={jobScope(job.gameId, job.id, job.aiurIssueNumber === null ? null : String(job.aiurIssueNumber))}
            title={title}
            onAnswer={answer}
          >
            <Chat
              jobId={job.id}
              job={job}
              onBack={close}
              heading={false}
              ticketHeaderVisible
              conversationTitle={title}
            />
          </AiurConversation>
        </PanelNavigationContext>
      )}
    />
  );
}
