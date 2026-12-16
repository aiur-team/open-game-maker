import type { CommandOption } from '@ogm/contracts';
import { mediaKindOf } from '../commands-inbox/review';

const PIPELINE = ['original', '3d', '2d'] as const;
export const isOriginal = (option: CommandOption) => option.layout?.stage === 'original';

// Keep pipeline stages in order; other rows lead with their original.
export function matrixRows(options: readonly CommandOption[]) {
  if (!options.some((option) => option.layout?.row)) return undefined;
  if (
    options.some(
      (option) =>
        !option.media ||
        option.playable ||
        option.audio ||
        option.audioClips?.length ||
        mediaKindOf(option.media) === 'audio',
    )
  )
    return undefined;
  const rows = new Map<string, CommandOption[]>();
  for (const option of options) {
    const row = option.layout?.row ?? option.label;
    rows.set(row, [...(rows.get(row) ?? []), option]);
  }
  return [...rows].map(([row, cells]) => {
    const stage = (option: CommandOption) => PIPELINE.indexOf(option.layout?.stage as (typeof PIPELINE)[number]);
    const pipeline = cells.every((option) => stage(option) >= 0);
    return {
      id: row,
      label: row,
      cells: [...cells]
        .sort((left, right) =>
          pipeline ? stage(left) - stage(right) : Number(isOriginal(right)) - Number(isOriginal(left)),
        )
        .map((option) => ({
          optionId: option.id,
          label: option.label,
          media: { url: option.media!.url, kind: mediaKindOf(option.media!), poster: option.media!.poster },
          original: isOriginal(option),
          meta: option.meta,
        })),
    };
  });
}
