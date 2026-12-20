import { HttpError } from '../app/errors.js';

/** One conversation line: `id` is stable across reads, so a client merges pages and polls by it. */
export type ConversationEntry = {
  id: string;
  text: string;
  at?: string;
  actor?: 'creator';
  kind?: 'step';
  decision?: { id: string; notes?: string };
};

export const DEFAULT_PAGE = 60;
export const MAX_PAGE = 200;

// Lines sort by time, then id; a line without a time sorts first. The cursor is that sort key, opaque to the client.
const sortKey = (entry: { id: string; at?: string }): [string, string] => {
  const time = entry.at ? Date.parse(entry.at) : Number.NaN;
  return [Number.isNaN(time) ? '' : new Date(time).toISOString(), entry.id];
};
const compare = (a: [string, string], b: [string, string]) =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;

const encode = (key: [string, string]) => Buffer.from(JSON.stringify(key)).toString('base64url');

function decode(cursor: string): [string, string] {
  try {
    const key: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(key) && key.length === 2 && key.every((part) => typeof part === 'string'))
      return key as [string, string];
  } catch {
    // fall through to the refusal
  }
  throw new HttpError(400, 'invalid_cursor');
}

/**
 * The page of `entries` that ends just before `before` (the newest page without it), oldest first, with `older` set
 * when earlier lines remain. Each line carries its time as a normalised ISO string, so a client can merge pages.
 */
export function pageConversation<T extends { id: string; at?: string }>(
  entries: T[],
  page: { before?: string; limit?: string },
): { messages: T[]; older?: string } {
  const limit = page.limit === undefined ? DEFAULT_PAGE : Number(page.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) throw new HttpError(400, 'invalid_limit');
  const before = page.before ? decode(page.before) : undefined;
  const seen = new Set<string>();
  const sorted = entries
    .filter((entry) => !seen.has(entry.id) && seen.add(entry.id))
    .map((entry) => ({ entry, key: sortKey(entry) }))
    .sort((a, b) => compare(a.key, b.key));
  const end = before ? sorted.findIndex(({ key }) => compare(key, before) >= 0) : -1;
  const upto = end === -1 ? sorted.length : end;
  const start = Math.max(0, upto - limit);
  const messages = sorted.slice(start, upto).map(({ entry, key }) => {
    const { at, ...rest } = entry;
    void at;
    return (key[0] ? { ...rest, at: key[0] } : rest) as T;
  });
  return { messages, ...(start > 0 ? { older: encode(sorted[start]!.key) } : {}) };
}
