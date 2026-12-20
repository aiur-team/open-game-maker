import { useSession } from '../../../lib/api/session';
import { useMyJobs } from '../../build-chat/jobs';
import { useCreatorCommands } from '../../commands-inbox/commands';
import { commandSource } from '../../worker-builds/review-command';
import { useWorkers } from '../../worker-builds/useWorkers';
import { jobBucket, workerBucket } from '../../../routes/activity/useActivityGames';
import { workRows, type WorkState } from '../model';

/** The game's work, one row per ticket; a ticket waiting for review needs the creator. */
export function useActivity(gameId: string, enabled = true) {
  const session = useSession().data;
  const creatorId = enabled ? session?.user.id : undefined;
  const { commands } = useCreatorCommands(creatorId, session?.session?.id);
  const waiting = new Set(
    commands
      .filter((command) => commandSource(command) === gameId)
      .flatMap((command) => (command.ticket ? [command.ticket] : [])),
  );
  const { workers, loading, error } = useWorkers([{ id: gameId }], undefined, creatorId);
  const { jobs } = useMyJobs(enabled);
  const review = workers.filter((worker) => worker.state === 'human-review');
  const reviewTickets = new Set(review.map((worker) => worker.ticket));
  const rows = [
    ...review.map((worker) => ({
      key: worker.ticket,
      ticket: worker.ticket.slice(gameId.length + 1),
      title: worker.title,
      state: 'wait' as WorkState,
      jobId: undefined as string | undefined,
    })),
    ...workRows(gameId, workers, jobs, waiting).filter((row) => !reviewTickets.has(row.key)),
  ];
  // Rows are keyed by worker ticket or, for a build with no worker yet, by job.
  const queued = new Set([
    ...workers.filter((worker) => workerBucket(worker) === 'next').map((worker) => worker.ticket),
    ...jobs.filter((job) => jobBucket(job) === 'next').map((job) => `job:${job.id}`),
  ]);
  return { rows, queued, loading, error, creatorId };
}
