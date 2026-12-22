import type { MemberJob } from '@ogm/contracts';
import { AiurConversation, jobScope } from '../aiur/embed';
import { Chat } from './Chat';
import { answerJobCommand } from './commands';
import { isTerminal } from './jobs';
import type { StreamedChatMessage } from './stream';

/** One build's chat inside a window that already names it. */
export function JobChat({
  job,
  title,
  onClose,
  suspended,
  onMessages,
}: {
  job: MemberJob;
  title: string;
  onClose(): void;
  /** Another sheet is open over the window. */
  suspended: boolean;
  onMessages?(jobId: string, messages: StreamedChatMessage[]): void;
}) {
  return (
    <AiurConversation
      enabled={!isTerminal(job.state)}
      scope={jobScope(job.gameId, job.id, job.aiurIssueNumber === null ? null : String(job.aiurIssueNumber))}
      title={title}
      onAnswer={(detail) => {
        if (detail.job_id === job.id)
          void answerJobCommand(detail.job_id, detail.command_id, detail.option_id, detail.review);
      }}
    >
      <Chat
        jobId={job.id}
        job={job}
        onBack={onClose}
        heading={false}
        conversationTitle={title}
        suspendLimitSheet={suspended}
        onMessages={onMessages}
      />
    </AiurConversation>
  );
}
