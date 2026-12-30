import { useEffect, useState } from 'react';
import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import { serverNow } from '../../lib/api/server-clock';
import { loadCompareOrder, type CompareOrder, type OrderResult } from './compare-order';
import { orderInput } from './order-input';

const MAX_AGE_MS = 5 * 60_000;

export type RankedRows = {
  document: BuildOrderDocument;
  /** The copy is too old to speak for now. */
  stale: boolean;
  rows: { ticket: BuildOrderTicket; closed: boolean; notes: StepNote[] }[];
};
/** One line on a step; `on` is the step that it is about. */
export type StepNote = { text: string; on?: string };
type Compared = Pick<Extract<OrderResult, { kind: 'compared' }>, 'holds' | 'rows'>;

export const rankedBuildOrderEnabled = () => import.meta.env.VITE_RANKED_BUILD_ORDER === '1';

/** Aiur's comparison once it is loaded; undefined while the switch is off or when it does not load. */
export function useCompareOrder(live: boolean): CompareOrder | undefined {
  const [compare, setCompare] = useState<CompareOrder>();
  const wanted = live && rankedBuildOrderEnabled();
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    loadCompareOrder().then(
      (loaded) => current && setCompare(() => loaded),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [wanted]);
  return wanted ? compare : undefined;
}

/** What an open step still waits for, one line for each of the package's holds on it. */
function waits(id: string, { holds, rows }: Compared, document: BuildOrderDocument): StepNote[] {
  const notes = holds.flatMap((hold): StepNote[] => {
    if (hold.ticket !== id) return [];
    if (hold.reason === 'unknown prerequisites') return [{ text: 'Needs unknown' }];
    const title = hold.on && document.byId.get(hold.on)?.title;
    /* Nothing more is said of a step that is not in the reader's list. */
    if (!hold.on || !title) return [{ text: 'Prerequisite outside this list' }];
    const isClosed = rows.find((row) => row.id === hold.on)?.closed === true;
    return [{ on: hold.on, text: isClosed ? `${title} not proven` : `Needs ${title} first` }];
  });
  return [...new Map(notes.map((note) => [note.on ?? note.text, note])).values()];
}

/**
 * Aiur's comparison of a game's build order, ready to draw. Undefined keeps today's view: there is no comparison, the
 * answer cannot be read, the server's time or this reader's access is not known, or the package failed or did not give back every row in the creator's order.
 */
export function rankedOrder(
  compareOrder: CompareOrder | undefined,
  answer: object | undefined,
  gameId: string,
  grant?: string,
): RankedRows | undefined {
  if (!compareOrder || !answer || !grant) return undefined;
  const input = orderInput(answer, gameId, grant);
  const asOfMs = serverNow();
  if (!input || asOfMs === undefined) return undefined;
  const { snapshot, reader, own, document } = input;
  try {
    const result = compareOrder(snapshot, { ...reader, asOfMs, maxAgeMs: MAX_AGE_MS });
    if (result.kind !== 'compared' && result.kind !== 'cycle') return undefined;
    const { counts, rows: ranked } = result;
    const count = snapshot.rows.length;
    if (
      counts.input !== count ||
      counts.output !== count ||
      ranked.length !== count ||
      snapshot.rows.some(({ id, rank }, at) => ranked[at]?.id !== id || ranked[at]?.rank !== rank)
    )
      return undefined;
    const loop = new Set(result.kind === 'cycle' ? result.cycle : []);
    const rows = document.tickets.map((ticket) => {
      const facts = own.get(ticket.id)?.facts;
      const closed = facts?.closed === 'yes';
      /* A closed step waits for nothing any more. */
      const notes = closed ? [] : waits(ticket.id, result, document);
      if (loop.has(ticket.id)) notes.push({ text: 'Loop' });
      return { ticket, closed: closed && facts.landed !== 'yes', notes };
    });
    return { document, stale: result.stale, rows };
  } catch {
    return undefined;
  }
}
