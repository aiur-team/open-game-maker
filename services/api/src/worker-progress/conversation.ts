import { HttpError } from '../app/errors.js';

type Repository = { owner: string; name: string };

// Include the worker's issue comments as well as explicitly shared creator comments.
export function createTicketConversationReader(token: string, fetcher: typeof fetch = globalThis.fetch) {
  return async (repo: Repository, ticket: string, slugs: string[], owned: boolean) => {
    if (!/^[1-9]\d*$/.test(ticket)) throw new HttpError(404, 'invalid_ticket');
    const path = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues/${ticket}`;
    const headers = {
      accept: 'application/vnd.github+json',
      authorization: `token ${token}`,
      'x-github-api-version': '2022-11-28',
    };
    const readJson = async (url: string, unavailable: string): Promise<unknown> => {
      try {
        const response = await fetcher(url, { headers, signal: AbortSignal.timeout(15_000) });
        if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
        return await response.json();
      } catch {
        throw new HttpError(503, unavailable);
      }
    };
    const issue = await readJson(path, 'ticket_scope_unavailable');
    if (!issue || typeof issue !== 'object' || !('labels' in issue) || !Array.isArray(issue.labels))
      throw new HttpError(503, 'ticket_scope_unavailable');
    const games = issue.labels.flatMap((label: { name?: unknown }) =>
      typeof label?.name === 'string' && label.name.startsWith('game:') ? [label.name.slice(5)] : [],
    );
    if (!(games.length === 1 ? slugs.includes(games[0]!) : games.length === 0 && owned))
      throw new HttpError(404, 'ticket_not_found');
    const messages: { id?: string; text: string; at?: string }[] = [];
    for (let page = 1; ; page += 1) {
      const rows = await readJson(`${path}/comments?per_page=100&page=${page}`, 'ticket_conversation_unavailable');
      if (!Array.isArray(rows)) throw new HttpError(503, 'ticket_conversation_unavailable');
      for (const row of rows) {
        if (typeof row?.body !== 'string' || !row.body.trim()) continue;
        const shared = /<!--\s*gm:creator-visible\s*-->/i.test(row.body);
        const agent = /<!--\s*aiur:agent-authored\s*-->/i.test(row.body) || /^## Agent Workpad\s*$/m.test(row.body);
        if (!shared && !(agent && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(row.author_association))) continue;
        messages.push({
          ...(typeof row.id === 'number' || typeof row.id === 'string' ? { id: `comment:${row.id}` } : {}),
          text: row.body.replace(/<!--\s*(?:gm:creator-visible|aiur:agent-authored)\s*-->/gi, '').trim(),
          ...(typeof row.updated_at === 'string'
            ? { at: row.updated_at }
            : typeof row.created_at === 'string'
              ? { at: row.created_at }
              : {}),
        });
      }
      if (rows.length < 100) break;
    }
    return messages;
  };
}
