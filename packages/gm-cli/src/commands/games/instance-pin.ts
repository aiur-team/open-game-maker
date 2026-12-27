import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

import { pinDirectory, writePinRecord } from '@ogm/game-repo-template/host-pin-record';
import { writeInstancePin } from '@ogm/game-repo-template/instance-pin';
import { buildInstance, instancePinRecord } from '@ogm/game-repo-template/instance-pin-build';
import { INSTANCE_PIN, readInstancePin } from '@ogm/game-repo-template/instance-pin-record';

import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { committedPin, inScratch, recordPin } from '../../committed-pin.js';
import { printJson } from '../../context.js';
import { cloneAddress, repositoryName } from '../../instance-pins/repository.js';
import { publishSandboxEnv } from '../../publish-sandbox.js';
import { workingLayout } from '../../instance-pins/layout.js';

const NAME = 'games instance-pin';
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

function gameFolder(value: unknown): string {
  const folder = text(value) ?? '.';
  if (folder === '.') return '';
  if (!/^games\/[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(folder))
    throw new UsageError('--folder is games/<slug>, or . for a game with its own repository', `gm help ${NAME}`);
  return folder;
}

/** Vendors packages into the working tree and records them, so the commit that follows passes the check. */
async function write(
  ctx: GmContext,
  repository: string,
  checkout: string,
  game: string,
  flags: { sha?: string; names: string[] },
) {
  const home = ctx.home ?? homedir();
  const { folder, lockRoot } = workingLayout(checkout, game);
  const record = await inScratch(ctx, INSTANCE_PIN, async (scratch) => {
    const { names, ...at } = flags;
    const built = await buildInstance({ repository, packages: names, scratch, ...at });
    const env = publishSandboxEnv({ ...ctx.env, HOME: home }, scratch);
    await writeInstancePin({ game: folder, lockRoot, built, names, env });
    const pin = instancePinRecord(built, names);
    writePinRecord(INSTANCE_PIN, pinDirectory(INSTANCE_PIN, home), pin);
    return pin;
  }).catch((error: unknown) => {
    throw new CommandError(`no instance pin written: ${error instanceof Error ? error.message : String(error)}`);
  });
  const { sha } = record.record;
  if (ctx.json) printJson(ctx, { instance: sha, record: record.key, packages: flags.names });
  else
    ctx.out(`wrote and recorded instance ${sha} in ${join(folder, INSTANCE_PIN.folder)}; commit it with the lockfile`);
  return EXIT.ok;
}

/**
 * The boundary accepts vendored instance packages only when their bytes equal a record in ~/.config/ogm/instance-pins.
 * This writes that record from the main of the instance repository the operator names, never one the game names.
 */
async function instancePin(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  if (args.length) throw new UsageError(`gm ${NAME} takes no arguments`, `gm help ${NAME}`);
  const repository = cloneAddress(repositoryName(flags.instance, '--instance', NAME));
  const checkout = resolve(ctx.cwd, text(flags.checkout) ?? '.');
  const game = gameFolder(flags.folder);
  const names = (text(flags.add) ?? '').split(',').filter(Boolean);
  const at = text(flags.at);
  if (names.length) return write(ctx, repository, checkout, game, { names, ...(at ? { sha: at } : {}) });
  if (at) throw new UsageError('--at selects the instance commit for --add', `gm help ${NAME}`);
  const committed = committedPin(ctx, INSTANCE_PIN, { checkout, ref: text(flags.sha) ?? 'HEAD', game });
  let pin: ReturnType<typeof readInstancePin>;
  try {
    pin = readInstancePin(committed.text);
  } catch (error) {
    throw new UsageError((error as Error).message, `write it with gm ${NAME} --add <package>`);
  }
  const packages = Object.keys(pin.packages);
  if (!ctx.json) ctx.out(`building instance ${pin.sha} from its main`);
  return recordPin(ctx, INSTANCE_PIN, committed, async (scratch) =>
    instancePinRecord(await buildInstance({ repository, sha: pin.sha, packages, scratch }), packages),
  );
}

export const command: GmCommand = {
  name: NAME,
  summary: "vendor the instance's shared packages in a game, or record this host's own build of the ones it pins",
  usage:
    '--instance <owner/name> [--checkout <path>] [--folder <games/slug|.>] [--sha <ref> | --add <names> [--at <commit>]]',
  example: 'games instance-pin --instance studio/studio-open-games --folder games/lantern --add @gm/pack-example',
  flags: {
    instance: { type: 'string', help: "the instance's shared repository, whose main is built" },
    checkout: { type: 'string', help: 'checkout that holds the game (default the current directory)' },
    folder: { type: 'string', help: 'games/<slug> in a shared repository, or . (default) for its own' },
    sha: { type: 'string', help: 'game commit or ref whose pin to record (default HEAD)' },
    add: { type: 'string', help: 'write these packages (comma-separated, all the game uses) into the working tree' },
    at: { type: 'string', help: 'full instance commit for --add (default its main)' },
  },
  run: instancePin,
};
