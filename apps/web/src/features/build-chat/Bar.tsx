import type { MemberJob } from '@ogm/contracts';

import { GlassMenuItem, GlassProgress } from '../../components/glass';

export function Bar({ jobs, expanded, onToggle }: { jobs: MemberJob[]; expanded: boolean; onToggle(): void }) {
  const active = jobs.filter((job) => !['done', 'failed', 'cancelled'].includes(job.state));
  const progress = combinedProgress(jobs);
  const label = active.length
    ? `${active.length} build${active.length === 1 ? '' : 's'} · in progress`
    : 'All builds done';

  return (
    <GlassMenuItem className="build-chat-summary" aria-expanded={expanded} onClick={onToggle}>
      <span className="build-chat-summary-label">{label}</span>
      <span className="build-chat-summary-percent">{Math.round(progress * 100)}%</span>
      <GlassProgress className="build-chat-bar" aria-hidden="true" label="Builds" value={progress * 100} />
      <span className="build-chat-chevron">{expanded ? 'Hide builds ▴' : 'Show each build ▾'}</span>
    </GlassMenuItem>
  );
}

function combinedProgress(jobs: MemberJob[]): number {
  const active = jobs.filter((job) => !['done', 'failed', 'cancelled'].includes(job.state));
  const total = active.reduce((sum, job) => sum + job.reservationUnits, 0);
  if (total === 0) {
    if (active.length === 0) return jobs.length > 0 ? 1 : 0;
    return active.reduce((sum, job) => sum + (job.progressPercent ?? 0), 0) / active.length / 100;
  }
  return active.reduce((sum, job) => sum + job.reservationUnits * ((job.progressPercent ?? 0) / 100), 0) / total;
}
