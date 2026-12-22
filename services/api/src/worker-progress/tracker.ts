export type Repository = { owner: string; name: string };
export type TrackerTicket = {
  ticket: string;
  title: string;
  labels: string[];
  closedAt: string | null;
  updatedAt: string | null;
  outcome: string;
  url: string;
};
export type TrackerSnapshot = { tickets: TrackerTicket[]; stale: boolean };
export type IssueRow = Record<string, unknown>;

/** GitHub refused a list. Its rate limits say when to come back. */
export class TrackerError extends Error {
  override readonly name = 'TrackerError';
  readonly retryAt: number | undefined;
  constructor(
    readonly status: number,
    headers: Headers,
  ) {
    super(`Ticket request failed (${status})`);
    const wait = Number(headers.get('retry-after'));
    const reset = headers.get('x-ratelimit-remaining') === '0' ? Number(headers.get('x-ratelimit-reset')) : 0;
    this.retryAt = wait > 0 ? Date.now() + wait * 1000 : reset > 0 ? reset * 1000 : undefined;
  }
}

/**
 * Every issue and pull request that a query lists, page by page. With the `etag` of an earlier answer to the same
 * query it lists nothing while nothing changed, which GitHub does not count against the rate limit.
 */
export async function listIssues(
  { token, fetcher }: { token: string; fetcher: typeof fetch },
  repo: Repository,
  query: string,
  etag: string | null = null,
): Promise<{ rows: IssueRow[]; etag: string | null }> {
  const path = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues`;
  const rows: IssueRow[] = [];
  let answered: string | null = null;
  for (let page = 1; ; page += 1) {
    const known = page === 1 ? etag : null;
    const response = await fetcher(`${path}?${query}&per_page=100&page=${page}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `token ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(known ? { 'if-none-match': known } : {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (known && response.status === 304) return { rows, etag };
    if (!response.ok) throw new TrackerError(response.status, response.headers);
    const listed: unknown = await response.json();
    if (!Array.isArray(listed)) throw new Error('Invalid ticket response');
    if (page === 1) answered = response.headers.get('etag');
    rows.push(...listed.filter((row): row is IssueRow => Boolean(row) && typeof row === 'object'));
    if (listed.length < 100) return { rows, etag: answered };
  }
}

export const issueUrl = (repo: Repository, ticket: string) =>
  `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues/${ticket}`;

/** A listed issue as a ticket; null for a pull request, which GitHub lists among the issues. */
export function trackerTicket(repo: Repository, row: IssueRow): TrackerTicket | null {
  if (row.pull_request || !Number.isInteger(row.number) || typeof row.title !== 'string') return null;
  const labels: string[] = Array.isArray(row.labels)
    ? row.labels.flatMap((label: { name?: unknown }) => (typeof label?.name === 'string' ? [label.name] : []))
    : [];
  return {
    ticket: String(row.number),
    title: row.title,
    labels,
    closedAt: typeof row.closed_at === 'string' ? row.closed_at : null,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
    outcome:
      row.state_reason === 'not_planned' || row.state_reason === 'duplicate'
        ? 'Cancelled'
        : row.state_reason === 'completed'
          ? 'Completed'
          : 'Closed',
    url: issueUrl(repo, String(row.number)),
  };
}

/**
 * Reads a repository's tickets. Open ones are cached for a minute, one shared snapshot for every game and browser.
 * Closed ones come from `closed`, a stored copy (closed-tickets.ts): there are too many to read in a request. With
 * `lastGood` that copy is not checked first, however old it is.
 */
export function createTrackerReader(
  token: string,
  closed: (repo: Repository, options?: { lastGood?: boolean }) => Promise<TrackerSnapshot>,
  fetcher: typeof fetch = globalThis.fetch,
) {
  const cache = new Map<string, { expires: number; tickets: TrackerTicket[]; stale: boolean }>();
  const retryAfter = new Map<string, number>();
  const pending = new Map<string, Promise<TrackerTicket[]>>();
  return async (
    repo: Repository,
    state: 'open' | 'closed',
    options?: { lastGood?: boolean },
  ): Promise<TrackerSnapshot> => {
    const key = `${repo.owner}/${repo.name}`;
    const cached = cache.get(key);
    const current = cached && cached.expires > Date.now() ? cached : undefined;
    if (state === 'closed') {
      const { tickets, stale } = await closed(repo, options);
      // A ticket that the newer open list holds was reopened after an old copy was read.
      const open = new Set(stale && current && !current.stale ? current.tickets.map(({ ticket }) => ticket) : []);
      return { tickets: tickets.filter(({ ticket }) => !open.has(ticket)), stale };
    }
    if (current) return { tickets: current.tickets, stale: current.stale };
    if ((retryAfter.get(key) ?? 0) > Date.now()) {
      if (cached) return { tickets: cached.tickets, stale: true };
      throw new Error('Ticket tracker temporarily unavailable');
    }
    const existing = pending.get(key);
    if (existing) {
      try {
        return { tickets: await existing, stale: false };
      } catch (error) {
        if (cached) return { tickets: cached.tickets, stale: true };
        throw error;
      }
    }
    const request = (async () => {
      const { rows } = await listIssues({ token, fetcher }, repo, 'state=open');
      const tickets = rows.flatMap((row) => trackerTicket(repo, row) ?? []);
      cache.set(key, { expires: Date.now() + 60_000, tickets, stale: false });
      retryAfter.delete(key);
      return tickets;
    })();
    pending.set(key, request);
    try {
      return { tickets: await request, stale: false };
    } catch (error) {
      // Existing scoped callers may keep the last verified snapshot on a transient tracker failure.
      retryAfter.set(key, Date.now() + 60_000);
      if (cached) {
        cache.set(key, { ...cached, expires: Date.now() + 60_000, stale: true });
        return { tickets: cached.tickets, stale: true };
      }
      throw error;
    } finally {
      pending.delete(key);
    }
  };
}
