import { homedir } from 'node:os';

import { ChangeWorkSchema, type ChangeWorkFailed } from '@ogm/contracts';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { OutsideWork } from '../../publish-outside.js';
import { waitingOutRestarts } from '../../publish-request.js';
import { command as publish, hostEnv } from '../publish/index.js';

/** The studio host runs this every minute (`ogm-outside-changes.timer`); it makes one build at a time. */
export const command: GmCommand = {
  name: 'change build',
  hidden: true,
  summary: 'build the next change that came from outside, for its preview or for the players',
  usage: '[--api <url>]',
  flags: { api: { type: 'string', help: 'API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' } },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('gm change build takes no arguments', 'gm help change build');
    const env = hostEnv(ctx, ctx.home ?? homedir());
    const token = env.OGM_INTERNAL_TOKEN;
    if (!token) throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in ~/.config/ogm/env/api.env');
    const api = (typeof flags.api === 'string' ? flags.api : `http://127.0.0.1:${env.OGM_API_PORT}`).replace(
      /\/+$/,
      '',
    );
    const send = (path: string, headers: Record<string, string>, body: string | Uint8Array<ArrayBuffer>) =>
      waitingOutRestarts(ctx.err)(`${api}/internal/operator/changes/${path}`, {
        ...{ method: 'POST', headers: { 'x-ogm-internal': token, ...headers }, body },
        signal: AbortSignal.timeout(10 * 60_000),
      });
    const json = { 'content-type': 'application/json' };
    const answer = await send('next', json, '{}');
    if (answer.status === 204) return EXIT.ok;
    if (answer.status !== 200) throw new CommandError(`the API gives out no work: HTTP ${answer.status}`);
    const { gameId, slug, change, kind, commit } = ChangeWorkSchema.parse(JSON.parse(answer.body));
    const at = `${encodeURIComponent(gameId)}/${change}`;
    ctx.out(`${kind} of change ${change} of ${slug} at ${commit}`);

    const work = new OutsideWork(kind, async (archive) => {
      const headers = { 'content-type': 'application/gzip', 'x-gm-sha': commit };
      const { status, body } = await send(`${at}/preview`, headers, new Uint8Array(archive));
      if (status !== 201 && status !== 409)
        throw new CommandError(`the API refused the preview: HTTP ${status} ${body}`);
      if (status === 409) ctx.out('a newer version of the change came in; nothing is kept of this one');
    });
    const said = { ...ctx, outsideChange: work, err: (line: string) => (work.say(line), ctx.err(line)) };
    const build = { sha: commit, api, keep: false, 'dry-run': false, check: false };
    let code: number = EXIT.failed;
    let thrown: unknown;
    try {
      code = await publish.run(said, [slug], build);
    } catch (error) {
      thrown = error;
      ctx.err(error instanceof Error ? error.message : String(error));
    }
    /* `host`: the build is in, and the checks of the API decide the rest. */
    if (code === EXIT.ok || code === EXIT.host) return EXIT.ok;
    const refusal: ChangeWorkFailed = { kind, commit, ...work.refusal(thrown) };
    const { status } = await send(`${at}/failed`, json, JSON.stringify(refusal));
    if (status !== 204 && status !== 409) throw new CommandError(`cannot report the refusal: HTTP ${status}`);
    ctx.out(`refused by ${refusal.check}`);
    return EXIT.ok;
  },
};
