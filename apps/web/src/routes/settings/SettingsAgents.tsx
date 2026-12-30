import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';

import type { AgentListResponse, AgentSummary } from '@ogm/contracts/agents';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassMenuItem, GlassOrb, GlassRow } from '../../components/glass';
import { endAgent, useAgents } from '../../lib/api/agents';
import type { OptionalCapability } from '../../lib/api/client';
import { AccessKeyDialog } from './AccessKeyDialog';
import { lastSeen } from './last-seen';
import { SettingsPage } from './SettingsPage';

/** Shown only where agents can sign in. */
export function SettingsAgentsRow() {
  const { agents } = useAgents();
  const label = useId();
  const signedIn = agents.data?.available ? agents.data.value.agents : undefined;
  if (!signedIn) return null;
  return (
    <Link
      className="ogm-glass-row settings-row"
      to="/settings/agents"
      aria-labelledby={label}
      aria-describedby={`${label}-summary`}
    >
      <span className="settings-icon" aria-hidden="true">
        <Icon name="passkey" />
      </span>
      <span className="settings-grow">
        <span id={label}>Agents</span>
        <small id={`${label}-summary`}>
          {signedIn.length === 0
            ? 'None signed in'
            : `${signedIn.length} signed in · ${lastSeen(signedIn[0]!.lastSeenAt)}`}
        </small>
      </span>
      <Icon name="caretRight" />
    </Link>
  );
}

const isKey = (agent: AgentSummary) => agent.kind === 'key';

export function SettingsAgents() {
  const { agents, queryKey } = useAgents();
  const queryClient = useQueryClient();
  const [confirmation, setConfirmation] = useState<AgentSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const end = useMutation({
    mutationFn: endAgent,
    onSuccess: (_result, agentId) => {
      queryClient.setQueryData<OptionalCapability<AgentListResponse>>(queryKey, (current) =>
        current?.available
          ? { ...current, value: { agents: current.value.agents.filter((agent) => agent.agentId !== agentId) } }
          : current,
      );
      setConfirmation(null);
    },
  });
  useEffect(() => {
    if (end.isSuccess && confirmation === null) listRef.current?.focus();
  }, [confirmation, end.isSuccess]);
  const signedIn = agents.data?.available ? agents.data.value.agents : undefined;

  return (
    <SettingsPage title="Agents" back="/settings" alignWithMenu>
      <div
        className="settings-column settings-device-list"
        role="region"
        aria-label="Signed-in agents"
        ref={listRef}
        tabIndex={-1}
      >
        <h2 className="settings-cap">Signed in</h2>
        {agents.isPending && <p role="status">Loading agents…</p>}
        {agents.isError && (
          <div className="settings-column">
            <p role="alert">Could not load agents.</p>
            <GlassButton onClick={() => void agents.refetch()}>Try again</GlassButton>
          </div>
        )}
        {agents.data && !agents.data.available && <p role="status">Agents cannot sign in here yet.</p>}
        {signedIn?.length === 0 && (
          <GlassRow className="settings-row">
            <span className="settings-grow">
              <small>No signed-in agents</small>
            </span>
          </GlassRow>
        )}
        {signedIn && signedIn.length > 0 && (
          <div className="settings-group">
            {signedIn.map((agent) => (
              <GlassRow key={agent.agentId} className="settings-row">
                <span className="settings-grow">
                  <span>{agent.clientName}</span>
                  <small>
                    {isKey(agent) ? 'Access key' : `Signed in on ${agent.machineName}`}
                    {' · '}
                    <time dateTime={agent.lastSeenAt}>{lastSeen(agent.lastSeenAt)}</time>
                  </small>
                </span>
                <GlassOrb
                  size="sm"
                  aria-label={
                    isKey(agent) ? `End ${agent.clientName}` : `End ${agent.clientName} on ${agent.machineName}`
                  }
                  onClick={() => {
                    end.reset();
                    setConfirmation(agent);
                  }}
                >
                  <Icon name="trash" />
                </GlassOrb>
              </GlassRow>
            ))}
          </div>
        )}
        {signedIn && (
          <GlassMenuItem className="settings-row" onClick={() => setCreating(true)}>
            <span className="settings-icon" aria-hidden="true">
              <Icon name="passkey" />
            </span>
            <span className="settings-grow">Create access key</span>
            <Icon name="caretRight" />
          </GlassMenuItem>
        )}
      </div>
      {creating && <AccessKeyDialog textFor={(key) => key} onClose={() => setCreating(false)} />}
      {confirmation && (
        <GlassDialog
          className="settings-device-confirm"
          backdropClassName="settings-device-scrim"
          title={`End ${confirmation.clientName}?`}
          onClose={() => {
            if (!end.isPending) setConfirmation(null);
          }}
        >
          <p>
            {isKey(confirmation)
              ? 'Every agent that uses this key stops at once.'
              : `Every agent on ${confirmation.machineName} that uses this sign-in stops at once.`}
          </p>
          {end.isError && <p role="alert">Could not end this agent. Try again.</p>}
          <div className="settings-device-actions">
            <GlassButton tone="ghost" disabled={end.isPending} onClick={() => setConfirmation(null)}>
              Cancel
            </GlassButton>
            <GlassButton tone="danger" disabled={end.isPending} onClick={() => end.mutate(confirmation.agentId)}>
              {end.isPending ? 'Ending…' : 'End agent'}
            </GlassButton>
          </div>
        </GlassDialog>
      )}
    </SettingsPage>
  );
}
