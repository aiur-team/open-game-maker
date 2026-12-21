import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { AgentDefault, AgentDefaultsView } from '@ogm/contracts/browser';

import { GlassRow } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useCapability } from '../../lib/api/capability';
import { AgentChoices, summary } from './AgentChoices';
import './agent-defaults.css';

const KEY = ['energy', 'agent-defaults'] as const;

/** Settings > New tickets: the model, class and effort a maker's next ticket runs on (#2158). */
export function AgentDefaults() {
  // Only a maker's account files tickets.
  return useCapability().data?.capability === 'creator' ? <Picker /> : null;
}

function Picker() {
  const queryClient = useQueryClient();
  const view = useQuery({ queryKey: KEY, queryFn: () => api<AgentDefaultsView>('/energy/agent-defaults') });
  const save = useMutation({
    mutationFn: (value: AgentDefault) =>
      api<AgentDefaultsView>('/energy/agent-defaults', { method: 'PUT', reauthenticate: true, json: value }),
    onSuccess: (next) => queryClient.setQueryData(KEY, next),
  });
  const options = view.data?.options ?? null;
  const value = save.isPending ? save.variables : (view.data?.value ?? null);
  // With aiur switched off no new-ticket default applies, so the row is not shown.
  if (view.data?.source === 'off') return null;

  return (
    <section className="settings-section" aria-labelledby="settings-new-tickets" data-part="defaults">
      <h2 className="settings-cap" id="settings-new-tickets">
        New tickets
      </h2>
      <GlassRow className="agent-defaults">
        {view.isPending ? (
          <p>Loading…</p>
        ) : !options?.length ? (
          <p role="alert">Unavailable</p>
        ) : (
          <>
            <AgentChoices value={value} options={options} disabled={save.isPending} onPick={save.mutate} />
            {value && (
              <p className="agent-defaults-summary" data-part="summary">
                Your next ticket runs on <b>{summary(value)}</b>. Each ticket can change its own in the ticket chat.
              </p>
            )}
            {save.isError && <p role="alert">Not saved</p>}
          </>
        )}
      </GlassRow>
      <p className="agent-defaults-source">Options are what aiur config lists for each model.</p>
    </section>
  );
}
