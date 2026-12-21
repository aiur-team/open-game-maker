import type { GitHubRequest } from './qa-new-game-folder-github.js';

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('invalid GitHub response');
  return value as Record<string, unknown>;
}

/** Read all open pulls and closed pulls cross-referenced from known QA issues. */
export async function qaPullCandidates(root: string, knownIssues: number[], request: GitHubRequest) {
  const pulls: Record<string, unknown>[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const list = await request('GET', `${root}/pulls?state=open&per_page=100&page=${page}`);
    if (!Array.isArray(list) || list.length > 100) throw new Error('invalid GitHub pull list');
    pulls.push(...list.map(object));
    if (list.length < 100) break;
    if (page === 20) throw new Error('GitHub pull list exceeds the safety limit');
  }
  // Closed pulls are recovered through the known issue's timeline, not by scanning repository history.
  const seen = new Set(pulls.map((pull) => pull.number));
  for (const issue of knownIssues) {
    for (let page = 1; page <= 20; page += 1) {
      const events = await request('GET', `${root}/issues/${issue}/timeline?per_page=100&page=${page}`);
      if (!Array.isArray(events) || events.length > 100) throw new Error('invalid QA issue timeline');
      for (const value of events) {
        const event = object(value);
        if (event.event !== 'cross-referenced' || !event.source) continue;
        const source = object(event.source);
        if (!source.issue) continue;
        const referenced = object(source.issue);
        if (
          !referenced.pull_request ||
          typeof referenced.number !== 'number' ||
          !Number.isSafeInteger(referenced.number)
        )
          continue;
        const pullRequest = object(referenced.pull_request);
        if (typeof pullRequest.url !== 'string') throw new Error('invalid QA issue cross-reference');
        let url: URL;
        try {
          url = new URL(pullRequest.url);
        } catch (error) {
          throw new Error('invalid QA issue cross-reference', { cause: error });
        }
        if (
          url.protocol !== 'https:' ||
          url.hostname !== 'api.github.com' ||
          url.pathname.toLowerCase() !== `${root}/pulls/${referenced.number}`.toLowerCase()
        )
          continue;
        if (seen.has(referenced.number)) continue;
        seen.add(referenced.number);
        const pull = object(await request('GET', `${root}/pulls/${referenced.number}`));
        if (pull.state === 'closed') pulls.push(pull);
      }
      if (events.length < 100) break;
      if (page === 20) throw new Error('QA issue timeline exceeds the safety limit');
    }
  }
  return pulls;
}
