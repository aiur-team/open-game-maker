import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import type { GameCommand } from '@ogm/contracts/browser';

import { ReReviewCheckbox, ReviewNoteField } from '../../features/worker-builds/ReReviewCheckbox';
import { GlassButton } from '../../components/glass';
import { answerCommand } from '../../features/commands-inbox/commands';
import { markSent } from '../../features/commands-inbox/drafts';
import { letterOf, withoutLinks } from '../../features/commands-inbox/review';

export function ReviewChoice({ gameId, command }: { gameId: string; command: GameCommand }) {
  const [note, setNote] = useState('');
  const [reReview, setReReview] = useState(false);
  const [votes, setVotes] = useState<Record<string, 'like' | 'dislike'>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const answer = useMutation({
    mutationFn: async ({
      optionId,
      review,
    }: {
      optionId: string;
      review?: import('@ogm/contracts/browser').CommandReview;
    }) => {
      if (command.pick === 'many') {
        await answerCommand(gameId, command, optionId, review);
        return;
      }
      await answerCommand(
        gameId,
        command,
        optionId,
        note.trim() || reReview
          ? { likes: [optionId], dislikes: [], ...(note.trim() ? { notes: note.trim() } : {}), reReview }
          : undefined,
      );
    },
    onSuccess: () => markSent(command),
  });
  if (command.pick === 'many') {
    const likes = command.options.filter(({ id }) => votes[id] === 'like').map(({ id }) => id);
    const dislikes = command.options.filter(({ id }) => votes[id] === 'dislike');
    const selected = likes[0] ?? command.recommend ?? command.options[0]!.id;
    return (
      <div className="review-choice">
        {command.options.map((option) => (
          <fieldset className="review-choice-vote" key={option.id}>
            <legend>
              {letterOf(command.options, option.id)}: {withoutLinks(option.label)}
            </legend>
            <GlassButton
              tone={votes[option.id] === 'like' ? 'go' : 'glass'}
              aria-pressed={votes[option.id] === 'like'}
              disabled={answer.isPending}
              onClick={() =>
                setVotes((current) => {
                  const next = { ...current };
                  if (next[option.id] === 'like') delete next[option.id];
                  else next[option.id] = 'like';
                  return next;
                })
              }
            >
              Like
            </GlassButton>
            <GlassButton
              tone={votes[option.id] === 'dislike' ? 'danger' : 'glass'}
              aria-pressed={votes[option.id] === 'dislike'}
              disabled={answer.isPending}
              onClick={() =>
                setVotes((current) => {
                  const next = { ...current };
                  if (next[option.id] === 'dislike') delete next[option.id];
                  else next[option.id] = 'dislike';
                  return next;
                })
              }
            >
              Dislike
            </GlassButton>
            {votes[option.id] !== undefined ? (
              <ReviewNoteField
                label={`Note for ${letterOf(command.options, option.id)} (optional)`}
                value={reasons[option.id] ?? ''}
                disabled={answer.isPending}
                maxLength={1000}
                onChange={(text) => setReasons((current) => ({ ...current, [option.id]: text }))}
              />
            ) : null}
          </fieldset>
        ))}
        <ReviewNoteField value={note} disabled={answer.isPending} maxLength={2000} onChange={setNote}>
          <ReReviewCheckbox checked={reReview} disabled={answer.isPending} onChange={setReReview} />
        </ReviewNoteField>
        <GlassButton
          disabled={answer.isPending}
          onClick={() => {
            const likes = command.options.filter(({ id }) => votes[id] === 'like').map(({ id }) => id);
            const liked_notes = command.options.flatMap(({ id }) =>
              votes[id] === 'like' && reasons[id]?.trim() ? [{ option_id: id, reason: reasons[id] }] : [],
            );
            const dislikes = command.options
              .filter(({ id }) => votes[id] === 'dislike')
              .map(({ id }) => ({ option_id: id, ...(reasons[id]?.trim() ? { reason: reasons[id] } : {}) }));
            const review = {
              likes,
              dislikes,
              ...(liked_notes.length ? { liked_notes } : {}),
              ...(note.trim() ? { notes: note } : {}),
              reReview,
            };
            answer.mutate({ optionId: selected, review });
          }}
        >
          {likes.length || dislikes.length ? 'Send review' : 'None'}
        </GlassButton>
        {answer.isError ? <p role="alert">The review did not send. Refresh and try again.</p> : null}
      </div>
    );
  }
  return (
    <div className="review-choice">
      <ReviewNoteField value={note} disabled={answer.isPending} maxLength={2000} onChange={setNote}>
        <ReReviewCheckbox checked={reReview} disabled={answer.isPending} onChange={setReReview} />
      </ReviewNoteField>
      <div className="review-choice-options" aria-label="Choose an option">
        {command.options.map((option) => (
          <GlassButton
            key={option.id}
            disabled={answer.isPending}
            aria-label={`Choose ${letterOf(command.options, option.id)}: ${withoutLinks(option.label)}`}
            onClick={() => answer.mutate({ optionId: option.id })}
          >
            {letterOf(command.options, option.id)}
          </GlassButton>
        ))}
      </div>
      {answer.isError ? <p role="alert">The review did not send. Refresh and try again.</p> : null}
    </div>
  );
}
