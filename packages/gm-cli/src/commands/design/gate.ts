import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { workspaceRoot } from '../../outbox.js';
import { designGate } from '../../look/design-gate.js';
import { labelsFor } from '../../skills/catalog.js';

type Issue = { labels?: (string | { name?: string })[]; body?: string | null };

export const command: GmCommand = {
  name: 'design gate',
  summary: 'hold a ticket that claims an approved design until its exported design source is in the repository',
  usage: '<ticket> [--repo <owner/name>] [--issue <issue.json>]',
  example: 'design gate 1410 --repo its-everdred/open-games',
  flags: {
    repo: { type: 'string', help: 'GitHub repository of the ticket (default: the current one)' },
    issue: { type: 'string', help: 'read labels and body from this JSON file instead of GitHub' },
  },
  async run(ctx, args, flags) {
    const ticket = args[0];
    if (args.length !== 1 || !/^[1-9]\d*$/.test(ticket ?? ''))
      throw new UsageError('provide one ticket number', 'gm help design gate');
    let issue: Issue;
    if (typeof flags.issue === 'string')
      issue = JSON.parse(readFileSync(resolve(ctx.cwd, flags.issue), 'utf8')) as Issue;
    else
      try {
        const repo = typeof flags.repo === 'string' ? ['--repo', flags.repo] : [];
        issue = JSON.parse(
          execFileSync('gh', ['issue', 'view', ticket!, ...repo, '--json', 'labels,body'], {
            cwd: ctx.cwd,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
          }),
        ) as Issue;
      } catch {
        throw new CommandError(`could not read ticket ${ticket} from GitHub`);
      }
    const named = (issue.labels ?? []).map((label) => (typeof label === 'string' ? label : (label.name ?? '')));
    const labels = labelsFor(ctx.cwd, ctx.skillsDir, named);
    const result = designGate(workspaceRoot(ctx.cwd), labels, issue.body ?? '');
    if (ctx.json) ctx.out(JSON.stringify({ ticket: Number(ticket), ...result }));
    else if (!result.applies) ctx.out(`design gate: ticket ${ticket} claims no approved design; not gated`);
    else if (result.ok) ctx.out(`design gate: ticket ${ticket} pass (${result.sources.join(', ')})`);
    else ctx.err(`design gate: ticket ${ticket} held: ${result.reason}`);
    return !result.applies || result.ok ? EXIT.ok : EXIT.failed;
  },
};
