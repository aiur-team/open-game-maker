import {
  parseBuildOrder,
  type BuildOrderDocument,
  type BuildOrderGate,
} from '../../../vendor/aiur-build-order/src/index.js';
import type { OrderReader, RankedOrder } from './compare-order';

/** `unknown` whenever OGM holds no evidence; it never means no. */
type Fact = 'yes' | 'no' | 'unknown';

export type OrderInput = {
  snapshot: RankedOrder;
  reader: Pick<OrderReader, 'project' | 'revision' | 'grant' | 'readable'>;
  /** What stays OGM's, by ticket id. */
  own: Map<
    string,
    {
      facts: { closed: Fact; landed: Fact; live: Fact };
      holds: { key: string; status: BuildOrderGate['status'] }[];
    }
  >;
  /** The rows as they are drawn. */
  document: BuildOrderDocument;
  /** The titles of what steps wait for that is not drawn, by the id it has in the comparison: steps without a ticket yet,
   *  and tickets outside the plan. */
  elsewhere: Map<string, string>;
};

/* `failed` is left out: the plan says it of a closed step without a result and of an open one whose agent stopped. */
const CLOSED: Record<string, Fact> = {
  done: 'yes',
  closed: 'yes',
  not_planned: 'yes',
  planned: 'no',
  queued: 'no',
  running: 'no',
  open: 'no',
};

/** Stands for whatever a step waits for outside this list. No step has this id, so the package calls it outside. */
const OUTSIDE = 'outside this list';

const field = (value: unknown, name: string): unknown =>
  value && typeof value === 'object' ? (value as Record<string, unknown>)[name] : undefined;
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const factOf = (value: unknown, name: string): Fact => {
  const said = field(value, name);
  return typeof said === 'boolean' ? (said ? 'yes' : 'no') : 'unknown';
};

/**
 * The build order answer as Aiur's comparison takes it. The present reader refuses a whole answer when a prerequisite is
 * not in it, so those links are taken out before it reads the rest, and kept as references. Waves and the critical path
 * are the producer's own order, which the comparison does not use. `grant` is the reader's access now; the answer names
 * the one it was read under. Undefined when the reader refuses what is left, or nothing says when or under which access
 * it was observed.
 */
