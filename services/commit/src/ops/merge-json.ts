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

type Items = Map<string, unknown>;
const joined = (ours: Items, theirs: Items, join: (key: string) => unknown) =>
  [...new Set([...ours.keys(), ...theirs.keys()])]
    .map((key) => [key, join(key)] as const)
    .filter(([, value]) => value !== undefined);

/** Who wrote an entry down, and when, says nothing of what was chosen. */
const chosen = (item: unknown) =>
  typeof item === 'object' && item !== null && !Array.isArray(item)
    ? { ...item, addedBy: undefined, at: undefined }
    : item;

/**
 * Says which of two states stays where both changed the same thing: an entry of a list, named by its id, or a value,
 * named by where it is. Undefined stands for one that was taken out.
 */
export type Settle = (at: { id: string } | { path: string }, ours: unknown, theirs: unknown) => unknown;

/**
 * Joins two changed states of a document entry by entry. With more than one state before them, what one of those has is
 * no news from `theirs`, and only what all of them have is unchanged in `ours`.
 */
export function mergeJson(before: unknown[], ours: unknown, theirs: unknown, settle: Settle, path = ''): unknown {
  const known = (value: unknown) => before.some((base) => same(value, base));
  if (known(theirs) || same(ours, theirs)) return ours;
  if (before.every((base) => same(ours, base))) return theirs;
  const lists = [byId(ours), byId(theirs)] as const;
  if (lists[0] && lists[1]) {
    const [mine, other] = [lists[0], lists[1]];
    const was = before.map((base) => byId(base) ?? new Map<string, unknown>());
    const merged = joined(mine, other, (id) => {
      const [from, here, there] = [was.map((items) => items.get(id)), mine.get(id), other.get(id)];
      if (from.some((each) => same(there, each)) || same(chosen(here), chosen(there))) return here;
      return from.every((each) => same(here, each)) ? there : settle({ id }, here, there);
    });
    const ids = [...mine.keys()];
    /* The lock is refused unless its ids are in this order. */
    if (ids.every((id, at) => at === 0 || ids[at - 1]! < id)) merged.sort(([a], [b]) => (a < b ? -1 : 1));
    return merged.map(([, item]) => item);
  }
  const fields = [fieldsOf(ours), fieldsOf(theirs)] as const;
  if (fields[0] && fields[1]) {
    const [mine, other] = [fields[0], fields[1]];
    const was = before.map((base) => fieldsOf(base) ?? new Map<string, unknown>());
    const at = (key: string) => was.map((items) => items.get(key));
    const merge = (key: string) => mergeJson(at(key), mine.get(key), other.get(key), settle, `${path}/${key}`);
    return Object.fromEntries(joined(mine, other, merge));
  }
  return settle({ path }, ours, theirs);
}
