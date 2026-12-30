import { canonical } from './distribute-design.js';

const same = (left: unknown, right: unknown) => canonical(left) === canonical(right);

/** A list whose items are told apart by an id of their own, or are ids. */
function byId(value: unknown): Map<string, unknown> | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.map((item: unknown): [unknown, unknown] => [
    typeof item === 'object' && item !== null && 'id' in item ? item.id : item,
    item,
  ]);
  return items.every((item): item is [string, unknown] => typeof item[0] === 'string') ? new Map(items) : undefined;
}

const fieldsOf = (value: unknown): Map<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? new Map(Object.entries(value)) : undefined;

function mergeMaps(base: Map<string, unknown>, ours: Map<string, unknown>, theirs: Map<string, unknown>) {
  return [...new Set([...ours.keys(), ...theirs.keys()])]
    .map((key) => [key, mergeJson(base.get(key), ours.get(key), theirs.get(key))] as const)
    .filter(([, value]) => value !== undefined);
}

/** Joins two changed states of a document item by item. Where both changed the same one differently, ours stays. */
export function mergeJson(base: unknown, ours: unknown, theirs: unknown): unknown {
  if (same(theirs, base) || same(ours, theirs)) return ours;
  if (same(ours, base)) return theirs;
  const lists = [byId(ours), byId(theirs)] as const;
  if (lists[0] && lists[1]) {
    const merged = mergeMaps(byId(base) ?? new Map(), lists[0], lists[1]);
    const ids = [...lists[0].keys()];
    /* The lock is refused unless its ids are in this order. */
    if (ids.every((id, at) => at === 0 || ids[at - 1]! < id)) merged.sort(([a], [b]) => (a < b ? -1 : 1));
    return merged.map(([, item]) => item);
  }
  const fields = [fieldsOf(ours), fieldsOf(theirs)] as const;
  if (fields[0] && fields[1]) return Object.fromEntries(mergeMaps(fieldsOf(base) ?? new Map(), fields[0], fields[1]));
  return ours;
}
