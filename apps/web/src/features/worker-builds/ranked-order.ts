import { useEffect, useState } from 'react';
import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import { serverNow } from '../../lib/api/server-clock';
import { loadOrderPackage, type OrderPackage } from './compare-order';
import { orderInput } from './order-input';
import { useBuildOrder } from './useBuildOrder';

const MAX_AGE_MS = 5 * 60_000;

export type RankedRows = {
  document: BuildOrderDocument;
  /** The copy is too old to speak for now. */
  stale: boolean;
  rows: { ticket: BuildOrderTicket; closed: boolean; notes: StepNote[] }[];
};
/** One line on a step; `on` is the step that it is about, and `full` the line with that step's whole title. */
export type StepNote = { text: string; full?: string; on?: string };
type Groups = Extract<ReturnType<OrderPackage['summarizePrerequisites']>, { groups: unknown }>['groups'];

export const rankedBuildOrderEnabled = () => import.meta.env.VITE_RANKED_BUILD_ORDER === '1';

/** Aiur's comparison once it is loaded; undefined while the switch is off or when it does not load. */
export function useOrderPackage(live: boolean): OrderPackage | undefined {
  const [loaded, setLoaded] = useState<OrderPackage>();
  const wanted = live && rankedBuildOrderEnabled();
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    loadOrderPackage().then(
      (order) => current && setLoaded(order),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [wanted]);
  /* A page that nobody touches stops reading (lib/awake) and is not drawn again, but its copy still ages. */
  const [, look] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    const timer = setInterval(() => look((times) => times + 1), 30_000);
    return () => clearInterval(timer);
  }, [wanted]);
  return wanted ? loaded : undefined;
}

/** The longest title in a line at a card, so that a narrow card never cuts off what the line says of it. */
const TITLE = 32;
const OUTSIDE = 'Waits for a task outside this plan';

/** The package's prerequisite groups as lines on the steps that wait, in its own order. */
function waits(groups: Groups, document: BuildOrderDocument, elsewhere: Map<string, string>): Map<string, StepNote[]> {
  const notes = new Map<string, StepNote[]>();
  const say = (ticket: string, note: StepNote) => notes.set(ticket, [...(notes.get(ticket) ?? []), note]);
  const titleOf = (id: string) => document.byId.get(id)?.title ?? id;
  for (const group of groups) {
    if (group.kind === 'unknown-list')
      for (const { ticket } of group.items) say(ticket, { text: 'What it waits for is not known' });
    else if (group.kind === 'outside') for (const { ticket } of group.items) say(ticket, { text: OUTSIDE });
    else
      for (const item of group.items) {
        const isClosed = 'lastObserved' in item ? item.lastObserved === 'closed' : group.kind === 'unconfirmed';
        const absent = elsewhere.get(item.on);
        const title = absent ?? titleOf(item.on);
        const line = (name: string) =>
          isClosed ? `${name} was closed, not finished` : `Waits for ${name}${absent ? ' (not in this list)' : ''}`;
        say(item.ticket, {
          ...(!absent && { on: item.on }),
          text: line(title.length > TITLE ? `${title.slice(0, TITLE - 1).trimEnd()}…` : title),
          full: line(title),
        });
      }
  }
  return notes;
}

/**
 * Aiur's comparison of a game's build order, ready to draw. Undefined keeps today's view: there is no comparison, the
 * answer cannot be read, the server's time or this reader's access is not known, or the package failed or did not give back every row in the creator's order.
 */
export function rankedOrder(
  order: OrderPackage | undefined,
  answer: object | undefined,
  gameId: string,
  grant?: string,
): RankedRows | undefined {
  if (!order || !answer || !grant) return undefined;
  const input = orderInput(answer, gameId, grant);
  const asOfMs = serverNow();
  if (!input || asOfMs === undefined) return undefined;
  const { snapshot, reader, own, document, elsewhere } = input;
  try {
    const result = order.compareOrder(snapshot, { ...reader, asOfMs, maxAgeMs: MAX_AGE_MS });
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
    const summary = order.summarizePrerequisites(result);
    if (!('groups' in summary)) return undefined;
    const waiting = waits(summary.groups, document, elsewhere);
    const loop = new Set(result.kind === 'cycle' ? result.cycle : []);
    const rows = document.tickets.map((ticket) => {
      const facts = own.get(ticket.id)?.facts;
      const closed = facts?.closed === 'yes';
      /* A closed step waits for nothing any more. */
      const notes = closed ? [] : [...(waiting.get(ticket.id) ?? [])];
      if (loop.has(ticket.id)) notes.push({ text: 'They wait for each other' });
      return { ticket, closed: closed && facts.landed !== 'yes', notes };
    });
    return { document, stale: result.stale, rows };
  } catch {
    return undefined;
  }
}

/** Everything one task waits for, from the Build order it was opened from. It reads nothing itself. */
export function useTaskWaits(gameId: string, ticket: string, creatorId: string | undefined): StepNote[] {
  const build = useBuildOrder(gameId, creatorId, undefined, { plan: true, held: true });
  const ranked = rankedOrder(useOrderPackage(build.answer !== undefined), build.answer, gameId, build.grant);
  return ranked?.rows.find((row) => String(row.ticket.number) === ticket)?.notes ?? [];
}
