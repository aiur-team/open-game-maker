import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Run } from './sources.ts';

const TTL_MS = 4 * 60_000;
type Entry = { at: number; output: string };

function repoArgument(args: string[]): string | undefined {
  const index = args.indexOf('--repo');
  return index < 0 ? undefined : args[index + 1];
}

function requestTicket(args: string[]): [string, number] | undefined {
  const repo = repoArgument(args);
  if (repo && args[0] === 'issue' && args[1] === 'view') return [repo, Number(args[2])];
  if (repo && args[0] === 'pr' && args[1] === 'list') {
    const search = args[args.indexOf('--search') + 1];
    const ticket = /^#(\d+) in:body$/u.exec(search ?? '')?.[1];
    if (ticket) return [repo, Number(ticket)];
  }
  if (args[0] === 'api') {
    const event = /^repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/events\?/u.exec(args[1] ?? '');
    if (event) return [event[1]!, Number(event[2])];
  }
  return undefined;
}

/** Keep the label list fresh each tick. Unchanged issues reuse recent successful detail and PR reads. */
export function cachedReviewReads(state: string, run: Run, now = Date.now) {
  const file = join(state, 'github-review-reads.json');
  let previous: Record<string, Entry> = {};
  try {
    if (existsSync(file)) {
      const value = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) previous = value as Record<string, Entry>;
    }
  } catch {
    // A damaged optional cache must not prevent discovery.
  }
  const next: Record<string, Entry> = {};
  const versions = new Map<string, string>();
  const identity = (program: string, cwd: string, repo: string, ticket: number) =>
    JSON.stringify([program, cwd, repo.toLowerCase(), ticket]);
  const read: Run = (program, args, cwd) => {
    const repo = repoArgument(args);
    if (repo && args[0] === 'issue' && args[1] === 'list') {
      const output = run(program, args, cwd);
      const issues = JSON.parse(output) as { number: number; updatedAt: string }[];
      for (const issue of issues) {
        versions.set(identity(program, cwd, repo, issue.number), issue.updatedAt);
      }
      return output;
    }
    const ticket = requestTicket(args);
    const version = ticket && versions.get(identity(program, cwd, ...ticket));
    if (!version) return run(program, args, cwd);
    const key = JSON.stringify([program, cwd, args, version]);
    const cached = next[key] ?? previous[key];
    const age = cached ? now() - cached.at : Infinity;
    if (cached && typeof cached.output === 'string' && age >= 0 && age < TTL_MS) {
      next[key] = cached;
      return cached.output;
    }
    const output = run(program, args, cwd);
    JSON.parse(output); // Never persist a malformed or unsuccessful result.
    next[key] = { at: now(), output };
    return output;
  };
  const save = () => {
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    renameSync(temporary, file);
  };
  return { read, save };
}
