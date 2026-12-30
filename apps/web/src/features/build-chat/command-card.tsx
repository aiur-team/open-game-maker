import type { BuildChatMessage } from '@ogm/contracts';
import { GlassPictureChoice } from '../../components/glass';
import { blobUrl } from '../../lib/blob-url';

import './command-card.css';

export type CommandBudget = { used: number; max: 1 | 3 };

type CommandMessage = {
  id: string;
  command?: BuildChatMessage['command'];
};

export type CommandCardProps = {
  message: CommandMessage;
  mediaById?: (id: string) => Pick<BuildChatMessage, 'media'> | undefined;
  budget?: CommandBudget;
  busy?: boolean;
  onAnswer: (optionId: string) => void;
};

type Option = NonNullable<BuildChatMessage['command']>['options'][number];

function optionMedia(option: Option, mediaById: CommandCardProps['mediaById']) {
  const media = option.media_id === undefined ? undefined : mediaById?.(option.media_id)?.media;
  if (!media) return undefined;
  return media.duration_ms === undefined ? (
    <img alt="" src={blobUrl(media.id)} />
  ) : (
    <video muted playsInline poster={blobUrl(media.poster_id)} preload="metadata" src={blobUrl(media.id)} />
  );
}

export function CommandCard({ message, mediaById, budget, busy = false, onAnswer }: CommandCardProps) {
  const command = message.command;
  if (!command) return null;
  const options = [...command.options].sort(
    (left, right) => Number(right.id === command.recommend) - Number(left.id === command.recommend),
  );
  const linked = command.decision_id !== '';
  const showOptions = command.status !== 'moot';

  return (
    <article className={`build-chat-row command command-${command.status}`} aria-labelledby={`command-${message.id}`}>
      <strong id={`command-${message.id}`}>{command.question}</strong>
      {command.blocking && command.status === 'open' && <p className="command-note">The builder is waiting on this</p>}
      {command.status === 'moot' && <p className="command-state">No longer needed</p>}
      {command.status === 'open' && !linked && <p className="command-state">Waiting for the builder to ask</p>}
      {command.status === 'answered' && command.review?.likes.length === 0 && (
        <p className="command-state">None of these</p>
      )}
      {showOptions && (
        <div className="build-chat-options">
          {options.map((option) => (
            <GlassPictureChoice
              key={option.id}
              label={option.label}
              media={optionMedia(option, mediaById)}
              detail={option.id === command.recommend ? <>Builder&apos;s pick</> : undefined}
              readOnly={command.status === 'open' && !linked}
              selected={command.status === 'answered' && option.id === command.option_id}
              disabled={busy || command.status !== 'open'}
              onClick={() => onAnswer(option.id)}
              style={{ minHeight: '64px' }}
            />
          ))}
        </div>
      )}
      {budget && (
        <p className="command-budget">
          Question {budget.used} of {budget.max}
        </p>
      )}
    </article>
  );
}