export function orderInput(answer: object, gameId: string, grant: string): OrderInput | undefined {
  const tickets = new Set(list(field(answer, 'tickets')).map((ticket) => text(field(ticket, 'id'))));
  const gates = new Set(list(field(answer, 'gates')).map((gate) => text(field(gate, 'key'))));
  const edges = field(answer, 'edges');
  const links = list(edges).map((edge) => ({
    edge,
    kind: field(edge, 'kind'),
    from: text(field(edge, 'from')),
    to: text(field(edge, 'to')),
  }));
  const isAbsent = ({ kind, from, to }: (typeof links)[number]) =>
    (kind === 'depends_on' || kind === 'gates') && tickets.has(from) && to !== '' && !tickets.has(to) && !gates.has(to);
  const parsed = parseBuildOrder({
    ...answer,
    edges: Array.isArray(edges) ? links.filter((link) => !isAbsent(link)).map(({ edge }) => edge) : edges,
    waves: [],
    critical_path: { status: 'unknown' },
  });
  if (!parsed.ok) return undefined;
  const { document } = parsed;
  const observedMs = Date.parse(document.sources.tracker.observed_at ?? document.generated_at);
  const readUnder = text(field(answer, 'access_generation'));
  if (Number.isNaN(observedMs) || !readUnder) return undefined;

  const targets = (id: string, wanted: string) => [
    ...new Set(links.filter(({ kind, from }) => kind === wanted && from === id).map(({ to }) => to)),
  ];
  /* What OGM's own plan says of a step beside the contract; its list of dependencies is always empty. Without that word
     only a document that lists dependencies can say that a step needs nothing. */
  const said = new Map(list(field(answer, 'tickets')).map((ticket) => [text(field(ticket, 'id')), ticket]));
  const unfiledOf = (id: string) =>
    list(field(said.get(id), 'unfiled')).flatMap((title) =>
      text(title) ? [[`${id} ${text(title)}`, text(title)] as const] : [],
    );
  const beyondOf = (id: string) =>
    list(field(said.get(id), 'beyond')).map((ticket, at) => ({
      key: `${id} beyond ${at}`,
      title: text(field(ticket, 'title')),
      closed: factOf(ticket, 'closed'),
      landed: factOf(ticket, 'landed'),
    }));
  const saidNeeds = (id: string) => {
    const needs = field(said.get(id), 'needs');
    if (!Array.isArray(needs) || !needs.every((need) => text(need))) return undefined;
    const beyond = beyondOf(id);
    const isOutside = field(said.get(id), 'outside') === true || beyond.some(({ title }) => !title);
    const named = beyond.flatMap(({ key, title }) => (title ? [key] : []));
    const outside = isOutside ? [OUTSIDE] : [];
    return [...new Set([...needs.map(text), ...unfiledOf(id).map(([key]) => key), ...named, ...outside])];
  };
  const listsNeeds = document.status === 'known' && links.some(({ kind }) => kind === 'depends_on');
  const own: OrderInput['own'] = new Map();
  const rows = document.tickets.map(({ id, status }, rank) => {
    const listed = targets(id, 'depends_on');
    const needs = saidNeeds(id) ?? (listed.length > 0 || listsNeeds ? listed : null);
    const word = (name: string) => factOf(said.get(id), name);
    const isClosed = word('closed');
    const closed = isClosed === 'unknown' ? (CLOSED[status] ?? 'unknown') : isClosed;
    own.set(id, {
      /* The server's word: the commit that closed the ticket is on the main branch, and the version played contains it. */
      facts: { closed, landed: word('landed'), live: word('live') },
      holds: targets(id, 'gates').map((key) => ({ key, status: document.gatesByKey.get(key)?.status ?? 'unknown' })),
    });
    return {
      id,
      rank,
      needs,
      ...(closed !== 'unknown' && { closed: closed === 'yes' }),
    };
  });
  const unfiled = new Map(document.tickets.flatMap(({ id }) => unfiledOf(id)));
  /* Part of the plan and open, after everything that has a ticket. What they need themselves is not said. */
  rows.push(...[...unfiled.keys()].map((id, at) => ({ id, rank: rows.length + at, needs: null, closed: false })));
  const beyond = document.tickets.flatMap(({ id }) => beyondOf(id)).filter(({ title }) => title);
  for (const { key, closed, landed } of beyond) {
    own.set(key, { facts: { closed, landed, live: 'unknown' }, holds: [] });
    rows.push({ id: key, rank: rows.length, needs: null, ...(closed !== 'unknown' && { closed: closed === 'yes' }) });
  }
  const pin = {
    project: gameId,
    /* A plan's version does not change with its steps, so the revision is made from everything that is compared. */
    revision: JSON.stringify([
      gameId,
      document.build_order_id,
      document.root?.plan_version ?? null,
      rows.map(({ id, rank, needs, closed }) => [id, rank, needs, closed ?? null, own.get(id)]),
    ]),
  };
  const proven = rows.map(({ id }) => id).filter((id) => own.get(id)?.facts.landed === 'yes');
  const evidence = { landed: proven, live: proven.filter((id) => own.get(id)?.facts.live === 'yes') };
  const read = { ...pin, grant: readUnder, observedMs };
  return {
    snapshot: { ...read, rows, ...(proven.length > 0 && { evidence: { ...read, ...evidence } }) },
    /* The server lists only what this reader may see and does not say why something is absent. */
    reader: { ...pin, grant, readable: rows.map(({ id }) => id) },
    own,
    document,
    elsewhere: new Map([...unfiled, ...beyond.map(({ key, title }) => [key, title] as const)]),
  };
}
