import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { AgentListResponse, AgentSummary } from '@ogm/contracts/agents';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassRow } from '../../components/glass';
import { endAgent, useAgents } from '../../lib/api/agents';
import type { OptionalCapability } from '../../lib/api/client';
import { timeAgo } from '../../lib/time-ago';
import kit from '../glass-kit.module.css';

const isKey = (agent: AgentSummary) => agent.kind === 'key';

export function SettingsAgents() {
  const { agents, queryKey } = useAgents();
  const queryClient = useQueryClient();
  const [confirmation, setConfirmation] = useState<AgentSummary | null>(null);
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
    <>
      <div className="settings-section" role="region" aria-label="Your agents" ref={listRef} tabIndex={-1}>
        <h2 className="settings-cap">
          Your agents {signedIn && signedIn.length > 0 && <span className={kit.cnt}>{signedIn.length}</span>}
        </h2>
        {agents.isPending && <p role="status">Loading agents…</p>}
        {agents.isError && (
          <div className="settings-column">
            <p role="alert">Could not load agents.</p>
            <GlassButton onClick={() => void agents.refetch()}>Try again</GlassButton>
          </div>
        )}
        {agents.data && !agents.data.available && <p role="status">Agents cannot sign in here yet.</p>}
        {signedIn?.length === 0 && (
          <GlassRow className="settings-row settings-none">
            <span className="settings-grow">No agents yet</span>
          </GlassRow>
        )}
        {signedIn && signedIn.length > 0 && (
          <div className="settings-group">
            {signedIn.map((agent) => (
              <GlassRow key={agent.agentId} className="settings-row">
                <span className="settings-icon" aria-hidden="true">
                  <Icon name={isKey(agent) ? 'passkey' : 'agent'} />
                </span>
                <span className="settings-grow">
                  <span>{agent.clientName}</span>
                  <small>
                    {isKey(agent) ? 'Access key' : `On ${agent.machineName}`}
                    {' · '}
                    <time dateTime={agent.lastSeenAt}>{timeAgo(agent.lastSeenAt)}</time>
                  </small>
                </span>
                <GlassButton
                  material="canvas"
                  size="sm"
                  tone="ghost"
                  labelStyle="display"
                  aria-label={
                    isKey(agent)
                      ? `Turn off ${agent.clientName}`
                      : `Turn off ${agent.clientName} on ${agent.machineName}`
                  }
                  onClick={() => {
                    end.reset();
                    setConfirmation(agent);
                  }}
                >
                  Turn off
                </GlassButton>
              </GlassRow>
            ))}
          </div>
        )}
      </div>
      {confirmation && (
        <GlassDialog
          className="settings-device-confirm"
          backdropClassName="settings-device-scrim"
          title={`Turn off ${confirmation.clientName}?`}
          onClose={() => {
            if (!end.isPending) setConfirmation(null);
          }}
        >
          <p>
            {isKey(confirmation)
              ? 'Every agent that uses this key stops at once.'
              : `Every agent on ${confirmation.machineName} that uses this sign-in stops at once.`}
          </p>
          {end.isError && <p role="alert">Could not turn it off. Try again.</p>}
          <div className="settings-device-actions">
            <GlassButton tone="ghost" disabled={end.isPending} onClick={() => setConfirmation(null)}>
              Cancel
            </GlassButton>
            <GlassButton tone="danger" disabled={end.isPending} onClick={() => end.mutate(confirmation.agentId)}>
              Turn off
            </GlassButton>
          </div>
        </GlassDialog>
      )}
    </>
  );
}
