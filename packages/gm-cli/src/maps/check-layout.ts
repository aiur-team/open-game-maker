/**
 * Checks a game-owned layout record (design/layouts/<scene>.layout.json) before any art is placed.
 *
 * Errors: broken references, a required room or the goal unreachable from spawn, a soft-lock (a reachable state from
 * which the goal can no longer be reached), a key that only lies behind its own lock.
 * Warnings: no loop, too many dead ends, a landmark seen from fewer than two rooms, nothing seen from spawn, three
 * tension peaks in a row on the critical path, a critical path that never rests. Deterministic.
 */

export interface LayoutRoom {
  id: string;
  optional?: boolean;
  role?: string;
}

export interface LayoutConnection {
  from: string;
  to: string;
  lock?: string | null;
  one_way?: boolean;
}

export interface LayoutDoc {
  spawn: string;
  goal: string;
  rooms?: LayoutRoom[];
  connections?: LayoutConnection[];
  keys?: { id: string; room: string }[];
  landmarks?: { id: string; room: string; visible_from?: string[] }[];
  beats?: { room: string; intensity: number }[];
}

export interface LayoutMetrics {
  rooms: number;
  connections: number;
  loops: number;
  dead_ends: string[];
  critical_path: string[];
  critical_share: number;
}

export interface LayoutReport {
  errors: string[];
  warnings: string[];
  metrics: LayoutMetrics | Record<string, never>;
}

/** Beat intensity 0-5: >=4 is a peak, <=1 is a rest. */
const PEAK = 4;
const REST = 1;

type Move = { to: string; lock: string | null };
/** A search state: the room and the keys held, as one string key plus its parts. */
type State = { key: string; room: string; held: Set<string> };

function references(doc: LayoutDoc): string[] {
  const errors: string[] = [];
  const rooms = (doc.rooms ?? []).map((room) => room.id);
  const ids = new Set(rooms);
  if (ids.size !== rooms.length) errors.push('duplicate room ids');
  for (const end of ['spawn', 'goal'] as const) {
    if (!ids.has(doc[end])) errors.push(`${end} "${doc[end]}" is not a room`);
  }
  const keys = new Map((doc.keys ?? []).map((key) => [key.id, key.room]));
  for (const [key, room] of keys) if (!ids.has(room)) errors.push(`key ${key} sits in unknown room ${room}`);
  (doc.connections ?? []).forEach((edge, i) => {
    for (const end of ['from', 'to'] as const) {
      if (!ids.has(edge[end])) errors.push(`connection ${i} ${end} "${edge[end]}" is not a room`);
    }
    if (edge.lock != null && !keys.has(edge.lock)) errors.push(`connection ${i} lock "${edge.lock}" has no key`);
  });
  for (const mark of doc.landmarks ?? []) {
    for (const room of [mark.room, ...(mark.visible_from ?? [])]) {
      if (!ids.has(room)) errors.push(`landmark ${mark.id} names unknown room ${room}`);
    }
  }
  for (const beat of doc.beats ?? []) if (!ids.has(beat.room)) errors.push(`beat names unknown room ${beat.room}`);
  return errors;
}

/** Directed moves; a one-way edge only goes from -> to. */
function moves(doc: LayoutDoc): Map<string, Move[]> {
  const out = new Map<string, Move[]>((doc.rooms ?? []).map((room) => [room.id, []]));
  for (const edge of doc.connections ?? []) {
    out.get(edge.from)!.push({ to: edge.to, lock: edge.lock ?? null });
    if (!edge.one_way) out.get(edge.to)!.push({ to: edge.from, lock: edge.lock ?? null });
  }
  return out;
}

function state(room: string, held: Set<string>): State {
  return { key: `${room}\u0000${[...held].sort().join('\u0000')}`, room, held };
}

interface Exploration {
  seen: Map<string, State>;
  parent: Map<string, string | null>;
  graph: Map<string, Move[]>;
  keyIn: Map<string, Set<string>>;
}

