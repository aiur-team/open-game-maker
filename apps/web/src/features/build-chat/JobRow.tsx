import type { MemberJob } from '@ogm/contracts';

import { GlassButton, GlassMenuItem, GlassProgress, GlassTag } from '../../components/glass';

import { budgetPauseLabel, jobWhy } from './job-status';
import { formatUsage } from './units';

const KIND_LABELS: Record<MemberJob['kind'], string> = {
  new_game: 'New game',
  feature: 'Feature',
  repair: 'Repair',
  scope: 'Scope',
};

export function JobRow({
  job,
  unitLabel,
  onOpen,
  onEdit,
  onCancel,
  cancelAvailable = true,
  jobs,
}: {
  job: MemberJob;
  /** The maker's other builds, so a New Game can tell when all of its parts failed. */
  jobs?: readonly MemberJob[];
  unitLabel: string;
  onOpen(): void;
  onEdit(): void;
  onCancel(): void;
  cancelAvailable?: boolean;
}) {
  const progress = job.state === 'done' ? 100 : (job.progressPercent ?? 0);
  const queuedAtReset = job.state === 'queued' && job.start === 'at_reset';
  const phase =
    jobWhy(job, jobs) ??
    (job.state === 'queued' && job.start === 'now' && job.position !== undefined
      ? `Waiting for a build slot: #${job.position}`
      : (job.stageText ?? (job.state === 'done' ? 'Ready to try' : 'Waiting to start')));

  return (
    <li className={`build-chat-job ${job.state}`}>
      <GlassMenuItem className="build-chat-job-main" onClick={onOpen}>
        <GlassTag className={`build-chat-kind ${job.kind}`}>{KIND_LABELS[job.kind]}</GlassTag>
        <strong>{job.plan.title}</strong>
        <span className="build-chat-job-phase">{budgetPauseLabel(job) ?? phase}</span>
        <span className="build-chat-job-progress">{progress}%</span>
        <GlassProgress className="build-chat-bar" aria-hidden="true" label={job.plan.title} value={progress} />
        <small>{formatUsage(job.usageUnits, job.reservationUnits, unitLabel)}</small>
      </GlassMenuItem>
      {queuedAtReset ? (
        <div className="build-chat-queued-actions">
          <span>{job.startAt ? `Starts ${formatStart(job.startAt)}` : 'Starts at the daily reset'}</span>
          <GlassButton size="sm" onClick={onEdit}>
            Edit
          </GlassButton>
          {cancelAvailable ? (
            <GlassButton size="sm" onClick={onCancel}>
              Cancel
            </GlassButton>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function formatStart(value: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}
