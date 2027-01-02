import type { Role } from './roles.js';
import { currentLabels, type LabelAliases } from './skill-aliases.js';
import { routeAsk, suggestLabels, type Kind, type Route } from './skill-routing.js';

/** No area is certain: the start text then lists every area and role, and the agent picks. */
export const UNSURE = 'area:unsure';

export type Ticket = { number: number; title: string; body: string; labels: string[] };
export type LabelChange = { add: string[]; remove: string[] };

/* Issues that our own checks file (ops/bin/ogm-qa-mvp, ogm-telemetry-listen); their text is a log, not an ask. */
const AUTOMATIC_REPORT = /^(?:MVP preview check fails: |Crash: .+ in .+: )/;

const BODY_WORDS = 3;

/**
 * The title says what the work is. Only when it does not, the body is read; a long text touches many kinds of work, so
 * it takes several words of one kind, and then gives the area alone.
 */
function routed({ title, body }: Ticket, roles: Role[], kinds: Kind[]): string[] {
  const labels = (routes: Route[]) =>
    suggestLabels(routes, roles).labels.filter((label) => /^(?:area|role):/.test(label));
  const named = routeAsk(title, kinds);
  if (named.length > 0) return labels(named);
  const told = routeAsk(body, kinds).filter((route) => route.hits.length >= BODY_WORDS);
  return told.length > 0 ? labels(told).filter((label) => label.startsWith('area:')) : [];
}

/**
 * The labels a ticket is missing (#4682). A ticket that has an area, or a role that stands for one, was judged already
 * and keeps what it has; an old label counts as the one it leads to (`old`). `removed` are labels somebody took
 * off: they do not come back.
 */
export function missingLabels(
  ticket: Ticket,
  roles: Role[],
  kinds: Kind[],
  removed: readonly string[] = [],
  old: LabelAliases = {},
): LabelChange {
  const has = (label: string) => ticket.labels.includes(label);
  const change = (labels: string[]): LabelChange => {
    const wanted = labels.filter((label) => !removed.includes(label));
    const area = wanted.some((label) => label.startsWith('area:'));
    return {
      add: (area ? wanted : [UNSURE]).filter((label) => !has(label)),
      remove: area && has(UNSURE) && !wanted.includes(UNSURE) ? [UNSURE] : [],
    };
  };
  const labels = currentLabels(ticket.labels, old);
  const areas = labels.filter((label) => label.startsWith('area:') && label !== UNSURE);
  if (areas.length > 0) return change(areas);
  const areaOf = (label: string) => roles.find((role) => role.label === label)?.area;
  const area = labels.map(areaOf).find((found) => found !== undefined);
  if (area) return change([area]);
  if (AUTOMATIC_REPORT.test(ticket.title)) return change([areaOf('role:qa') ?? UNSURE, 'role:qa']);
  return change(routed(ticket, roles, kinds));
}