/** Breadth-first search over (room, keys held); keys are picked up on entering their room. */
function explore(doc: LayoutDoc, blockedLock: string | null = null): Exploration {
  const keyIn = new Map<string, Set<string>>();
  for (const key of doc.keys ?? []) {
    if (!keyIn.has(key.room)) keyIn.set(key.room, new Set());
    keyIn.get(key.room)!.add(key.id);
  }
  const graph = moves(doc);
  const start = state(doc.spawn, new Set(keyIn.get(doc.spawn) ?? []));
  const seen = new Map([[start.key, start]]);
  const parent = new Map<string, string | null>([[start.key, null]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    for (const move of graph.get(current.room)!) {
      if (move.lock !== null && (move.lock === blockedLock || !current.held.has(move.lock))) continue;
      const next = state(move.to, new Set([...current.held, ...(keyIn.get(move.to) ?? [])]));
      if (!seen.has(next.key)) {
        seen.set(next.key, next);
        parent.set(next.key, current.key);
        queue.push(next);
      }
    }
  }
  return { seen, parent, graph, keyIn };
}

/** Rooms of states reachable from spawn from which no goal state is reachable (reverse search over the state graph). */
function softLocks(doc: LayoutDoc, { seen, graph, keyIn }: Exploration): string[] {
  const back = new Map<string, string[]>();
  for (const current of seen.values()) {
    for (const move of graph.get(current.room)!) {
      if (move.lock !== null && !current.held.has(move.lock)) continue;
      const next = state(move.to, new Set([...current.held, ...(keyIn.get(move.to) ?? [])]));
      if (!back.has(next.key)) back.set(next.key, []);
      back.get(next.key)!.push(current.key);
    }
  }
  const good = new Set([...seen.values()].filter((s) => s.room === doc.goal).map((s) => s.key));
  const queue = [...good];
  for (let head = 0; head < queue.length; head++) {
    for (const prev of back.get(queue[head]!) ?? []) {
      if (!good.has(prev)) {
        good.add(prev);
        queue.push(prev);
      }
    }
  }
  return [...new Set([...seen.values()].filter((s) => !good.has(s.key)).map((s) => s.room))].sort();
}

/** The first goal state breadth-first search reached has the shortest parent chain: the shortest key-respecting route. */
function criticalPath(doc: LayoutDoc, { seen, parent }: Exploration): string[] {
  const goal = [...seen.values()].find((s) => s.room === doc.goal);
  const rooms: string[] = [];
  for (let key = goal?.key ?? null; key !== null; key = parent.get(key)!) rooms.push(seen.get(key)!.room);
  return rooms.reverse();
}

export function checkLayout(doc: LayoutDoc): LayoutReport {
  const errors = references(doc);
  const report: LayoutReport = { errors, warnings: [], metrics: {} };
  if (errors.length > 0) return report;
  const rooms = doc.rooms ?? [];
  const connections = doc.connections ?? [];
  const found = explore(doc);
  const reached = new Set([...found.seen.values()].map((s) => s.room));
  for (const room of rooms) {
    if (!reached.has(room.id) && !room.optional && room.role !== 'secret') {
      errors.push(`room ${room.id} is unreachable from spawn`);
    }
  }
  if (!reached.has(doc.goal)) errors.push('goal is unreachable from spawn');
  for (const room of softLocks(doc, found)) errors.push(`soft-lock: entering ${room} can leave the goal unreachable`);
  for (const key of doc.keys ?? []) {
    const without = new Set([...explore(doc, key.id).seen.values()].map((s) => s.room));
    if (!without.has(key.room)) errors.push(`key ${key.id} is only reachable through its own lock`);
  }

  const undirected = new Map<string, Set<string>>([...found.graph.keys()].map((room) => [room, new Set()]));
  for (const edge of connections) {
    undirected.get(edge.from)!.add(edge.to);
    undirected.get(edge.to)!.add(edge.from);
  }
  let components = 0;
  const left = new Set(undirected.keys());
  for (const first of undirected.keys()) {
    if (!left.delete(first)) continue;
    components++;
    const stack = [first];
    while (stack.length > 0) {
      for (const next of undirected.get(stack.pop()!)!) if (left.delete(next)) stack.push(next);
    }
  }
  const loops = connections.length - rooms.length + components;
  const ends = [...undirected]
    .filter(([room, near]) => near.size === 1 && room !== doc.spawn && room !== doc.goal)
    .map(([room]) => room)
    .sort();
  const path = criticalPath(doc, found);
  report.metrics = {
    rooms: rooms.length,
    connections: connections.length,
    loops,
    dead_ends: ends,
    critical_path: path,
    critical_share: rooms.length > 0 ? Math.round((new Set(path).size / rooms.length) * 100) / 100 : 0,
  };

  const warn = (line: string) => report.warnings.push(line);
  if (loops === 0 && rooms.length >= 5)
    warn('no loop: a tree layout forces backtracking; add a cycle or a shortcut back');
  if (rooms.length >= 5 && ends.length > Math.floor(rooms.length / 3)) {
    warn(`${ends.length} dead ends: each should hold a reward, a secret or a view`);
  }
  const marks = doc.landmarks ?? [];
  if (rooms.length >= 4 && marks.length === 0) {
    warn('no landmark: name one large, lit, unique feature the player navigates by');
  }
  for (const mark of marks) {
    if (new Set([...(mark.visible_from ?? []), mark.room]).size < 3) {
      warn(`landmark ${mark.id} is seen from fewer than two other rooms`);
    }
  }
  if (marks.length > 0 && !marks.some((m) => m.room === doc.spawn || (m.visible_from ?? []).includes(doc.spawn))) {
    warn('no landmark is visible from spawn');
  }
  const beats = new Map((doc.beats ?? []).map((beat) => [beat.room, beat.intensity]));
  const run = path.filter((room) => beats.has(room)).map((room) => beats.get(room)!);
  if (run.length > 0) {
    let streak = 0;
    for (const value of run) {
      streak = value >= PEAK ? streak + 1 : 0;
      if (streak === 3) {
        warn('three tension peaks in a row on the critical path: add a rest beat');
        break;
      }
    }
    if (run.length >= 4 && Math.min(...run) > REST) {
      warn('the critical path never rests (no beat at intensity 1 or below)');
    }
  }
  return report;
}
