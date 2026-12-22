import { UsageError } from '../../../command.js';

export const releaseFlags = {
  artifact: {
    type: 'boolean',
    default: false,
    help: "check a built release (its assets.lock.json and a/ files) instead of a game's source",
  },
  game: { type: 'string', help: "with --artifact: the built game's folder name, which rights grants are bound to" },
} as const;

/** `--game`: a built release sits in a folder named after its build, so its caller names the game (#3177). */
export function releaseGameFolder(game: unknown, artifact: boolean): string | undefined {
  if (game === undefined) return undefined;
  if (!artifact || typeof game !== 'string')
    throw new UsageError('--game needs --artifact; a source check uses its own folder', 'gm help check assets');
  return game;
}
