type Call = (route: string, parameters: Record<string, unknown>) => Promise<{ data: unknown }>;

export function splitRepo(repo: string): { owner: string; name: string } {
  const match = /^([^/]+)\/([^/]+)$/.exec(repo);
  if (!match) throw new TypeError(`Invalid GitHub repository: ${repo}`);
  return { owner: match[1]!, name: match[2]! };
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export async function blocker(call: Call, repo: string, number: number) {
  const parts = splitRepo(repo);
  const value = record(
    (
      await call('GET /repos/{owner}/{repo}/issues/{issue_number}', {
        owner: parts.owner,
        repo: parts.name,
        issue_number: number,
      })
    ).data,
  );
  if (typeof value.id !== 'number' || !Number.isSafeInteger(value.id)) throw new Error('invalid blocker issue');
  return { id: value.id, state: value.state };
}

async function blockers(call: Call, repo: string, issueNumber: number): Promise<Record<string, unknown>[]> {
  const parts = splitRepo(repo);
  const result = await call('GET /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by', {
    owner: parts.owner,
    repo: parts.name,
    issue_number: issueNumber,
    per_page: 100,
    headers: { 'X-GitHub-Api-Version': '2026-03-10' },
  });
  if (!Array.isArray(result.data)) throw new Error('invalid blocker response');
  return result.data.map(record);
}

export async function containsBlocker(call: Call, repo: string, issueNumber: number, id: number): Promise<boolean> {
  return (await blockers(call, repo, issueNumber)).some((item) => item.id === id);
}

/** The numbers of the blockers that are issues of `repo`; one elsewhere can have the same number. */
export async function blockerNumbers(call: Call, repo: string, issueNumber: number): Promise<number[]> {
  const home = `/repos/${repo}`.toLowerCase();
  return (await blockers(call, repo, issueNumber)).flatMap(({ number, repository_url: url }) =>
    typeof number === 'number' && typeof url === 'string' && url.toLowerCase().endsWith(home) ? [number] : [],
  );
}
