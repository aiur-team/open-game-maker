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

/** The same document before both changed it, in the states that `Known` tells apart. */
export type Before = { last: unknown[]; own: unknown[] };
const inEach = ({ last, own }: Before, of: (state: unknown) => unknown): Before => ({
  last: last.map(of),
  own: own.map(of),
});
const isNews = ({ last }: Before, value: unknown) => !last.some((state) => same(value, state));
const isUnchanged = ({ last, own }: Before, value: unknown) => [...last, ...own].every((state) => same(value, state));

/** Joins two changed states of a document entry by entry. */
export function mergeJson(before: Before, ours: unknown, theirs: unknown, settle: Settle, path = ''): unknown {
  if (!isNews(before, theirs) || same(ours, theirs)) return ours;
  if (isUnchanged(before, ours)) return theirs;
  const lists = [byId(ours), byId(theirs)] as const;
  if (lists[0] && lists[1]) {
    const [mine, other] = [lists[0], lists[1]];
    const was = inEach(before, (state) => byId(state));
    const merged = joined(mine, other, (id) => {
      const [from, here, there] = [
        inEach(was, (items) => (items as Items | undefined)?.get(id)),
        mine.get(id),
        other.get(id),
      ];
      if (!isNews(from, there) || same(chosen(here), chosen(there))) return here;
      return isUnchanged(from, here) ? there : settle({ id }, here, there);
    });
    const ids = [...mine.keys()];
    /* The lock is refused unless its ids are in this order. */
    if (ids.every((id, at) => at === 0 || ids[at - 1]! < id)) merged.sort(([a], [b]) => (a < b ? -1 : 1));
    return merged.map(([, item]) => item);
  }
  const fields = [fieldsOf(ours), fieldsOf(theirs)] as const;
  if (fields[0] && fields[1]) {
    const [mine, other] = [fields[0], fields[1]];
    const was = inEach(before, (state) => fieldsOf(state));
    const at = (key: string) => inEach(was, (items) => (items as Items | undefined)?.get(key));
    const merge = (key: string) => mergeJson(at(key), mine.get(key), other.get(key), settle, `${path}/${key}`);
    return Object.fromEntries(joined(mine, other, merge));
  }
  return settle({ path }, ours, theirs);
}
