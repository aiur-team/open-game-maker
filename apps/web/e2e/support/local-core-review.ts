import type { startLocalApi } from '../../../../services/api/test/system/local-api';

/** A core Command with real attachment fetches and a worker transcript after the answer. */
export function installLocalCoreReview(api: Awaited<ReturnType<typeof startLocalApi>>) {
  const sent: string[] = [];
  const answer: unknown[] = [];
  const decision = {
    decision_id: 'dec_0000000000000042',
    version: 1,
    ticket: { identifier: '42' },
    kind: 'command',
    audience: 'creator',
    authority: 'human_required',
    blocking: true,
    reversibility: 'reversible',
    question: 'Which design?',
    options: [
      {
        id: 'a',
        label: 'Blue',
        media: [{ kind: 'image', width: 8, height: 8, locator: { kind: 'attachment', attachment_id: 'med_a' } }],
      },
      {
        id: 'b',
        label: 'Red',
        media: [{ kind: 'image', width: 8, height: 8, locator: { kind: 'attachment', attachment_id: 'med_b' } }],
      },
    ],
    context: { short_summary: 'Choose design' },
    answer: null,
    active_answer: null,
    created_at: '2026-11-04T12:00:00.000Z',
    decision_status: 'open',
  };
  const client = {
    decisions: async () => [decision],
    decision: async () => decision,
    // Option pictures live on the aiur host; the API copies them into its blob store (an outside URL would be copied
    // from the network, which this stack never reaches).
    decisionMedia: async () => ({ mime: 'image/png', body: new Response(new Uint8Array([1, 2, 3])).body! }),
    state: async () => ({
      running: [],
      retrying: [],
      idle: [{ issue_identifier: '42', state: 'agent:human-review', title: 'Choose design' }],
    }),
    issue: async () => ({ status: sent.length ? 'running' : 'idle' }),
    progress: async () => ({ events: sent.length ? [{ label: 'Working' }] : [] }),
    ticketTranscript: async () => ({
      events: sent.length ? [{ role: 'assistant', body: 'I will adjust it.' }] : [],
      nextCursor: null,
    }),
    answerAsCreator: async (_id: string, body: unknown) => {
      answer.push(body);
    },
    rework: async (_id: string, reason: string) => {
      sent.push(reason);
    },
  };
  const deps = api.deps;
  deps.config.coreRepo = { owner: 'instance', name: 'core' };
  deps.registry.coreAiurClient = client as unknown as NonNullable<typeof deps.registry.coreAiurClient>;
  const ticket = {
    ticket: '42',
    title: 'Choose design',
    labels: ['agent:human-review'],
    closedAt: null,
    updatedAt: '2026-11-04T12:00:00Z',
    outcome: 'Open',
    url: 'https://example.test/42',
  };
  deps.registry.trackerTicket = async (_repo, id) => (id === ticket.ticket ? ticket : null);
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets: state === 'open' ? [ticket] : [],
  });
  deps.registry.reviewLabels = async () => ['agent:human-review'];
  deps.registry.reviewHold = async () => false;
  return { sent, answer };
}
