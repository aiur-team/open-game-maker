import type { Role } from './roles.js';
import type { LabelAliases } from './skill-aliases.js';
import type { Kind } from './skill-routing.js';
import { missingLabels, UNSURE, type LabelChange, type Ticket } from './ticket-labels.js';

/** Runs `gh` with these arguments and gives its output. */
export type Gh = (args: string[]) => Promise<string>;
type Row = { number: number; title: string; body: string | null; labels: { name: string }[]; pull_request?: unknown };
type Event = { event: string; actor: { type: string } | null; label?: { name: string } };

const ISSUES = 'repos/{owner}/{repo}/issues';
const PAGE = 100;

const ticketOf = ({ number, title, body, labels }: Row): Ticket => ({
  number,
  title,
  body: body ?? '',
  labels: labels.map(({ name }) => name),
});

/** A ticket, or null for a pull request. */
export async function readTicket(gh: Gh, number: number): Promise<Ticket | null> {
  const row = JSON.parse(await gh(['api', `${ISSUES}/${number}`])) as Row;
  return row.pull_request ? null : ticketOf(row);
}

async function pages<T>(gh: Gh, path: string, query = ''): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const next = JSON.parse(await gh(['api', `${path}?${query}per_page=${PAGE}&page=${page}`])) as T[];
    rows.push(...next);
    if (next.length < PAGE) return rows;
  }
}

async function openTickets(gh: Gh): Promise<Ticket[]> {
  return (await pages<Row>(gh, ISSUES, 'state=open&')).filter((row) => !row.pull_request).map(ticketOf);
}

/** Labels a person took off the ticket and nobody but a workflow put back; GitHub gives the events oldest first. */
async function takenOff(gh: Gh, number: number): Promise<string[]> {
  const off = new Set<string>();
  for (const { event, actor, label } of await pages<Event>(gh, `${ISSUES}/${number}/events`)) {
    if (!label || actor?.type === 'Bot') continue;
    if (event === 'unlabeled') off.add(label.name);
    if (event === 'labeled') off.delete(label.name);
  }
  return [...off];
}

async function save(gh: Gh, number: number, { add, remove }: LabelChange): Promise<void> {
  const labels = `${ISSUES}/${number}/labels`;
  if (add.length > 0) await gh(['api', '-X', 'POST', labels, ...add.flatMap((label) => ['-f', `labels[]=${label}`])]);
  for (const label of remove) await gh(['api', '-X', 'DELETE', `${labels}/${encodeURIComponent(label)}`]);
}

export type LabelRun = {
  gh: Gh;
  roles: Role[];
  kinds: Kind[];
  /** Where labels that went lead. */
  old?: LabelAliases;
  /** One ticket; without it, every open one. */
  ticket?: number;
  /** A label that was just taken off the ticket; its event can come later than this run. */
  removed?: string;
  apply: boolean;
  out(line: string): void;
};

/** Gives one ticket, or every open one, the area and roles it is missing (#4682). */
export async function labelTickets({ gh, roles, kinds, old, ticket, removed, apply, out }: LabelRun): Promise<void> {
  const one = ticket === undefined ? null : await readTicket(gh, ticket);
  const tickets = ticket === undefined ? await openTickets(gh) : one ? [one] : [];
  let changed = 0;
  for (const each of tickets) {
    const without = (labels: string[]) => missingLabels(each, roles, kinds, labels, old);
    const given = removed ? [removed] : [];
    let change = without(given);
    /* Only a ticket about to get a label costs the extra request. */
    if (change.add.some((label) => label !== UNSURE))
      change = without([...given, ...(await takenOff(gh, each.number))]);
    const shown = [change.add.length ? `+ ${change.add.join(' ')}` : '', ...change.remove.map((label) => `- ${label}`)];
    if (change.add.length + change.remove.length === 0) continue;
    changed += 1;
    if (apply) await save(gh, each.number, change);
    out(`#${each.number} ${shown.filter(Boolean).join(' ')}  ${each.title}`);
  }
  if (ticket === undefined)
    out(
      apply
        ? `${changed} of ${tickets.length} open tickets got a label`
        : `${changed} of ${tickets.length} open tickets miss a label; nothing was changed (--apply)`,
    );
}
