import { buildCorePinRecord } from '@ogm/game-repo-template/core-pin-build';
import { CORE_PIN, CORE_PIN_PATH } from '@ogm/game-repo-template/core-pin-record';

import { UsageError, type GmCommand, type GmContext } from '../../command.js';
import { committedPin, recordPin } from '../../committed-pin.js';

/** What the game asks for: a core commit and package names. The build refuses anything that is not core's own. */
function requestedPin(text: string): { sha: string; packages: string[] } {
  try {
    const { core } = JSON.parse(text) as { core: { sha: string; packages: Record<string, unknown> } };
    if (typeof core.sha === 'string') return { sha: core.sha, packages: Object.keys(core.packages) };
  } catch {
    // Reported below: the file is the game's, so its shape is not trusted.
  }
  throw new UsageError(`${CORE_PIN_PATH} is not a core pin`, 'render the game with a vendored core');
}

/**
 * The boundary accepts a vendored core only when its bytes equal a record in ~/.config/ogm/core-pins. This writes that
 * record from core's own main, then says whether the game's committed files match it.
 */
async function recordCorePin(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  if (args.length) throw new UsageError('gm games core-pin takes no arguments', 'gm help games core-pin');
  const committed = committedPin(ctx, CORE_PIN, {
    checkout: typeof flags.checkout === 'string' ? flags.checkout : '.',
    ref: typeof flags.sha === 'string' ? flags.sha : 'HEAD',
    game: '',
  });
  const { sha, packages } = requestedPin(committed.text);
  if (!ctx.json) ctx.out(`building core ${sha} from core main`);
  return recordPin(ctx, CORE_PIN, committed, (scratch) => buildCorePinRecord({ sha, packages, scratch }));
}

export const command: GmCommand = {
  name: 'games core-pin',
  summary: "record this host's own build of the core commit a standalone game pins",
  usage: '--checkout <path> [--sha <ref>]',
  example: 'games core-pin --checkout ~/games/lantern --sha origin/main',
  flags: {
    checkout: { type: 'string', help: 'standalone game checkout (default the current directory)' },
    sha: { type: 'string', help: 'game commit or ref whose pin to record (default HEAD)' },
  },
  run: recordCorePin,
};
