import type { CommandReview, GameCommand } from '@ogm/contracts';
import { useEffect, useRef, useState } from 'react';

import { GlassNoteField, GlassPictureChoice } from '../../components/glass';
import { apiMediaProps, apiResourceUrl } from '../../lib/api/origin';
import { ReviewAgainToggle } from '../worker-builds/ReviewAgainToggle';
import { mediaKindOf, withoutLinks } from './review';

// A Command's options as tap targets: the game's inbox and the menu's decision deck answer a Command without media
// the same way.
export function CommandOptions({
  command,
  disabled,
  onAnswer,
}: {
  command: GameCommand;
  disabled: boolean;
  onAnswer(optionId: string, review?: CommandReview): void;
}) {
  const [note, setNote] = useState('');
  const [reReview, setReReview] = useState(false);
  const optionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = optionsRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const video = entry.target as HTMLVideoElement;
        if (entry.isIntersecting) {
          video.play().catch(() => undefined);
        } else {
          video.pause();
        }
      }
    });
    root.querySelectorAll('video[data-review-loop]').forEach((video) => {
      observer.observe(video);
    });
    return () => {
      observer.disconnect();
      root.querySelectorAll('video[data-review-loop]').forEach((video) => (video as HTMLVideoElement).pause());
    };
  }, [command]);
  return (
    <div className="build-chat-options" ref={optionsRef}>
      {command.options.some((option) => option.id === 'needs_work') && (
        <GlassNoteField
          label="Note (optional)"
          labelVisible
          value={note}
          disabled={disabled}
          onChange={(event) => setNote(event.target.value)}
          maxLength={2000}
        >
          <ReviewAgainToggle checked={reReview} disabled={disabled} onChange={setReReview} />
        </GlassNoteField>
      )}
      {command.options.map((option) => (
        <div className="command-option-group" key={option.id}>
          <GlassPictureChoice
            label={withoutLinks(option.label)}
            disabled={disabled}
            onClick={() => {
              if (
                option.id === 'needs_work' ||
                ((note.trim() || reReview) && command.options.some((item) => item.id === 'needs_work'))
              )
                onAnswer(option.id, {
                  likes: [option.id],
                  dislikes: [],
                  ...(note.trim() ? { notes: note.trim() } : {}),
                  reReview,
                });
              else onAnswer(option.id);
            }}
            media={
              option.media &&
              mediaKindOf(option.media) !== 'audio' &&
              (mediaKindOf(option.media) === 'image' ? (
                <img alt="" {...apiMediaProps(option.media.url)} />
              ) : (
                <video
                  data-review-loop
                  loop
                  muted
                  playsInline
                  poster={apiResourceUrl(option.media.poster)}
                  preload="metadata"
                  {...apiMediaProps(option.media.url)}
                />
              ))
            }
            detail={option.id === command.recommend ? <>Builder&apos;s pick</> : undefined}
          />
          {option.media && mediaKindOf(option.media) === 'audio' && (
            <audio
              controls
              preload="metadata"
              {...apiMediaProps(option.media.url)}
              aria-label={withoutLinks(option.label)}
            />
          )}
          {option.audio && (
            <audio
              controls
              preload="metadata"
              {...apiMediaProps(option.audio.url)}
              aria-label={`${withoutLinks(option.label)} audio`}
            />
          )}
          {option.audioClips?.map((clip, index) => (
            <audio
              key={clip.url}
              controls
              preload="metadata"
              {...apiMediaProps(clip.url)}
              aria-label={`${withoutLinks(option.label)} audio ${index + 1}`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
