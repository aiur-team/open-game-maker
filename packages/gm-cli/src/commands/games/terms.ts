import { homedir } from 'node:os';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { hostEnv, request } from '../publish/index.js';

export const command: GmCommand = {
  name: 'games terms',
  summary: "record whether a game's author allows copies, which a fork of a game made elsewhere needs",
  usage: '<slug> --copies <allowed|forbidden> --reason <text> [--api <url>]',
  example: 'games terms lantern --copies allowed --reason "zlib licence, art CC-BY 4.0"',
  flags: {
    copies: { type: 'string', help: 'allowed or forbidden' },
    reason: { type: 'string', help: 'what the author says, in plain words; makers read it when copies are forbidden' },
    api: { type: 'string', help: 'studio API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' },
  },
  async run(ctx, args, flags) {
    const [slug] = args;
    const { copies, reason } = flags;
    if (args.length !== 1 || !slug || (copies !== 'allowed' && copies !== 'forbidden') || typeof reason !== 'string')
      throw new UsageError('a game slug, --copies and --reason are required', 'gm help games terms');
    const env = hostEnv(ctx, ctx.home ?? homedir());
    if (!env.OGM_INTERNAL_TOKEN) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in api.env');
    const api = (
      typeof flags.api === 'string' ? flags.api : env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : ''
    ).replace(/\/+$/, '');
    if (!api) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api');
    const answer = await request(`${api}/internal/operator/games/${encodeURIComponent(slug)}/terms`, {
      method: 'PUT',
      headers: { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ copies, reason }),
      signal: AbortSignal.timeout(20_000),
    });
    if (answer.status !== 200)
      throw new CommandError(`the terms were not recorded (HTTP ${answer.status}): ${answer.body.slice(0, 300)}`);
    if (ctx.json) printJson(ctx, JSON.parse(answer.body));
    else ctx.out(`${slug}: copies are ${copies} (${reason.trim()})`);
    return EXIT.ok;
  },
};
