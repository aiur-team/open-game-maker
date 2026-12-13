import { useState } from 'react';
import { Link } from 'react-router';

import type { MemberJob } from '@ogm/contracts/browser';

import { GlassActivityRow } from '../../components/glass';
import { jobBucket, workerBucket } from '../../routes/activity/useActivityGames';
import { openConversation } from '../build-chat/conversation';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import { commandSource, type ReviewCommand } from '../worker-builds/review-command';
import { TicketConversation } from '../worker-builds/TicketConversation';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { commandImage, firstQuestion, reviewStill, workRows } from './model';

export function EditMenuWork({
  gameId,
  creatorId,
  workers,
  jobs,
  requests,
  reviews,
  cover,
  onClose,
}: {
  gameId: string;
  creatorId?: string;
  workers: readonly WorkerBuild[];
  jobs: readonly MemberJob[];
  requests: readonly ReviewCommand[];
  reviews: readonly WorkerReview[];
  cover?: string | null;
  onClose(): void;
}) {
  const [ticket, setTicket] = useState<{ gameId: string; ticket: string; title: string }>();
  const questions = new Map<string, ReviewCommand>();
  for (const request of requests) {
    if (request.ticket && commandSource(request) === gameId) {
      questions.set(request.ticket, request);
    }
  }
  const captures = new Map<string, string>();
  for (const review of reviews) {
    if (review.gameId !== gameId || review.kind === 'standalone-preview') continue;
    const still = reviewStill(review);
    if (still && !captures.has(review.round.ticket)) captures.set(review.round.ticket, still);
  }
  const builds = new Map(workers.map((worker) => [worker.ticket, worker]));
  const jobsById = new Map(jobs.map((job) => [job.id, job]));
  const rows = workRows(gameId, workers, jobs, new Set(questions.keys())).filter((row) => {
    if (row.state === 'wait') return true;
    if (row.state === 'done') return false;
    const build = builds.get(row.key);
    if (build) return workerBucket(build) === 'work';
    const job = row.jobId ? jobsById.get(row.jobId) : undefined;
    return job && jobBucket(job) === 'work';
  });
  return (
    <>
      {rows.length > 0 ? (
        <section className="game-menu-sec" aria-label="Work">
          <h3 className="game-menu-sh">
            Work <span className="game-menu-cnt">{rows.length}</span>
            <Link
              className="ogm-glass-button ogm-tone-ghost ogm-size-md ogm-edit-menu-section-action"
              data-all
              to={`/all/activity?game=${encodeURIComponent(gameId)}`}
              onClick={onClose}
            >
              All
            </Link>
          </h3>
          {rows.slice(0, 3).map((row) => {
            const request = row.ticket ? questions.get(row.ticket) : undefined;
            const detail =
              (request ? firstQuestion(request.question, request.title) : undefined) ??
              builds.get(row.key)?.last ??
              (row.jobId ? jobsById.get(row.jobId)?.stageText : undefined);
            const thumbnail =
              (request && commandImage(request)) ?? (row.ticket && captures.get(row.ticket)) ?? cover ?? undefined;
            return (
              <GlassActivityRow
                key={row.key}
                compact
                title={row.title}
                thumbnail={thumbnail}
                detail={detail}
                progress={row.percent}
                state={row.state === 'wait' ? 'you' : 'work'}
                status={row.state === 'wait' ? 'Waiting on you' : 'Working'}
                onSelect={() => {
                  if (row.jobId) openConversation(row.jobId);
                  else if (row.ticket) setTicket({ gameId, ticket: row.ticket, title: row.title });
                }}
              />
            );
          })}
        </section>
      ) : null}
      {ticket ? (
        <TicketConversation ticket={ticket} creatorId={creatorId} onClose={() => setTicket(undefined)} />
      ) : null}
    </>
  );
}
