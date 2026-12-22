import { useQuery } from '@tanstack/react-query';
import type { JobModelSettings, MemberJob } from '@ogm/contracts';
import { useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassDialog, GlassOrb, GlassProgress, GlassRow, GlassStatus } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { summary } from '../energy/AgentChoices';
import { useTicketModel } from '../energy/TicketModel';
import './agent-model-settings.css';

export function useAgentModelSettings(job?: MemberJob) {
  const { data } = useSession();
  const userId = data?.user?.id;
  const sessionId = data?.session?.id;
  const identity = job && userId ? JSON.stringify([job.id, userId, sessionId]) : undefined;
  const [openedFor, setOpenedFor] = useState<string>();
  if (openedFor !== undefined && openedFor !== identity) setOpenedFor(undefined);
  const settingsOpen = identity !== undefined && openedFor === identity;
  const settingsButton = identity && (
    <GlassOrb
      size="sm"
      aria-label="Model and effort settings"
      aria-haspopup="dialog"
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        setOpenedFor(identity);
      }}
    >
      <Icon name="settings" />
    </GlassOrb>
  );
  const settingsSheet = settingsOpen && job && userId && (
    <AgentModelSettings job={job} userId={userId} sessionId={sessionId} onClose={() => setOpenedFor(undefined)} />
  );
  return { settingsOpen, settingsButton, settingsSheet };
}

function AgentModelSettings({
  job,
  userId,
  sessionId,
  onClose,
}: {
  job: MemberJob;
  userId: string;
  sessionId?: string;
  onClose(): void;
}) {
  const models = useQuery({
    queryKey: ['agent-model-settings', job.id, userId, sessionId],
    queryFn: ({ signal }) => api<JobModelSettings>(`/jobs/${encodeURIComponent(job.id)}/model-settings`, { signal }),
    gcTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  const routes = models.isFetching ? undefined : models.isError ? null : models.data?.configuredRoutes;
  const used = job.reservationUsedPercent ?? null;
  // The ticket's own `model:` labels, as its Ticket tab reads them. No options means nothing dispatches by them.
  const ticket = useTicketModel(job.gameId, job.aiurIssueNumber === null ? null : String(job.aiurIssueNumber));
  const runs = ticket.data?.options ? ticket.data : null;
  const unread = <GlassStatus tone="wait">{ticket.isLoading ? 'Loading…' : 'Unavailable'}</GlassStatus>;

  return (
    <GlassDialog
      backdropClassName="job-conversation-backdrop agent-model-settings-backdrop"
      className="ogm-bottom agent-model-settings-dialog"
      title={
        <>
          {`${job.plan.title} `}
          <span className="agent-model-settings-dialog-name">model and effort</span>
        </>
      }
      onClose={onClose}
    >
      <GlassOrb size="sm" aria-label="Close model settings" className="agent-model-settings-close" onClick={onClose}>
        <Icon name="close" />
      </GlassOrb>
      <section className="agent-model-settings-section" aria-label="Model order">
        <h3>Model order</h3>
        <GlassRow className="agent-model-settings-row">
          <span>Active model</span>
          {runs ? <strong>{runs.value ? summary({ ...runs.value, effort: null }) : 'Not set'}</strong> : unread}
        </GlassRow>
        <h4>Daemon configuration</h4>
        {routes && routes.length > 0 ? (
          <ol className="agent-model-settings-routes">
            {routes.map(({ position, model, backend, effort }) => (
              <li key={position}>
                <GlassRow className="agent-model-settings-row">
                  <GlassStatus tone="wait" className="agent-model-settings-route-number">
                    {position}
                  </GlassStatus>
                  <span className="agent-model-settings-route-name">{model ?? backend}</span>
                  {effort && <span>{effort} effort</span>}
                </GlassRow>
              </li>
            ))}
          </ol>
        ) : (
          <span role="status">
            {models.isFetching
              ? 'Loading configured routes…'
              : routes
                ? 'No routes configured.'
                : 'Configured routes unavailable.'}
          </span>
        )}
      </section>
      <section className="agent-model-settings-section" aria-label="Effort">
        <h3>Effort</h3>
        <GlassRow className="agent-model-settings-row">
          <span>Chat effort</span>
          {runs ? <strong>{runs.value?.effort ?? runs.effort ?? 'Not set'}</strong> : unread}
        </GlassRow>
      </section>
      <section className="agent-model-settings-section" aria-label="Job reservation used">
        <GlassRow className="agent-model-settings-row">
          <img src="/resources/minerals.svg" alt="" width="20" height="20" />
          <span className="agent-model-settings-route-name">Job reservation used</span>
          <strong>{used === null ? 'Unavailable' : `${used}%`}</strong>
        </GlassRow>
        {used !== null && <GlassProgress label="Job reservation used" value={used} tone="minerals" />}
      </section>
    </GlassDialog>
  );
}
