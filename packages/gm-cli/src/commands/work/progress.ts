import { readFileSync } from 'node:fs';

import { CommandError, UsageError, type GmCommand } from '../../command.js';
import { progressRequest } from '../../work-progress-api.js';
import { checkoutTicket, turnEnd } from '../../work-progress-turn-end.js';

type Missing = { repo: string; issue: number; agent: string; step: string; error: string; at: string };

/** An agent's report of how far its ticket is (#3934), and the hourly check's list of tickets with no number. */
export const command: GmCommand = {
  name: 'work progress',
  summary: "report a ticket's progress in percent, or list the tickets with no number",
  usage:
    '[<owner/name>#<issue>] (<percent> <reason> | --failed <step> --error <text>) [--agent <name>] | --missing [--api <url>] | [<owner/name>#<issue>] --turn-end [--agent <name>]',
  example: 'work progress its-everdred/open-games#42 40 "built, not tested"',
  flags: {
    failed: { type: 'string', help: 'the step at which no percent could be had' },
    error: { type: 'string', help: 'with --failed, what went wrong' },
    agent: { type: 'string', help: 'who is reporting: worker (default) or executor' },
    missing: { type: 'boolean', help: 'list tickets with no number: agent, step and error' },
    'turn-end': { type: 'boolean', help: "an agent's Stop hook: ask for a report when none came for ten minutes" },
    api: { type: 'string', help: 'API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' },
  },
  async run(ctx, args, flags) {
    const api = typeof flags.api === 'string' ? flags.api : undefined;
    const send = async (path: string, body?: unknown) => {
      const result = await progressRequest(ctx, path, body, api);
      if (result.status !== 200) throw new CommandError(`progress request failed (HTTP ${result.status})`);
      return result.body;
    };
    if (flags.missing === true) {
      const { missing } = JSON.parse(await send('/missing')) as { missing: Missing[] };
      if (ctx.json) ctx.out(JSON.stringify({ missing }));
      else
        for (const { repo, issue, agent, step, error, at } of missing)
          ctx.out(`${repo}#${issue} agent=${agent} step=${step} error=${error} at=${at}`);
      return 0;
    }
    const usage = (message: string) => new UsageError(message, 'gm help work progress');
    const ref = /^([\w.-]+\/[\w.-]+)#([1-9][0-9]*)$/u.exec(args[0] ?? '');
    if (flags['turn-end'] === true) {
      const event = JSON.parse(readFileSync(0, 'utf8') || '{}') as { stop_hook_active?: boolean };
      const ticket = ref ? { repo: ref[1]!, issue: Number(ref[2]) } : undefined;
      const answer = await turnEnd(ctx, event, ticket, typeof flags.agent === 'string' ? flags.agent : undefined);
      if (answer) ctx.out(JSON.stringify(answer));
      return 0;
    }
    // Without a ticket, the checkout's own: the one the ticket body's first call needs no number for (#5195).
    const named = ref ? { repo: ref[1]!, issue: Number(ref[2]) } : await checkoutTicket(ctx).catch(() => null);
    if (!named) throw usage("one ticket is required as <owner/name>#<issue>, or run it in the ticket's checkout");
    const [percent, ...words] = ref ? args.slice(1) : args;
    const agent = typeof flags.agent === 'string' ? { agent: flags.agent } : {};
    const ticket = { ...named, ...agent };
    if (typeof flags.failed === 'string') {
      if (typeof flags.error !== 'string') throw usage('--failed needs --error <text>');
      await send('', { ...ticket, failed: { step: flags.failed, error: flags.error } });
      return 0;
    }
    const reason = words.join(' ').trim();
    if (!/^(100|[1-9]?[0-9])$/u.test(percent ?? '') || !reason)
      throw usage('a percent from 0 to 100 and the reason for it are required');
    await send('', { ...ticket, percent: Number(percent), reason });
    ctx.out(`reported ${percent}%`);
    return 0;
  },
};
