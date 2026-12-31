import type { OrderResult } from './compare-order';

type Step = {
  id: string;
  number: number;
  title: string;
  status: string;
  wave?: number;
  /** What OGM's own plan says beside the contract. */
  needs?: unknown;
  unfiled?: string[];
  beyond?: { title: string; closed?: boolean; landed?: boolean }[];
  outside?: boolean;
  closed?: boolean;
  merged?: boolean;
};
const step = (number: number, status = 'queued', wave = 1): Step => ({
  id: String(number),
  number,
  title: `Step ${number}`,
  status,
  wave,
});
const needs = (from: number, to: number, state?: string) => ({
  kind: 'depends_on',
  from: String(from),
  to: String(to),
  ...(state && { state }),
});

export const OBSERVED = '2026-12-29T12:00:00.000Z';
export const ACCESS = 'access-1';
const source = { status: 'known', observed_at: OBSERVED };

/** A synthetic build order answer. */
export function answer(tickets: Step[], edges: object[] = [], more: object = {}) {
  const waves = [...new Set(tickets.map(({ wave }) => wave ?? 1))].map((index) => ({
    index,
    tickets: tickets.filter(({ wave }) => (wave ?? 1) === index).map(({ id }) => id),
  }));
  return {
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'plan',
    title: 'Example game',
    generated_at: OBSERVED,
    access_generation: ACCESS,
    sources: { pack: source, tracker: source, progress: source },
    progress: source,
    epics: [],
    features: [],
    lanes: [],
    gates: [],
    critical_path: { status: 'unknown' },
    tickets,
    edges,
    waves,
    ...more,
  };
}

const ELEVEN = step(11);
const TEN = step(10, 'queued', 2);

/** Every case of #4797 as the server could answer it. */
export const ORDERS = {
  'needs a later step': answer([TEN, ELEVEN], [needs(10, 11, 'blocking')]),
  'prerequisite left out': answer([TEN], [needs(10, 11, 'unknown')]),
  'closed without proof': answer([step(11, 'closed'), TEN], [needs(10, 11, 'cleared')]),
  loop: answer([TEN, ELEVEN], [needs(10, 11), needs(11, 10)]),
  'changed rank': answer([ELEVEN, TEN], [needs(10, 11, 'blocking')]),
  'old copy': answer([ELEVEN], [], {
    generated_at: '2026-11-01T00:00:00Z',
    sources: {
      pack: source,
      tracker: { status: 'known', observed_at: '2026-11-01T00:00:00Z' },
      progress: source,
    },
  }),
};

const MISSING_ID: object = { number: 12, title: 'Step 12' };
/** Two steps whose ids and numbers look alike, and one that needs only the first. */
export const LOOKALIKE = answer(
  [{ ...step(11, 'closed'), id: 'team/11', title: 'Team step 11' }, ELEVEN, TEN],
  [needs(10, 11, 'blocking')],
);

export const MALFORMED: Record<string, object> = {
  'no tickets': { ...answer([ELEVEN]), tickets: undefined },
  'a step without an id': { ...answer([ELEVEN]), tickets: [ELEVEN, MISSING_ID] },
  'the same id twice': answer([ELEVEN, ELEVEN]),
  'another contract version': answer([ELEVEN], [], { contract_version: 2 }),
  'a link from a step that is not there': answer([ELEVEN], [needs(12, 11)]),
};

type Compared = Extract<OrderResult, { kind: 'compared' }>;
const counted = (closed: Record<string, boolean>, order = Object.keys(closed)) => ({
  revision: 'example',
  observedMs: Date.parse(OBSERVED),
  evidenceObservedMs: null,
  stale: false,
  counts: { input: order.length, output: order.length },
  rows: order.map((id, rank) => ({ id, rank, closed: closed[id]!, delivery: 'unknown' as const })),
  conflicts: [],
});
const compared = (order: string[], more: Partial<Compared> = {}, closed: Record<string, boolean> = {}): Compared => ({
  kind: 'compared',
  ...counted(Object.fromEntries(order.map((id) => [id, closed[id] ?? false])), order),
  holds: [],
  waves: [['11'], ['10']],
  ...more,
});
const unverified = { ticket: '10', on: '11', reason: 'unverified' } as const;
const LATER = { ticket: '10', on: '11', reason: 'prerequisite ranked later' } as const;

/** Written by hand, not computed: what the package is asked to answer for each case. */
export const EXPECTED = {
  'needs a later step': compared(['10', '11'], { holds: [unverified], conflicts: [LATER] }),
  'prerequisite left out': compared(['10'], {
    holds: [{ ticket: '10', reason: 'restricted prerequisite' }],
    waves: null,
  }),
  'closed without proof': compared(
    ['11', '10'],
    { holds: [{ ticket: '10', on: '11', reason: 'closed without landing evidence' }] },
    { 11: true },
  ),
  loop: {
    kind: 'cycle',
    ...counted({ 10: false, 11: false }),
    conflicts: [LATER],
    cycle: ['10', '11', '10'],
    gaps: [],
    holds: [unverified, { ticket: '11', on: '10', reason: 'unverified' }],
    waves: null,
  },
  'changed rank': compared(['11', '10'], { holds: [unverified] }),
  'old copy': compared(['11'], {
    stale: true,
    holds: [{ ticket: '11', reason: 'unknown prerequisites' }],
    waves: null,
  }),
} satisfies Record<keyof typeof ORDERS, OrderResult>;
