import { homedir } from 'node:os';

import { CommandError, UsageError, type GmCommand } from '../../command.js';
import { hostEnv, request } from '../publish/index.js';

type Message = { key: string; at: string; text: string };

/**
 * A worker's read of the app messages on its ticket (#3428). The ticket's comments carry only `ogm-msg:<key>`
 * pointers; the creator's words stay in the API, read here on the host with the internal token.
 */
export const command: GmCommand = {
  name: 'work messages',
  summary: "print the app's messages to a ticket, by key",
  usage: '<owner/name>#<issue> [--unread] [--api <url>] [--json]',
  example: 'work messages its-everdred/open-games#42',
  flags: {
    api: { type: 'string', help: 'API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' },
    unread: { type: 'boolean', help: 'only messages no worker has read yet, without marking them read' },
  },
  async run(ctx, args, flags) {
    const ref = args.length === 1 ? /^([\w.-]+\/[\w.-]+)#([1-9][0-9]*)$/u.exec(args[0]!) : null;
    if (!ref) throw new UsageError('one ticket is required as <owner/name>#<issue>', 'gm help work messages');
    const env = hostEnv(ctx, ctx.home ?? homedir());
    if (!env.OGM_INTERNAL_TOKEN) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in api.env');
    const api = (
      typeof flags.api === 'string' ? flags.api : env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : ''
    ).replace(/\/+$/, '');
    if (!api) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api');
    const query = new URLSearchParams({ repo: ref[1]!, issue: ref[2]!, ...(flags.unread ? { unread: '1' } : {}) });
    const result = await request(`${api}/internal/work/messages?${query}`, {
      headers: { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN },
      signal: AbortSignal.timeout(20_000),
    });
    if (result.status !== 200) throw new CommandError(`reading the ticket's messages failed (HTTP ${result.status})`);
    const { messages } = JSON.parse(result.body) as { messages: Message[] };
    if (ctx.json) ctx.out(JSON.stringify({ messages }));
    else for (const { key, at, text } of messages) ctx.out(`${key} ${at}\n${text}\n`);
    return 0;
  },
};
