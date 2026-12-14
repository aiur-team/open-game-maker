import type { Decision, TicketDetail } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { readQaState, updateQaState } from './state.js';

// The ticket chat check (#1417): one running QA ticket, and the worker's reply on it as a creator Command whose one
// card is a picture. The check sends the ticket a message with an image through the app, then gives its verdict on
// the reply in the same thread; the QA aiur boundary records both, exactly as a real daemon would receive them.
export const chatTicket = (run: string) => `${run}-chat`;
const chatDecision = (run: string) => `qa_${run}_chat`;

export async function seedTicketChatFixture(deps: AppDeps, run: string, still: Uint8Array) {
  if (!readQaState(deps.db)) throw new HttpError(409, 'qa_account_missing');
  const { hash } = await deps.blobStore.put(still, 'image/png');
  const at = new Date().toISOString();
  const identifier = chatTicket(run);
  const picture = [
    {
      kind: 'image' as const,
      mime_type: 'image/png',
      width: 640,
      height: 360,
      locator: { kind: 'attachment' as const, attachment_id: hash },
    },
  ];
  const ticket: TicketDetail = {
    identifier,
    title: 'QA ticket chat',
    url: null,
    state: 'open',
    status: 'working',
    phase: 'work',
    summary: { text: 'QA: answering the creator in the ticket chat.' },
    pr: null,
    live: { running: true, activity: null },
    media: [],
    timeline: [],
  };
  const decision: Decision = {
    decision_id: chatDecision(run),
    version: 1,
    ticket: { identifier },
    kind: 'direction_checkpoint',
    authority: 'supervisor_allowed',
    blocking: false,
    reversibility: 'reversible',
    question: 'QA: here is the picture you asked for. Does it work?',
    // A creator Command needs two options (core contracts); both show the same picture.
    options: [
      { id: 'a', label: 'Keep it', media: picture },
      { id: 'b', label: 'Change it', media: picture },
    ],
    context: { short_summary: 'QA ticket chat reply', long_context_markdown: CREATOR_AUDIENCE_MARKER },
    answer: null,
    active_answer: null,
    created_at: at,
    decision_status: 'open',
  };
  updateQaState(deps.db, (state) => {
    state.tickets = [...(state.tickets ?? []).filter((item) => item.identifier !== identifier), ticket];
    state.decisions = [...state.decisions.filter((item) => item.decision_id !== decision.decision_id), decision];
  });
  return { gameId: readQaState(deps.db)!.gameId, ticket: identifier, decisionId: decision.decision_id };
}

// What reached the QA boundary for the run: the ticket's messages and the verdict on its reply.
export function ticketChatReport(deps: AppDeps, run: string) {
  const state = readQaState(deps.db);
  if (!state) throw new HttpError(409, 'qa_account_missing');
  if (!(state.tickets ?? []).some((item) => item.identifier === chatTicket(run)))
    throw new HttpError(404, 'qa_run_not_found');
  return {
    received: state.received.filter(
      (item) =>
        (item.kind === 'message' && item.ticket === chatTicket(run)) ||
        (item.kind === 'answer' && item.decisionId === chatDecision(run)),
    ),
  };
}

// Removes a run's ticket, reply and receipts, or every run's with no run. The sent messages and their uploads stay in
// the chat store, keyed by a ticket no later run reuses.
export function deleteTicketChatFixtures(deps: AppDeps, run?: string) {
  if (!readQaState(deps.db)) throw new HttpError(409, 'qa_account_missing');
  const ticket = (id: string) => (run === undefined ? id.endsWith('-chat') : id === chatTicket(run));
  updateQaState(deps.db, (state) => {
    state.tickets = (state.tickets ?? []).filter((item) => !ticket(item.identifier));
    state.decisions = state.decisions.filter((item) => !ticket(item.ticket.identifier));
    state.received = state.received.filter(
      (item) => !(item.kind === 'message' && ticket(item.ticket)) && !(item.kind === 'answer' && ticket(item.ticket)),
    );
  });
}
