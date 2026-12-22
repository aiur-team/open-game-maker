import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { AgentDefault, TicketAgentView } from '@ogm/contracts/browser';

import { GlassRow } from '../../components/glass';
import { api } from '../../lib/api/client';
import { AgentChoices, summary } from './AgentChoices';
import './agent-defaults.css';

const modelPath = (gameId: string, ticket: string) =>
  `/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket)}/model`;
const modelKey = (gameId: string, ticket: string) => ['ticket-model', gameId, ticket] as const;

/** What one ticket runs on, from its labels: shared by its Ticket tab and its chat's model sheet. */
export function useTicketModel(gameId: string, ticket: string | null, activity = false) {
  return useQuery({
    queryKey: modelKey(gameId, ticket ?? ''),
    queryFn: ({ signal }) =>
      api<TicketAgentView>(`${modelPath(gameId, ticket!)}${activity ? '?activity=1' : ''}`, { signal }),
    enabled: ticket !== null,
    retry: false,
  });
}

/**
 * The Ticket tab's own Model, Class and Effort (#2158), ported from SettingsModels2158.dc.html `page="ticket"`
 * (`.row.sm-pick.sm-ticket-pick`, lines 90-103). Saving sets the ticket's `model:` labels, which whatever dispatches the
 * ticket next reads.
 */
export function TicketModel({
  gameId,
  ticket,
  title,
  activity,
}: {
  gameId: string;
  ticket: string;
  title?: string;
  activity: boolean;
}) {
  const queryClient = useQueryClient();
  const view = useTicketModel(gameId, ticket, activity);
  const save = useMutation({
    mutationFn: (value: AgentDefault) =>
      api<TicketAgentView>(modelPath(gameId, ticket), { method: 'PUT', reauthenticate: true, json: value }),
    onSuccess: (next) => queryClient.setQueryData(modelKey(gameId, ticket), next),
  });
  const options = view.data?.options;
  // Nothing to choose from (aiur off, a QA ticket, or the routes unreadable): the Ticket tab shows its workflow alone.
  if (!options?.length) return null;
  const value = save.isPending ? save.variables : (view.data?.value ?? null);
  const fallback = view.data?.default ?? null;
  // A rung's effort label with no model label yet: the first model picked keeps it.
  const effort = view.data?.effort ?? null;
  return (
    <GlassRow className="agent-defaults ticket-model" data-part="ticket-inline">
      <p className="agent-defaults-summary">This ticket</p>
      <AgentChoices
        value={value ?? (effort ? { backend: '', model: null, effort } : null)}
        options={options}
        disabled={save.isPending || !view.data?.editable}
        onPick={save.mutate}
      />
      {(value || fallback) && (
        <p className="agent-defaults-summary" data-part="ticket-summary">
          {value && (
            <>
              {title || 'This ticket'} runs on <b>{summary(value)}</b>.
            </>
          )}
          {value && fallback && ' '}
          {fallback && `Your Settings default is ${summary(fallback)}.`}
        </p>
      )}
      {save.isError && <p role="alert">Not saved</p>}
    </GlassRow>
  );
}
