import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { EXTERNAL_WORKER_LABEL } from '@ogm/contracts';

import { UsageError, type GmCommand, type GmContext } from '../../command.js';
import { workJsonLines, workRead } from '../../work-io.js';
import { progressAsk } from '../../work-progress-api.js';

/** The fleet tick's queue kinds and the repositories app-filed work lands in. */
const DEFAULT_REPOS = ['og=its-everdred/open-games', 'core=its-everdred/open-game-maker'];
const LIVE = new Set(['in-progress', 'rework', 'ci-wait', 'human-review', 'merging']);
const COMMENT_BODIES = '.[] | select(.author_association | IN("OWNER", "MEMBER", "COLLABORATOR")) | .body | tojson';
const MARKER = /<!-- ogm-msg:([A-Za-z0-9_.:-]{1,128}) -->/;
const DELIVERED_LIMIT = 5_000;
// GitHub's issue list can lag a comment posted moments before this run, so each run looks a little further back.
const LIST_LAG_MS = 120_000;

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
// Message text never reaches GitHub or the queue file: the note names where the worker reads it on the host.
const note = (repo: string, issue: number, keys: string[]) =>
  `New messages from the app (${keys.join(', ')}): read them with gm work messages ${repo}#${issue}`;

// App-filed work, plus every ticket that changed since the last run: an answer from an in-app review card (#3441) is an
// app message on a ticket the app may not have filed, whose worker may be waiting in review or still at work.
async function openIssues(ctx: GmContext, repo: string, changed: boolean, since?: string): Promise<Issue[]> {
  const jq = '.[] | {number, labels: [.labels[].name], updated_at, comments, pull: (.pull_request != null)}';
  const page = 'state=open&sort=created&direction=asc&per_page=100';
  const issues = new Map<number, Issue>();
  for (const query of [`labels=source:app&${page}`, ...(changed ? [`${page}${since ? `&since=${since}` : ''}`] : [])]) {
    const listed = await workRead(ctx, 'gh', ['api', '--paginate', '--jq', jq, `repos/${repo}/issues?${query}`]);
    for (const issue of workJsonLines<Issue>(listed)) if (!issues.has(issue.number)) issues.set(issue.number, issue);
  }
  return [...issues.values()];
}

// Anyone can comment on a public ticket, so only a collaborator's marker, as the API's account is, counts as a message.
async function messageKeys(ctx: GmContext, repo: string, issue: number): Promise<string[]> {
  const url = `repos/${repo}/issues/${issue}/comments?per_page=100`;
  const bodies = workJsonLines<string>(await workRead(ctx, 'gh', ['api', '--paginate', '--jq', COMMENT_BODIES, url]));
  return bodies.flatMap((body) => MARKER.exec(body)?.[1] ?? []);
}

