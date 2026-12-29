import { homedir } from 'node:os';

import { newGameStarterDirectory, writeNewGameStarter } from '@ogm/game-repo-template';
import { CORE_PIN, corePinDirectory, writeCorePinRecord } from '@ogm/game-repo-template/core-pin-record';
import { buildNewGameStarter } from '@ogm/game-repo-template/new-game-build';

import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { inScratch } from '../../committed-pin.js';
import { printJson } from '../../context.js';

const TEMPLATES = ['game-2d@1', 'game-3d@1'];

/** Records the pin before the starter that uses it, so New Game never commits a core this host cannot prove. */
async function prepareStarter(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  const templateRef = typeof flags.template === 'string' ? flags.template : 'game-2d@1';
  if (args.length || !TEMPLATES.includes(templateRef))
    throw new UsageError(`pass --template ${TEMPLATES.join(' or ')}`, 'gm help games new-game-starter');
  const home = ctx.home ?? homedir();
  const { starter, record } = await inScratch(ctx, CORE_PIN, (scratch) =>
    buildNewGameStarter({ templateRef, scratch }),
  ).catch((error: unknown) => {
    throw new CommandError(`no starter prepared: ${error instanceof Error ? error.message : String(error)}`);
  });
  writeCorePinRecord(corePinDirectory(home), record);
  await writeNewGameStarter(newGameStarterDirectory(home, templateRef), starter);
  if (ctx.json) printJson(ctx, { template: templateRef, core: starter.sha, record: record.key });
  else ctx.out(`New Game starts ${templateRef} repositories from core ${starter.sha}`);
  return EXIT.ok;
}

export const command: GmCommand = {
  name: 'games new-game-starter',
  summary: "prepare the files New Game puts in a new game's own repository, with this core pinned",
  usage: '[--template <game-2d@1|game-3d@1>]',
  example: 'games new-game-starter --template game-3d@1',
  flags: { template: { type: 'string', help: 'game template to prepare (default game-2d@1)' } },
  run: prepareStarter,
};
