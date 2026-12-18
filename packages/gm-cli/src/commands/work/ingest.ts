import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { UsageError, type GmCommand, type GmContext } from '../../command.js';
import { workJsonLines, workRead } from '../../work-io.js';

/** The fleet tick's queue kinds and the repositories app-filed work lands in. */
const DEFAULT_REPOS = ['og=its-everdred/open-games', 'core=its-everdred/open-game-maker'];
const LIVE = new Set(['in-progress', 'rework', 'ci-wait', 'human-review', 'merging']);
const MARKER = /<!-- ogm-msg:([A-Za-z0-9_.:-]{1,128}) -->/;
const NOTE_LIMIT = 2_000;
const DELIVERED_LIMIT = 5_000;

type Issue = { number: number; labels: string[]; updated_at: string; comments: number; pull: boolean };
type State = { lastRun?: string; delivered: string[] };

function readState(path: string): State {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<State>;
    return { ...(value.lastRun ? { lastRun: value.lastRun } : {}), delivered: value.delivered ?? [] };
  } catch {
    return { delivered: [] };
  }
}

// A queue line is split with POSIX shell rules (Python's shlex); single quotes keep the note one literal word.
const quote = (text: string) => `'${text.replaceAll("'", `'"'"'`)}'`;

async function openIssues(ctx: GmContext, repo: string): Promise<Issue[]> {
  const jq = '.[] | {number, labels: [.labels[].name], updated_at, comments, pull: (.pull_request != null)}';
  const url = `repos/${repo}/issues?labels=source:app&state=open&sort=created&direction=asc&per_page=100`;
  return workJsonLines<Issue>(await workRead(ctx, 'gh', ['api', '--paginate', '--jq', jq, url]));
}

async function messages(ctx: GmContext, repo: string, issue: number): Promise<{ key: string; text: string }[]> {
  const url = `repos/${repo}/issues/${issue}/comments?per_page=100`;
  const bodies = workJsonLines<string>(await workRead(ctx, 'gh', ['api', '--paginate', '--jq', '.[].body', url]));
  return bodies.flatMap((body) => {
    const key = MARKER.exec(body)?.[1];
    return key ? [{ key, text: body.replace(MARKER, '').trim() }] : [];
  });
}

/**
 * Launcher intake for app-filed work (#3428): prints one fleet queue line per open `source:app` + `agent:todo`
 * issue, oldest first, and a `--resume --note` line when a worker's ticket has new `ogm-msg` comments.
 */
export const command: GmCommand = {
  name: 'work ingest',
  summary: 'print fleet queue lines for app-filed work and new app messages',
  usage: '--state <file> [--repo <kind>=<owner/name>]...',
  example: 'work ingest --state ~/.local/state/ogm/work-ingest.json',
  flags: {
    state: { type: 'string', help: 'JSON file remembering delivered messages between runs' },
    repo: { type: 'string', multiple: true, help: 'queue kind and repository, e.g. og=owner/games; repeat' },
  },
  async run(ctx, args, flags) {
    const repos = ((flags.repo as string[] | undefined)?.length ? (flags.repo as string[]) : DEFAULT_REPOS).map(
      (entry) => /^([a-z]+)=([\w.-]+\/[\w.-]+)$/.exec(entry),
    );
    if (args.length || typeof flags.state !== 'string' || repos.some((match) => !match))
      throw new UsageError('--state <file> is required; --repo takes <kind>=<owner/name>', 'gm help work ingest');
    const path = resolve(ctx.cwd, flags.state);
    const state = readState(path);
    const delivered = new Set(state.delivered);
    const startedAt = new Date().toISOString();
    const lines: string[] = [];
    for (const [, kind, repo] of repos as RegExpExecArray[]) {
      for (const issue of await openIssues(ctx, repo!)) {
        if (issue.pull) continue;
        const labels = issue.labels.map((label) => label.toLowerCase());
        const states = labels.filter((label) => label.startsWith('agent:')).map((label) => label.slice(6));
        if (labels.some((label) => label.startsWith('hold:')) || states.some((s) => s.startsWith('paused'))) continue;
        const queued = states.includes('todo') && !states.some((s) => LIVE.has(s));
        const changed = !state.lastRun || issue.updated_at >= state.lastRun;
        const fresh =
          issue.comments > 0 && (queued || (changed && states.some((s) => LIVE.has(s))))
            ? (await messages(ctx, repo!, issue.number)).filter(
                ({ key }) => !delivered.has(`${repo}#${issue.number}:${key}`),
              )
            : [];
        // A launch reads every comment on the ticket, so messages posted before it ride along with the launch.
        for (const { key } of fresh) delivered.add(`${repo}#${issue.number}:${key}`);
        if (queued) lines.push(`${kind} ${issue.number}`);
        else if (fresh.length) {
          const note = fresh
            .map(({ text }) => text.replace(/\s+/g, ' '))
            .join(' / ')
            .slice(0, NOTE_LIMIT);
          lines.push(`${kind} ${issue.number} --resume --note ${quote(`Message from the app: ${note}`)}`);
        }
      }
    }
    const next: State = { lastRun: startedAt, delivered: [...delivered].slice(-DELIVERED_LIMIT) };
    writeFileSync(`${path}.new`, `${JSON.stringify(next, null, 1)}\n`);
    renameSync(`${path}.new`, path);
    if (ctx.json) ctx.out(JSON.stringify({ lines }));
    else for (const line of lines) ctx.out(line);
    return 0;
  },
};