/** An admin stopped the agents (#3721); the API writes the file. One that cannot be read counts as stopped. */
function agentsStopped(ctx: GmContext): boolean {
  const path = ctx.env?.OGM_COST_STOPS_FILE || join(ctx.home ?? homedir(), '.local', 'share', 'ogm', 'cost-stops.json');
  try {
    return (JSON.parse(readFileSync(path, 'utf8')) as { stopped: string[] }).stopped.includes('agents');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/**
 * Launcher intake for app-filed work (#3428): prints one fleet queue line per open `source:app` + `agent:todo`
 * issue, oldest first, and a `--resume --note` line when a worker's ticket, whoever filed it, has new
 * `ogm-msg` comments.
 */
export const command: GmCommand = {
  name: 'work ingest',
  summary: 'print fleet queue lines for app-filed work and new app messages',
  usage: '(--state <file> | --ready-only) [--repo <kind>=<owner/name>]...',
  example: 'work ingest --state ~/.local/state/ogm/work-ingest.json',
  flags: {
    state: { type: 'string', help: 'JSON file remembering delivered messages between runs' },
    'ready-only': { type: 'boolean', help: 'list ready app issues without reading or recording messages' },
    repo: { type: 'string', multiple: true, help: 'queue kind and repository, e.g. og=owner/games; repeat' },
  },
  async run(ctx, args, flags) {
    const readyOnly = flags['ready-only'] === true;
    const repos = ((flags.repo as string[] | undefined)?.length ? (flags.repo as string[]) : DEFAULT_REPOS).map(
      (entry) => /^([a-z]+)=([\w.-]+\/[\w.-]+)$/.exec(entry),
    );
    if (args.length || (!readyOnly && typeof flags.state !== 'string') || repos.some((match) => !match))
      throw new UsageError(
        '--state <file> or --ready-only is required; --repo takes <kind>=<owner/name>',
        'gm help work ingest',
      );
    /* Nothing starts, and no message counts as delivered, so all of it is found once the agents are back. */
    if (agentsStopped(ctx)) {
      if (ctx.json) ctx.out(JSON.stringify({ lines: [] }));
      return 0;
    }
    const path = !readyOnly && typeof flags.state === 'string' ? resolve(ctx.cwd, flags.state) : null;
    const state: State = path ? readState(path) : { delivered: [] };
    const delivered = new Set(state.delivered);
    const since = new Date(Date.now() - LIST_LAG_MS).toISOString();
    const lines: string[] = [];
    for (const [, kind, repo] of repos as RegExpExecArray[]) {
      for (const issue of await openIssues(ctx, repo!, !readyOnly, state.lastRun)) {
        if (issue.pull) continue;
        const labels = issue.labels.map((label) => label.toLowerCase());
        const states = labels.filter((label) => label.startsWith('agent:')).map((label) => label.slice(6));
        /* An agent from outside has it or is to take it, and reads the messages itself (#4697). */
        if (labels.includes(EXTERNAL_WORKER_LABEL)) continue;
        if (
          labels.some((label) => label === 'hold' || label.startsWith('hold:') || label.startsWith('pc:')) ||
          states.some((s) => s.startsWith('paused'))
        )
          continue;
        // Only app-filed work is queued from here; any other ticket is only ever resumed with its messages.
        const queued =
          labels.includes('source:app') &&
          states.includes('todo') &&
          states.every((s) => s === 'todo' || s === 'queued');
        if (readyOnly) {
          if (queued) lines.push(`${kind} ${issue.number}`);
          continue;
        }
        const changed = !state.lastRun || issue.updated_at >= state.lastRun;
        const fresh =
          issue.comments > 0 && (queued || (changed && states.some((s) => LIVE.has(s))))
            ? (await messageKeys(ctx, repo!, issue.number)).filter(
                (key) => !delivered.has(`${repo}#${issue.number}:${key}`),
              )
            : [];
        // A launch reads every comment on the ticket, so messages posted before it ride along with the launch.
        for (const key of fresh) delivered.add(`${repo}#${issue.number}:${key}`);
        if (queued) lines.push(`${kind} ${issue.number}`);
        else if (fresh.length) {
          /* The question rides on a resume that happens anyway, so it never costs a turn of its own (#3934). */
          const working = states.some((s) => s === 'in-progress' || s === 'rework') && !states.includes('human-review');
          const ask = working ? await progressAsk(ctx, repo!, issue.number) : '';
          lines.push(`${kind} ${issue.number} --resume --note ${quote(note(repo!, issue.number, fresh) + ask)}`);
        }
      }
    }
    if (path) {
      const next: State = { lastRun: since, delivered: [...delivered].slice(-DELIVERED_LIMIT) };
      writeFileSync(`${path}.new`, `${JSON.stringify(next, null, 1)}\n`);
      renameSync(`${path}.new`, path);
    }
    if (ctx.json) ctx.out(JSON.stringify({ lines }));
    else for (const line of lines) ctx.out(line);
    return 0;
  },
};
