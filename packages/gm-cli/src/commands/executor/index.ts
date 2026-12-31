import { homedir } from 'node:os';

import { CommandError, UsageError, type GmCommand } from '../../command.js';
import { hostEnv, request } from '../publish/index.js';

type Waiting = { pos: number; created_at: string; text: string; context: string | null; attachments: string[] };

type Call = { method: string; path: string; body?: object };

function callFor(args: string[]): Call {
  const [action, ...rest] = args;
  const last = rest.at(-1)?.trim();
  if (action === 'waiting' && rest.length === 0) return { method: 'GET', path: '/waiting' };
  if (action === 'answer' && rest.length === 2 && last && /^[1-9][0-9]{0,14}$/u.test(rest[0]!))
    return { method: 'POST', path: '/messages', body: { text: last, reply_to: Number(rest[0]) } };
  if (action === 'status' && rest.length === 1 && last) return { method: 'PUT', path: '/status', body: { text: last } };
  throw new UsageError('waiting, answer <number> "<text>" or status "<text>" is required', 'gm help executor');
}

/** The coordinator's side of the owner's Executor chat (#3955), over the local API with the internal token. */
export const command: GmCommand = {
  name: 'executor',
  summary: "list and answer the owner's waiting Executor messages, or say what is being worked on",
  usage: 'waiting | answer <number> "<text>" | status "<text>" [--api <url>] [--json]',
  example: 'executor answer 12 "The lobby fix is in."',
  flags: { api: { type: 'string', help: 'API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' } },
  async run(ctx, args, flags) {
    const { method, path, body } = callFor(args);
    const env = hostEnv(ctx, ctx.home ?? homedir());
    if (!env.OGM_INTERNAL_TOKEN) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in api.env');
    const api = (
      typeof flags.api === 'string' ? flags.api : env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : ''
    ).replace(/\/+$/, '');
    if (!api) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api');
    const result = await request(`${api}/internal/executor-thread${path}`, {
      method,
      headers: { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (args[0] === 'answer' && result.status === 404) throw new CommandError(`there is no message ${args[1]}`);
    if (result.status >= 300) throw new CommandError(`gm executor ${args[0]} failed (HTTP ${result.status})`);
    if (ctx.json) ctx.out(result.body);
    else if (args[0] === 'answer') ctx.out(`answered message ${args[1]}`);
    else if (args[0] === 'status') ctx.out('saved what is being worked on');
    else {
      const { messages } = JSON.parse(result.body) as { messages: Waiting[] };
      if (messages.length === 0) ctx.out('no message is waiting');
      for (const { pos, created_at, text, context, attachments } of messages)
        ctx.out(
          [
            `${pos} ${created_at}`,
            text,
            ...(context ? [context] : []),
            ...(attachments.length ? [`[attachments: ${attachments.join(' ')}]`] : []),
            '',
          ].join('\n'),
        );
    }
    return 0;
  },
};
