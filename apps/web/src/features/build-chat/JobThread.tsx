import type { MemberJob } from '@ogm/contracts';

import { GlassChatMessage } from '../../components/glass';
import { TaskThread } from '../worker-builds/TaskThread';
import { preflightFailureLine } from './chat-work';
import type { StreamedChatMessage } from './stream';

/** A task's messages, and under them why no agent has started on it, if none could. */
export function JobThread({
  job,
  rows,
  thinking,
}: {
  job?: MemberJob;
  rows: StreamedChatMessage[];
  thinking?: boolean;
}) {
  const notice = preflightFailureLine(job);
  return (
    <>
      <TaskThread jobId={job?.id} rows={rows} thinking={thinking} />
      {notice && (
        <GlassChatMessage
          tone="agent"
          className="build-chat-row text agent"
          role={job?.state === 'failed' ? 'alert' : undefined}
        >
          <p>{notice}</p>
        </GlassChatMessage>
      )}
    </>
  );
}
