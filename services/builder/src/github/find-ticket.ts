import { record, splitRepo } from './blockers.js';
import type { FoundIssue } from './issues.js';

type Call = (route: string, parameters: Record<string, unknown>) => Promise<{ data: unknown }>;

/** The issue a job filed for one step of its plan, found by the markers in its body. */
export async function findByMarkers(call: Call, repo: string, jobId: string, key: string): Promise<FoundIssue | null> {
  const { owner, name } = splitRepo(repo);
  const marker = `gm-job:${jobId} gm-ticket:${key} `;
  // A long plan has more issues than one page holds, and one filed twice would be a second ticket.
  for (let page = 1; ; page += 1) {
    const { data } = await call('GET /repos/{owner}/{repo}/issues', {
      owner,
      repo: name,
      labels: `feature:gm-${jobId}`,
      state: 'all',
      per_page: 100,
      ...(page > 1 ? { page } : {}),
    });
    if (!Array.isArray(data)) return null;
    for (const { number, body, html_url: url, labels } of data.map(record)) {
      if (typeof number !== 'number' || typeof body !== 'string' || !body.includes(marker)) continue;
      return { number, url: typeof url === 'string' ? url : '', labels: labelNames(labels) };
    }
    if (data.length < 100) return null;
  }
}

export function labelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((label) => {
    if (typeof label === 'string') return [label];
    const name = record(label).name;
    return typeof name === 'string' ? [name] : [];
  });
}
