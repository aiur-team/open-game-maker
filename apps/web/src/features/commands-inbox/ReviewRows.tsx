import { Link } from 'react-router';
import type { ReactNode } from 'react';

import type { GameCommand } from '@ogm/contracts';

import { Icon } from '../../components/Icon';
import { apiMediaProps } from '../../lib/api/origin';
import { reviewTitle } from '../../routes/review/title';
import { draftState, useIsSent, useReviewDraft } from './drafts';
import { mediaKindOf, withoutLinks } from './review';
import './review-glass.css';

// The game's open questions as rows: each shows its first sample, a few words of title and whether it is open,
// started or sent. A tap opens the question's deck; the deck's arrows walk the same list.
export function ReviewRows({
  commands,
  hrefOf,
  actions,
  canvas,
}: {
  commands: readonly GameCommand[];
  hrefOf(command: GameCommand): string;
  actions?(command: GameCommand): ReactNode;
  /** Draw the rows as the UX canvas's report list rows (ReportReviewList board). */
  canvas?: boolean;
}) {
  return (
    <ul className="review-rows" aria-label="Reviews">
      {commands.map((command) => (
        <ReviewRow
          key={command.command_id}
          command={command}
          href={hrefOf(command)}
          actions={actions?.(command)}
          canvas={canvas}
        />
      ))}
    </ul>
  );
}

function ReviewRow({
  command,
  href,
  actions,
  canvas,
}: {
  command: GameCommand;
  href: string;
  actions?: ReactNode;
  canvas?: boolean;
}) {
  const sent = useIsSent(command);
  return (
    <li className="review-row">
      <ReviewRowLink command={command} href={href} canvas={canvas} />
      {sent ? null : actions}
    </li>
  );
}

// One question's row on its own, for a list that already holds it (the games spotlight's requests).
export function ReviewRowLink({ command, href, canvas }: { command: GameCommand; href: string; canvas?: boolean }) {
  const draft = useReviewDraft(command);
  const state = draftState(draft);
  const title = command.report
    ? `Bug report · ${command.report.text.replace(/\s+/gu, ' ').trim() || 'No description provided'}`
    : reviewTitle(withoutLinks(command.title));
  const total = command.options.length;
  const done = total === 0 ? 0 : Math.min(draft.deck.cards.length, total) / total;
  return (
    <Link
      aria-label={`${title}, ${state}`}
      className={canvas ? 'review-row-link ogm-canvas-row' : 'review-row-link'}
      data-state={state}
      to={href}
    >
      <RowThumb command={command} />
      <span className="review-row-title">{title}</span>
      {state === 'sent' ? (
        <span className="review-row-mark" aria-hidden="true">
          <Icon name="thumbsUp" />
        </span>
      ) : (
        <svg className="review-row-progress" viewBox="0 0 28 28" aria-hidden="true">
          <circle cx="14" cy="14" r="12" />
          {done > 0 ? <circle cx="14" cy="14" r="12" pathLength={1} strokeDasharray={`${done} 1`} /> : null}
        </svg>
      )}
    </Link>
  );
}

// The question's first sample: a still, a clip's poster (or its first frame), a sound mark for a voice deck, nothing for a text question.
function RowThumb({ command }: { command: GameCommand }) {
  const option = command.options.find((candidate) => candidate.media !== undefined);
  const media = option?.media;
  const kind = media === undefined ? undefined : mediaKindOf(media);
  return (
    <span className="review-row-thumb">
      {media === undefined ? null : kind === 'audio' ? (
        <Icon name="soundOn" />
      ) : kind === 'video' && media.poster === undefined ? (
        <video muted playsInline preload="metadata" {...apiMediaProps(media.url)} />
      ) : (
        <img alt="" {...apiMediaProps(media.poster ?? media.url)} />
      )}
    </span>
  );
}
