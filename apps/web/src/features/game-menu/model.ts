import { apiResourceUrl } from '../../lib/api/origin';
import { type EnergyView, type MemberJob } from '@ogm/contracts/browser';

import { isTerminal } from '../build-chat/jobs';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import {
  commandSource,
  isRoundVerdictCommand,
  type ReviewCommand,
  type ReviewTarget,
} from '../worker-builds/review-command';
import { reviewTaskSuffix, type WorkerReview } from '../worker-builds/useWorkerReviews';
import { blobUrl } from '../../lib/blob-url';

// What the edit menu lists (#1326): ready reviews first, then the game's work with its progress, then Energy.

type ReviewCardBase = { key: string; title: string; sub: string; image?: string; imageKind?: 'clip'; imageAt?: string };
export type ReviewCard = ReviewCardBase &
  ({ review: WorkerReview } | { command: ReviewCommand } | { target: ReviewTarget });

export type WorkState = 'wait' | 'work' | 'done';

export type WorkRow = {
  key: string;
  ticket?: string;
  title: string;
  percent: number | null;
  state: WorkState;
  /** The app job that owns the ticket: its chat is the agent conversation. */
  jobId?: string;
  gameId: string;
};

export type EnergyCard = { key: string; name: string; usedPercent: number | null; resetsAt: string | null };

const RANK: Record<WorkState, number> = { wait: 0, work: 1, done: 2 };
/** A finished job stays in the list this long, so the creator sees it land. */
export const DONE_VISIBLE_MS = 5 * 60 * 1000;

function reviewMedia(
  review: WorkerReview,
  command?: ReviewCommand,
): { image?: string; imageKind?: 'clip'; imageAt?: string } {
  if (review.kind === 'standalone-preview') return {};
  const candidates = review.round.media.filter(
    (item) => item.role !== 'target' && (item.kind === 'still' || item.kind === 'clip') && (item.id || item.url),
  );
  const dated = candidates.filter((item) => item.meta?.created_at);
  const media = dated.length
    ? dated.reduce((latest, item) => (item.meta!.created_at! >= latest.meta!.created_at! ? item : latest))
    : candidates[0];
  const image = media?.id ? blobUrl(media.id) : apiResourceUrl(media?.url);
  const at = media?.meta?.created_at ?? review.round.postedAt;
  if (media?.kind === 'clip') {
    // A linked legacy command may provide a poster for the clip's compact preview.
    const poster = command?.options.find(
      (option) => option.media?.poster && (candidates.length === 1 || apiResourceUrl(option.media.url) === image),
    )?.media?.poster;
    if (poster) return { image: poster, ...(at ? { imageAt: at } : {}) };
  }
  return {
    image,
    ...(image && media?.kind === 'clip' ? { imageKind: 'clip' as const } : {}),
    ...(image && at ? { imageAt: at } : {}),
  };
}

function matchesRoundCommand(review: WorkerReview, command: ReviewCommand): boolean {
  return (
    review.kind !== 'standalone-preview' &&
    review.gameId === commandSource(command) &&
    review.round.ticket === command.ticket &&
    command.review_round_id === review.round.id &&
    (!review.taskCommand || review.taskCommand.decision_id === command.decision_id)
  );
}

function commandImage(command: ReviewCommand): { image?: string; imageKind?: 'clip'; imageAt?: string } {
  const options = command.options.filter((option) => option.media && option.media.kind !== 'audio');
  const dated = options.filter((option) => option.meta?.created_at);
  const option = dated.length
    ? dated.reduce((latest, item) => (item.meta!.created_at! >= latest.meta!.created_at! ? item : latest))
    : options[0];
  const media = option?.media;
  if (!media) return {};
  const at = option?.meta?.created_at ?? command.opened_at;
  if (media.poster) return { image: media.poster, ...(at ? { imageAt: at } : {}) };
  return {
    image: media.url,
    ...(media.kind === 'video' ? { imageKind: 'clip' as const } : {}),
    ...(at ? { imageAt: at } : {}),
  };
}

/** Option count under a decision's title. */
export function decisionSub(command: { ticket: string | null; options: readonly unknown[] }): string {
  return `${command.options.length} options`;
}

export function firstQuestion(value: string | null | undefined, fallback: string): string {
  const text = value?.trim();
  if (!text) return fallback;
  const end = text.indexOf('?');
  return end < 0 ? text : text.slice(0, end + 1);
}

