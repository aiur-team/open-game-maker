import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

export type ChatWork = { jobs: string[]; tickets: string[] };

export function newChatWork(before: ChatWork, after: ChatWork) {
  const jobs = new Set(before.jobs);
  const tickets = new Set(before.tickets);
  return {
    jobs: after.jobs.filter((id) => !jobs.has(id)).length,
    tickets: after.tickets.filter((id) => !tickets.has(id)).length,
  };
}

/** Read every job state and the authoritative tracker, including issues that immediately closed. */
export async function chatWorkSnapshot(database: string, repos: readonly string[]): Promise<ChatWork> {
  const db = new DatabaseSync(database, { readOnly: true });
  let jobs: string[];
  try {
    jobs = db
      .prepare('SELECT id FROM jobs')
      .all()
      .map(({ id }) => String(id));
  } finally {
    db.close();
  }
  const tickets = await Promise.all(
    repos.map(async (repo) => {
      const { stdout } = await promisify(execFile)(
        'gh',
        [
          'api',
          '--method',
          'GET',
          '--paginate',
          `repos/${repo}/issues`,
          '-f',
          'state=all',
          '-f',
          'per_page=100',
          '--jq',
          '.[] | select(has("pull_request") | not) | .number',
        ],
        { timeout: 30_000, maxBuffer: 1_000_000 },
      ).catch(() => {
        throw new Error('could not read the isolated tracker issue IDs');
      });
      return stdout
        .split(/\s+/u)
        .filter(Boolean)
        .map((id) => `${repo}#${id}`);
    }),
  );
  return { jobs, tickets: tickets.flat() };
}
