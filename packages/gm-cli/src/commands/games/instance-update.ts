import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';

import { pinDirectory } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { inScratch } from '../../committed-pin.js';
import { printJson } from '../../context.js';
import { repositoryName } from '../../instance-pins/repository.js';
import { updateInstancePins } from '../../instance-pins/update.js';

const NAME = 'games instance-update';
const list = (value: unknown) => (typeof value === 'string' ? value.split(',').filter(Boolean) : []);

export const command: GmCommand = {
  name: NAME,
  summary: "open one pull request for each game that uses a changed package of the instance's shared repository",
  usage: '--instance <owner/name> --games <owner/name,...> [--hold <slug,...>] [--apply]',
  example: 'games instance-update --instance studio/studio-open-games --games studio/open-games,studio/lantern',
  flags: {
    instance: { type: 'string', help: "the instance's shared repository, whose main is built" },
    games: { type: 'string', help: 'repositories to look in: shared ones and single games, comma-separated' },
    hold: { type: 'string', help: 'games to leave as they are, comma-separated' },
    apply: {
      type: 'boolean',
      help: 'record the pins, push the branches and open the pull requests (default: only list)',
    },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError(`gm ${NAME} takes no arguments`, `gm help ${NAME}`);
    const instance = repositoryName(flags.instance, '--instance', NAME);
    const repositories = [...new Set(list(flags.games))].map((name) => repositoryName(name, '--games', NAME));
    if (repositories.length === 0) throw new UsageError('--games <owner/name,...> is required', `gm help ${NAME}`);
    const env = { ...ctx.env, HOME: ctx.home ?? homedir() } as NodeJS.ProcessEnv;
    const github = (gh: string[]) =>
      execFileSync('gh', gh, {
        env: { ...env, GH_PROMPT_DISABLED: '1' },
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    const { sha, updates } = await inScratch(ctx, INSTANCE_PIN, (scratch) =>
      updateInstancePins({
        ...{ instance, repositories, scratch, env, github },
        held: new Set(list(flags.hold)),
        apply: flags.apply === true,
        records: pinDirectory(INSTANCE_PIN, env.HOME!),
      }),
    ).catch((error: unknown) => {
      if (error instanceof UsageError || error instanceof CommandError) throw error;
      throw new CommandError(error instanceof Error ? error.message : String(error));
    });
    if (ctx.json) printJson(ctx, { instance: sha, updates });
    else {
      ctx.out(`instance ${sha}`);
      for (const { repository, folder, changed, status, detail } of updates)
        ctx.out([`${repository} ${folder || '.'}: ${status}`, changed.join(', '), detail].filter(Boolean).join('  '));
    }
    return updates.some(({ status }) => status === 'failed') ? EXIT.failed : EXIT.ok;
  },
};