export function reviewCards(
  reviews: readonly WorkerReview[],
  commands: readonly ReviewCommand[],
  targets: readonly ReviewTarget[],
): ReviewCard[] {
  return [
    ...reviews.map((review): ReviewCard => {
      const command = review.taskCommand ?? commands.find((item) => matchesRoundCommand(review, item));
      const linked =
        command && !('source' in command) && isRoundVerdictCommand(command)
          ? { ...review, taskCommand: command }
          : review;
      const title =
        review.kind === 'standalone-preview'
          ? firstQuestion(review.preview.question, 'Review this build')
          : firstQuestion(review.round.question, 'Review this round');
      const sub =
        review.kind !== 'standalone-preview' && review.round.round
          ? `Round ${review.round.round}`
          : review.kind === 'standalone-preview' || review.round.category === 'gameplay' || review.round.sliceUrl
            ? 'Play'
            : 'Review';
      const id = review.kind === 'standalone-preview' ? review.preview.buildId : review.round.id;
      return {
        key: `${review.gameId}:${review.kind}:${id}${reviewTaskSuffix(linked)}`,
        title,
        sub,
        ...reviewMedia(review, command),
        review: linked,
      };
    }),
    ...commands
      .filter((command) => !reviews.some((review) => matchesRoundCommand(review, command)))
      .map(
        (command): ReviewCard => ({
          key: `${commandSource(command)}:${command.decision_id}`,
          title: firstQuestion(command.question, 'Review this question'),
          sub: decisionSub(command),
          ...commandImage(command),
          command,
        }),
      ),
    ...targets.map(
      (target): ReviewCard => ({
        key: `${'source' in target ? 'core' : target.gameId}:${target.ticket}`,
        title: target.title,
        sub: 'Review',
        target,
      }),
    ),
  ];
}

/**
 * The game's tickets with their progress: aiur's workers, then app jobs no worker shows yet. A ticket waits on the
 * creator while a decision of its is open or its job asks something; a job that finished in the last few minutes
 * shows as done.
 */
export function workRows(
  gameId: string,
  workers: readonly WorkerBuild[],
  jobs: readonly MemberJob[],
  waiting: ReadonlySet<string>,
  now = Date.now(),
): WorkRow[] {
  const gameJobs = jobs.filter((job) => job.gameId === gameId);
  const jobFor = (ticket: string) => gameJobs.find((job) => String(job.aiurIssueNumber) === ticket);
  const rows: WorkRow[] = [];
  const shown = new Set<string>();
  for (const worker of workers) {
    const separator = worker.ticket.lastIndexOf(':');
    const owner = worker.ticket.slice(0, separator);
    if (separator < 0 || owner !== gameId) continue;
    const ticket = worker.ticket.slice(separator + 1);
    const job = jobFor(ticket);
    if (job) shown.add(job.id);
    rows.push({
      key: worker.ticket,
      ticket,
      title: worker.title,
      percent: worker.percent,
      state:
        worker.state === 'human-review' || waiting.has(ticket) || (job?.openRequestCount ?? 0) > 0 ? 'wait' : 'work',
      jobId: job?.id,
      gameId,
    });
  }
  for (const job of gameJobs) {
    if (shown.has(job.id)) continue;
    const finished = isTerminal(job.state);
    if (finished) {
      const at = Date.parse(job.terminalAt ?? job.updatedAt);
      if (job.state !== 'done' || !Number.isFinite(at) || now - at > DONE_VISIBLE_MS) continue;
    }
    const ticket = job.aiurIssueNumber === null ? undefined : String(job.aiurIssueNumber);
    rows.push({
      key: `job:${job.id}`,
      ticket,
      title: job.plan.title,
      percent: finished ? 100 : (job.progressPercent ?? null),
      state: finished
        ? 'done'
        : (ticket !== undefined && waiting.has(ticket)) || (job.openRequestCount ?? 0) > 0
          ? 'wait'
          : 'work',
      jobId: job.id,
      gameId,
    });
  }
  return rows.sort((a, b) => RANK[a.state] - RANK[b.state] || (b.percent ?? -1) - (a.percent ?? -1));
}

/** Only readings representing coding-agent usage or metered API spending. */
export function energyCards(view: EnergyView | undefined): EnergyCard[] {
  if (!view) return [];
  /* Bundles written before #1217 carry no sources, and the client doesn't parse the response. */
  const sources = (view.sources ?? []).filter((source) => /^(claude|codex):/.test(source.id) || source.id === 'fal');
  if (sources.length > 0)
    return sources.map((source) => ({
      key: source.id,
      name: source.label,
      usedPercent: source.stale ? null : source.usedPercent,
      resetsAt: source.resetsAt,
    }));
  return [];
}

/** "Resets Thu 09:00" within a week, else "Resets 3 Dec". */
export function resetText(resetsAt: string | null, now = Date.now()): string | undefined {
  if (!resetsAt) return undefined;
  const at = new Date(resetsAt);
  if (!Number.isFinite(at.getTime())) return undefined;
  const soon = at.getTime() - now < 6 * 24 * 3_600_000;
  return soon
    ? `Resets ${at.toLocaleDateString(undefined, { weekday: 'short' })} ${at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}`
    : `Resets ${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}
