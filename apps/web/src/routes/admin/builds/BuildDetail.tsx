import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import type { Job } from '@ogm/contracts';

import { GlassButton, GlassInput, GlassPane } from '../../../components/glass';
import { conversationJobQueryKey } from '../../../features/build-chat/conversation';
import { budgetPauseLabel } from '../../../features/build-chat/job-status';
import { gameJobsQueryKey, myJobsQueryKey } from '../../../features/build-chat/jobs';
import { formatUnits } from '../../../features/build-chat/units';
import { formatEditableUnits, parseUnits } from '../Budgets';
import { adminKeys, adminRequest, useAdminBuilds, useAdminMe, useAdminSettings, useBuildTimeline } from '../api';
import { requireAdmin } from '../guard';
import type { AdminBuild, AdminSettings } from '../types';
import { Timeline } from './Timeline';

export function BuildDetail() {
  const jobId = useParams().jobId ?? '';
  const me = useAdminMe();
  const builds = useAdminBuilds();
  const settings = useAdminSettings();
  const timeline = useBuildTimeline(jobId);
  if (builds.isPending || settings.isPending || timeline.isPending)
    return <p className="admin-state">Loading build…</p>;
  if (builds.isError || settings.isError || timeline.isError) return <p className="admin-state">Build unavailable</p>;
  const build = builds.data.builds.find(({ job }) => job.id === jobId);
  const pause = build && budgetPauseLabel(build.job);
  return (
    <section>
      <h2>{build?.game.title ?? jobId}</h2>
      {pause && <p role="status">{pause}</p>}
      {build && pause && me.attested && requireAdmin(me.data ?? null) === 'ok' && (
        <RaiseBuildCap key={jobId} build={build} settings={settings.data} />
      )}
      <div className="admin-stat-grid">
        <GlassPane className="admin-stat">
          <span>Cost</span>
          <strong>
            {timeline.data.aiur.usageMicroUsd === null
              ? 'Unknown'
              : formatUnits(timeline.data.aiur.usageMicroUsd, settings.data.unitLabel, settings.data.microUsdPerUnit)}
          </strong>
        </GlassPane>
        <GlassPane className="admin-stat">
          <span>Retries</span>
          <strong>{timeline.data.aiur.retries ?? 'Unknown'}</strong>
        </GlassPane>
        <GlassPane className="admin-stat">
          <span>Repair attempts</span>
          <strong>{timeline.data.aiur.phases.filter(({ transition }) => transition === 'rework').length}</strong>
        </GlassPane>
      </div>
      <Timeline timeline={timeline.data} />
    </section>
  );
}

function RaiseBuildCap({ build, settings }: { build: AdminBuild; settings: AdminSettings }) {
  const { job, game } = build;
  const { microUsdPerUnit, unitLabel } = settings;
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const amountMicroUsd = parseUnits(value, microUsdPerUnit);
  const valid = amountMicroUsd !== null && amountMicroUsd > job.hardCapMicroUsd;
  const raise = useMutation({
    mutationFn: (amount: number) =>
      adminRequest<Job>(`/jobs/${encodeURIComponent(job.id)}/raise-cap`, {
        method: 'POST',
        json: { amountMicroUsd: amount },
      }),
    onSuccess: async () => {
      await Promise.all(
        [
          adminKeys.builds(),
          adminKeys.budget(),
          adminKeys.timeline(job.id),
          conversationJobQueryKey(job.id),
          gameJobsQueryKey(game.id),
          myJobsQueryKey,
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
    },
  });

  return (
    <form
      className="ogm-glass-pane admin-settings-grid"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !raise.isPending) raise.mutate(amountMicroUsd);
      }}
    >
      <p>
        Current cap {formatEditableUnits(job.hardCapMicroUsd, microUsdPerUnit)} {unitLabel}
      </p>
      <label>
        New build cap ({unitLabel})
        <GlassInput
          inputMode="decimal"
          value={value}
          disabled={raise.isPending}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <GlassButton tone="go" type="submit" disabled={!valid || raise.isPending}>
        {raise.isPending ? 'Raising cap…' : 'Raise cap and resume'}
      </GlassButton>
      {raise.isError && <p role="alert">Couldn’t raise the build cap. Try again.</p>}
    </form>
  );
}
