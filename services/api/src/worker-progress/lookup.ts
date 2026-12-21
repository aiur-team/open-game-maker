import type { TrackerTicket } from './tracker.js';
type Repository = { owner: string; name: string };

function validClosedAt(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

// A newly started ticket may be newer than the cached repository snapshot. Check its labels directly.
export function createTicketLookup(token: string, fetcher: typeof fetch = globalThis.fetch) {
  const cache = new Map<string, { expires: number; ticket: TrackerTicket | null; etag: string | null }>();
  const retryAfter = new Map<string, number>();
  const pending = new Map<string, Promise<TrackerTicket | null>>();
  return async (
    repo: Repository,
    id: string,
    options: { fresh?: boolean; includeClosed?: boolean } = {},
  ): Promise<TrackerTicket | null> => {
    if (!/^[1-9]\d*$/.test(id)) return null;
    const key = `${repo.owner}/${repo.name}#${id}`;
    if (cache.size >= 500 && !cache.has(key)) cache.delete(cache.keys().next().value!);
    if (retryAfter.size >= 500 && !retryAfter.has(key)) retryAfter.delete(retryAfter.keys().next().value!);
    const cached = cache.get(key);
    const visible = (ticket: TrackerTicket | null) =>
      ticket && (options.includeClosed || !ticket.closedAt) ? ticket : null;
    if (!options.fresh && cached && cached.expires > Date.now()) return visible(cached.ticket);
    if ((retryAfter.get(key) ?? 0) > Date.now()) throw new Error('Ticket lookup temporarily unavailable');
    const existing = pending.get(key);
    if (existing) return visible(await existing);
    const request = (async () => {
      const path = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues/${id}`;
      const headers = new Headers({
        accept: 'application/vnd.github+json',
        authorization: `token ${token}`,
        'x-github-api-version': '2022-11-28',
      });
      if (cached?.etag) headers.set('if-none-match', cached.etag);
      const response = await fetcher(path, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 304 && cached?.etag) {
        cache.set(key, { ...cached, expires: Date.now() + 60_000 });
        return cached.ticket;
      }
      if (!response.ok) throw new Error(`Ticket lookup failed (${response.status})`);
      const etag = response.headers.get('etag');
      const row: unknown = await response.json();
      if (
        !row ||
        typeof row !== 'object' ||
        !('state' in row) ||
        !['open', 'closed'].includes(String(row.state)) ||
        'pull_request' in row ||
        ('number' in row && String(row.number) !== id) ||
        (row.state === 'closed' && (!('closed_at' in row) || !validClosedAt(row.closed_at))) ||
        (row.state === 'open' && 'closed_at' in row && row.closed_at != null) ||
        !('title' in row) ||
        typeof row.title !== 'string' ||
        !('labels' in row) ||
        !Array.isArray(row.labels)
      ) {
        cache.set(key, { expires: Date.now() + 60_000, ticket: null, etag });
        return null;
      }
      const labels: string[] = row.labels.flatMap((label: { name?: unknown }) =>
        typeof label?.name === 'string' ? [label.name] : [],
      );
      const ticket: TrackerTicket = {
        ticket: id,
        title: row.title,
        labels,
        closedAt: row.state === 'closed' && 'closed_at' in row ? (row.closed_at as string) : null,
        updatedAt: 'updated_at' in row && typeof row.updated_at === 'string' ? row.updated_at : null,
        outcome: 'state_reason' in row && row.state_reason === 'not_planned' ? 'Cancelled' : 'Closed',
        url: path.replace('api.github.com/repos/', 'github.com/'),
      };
      cache.set(key, { expires: Date.now() + 60_000, ticket, etag });
      return ticket;
    })();
    pending.set(key, request);
    try {
      const ticket = await request;
      retryAfter.delete(key);
      return visible(ticket);
    } catch (error) {
      retryAfter.set(key, Date.now() + 60_000);
      throw error;
    } finally {
      pending.delete(key);
    }
  };
}
