import type { TicketUsage } from '@ogm/aiur-client';

/** aiur's usage report for ticket 142 of owner/game: one run, `total` dollars. */
export function usage(total = '0.734512', coverage = 'complete', session = total): TicketUsage {
  const measure = (amount: string) => ({
    tokens: 184_210,
    provider_reported: { USD: '0.000000' },
    api_equivalent: { amount: { USD: amount }, coverage: { status: coverage, known: 1, unknown: 0 } },
  });
  return {
    contract: 'aiur.ticket_usage',
    contract_version: 1,
    schema_version: 1,
    ticket: { owner: 'owner', repository: 'game', identifier: '142' },
    currency: 'USD',
    state: 'available',
    authority: {},
    freshness: {},
    totals: measure(total),
    by_model: [],
    by_provider: [],
    sessions: [{ ...measure(session), run_id: 'r_8f3c', by_model: [], by_provider: [] }],
  };
}
