import type { MemberJob } from '@ogm/contracts';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

import { GlassEditorChange, GlassEditorWorking } from '../../components/glass/GlassEditorChange';
import { EDITOR_FOCUS_ZONES } from '../../features/editor/focus';
import { ConversationReviews } from '../../features/worker-builds/ConversationReviews';
import { timeLeft } from '../../features/worker-builds/task-overview';
import {
  composerInUse,
  ReviewLayoutContext,
  useTicketReviewLayout,
} from '../../features/worker-builds/TicketReviewLayout';
import { ticketRounds } from '../../features/worker-builds/ticket-rounds';
import { useTaskRead, useTaskWorkflow } from '../../features/worker-builds/useTaskReads';
import { useSession } from '../../lib/api/session';
import { EditRelease, useChangeRelease } from './EditRelease';

const WORKING = new Set<MemberJob['stage']>(['building', 'final_tests', 'fixing']);
const chat = () => {};

/**
 * The creator's change while the editor's chat is folded (EditorReviewLoop.dc.html): its open request, which is the one
 * the task's chat holds, else how far the work is, or how far an approved change is on its way to players.
 */
export function EditChange({
  gameId,
  job,
  folded,
  onReviewOpen,
}: {
  gameId: string;
  /** The work that goes on; without it only a change on its way to players shows. */
  job?: MemberJob;
  /** Whether the creator folded the request; it stays so after the chat was open. */
  folded: RefObject<boolean>;
  /** An unfolded request takes the message bar's place. */
  onReviewOpen(open: boolean): void;
}) {
  const { data: session } = useSession();
  const creatorId = session?.user?.id;
  const ticket = job?.aiurIssueNumber == null ? undefined : String(job.aiurIssueNumber);
  const layout = useTicketReviewLayout('chat', chat);
  const { setDock, barBusy, requestCount, collapsed } = layout;
  const reviewing = requestCount > 0;
  const open = reviewing && !collapsed;
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    wasOpen.current = open;
    if (reviewing) folded.current = collapsed;
    onReviewOpen(open);
    return () => onReviewOpen(false);
  }, [open, reviewing, collapsed, folded, onReviewOpen]);
  /* A ref, so that it is there before a request that is already loaded shows. */
  const dockRef = useCallback(
    (dock: HTMLDivElement | null) => {
      setDock(dock);
      const bar = () =>
        dock?.closest('.edit-workspace')?.querySelector<ComposerElement>('.edit-workspace-chat aiur-composer');
      barBusy.current = () => !wasOpen.current && (folded.current || composerInUse(bar()));
    },
    [setDock, barBusy, folded],
  );
  const working = job && WORKING.has(job.stage) ? job : undefined;
  const task = ticket === undefined ? undefined : { gameId, ticket };
  const { stages, etaSeconds } = useTaskWorkflow(useTaskRead(working ? task : undefined, creatorId));
  const { data: past } = useQuery(ticketRounds(gameId, ticket ?? '', working && ticket ? creatorId : undefined));
  const reworked = past?.rounds.some(({ verdict }) => verdict === 'needs_work');
  const release = useChangeRelease(gameId, creatorId);
  /* Its worker ends a while after the last thumbs up. Other work, or a round asked since, is what the creator waits for. */
  const sent = past?.rounds.find(({ id }) => id === release?.roundId)?.postedAt ?? '';
  const ending =
    working?.id === release?.jobId && !past?.rounds.some(({ postedAt }) => sent && (postedAt ?? '') > sent);
  const released = release && (!working || ending) ? release : undefined;
  return (
    <ReviewLayoutContext value={layout}>
      <GlassEditorChange
        zone={EDITOR_FOCUS_ZONES.change}
        reviewing={reviewing}
        open={open}
        pressable={!!released && ['live', 'drafted', 'failed'].includes(released.step)}
        dockRef={dockRef}
      >
        {released ? (
          <EditRelease gameId={gameId} change={released} />
        ) : (
          working && (
            <GlassEditorWorking
              title={working.plan.title}
              stage={
                working.stage === 'building'
                  ? `${reworked ? 'Reworking' : 'Building'} the preview`
                  : (working.stageText ?? '')
              }
              percent={working.progressPercent}
              time={timeLeft({ stages, etaSeconds })}
            />
          )
        )}
      </GlassEditorChange>
      {/* Its earlier requests show in the task's chat. */}
      {job && ticket !== undefined && (
        <div hidden>
          <ConversationReviews
            key={JSON.stringify([creatorId, job.id])}
            gameId={gameId}
            ticket={ticket}
            creatorId={creatorId}
            jobId={job.id}
          />
        </div>
      )}
    </ReviewLayoutContext>
  );
}
