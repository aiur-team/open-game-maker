import type { GameCommand } from '@ogm/contracts';
import type { GameRow } from '../games/games.js';

// A linked round can supply its media even when the decision options have none.
export function reviewableCommands(commands: GameCommand[], linked?: (command: GameCommand) => boolean): GameCommand[] {
  return commands.filter(
    (command) =>
      linked?.(command) ||
      command.text_only === true ||
      command.options.every(
        (option) =>
          option.media !== undefined ||
          option.audio !== undefined ||
          (option.audioClips?.length ?? 0) > 0 ||
          option.playable !== undefined,
      ),
  );
}

export function missingMediaReviewCommands(game: GameRow, commands: GameCommand[]) {
  return commands
    .filter((command) => command.ticket !== null && !reviewableCommands([command]).length)
    .map((command) => ({ game_id: game.id, decision_id: command.decision_id }));
}
