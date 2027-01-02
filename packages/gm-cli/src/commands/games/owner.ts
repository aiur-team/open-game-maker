import { homedir } from 'node:os';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { hostEnv, request } from '../publish/index.js';

type Given = {
  ownerId: string;
  previousOwnerId: string;
  changed: boolean;
  production: 'has_it' | 'no_game' | 'none';
};

type Change = {
  userId: string;
  owns: boolean;
  changed: boolean;
  production: Given['production'];
};

const USAGE = 'gm games owner <slug> --to|--add|--remove <account id>';

const PRODUCTION = {
  has_it: 'production has it',
  no_game: 'production does not have this game',
  none: 'this studio has no production server',
};

export const command: GmCommand = {
  name: 'games owner',
  summary: 'give a game to another owner, or add or remove a further owner, on the studio and for players',
  usage: '<slug> --to|--add|--remove <account id> [--api <url>]',
  example: 'games owner blobs --to <account id>',
  flags: {
    to: { type: 'string', help: 'account id of the new owner: a maker or admin who has signed up' },
    add: {
      type: 'string',
      help: 'account id of a further owner, with the same rights: a maker or admin who has signed up',
    },
    remove: { type: 'string', help: 'account id of a further owner who no longer is one' },
    api: { type: 'string', help: 'studio API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' },
  },
  async run(ctx, args, flags) {
    const [slug] = args;
    const asked = (['to', 'add', 'remove'] as const).filter((name) => flags[name] !== undefined);
    const account = flags[asked[0] ?? 'to'];
    if (args.length !== 1 || !slug || asked.length !== 1 || typeof account !== 'string' || !account)
      throw new UsageError('a game slug and one of --to, --add and --remove are required', USAGE);
    const giving = asked[0] === 'to';
    const env = hostEnv(ctx, ctx.home ?? homedir());
    if (!env.OGM_INTERNAL_TOKEN) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in api.env');
    const api = (
      typeof flags.api === 'string' ? flags.api : env.OGM_API_PORT ? `http://127.0.0.1:${env.OGM_API_PORT}` : ''
    ).replace(/\/+$/, '');
    if (!api) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api');
    const answer = await request(
      `${api}/internal/operator/games/${encodeURIComponent(slug)}/${giving ? 'owner' : 'further-owners'}`,
      {
        method: 'POST',
        headers: { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify(giving ? { ownerId: account } : { userId: account, owns: asked[0] === 'add' }),
        // The studio waits up to 30 seconds for production.
        signal: AbortSignal.timeout(60_000),
      },
    );
    let body: (Given | Change) & { error?: string; message?: string };
    try {
      body = JSON.parse(answer.body) as typeof body;
    } catch {
      throw new CommandError(`invalid operator response (HTTP ${answer.status})`);
    }
    if (answer.status !== 200)
      throw new CommandError(
        `the owner was not changed (HTTP ${answer.status}): ${[body.error, body.message].filter(Boolean).join(': ')}`,
      );
    const { changed, production } = body;
    if (ctx.json) {
      printJson(ctx, body);
      return EXIT.ok;
    }
    if ('userId' in body) {
      const state = body.owns ? (changed ? 'an owner now' : 'an owner already') : 'no further owner';
      ctx.out(`${slug}: ${body.userId} is ${state}${!body.owns && changed ? ' any more' : ''}`);
    } else if (changed) {
      const { ownerId, previousOwnerId } = body;
      ctx.out(`${slug}: the owner is now ${ownerId} (was ${previousOwnerId})`);
      ctx.out(`back: gm games owner ${slug} --to ${previousOwnerId}`);
    } else ctx.out(`${slug}: ${body.ownerId} is the owner already`);
    ctx.out(PRODUCTION[production]);
    return EXIT.ok;
  },
};
