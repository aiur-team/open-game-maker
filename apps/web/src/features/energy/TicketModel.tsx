import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { AgentDefault, TicketAgentView } from '@ogm/contracts/browser';

import { GlassRow } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useTaskModel, type TaskRead } from '../worker-builds/useTaskReads';
import { AgentChoices, summary } from './AgentChoices';
import './ticket-model.css';

/**
 * The Task tab's own Model, Class and Effort (#2158), ported from SettingsModels2158.dc.html `page="ticket"`
 * (`.row.sm-pick.sm-ticket-pick`, lines 90-103). Saving sets the ticket's `model:` labels; aiur reads them when it next
 * dispatches the ticket.
 */
export function TicketModel({
  gameId,
  ticket,
  title,
  read,
}: {
  gameId: string;
  ticket: string;
  title?: string;
  read: TaskRead;
}) {
  const queryClient = useQueryClient();
  const path = `/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket)}/model`;
  const { data: view, queryKey } = useTaskModel(read);
  const save = useMutation({
    mutationFn: (value: AgentDefault) =>
      api<TicketAgentView>(path, { method: 'PUT', reauthenticate: true, json: value }),
    onSuccess: (next) => queryClient.setQueryData(queryKey, next),
  });
  const options = view?.options;
  // Nothing to choose from (aiur off, a QA ticket, or the routes unreadable): the Task tab shows its workflow alone.
  if (!options?.length) return null;
  const value = save.isPending ? save.variables : (view?.value ?? null);
  // A rung's effort label with no model label yet: the first model picked keeps it.
  const effort = view?.effort ?? null;
  return (
    <GlassRow className="ticket-model" data-part="ticket-inline">
      <p className="ticket-model-summary">This task</p>
      <AgentChoices
        value={value ?? (effort ? { backend: '', model: null, effort } : null)}
        options={options}
        disabled={save.isPending || !view?.editable}
        onPick={save.mutate}
      />
      {value && (
        <p className="ticket-model-summary" data-part="ticket-summary">
          {title || 'This task'} runs on <b>{summary(value)}</b>.
        </p>
      )}
      {save.isError && <p role="alert">Not saved</p>}
    </GlassRow>
  );
}
