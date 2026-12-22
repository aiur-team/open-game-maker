import { useMissingMedia } from '../worker-builds/MissingMedia';
import type { ReviewCommand } from '../worker-builds/review-command';
import { commandMediaPath } from '../worker-builds/task-media-path';

// Commands here come only from the verified Tasks feed. Linked rounds with usable media are represented as reviews.
export function useTaskMissingMedia(commands: readonly ReviewCommand[], readOnly: readonly string[], ready: boolean) {
  const paths = ready
    ? commands.flatMap((command) => {
        if (
          'source' in command ||
          command.text_only ||
          readOnly.includes(command.game_id) ||
          command.options.every(
            ({ media, audio, audioClips, playable }) => media || audio || audioClips?.length || playable,
          )
        )
          return [];
        return [commandMediaPath(command)];
      })
    : [];
  useMissingMedia(paths);
}
