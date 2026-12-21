import { useQuery } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts';

import { GlassOrb, GlassStatus } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';
import { isTerminal } from '../build-chat/jobs';
import { openConversation } from '../build-chat/conversation';
import type { ReportVerdict } from './ReportReview';

/** The answered report's verdict (ReportReviewCardDone `.rc-done`): a green pill for Approved, plain for the rest. */
export function ReportStatus({ answer }: { answer: ReportVerdict }) {
  return (
    <div className="report-review-sent" role="status">
      <GlassStatus tone={answer === 'approve' ? 'done' : 'wait'}>
        {answer === 'already_answered' ? 'Already answered' : answer === 'approve' ? 'Approved' : 'Archived'}
      </GlassStatus>
      <p>
        {answer === 'already_answered'
          ? 'This report has already been answered.'
          : answer === 'approve'
            ? 'A fix will start.'
            : 'No fix will start.'}
      </p>
    </div>
  );
}

/**
 * The approved report's fix: the task once it has a ticket (its view in Activity), and the agent's chat while the job
 * is still going. Polls until the job ends, so the task appears when it is filed.
 */
export function ReportJobOrbs({ jobId }: { jobId: string }) {
  const job = useQuery(
    {
      queryKey: ['report-fix-job', jobId],
      queryFn: () => api<MemberJob>(`/jobs/${encodeURIComponent(jobId)}`),
      refetchInterval: (query) => (query.state.data && isTerminal(query.state.data.state) ? false : 15_000),
      retry: false,
    },
    queryClient,
  );
  const data = job.data;
  if (!data) return null;
  const ticket = data.aiurIssueNumber;
  return (
    <>
      {ticket != null && (
        <GlassOrb
          material="canvas"
          aria-label={`Open task #${ticket}`}
          onClick={() =>
            window.location.assign(`/all/activity?ticket=${encodeURIComponent(`${data.gameId}#${ticket}`)}`)
          }
        >
          <Icon name="canvasTask" size={20} />
        </GlassOrb>
      )}
      {!isTerminal(data.state) && (
        <GlassOrb material="canvas" aria-label="Open the agent chat" onClick={() => openConversation(data.id)}>
          <Icon name="canvasChat" size={20} />
        </GlassOrb>
      )}
    </>
  );
}
