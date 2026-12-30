import { useEffect, useState } from 'react';
import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import { serverNow } from '../../lib/api/server-clock';
import { loadCompareOrder, type CompareOrder } from './compare-order';
import { orderInput } from './order-input';

const MAX_AGE_MS = 5 * 60_000;

export type RankedRows = {
  document: BuildOrderDocument;
  /** What holds for the whole order. */
  notices: string[];
  rows: { ticket: BuildOrderTicket; closed: boolean; notices: string[] }[];
};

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
    const { counts, conflicts, rows: ranked } = result;
    const count = snapshot.rows.length;
    if (
      counts.input !== count ||
      counts.output !== count ||
      ranked.length !== count ||
      snapshot.rows.some(({ id, rank }, at) => ranked[at]?.id !== id || ranked[at]?.rank !== rank)
    )
      return undefined;
    const gaps = [...(result.kind === 'cycle' ? result.gaps : []), ...result.holds];
    const loop = new Set(result.kind === 'cycle' ? result.cycle : []);
    const name = (id: string) => {
      const ticket = document.byId.get(id);
      return ticket?.number == null ? (ticket?.title ?? 'an unknown task') : `#${ticket.number}`;
    };
    const rows = document.tickets.map((ticket) => {
      const notices = [
        ...gaps.flatMap(({ ticket: id, on, reason }) => {
          if (id !== ticket.id) return [];
          /* Its reference is not shown: the creator may not be allowed to see it. */
          if (reason === 'missing prerequisite' || reason === 'restricted prerequisite')
            return ['Needs an unknown task'];
          /* In an old copy the package gives open and closed prerequisites the same reason. */
          const unproven =
            reason === 'closed without landing evidence' ||
            (reason === 'stale evidence' && on && own.get(on)?.facts.closed === 'yes');
          return unproven && on ? [`${name(on)} not proven`] : [];
        }),
        ...conflicts.flatMap(({ ticket: id, on }) => (id === ticket.id ? [`Needs ${name(on)} first`] : [])),
        ...(loop.has(ticket.id) ? ['Loop'] : []),
      ];
      const facts = own.get(ticket.id)?.facts;
      return { ticket, closed: facts?.closed === 'yes' && facts.playable !== 'yes', notices: [...new Set(notices)] };
    });
    const notices = [
      ...(result.stale ? ['Old copy'] : []),
      ...(snapshot.rows.some(({ needs }) => needs === null) ? ['Needs unknown'] : []),
    ];
    return { document, notices, rows };
  } catch {
    return undefined;
  }
}
