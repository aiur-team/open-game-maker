import type { CommandOption } from '@ogm/contracts';
import type { ReactNode } from 'react';
import { apiMediaProps } from '../../lib/api/origin';
import { mediaKindOf } from '../commands-inbox/review';
import { PlayableCard } from '../commands-inbox/playable';
import { MediaMeta } from './MediaMeta';

export function ReviewOptionMedia({
  option,
  options,
  gameId,
  image,
}: {
  option: CommandOption;
  options: CommandOption[];
  gameId: string;
  image?: ReactNode;
}) {
  return (
    <>
      {option.playable ? (
        <PlayableCard gameId={gameId} card={option} options={options} />
      ) : option.media && mediaKindOf(option.media) === 'audio' ? (
        <audio controls {...apiMediaProps(option.media.url)} aria-label={option.label} />
      ) : option.media && mediaKindOf(option.media) === 'video' ? (
        <>
          <video
            controls
            playsInline
            autoPlay
            muted
            loop
            {...apiMediaProps(option.media.url)}
            className="review-deck-media"
          />
          {option.meta && <MediaMeta meta={option.meta} />}
        </>
      ) : option.media ? (
        <>
          {image}
          {option.meta && <MediaMeta meta={option.meta} />}
        </>
      ) : null}
      {option.audio && <audio controls {...apiMediaProps(option.audio.url)} aria-label={`${option.label} audio`} />}
      {option.audioClips?.map((clip, index) => (
        <audio
          key={`${clip.url}:${index}`}
          controls
          {...apiMediaProps(clip.url)}
          aria-label={`${option.label} audio ${index + 2}`}
        />
      ))}
    </>
  );
}
